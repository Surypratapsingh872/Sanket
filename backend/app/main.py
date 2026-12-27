import asyncio
import json
import queue
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager, suppress
from dataclasses import dataclass
from typing import Any

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from .config import settings
from .db import SessionLocal, init_db
from .isl_service import islim_service
from .landmark_extractor import (
    MediaPipeHolisticSession,
    check_mediapipe_readiness,
    current_timestamp_ms,
    parse_binary_frame_packet,
)
from .routers import (
    appointments,
    clinical_ai,
    consultations,
    dev_auth,
    doctors_portal,
    isl,
    medical_records,
    notifications,
    prescriptions,
    profiles,
    qr,
    queries,
    rag,
    speech,
)
from .schemas import (
    HealthResponse,
    LandmarkErrorResponse,
)
from .services.rag_service import rag_service


@dataclass(slots=True)
class _QueuedFrame:
    """Latest pending frame waiting for serialized MediaPipe processing."""

    is_binary: bool
    raw_payload: bytes | bytearray | memoryview | str
    frame_id: str | None
    frame_seq: int | None
    client_timestamp_ms: int | None
    enqueued_perf: float


class _LatestFrameSlot:
    """
    Bounded single-item overwrite-latest buffer (capacity = 1).
    Prevents stale-frame queuing backlog when capture rate exceeds CPU inference rate.
    """

    def __init__(self) -> None:
        self._item: _QueuedFrame | None = None
        self._event = asyncio.Event()
        self._closed = False
        self.dropped_frames = 0

    def put(self, item: _QueuedFrame) -> None:
        if self._closed:
            return
        if self._item is not None:
            self.dropped_frames += 1
        self._item = item
        self._event.set()

    async def get(self) -> tuple[_QueuedFrame, int] | None:
        while True:
            if self._item is not None:
                item = self._item
                self._item = None
                dropped = self.dropped_frames
                return item, dropped
            if self._closed:
                return None
            self._event.clear()
            await self._event.wait()

    def close(self) -> None:
        self._closed = True
        self._event.set()


class _WarmSessionPool:
    """
    Maintains a pre-warmed spare MediaPipeHolisticSession so WebSocket clients
    avoid cold TFLite XNNPACK delegate startup while preserving strict per-session
    temporal tracking state isolation.
    """

    def __init__(self, target_size: int) -> None:
        self._target_size = max(0, target_size)
        self._pool: queue.Queue[MediaPipeHolisticSession] = queue.Queue(
            maxsize=max(1, target_size)
        )
        self._executor = ThreadPoolExecutor(
            max_workers=1, thread_name_prefix="mp-prewarm"
        )
        self._shutting_down = False

    def _create_warmed_session(self) -> MediaPipeHolisticSession:
        session = MediaPipeHolisticSession()
        session.warmup()
        return session

    def warm_sync(self) -> None:
        if self._shutting_down or self._target_size <= 0:
            return
        ready, _ = check_mediapipe_readiness()
        if not ready:
            return
        while self._pool.qsize() < self._target_size:
            session = self._create_warmed_session()
            try:
                self._pool.put_nowait(session)
            except queue.Full:
                session.close()
                break

    def _replenish_task(self) -> None:
        try:
            self.warm_sync()
        except Exception:
            pass

    def schedule_replenish(self) -> None:
        if self._shutting_down or self._target_size <= 0:
            return
        if self._pool.qsize() < self._target_size:
            with suppress(RuntimeError):
                self._executor.submit(self._replenish_task)

    def acquire(self) -> MediaPipeHolisticSession:
        try:
            session = self._pool.get_nowait()
            self.schedule_replenish()
            return session
        except queue.Empty:
            session = MediaPipeHolisticSession()
            self.schedule_replenish()
            return session

    def shutdown(self) -> None:
        self._shutting_down = True
        while True:
            try:
                session = self._pool.get_nowait()
                session.close()
            except queue.Empty:
                break
        self._executor.shutdown(wait=False)


_session_pool = _WarmSessionPool(target_size=settings.prewarm_session_pool_size)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if settings.auto_create_tables:
        await asyncio.to_thread(init_db)
    await asyncio.to_thread(_session_pool.warm_sync)

    background_preloads: list[asyncio.Task[Any]] = []
    if settings.islim_preload_on_startup:
        background_preloads.append(asyncio.create_task(asyncio.to_thread(islim_service.ensure_loaded)))
    if settings.rag_preload_on_startup:

        def _init_rag() -> None:
            with SessionLocal() as db:
                rag_service.sync_knowledge_base(db)

        background_preloads.append(asyncio.create_task(asyncio.to_thread(_init_rag)))
    try:
        yield
    finally:
        for task in background_preloads:
            if not task.done():
                task.cancel()
        _session_pool.shutdown()


app = FastAPI(
    title="MED-04 ISL Telehealth Bridge API",
    version="1.0.0",
    description=(
        "Full-stack accessible telehealth API: Supabase JWT auth & RBAC, relational consultations, "
        "WebRTC signaling, MediaPipe landmark extraction, pretrained ISLiM ISL-to-Text inference, "
        "multilingual speech/translation/TTS, QR health identity, and grounded RAG guidance."
    ),
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_origin_regex=settings.allow_origin_regex,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

app.include_router(dev_auth.router)
app.include_router(profiles.router)
app.include_router(doctors_portal.router)
app.include_router(appointments.router)
app.include_router(notifications.router)
app.include_router(prescriptions.router)
app.include_router(clinical_ai.router)
app.include_router(medical_records.router)
app.include_router(consultations.router)
app.include_router(isl.router)
app.include_router(speech.router)
app.include_router(queries.router)
app.include_router(qr.router)
app.include_router(rag.router)


@app.get("/health", response_model=HealthResponse)
async def health_check() -> HealthResponse:
    """Reports FastAPI and MediaPipe Holistic readiness."""
    ready, mp_error = check_mediapipe_readiness()
    return HealthResponse(
        status="ok" if ready else "degraded",
        service="med04-landmark-extractor",
        stage="stage-5-mediapipe-landmarks",
        mediapipe_ready=ready,
        mediapipe_error=mp_error,
        model_complexity=settings.model_complexity,
        binary_frames_supported=True,
        timestamp_ms=current_timestamp_ms(),
    )


@app.get("/health/live")
async def health_live() -> dict[str, Any]:
    """Liveness probe confirming the FastAPI process responds."""
    return {
        "status": "ok",
        "service": "med04-telehealth-api",
        "timestamp_ms": current_timestamp_ms(),
    }


@app.get("/health/ready")
def health_ready() -> JSONResponse:
    """Readiness probe inspecting DB, MediaPipe, ISLiM, RAG, WebSocket, and configuration."""
    db_connected = False
    db_error: str | None = None
    rag_status: dict[str, Any] = {
        "documents_indexed": 0,
        "chunks_indexed": 0,
        "llm_provider": settings.llm_provider,
        "embedder_loaded": False,
        "embed_error": None,
    }
    try:
        with SessionLocal() as db:
            db.execute(text("SELECT 1"))
            db_connected = True
            rag_status = rag_service.status_summary(db)
    except Exception as exc:
        db_error = f"Database check failed: {type(exc).__name__}"

    mp_ready, mp_error = check_mediapipe_readiness()
    islim_raw = islim_service.status_summary()
    isign_raw = islim_raw.get("isign") if isinstance(islim_raw.get("isign"), dict) else {}
    any_isl_loaded = bool(islim_raw.get("loaded")) or bool(isign_raw.get("loaded"))
    islim_safe = {
        "active_provider": islim_raw.get("active_provider", settings.isl_model_provider),
        "loaded": bool(islim_raw.get("loaded")),
        "initializing": bool(islim_raw.get("initializing")),
        "checkpoint_found": bool(islim_raw.get("checkpoint_found")),
        "checkpoint_epoch": islim_raw.get("checkpoint_epoch"),
        "device": islim_raw.get("device"),
        "load_time_ms": islim_raw.get("load_time_ms"),
        "error": islim_raw.get("error"),
        "window_frames": islim_raw.get("window_frames"),
        "min_frames_for_inference": islim_raw.get("min_frames_for_inference"),
        "expected_landmarks": islim_raw.get("expected_landmarks"),
        "isign_cached": bool(isign_raw.get("cached")),
        "isign_loaded": bool(isign_raw.get("loaded")),
        "isign_model_id": isign_raw.get("model_id"),
    }

    missing_config: list[str] = []
    if not settings.supabase_url:
        missing_config.append("supabase_url")
    if not settings.turn_urls:
        missing_config.append("turn_server_unconfigured")
    if settings.llm_provider == "openai" and not settings.openai_api_key:
        missing_config.append("openai_api_key")
    if settings.llm_provider == "gemini" and not settings.gemini_api_key:
        missing_config.append("gemini_api_key")

    overall = "ready"
    status_code = 200
    if not db_connected:
        overall = "unavailable"
        status_code = 503
    elif not mp_ready or not any_isl_loaded:
        overall = "degraded"

    from .services.local_speech import local_whisper_service

    return JSONResponse(
        status_code=status_code,
        content={
            "status": overall,
            "api_status": "online",
            "database": {"connected": db_connected, "error": db_error},
            "mediapipe": {
                "ready": mp_ready,
                "error": mp_error,
                "model_complexity": settings.model_complexity,
            },
            "recognition_service": {
                "status": (
                    "ready"
                    if any_isl_loaded and mp_ready
                    else ("initializing" if islim_safe["initializing"] else "degraded")
                ),
                **islim_safe,
            },
            "speech_service": {
                "stt_provider": settings.stt_provider,
                "translation_provider": settings.translation_provider,
                "whisper_local": local_whisper_service.status_summary(),
            },
            "rag_service": rag_status,
            "websocket_service": {
                "landmarks_endpoint": "/ws/landmarks",
                "isl_preflight_endpoint": "/ws/isl/preflight",
                "isl_consultation_endpoint": "/ws/isl/{consultation_id}",
                "signaling_endpoint": "/ws/signaling/{consultation_id}",
                "notifications_endpoint": "/ws/notifications",
                "binary_frames_supported": True,
            },
            "missing_config": missing_config,
            "timestamp_ms": current_timestamp_ms(),
        },
    )


async def _send_text_locked(
    websocket: WebSocket, send_lock: asyncio.Lock, text: str
) -> bool:
    async with send_lock:
        try:
            await websocket.send_text(text)
            return True
        except Exception:
            return False


async def _send_json_locked(
    websocket: WebSocket, send_lock: asyncio.Lock, payload: dict[str, Any]
) -> bool:
    return await _send_text_locked(
        websocket, send_lock, json.dumps(payload, separators=(",", ":"))
    )


@app.websocket("/ws/landmarks")
async def landmarks_websocket(websocket: WebSocket) -> None:
    """
    Accepts live binary JPEG frames (MLF1 header or raw JPEG) as well as legacy
    JSON base64 frames, decouples socket reads from serialized MediaPipe processing
    via a bounded latest-frame slot, and streams timestamped landmarks back.
    """
    await websocket.accept()

    extractor: MediaPipeHolisticSession | None = None
    try:
        extractor = await asyncio.to_thread(_session_pool.acquire)
    except Exception as init_exc:
        error_payload = LandmarkErrorResponse(
            server_timestamp_ms=current_timestamp_ms(),
            error=f"Landmark extractor initialization failed: {init_exc}",
        )
        await websocket.send_json(error_payload.model_dump())
        await websocket.close(code=1011)
        return

    send_lock = asyncio.Lock()
    slot = _LatestFrameSlot()
    # Dedicated single-worker executor guarantees strictly serialized MediaPipe calls
    # per stateful Holistic graph while keeping the FastAPI event loop non-blocking.
    inference_executor = ThreadPoolExecutor(
        max_workers=1, thread_name_prefix="mp-worker"
    )
    loop = asyncio.get_running_loop()
    server_seq_counter = 0

    await _send_json_locked(
        websocket,
        send_lock,
        {
            "type": "ready",
            "mediapipe_ready": True,
            "model_complexity": settings.model_complexity,
            "binary_frames_supported": True,
            "server_timestamp_ms": current_timestamp_ms(),
        },
    )

    async def inference_worker() -> None:
        while True:
            queued = await slot.get()
            if queued is None:
                break
            item, dropped_frames = queued
            queue_wait_ms = round(
                (time.perf_counter() - item.enqueued_perf) * 1000.0, 2
            )
            try:
                response_json = await loop.run_in_executor(
                    inference_executor,
                    lambda it=item, qw=queue_wait_ms, df=dropped_frames: extractor.process_encoded_frame_json(
                        it.raw_payload,
                        is_binary=it.is_binary,
                        frame_id=it.frame_id,
                        frame_seq=it.frame_seq,
                        client_timestamp_ms=it.client_timestamp_ms,
                        queue_wait_ms=qw,
                        dropped_frames=df,
                    ),
                )
                sent = await _send_text_locked(websocket, send_lock, response_json)
                if not sent:
                    break
            except ValueError as val_exc:
                await _send_json_locked(
                    websocket,
                    send_lock,
                    LandmarkErrorResponse(
                        frame_id=item.frame_id,
                        client_timestamp_ms=item.client_timestamp_ms,
                        server_timestamp_ms=current_timestamp_ms(),
                        error=str(val_exc),
                    ).model_dump(),
                )
            except Exception as proc_exc:
                await _send_json_locked(
                    websocket,
                    send_lock,
                    LandmarkErrorResponse(
                        frame_id=item.frame_id,
                        client_timestamp_ms=item.client_timestamp_ms,
                        server_timestamp_ms=current_timestamp_ms(),
                        error=f"MediaPipe processing error: {proc_exc}",
                    ).model_dump(),
                )

    worker_task = asyncio.create_task(inference_worker())

    try:
        while True:
            message = await websocket.receive()
            msg_type_ws = message.get("type")
            if msg_type_ws == "websocket.disconnect":
                break

            raw_bytes = message.get("bytes")
            if raw_bytes is not None:
                if len(raw_bytes) > settings.max_frame_bytes:
                    await _send_json_locked(
                        websocket,
                        send_lock,
                        LandmarkErrorResponse(
                            server_timestamp_ms=current_timestamp_ms(),
                            error=(
                                f"Frame exceeds maximum allowed size "
                                f"({settings.max_frame_bytes} bytes)."
                            ),
                        ).model_dump(),
                    )
                    continue

                try:
                    pkt_seq, pkt_frame_id, pkt_client_ts, jpeg_view = (
                        parse_binary_frame_packet(raw_bytes)
                    )
                except ValueError as bin_exc:
                    await _send_json_locked(
                        websocket,
                        send_lock,
                        LandmarkErrorResponse(
                            server_timestamp_ms=current_timestamp_ms(),
                            error=str(bin_exc),
                        ).model_dump(),
                    )
                    continue

                server_seq_counter += 1
                seq = pkt_seq if pkt_seq is not None else server_seq_counter
                frame_id = pkt_frame_id if pkt_frame_id is not None else f"f-{seq}"
                slot.put(
                    _QueuedFrame(
                        is_binary=True,
                        raw_payload=jpeg_view,
                        frame_id=frame_id,
                        frame_seq=seq,
                        client_timestamp_ms=pkt_client_ts,
                        enqueued_perf=time.perf_counter(),
                    )
                )
                continue

            raw_text = message.get("text")
            if raw_text is None:
                continue

            try:
                parsed: dict[str, Any] = json.loads(raw_text)
            except json.JSONDecodeError:
                await _send_json_locked(
                    websocket,
                    send_lock,
                    LandmarkErrorResponse(
                        server_timestamp_ms=current_timestamp_ms(),
                        error="Malformed JSON payload.",
                    ).model_dump(),
                )
                continue

            msg_type = parsed.get("type")
            frame_id = (
                str(parsed["frame_id"])
                if parsed.get("frame_id") is not None
                else None
            )
            client_ts = (
                int(parsed["client_timestamp_ms"])
                if isinstance(parsed.get("client_timestamp_ms"), (int, float))
                else None
            )

            if msg_type == "ping":
                await _send_json_locked(
                    websocket,
                    send_lock,
                    {
                        "type": "pong",
                        "client_timestamp_ms": client_ts,
                        "server_timestamp_ms": current_timestamp_ms(),
                    },
                )
                continue

            if msg_type != "frame":
                await _send_json_locked(
                    websocket,
                    send_lock,
                    LandmarkErrorResponse(
                        frame_id=frame_id,
                        client_timestamp_ms=client_ts,
                        server_timestamp_ms=current_timestamp_ms(),
                        error=f"Unsupported message type: {msg_type}",
                    ).model_dump(),
                )
                continue

            image_data = parsed.get("image")
            if not isinstance(image_data, str):
                await _send_json_locked(
                    websocket,
                    send_lock,
                    LandmarkErrorResponse(
                        frame_id=frame_id,
                        client_timestamp_ms=client_ts,
                        server_timestamp_ms=current_timestamp_ms(),
                        error="Missing base64 image string in frame message.",
                    ).model_dump(),
                )
                continue

            server_seq_counter += 1
            slot.put(
                _QueuedFrame(
                    is_binary=False,
                    raw_payload=image_data,
                    frame_id=frame_id,
                    frame_seq=server_seq_counter,
                    client_timestamp_ms=client_ts,
                    enqueued_perf=time.perf_counter(),
                )
            )
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        slot.close()
        with suppress(Exception):
            await worker_task
        inference_executor.shutdown(wait=True)
        if extractor is not None:
            extractor.close()
