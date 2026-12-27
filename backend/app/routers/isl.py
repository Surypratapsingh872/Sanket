from __future__ import annotations

import asyncio
import json
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect

from ..auth import AuthenticatedUser, get_current_user, verify_ws_user
from ..config import settings
from ..db import SessionLocal
from ..isl_adapter import KEYPOINT_COORDS, NUM_KEYPOINTS, frame_landmarks_to_94x4
from ..isl_service import _extract_gloss_and_safety, islim_service
from ..isign_service import isign_service
from ..landmark_extractor import (
    MediaPipeHolisticSession,
    decode_jpeg_bytes,
    parse_binary_frame_packet,
)
from ..models import ConsultationSession
from ..schemas_api import IslPredictRequest
from .consultations import signaling_rooms
from ..services.speech_translation import translate_text_sync

router = APIRouter(tags=["isl-recognition"])


@router.get("/api/isl/status")
def get_isl_status(
    preload: bool = False,
    _user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    if preload and not islim_service.status_summary()["loaded"]:
        islim_service.ensure_loaded()
    return islim_service.status_summary()


@router.post("/api/isl/predict-landmarks")
async def predict_isl_from_landmarks(
    payload: IslPredictRequest,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    if payload.consultation_id:
        with SessionLocal() as db:
            sess = db.get(ConsultationSession, payload.consultation_id)
            if sess is None or user.user_id not in (sess.patient_id, sess.doctor_id):
                raise HTTPException(status_code=403, detail="Unauthorized for consultation.")

    if payload.keypoints_94x4 is not None:
        seq = np.asarray(payload.keypoints_94x4, dtype=np.float32)
        raw_frames = None
    elif payload.frames is not None:
        raw_frames = [f.model_dump() for f in payload.frames]
        converted = [frame_landmarks_to_94x4(f)[0] for f in raw_frames]
        seq = (
            np.stack(converted, axis=0)
            if converted
            else np.zeros((0, NUM_KEYPOINTS, KEYPOINT_COORDS), dtype=np.float32)
        )
    else:
        raise HTTPException(status_code=400, detail="Provide either frames or keypoints_94x4.")

    provider = (payload.model_provider or settings.isl_model_provider or "islim").strip().lower()
    if provider == "isign" and raw_frames is not None:
        out = await asyncio.to_thread(isign_service.predict_from_frames, raw_frames)
        cleaned_txt = out.get("text") or ""
        gt, ca = _extract_gloss_and_safety(cleaned_txt) if cleaned_txt else ([], {"requires_confirmation": True})
        out["gloss_tokens"] = gt
        out["gloss_source"] = "isign_t5_decoded_tokens"
        out["clinical_analysis"] = ca
        if out.get("status") == "predicted" and out.get("text") and payload.target_language.lower() != "en":
            out["translation"] = await asyncio.to_thread(
                translate_text_sync,
                out["text"],
                source_language="en",
                target_language=payload.target_language.lower(),
            )
        return out

    result = await asyncio.to_thread(islim_service.predict_sequence, seq)
    if provider == "dual" and raw_frames is not None:
        alt = await asyncio.to_thread(isign_service.predict_from_frames, raw_frames)
        result.model_provider = "dual"
        result.alternate_predictions = [alt]
    out = result.to_dict()

    if result.status == "predicted" and result.text and payload.target_language.lower() != "en":
        tr = await asyncio.to_thread(
            translate_text_sync,
            result.text,
            source_language="en",
            target_language=payload.target_language.lower(),
        )
        out["translation"] = tr
    return out


async def _run_isl_ws_loop(
    websocket: WebSocket,
    *,
    consultation_id: str | None,
    session_key: str,
    user_id: str,
    allow_room_preview: bool,
) -> None:
    await websocket.accept()
    islim_service.clear_session(session_key)
    active_provider = (websocket.query_params.get("model_provider") or settings.isl_model_provider or "islim").strip().lower()
    if active_provider not in ("islim", "isign", "dual"):
        active_provider = "islim"

    if active_provider == "isign":
        loaded = await asyncio.to_thread(isign_service.ensure_loaded)
    elif active_provider == "dual":
        l1 = await asyncio.to_thread(islim_service.ensure_loaded)
        l2 = await asyncio.to_thread(isign_service.ensure_loaded)
        loaded = l1 or l2
    else:
        loaded = await asyncio.to_thread(islim_service.ensure_loaded)

    await websocket.send_text(
        json.dumps(
            {
                "type": "isl.ready",
                "consultation_id": consultation_id or "preflight",
                "active_provider": active_provider,
                "model_status": islim_service.status_summary(),
                "loaded": loaded,
            }
        )
    )

    mp_session: MediaPipeHolisticSession | None = None
    mp_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="isl-mp")

    async def _run_and_emit(emit_live_preview: bool = False, boundary_override: str | None = None) -> None:
        pred = await asyncio.to_thread(
            islim_service.predict_session,
            session_key,
            boundary_override=boundary_override,
            model_provider=active_provider,
        )
        payload = {"type": "isl.prediction", **pred.to_dict(), "timestamp_ms": int(time.time() * 1000)}
        await websocket.send_text(json.dumps(payload))
        if (
            allow_room_preview
            and consultation_id
            and emit_live_preview
            and pred.status in ("predicted", "low_confidence")
            and pred.text
            and not pred.is_duplicate
        ):
            await signaling_rooms.broadcast_room(
                consultation_id,
                {
                    "type": "caption.update",
                    "source": "isl_unconfirmed_preview",
                    "status": pred.status,
                    "text": pred.text,
                    "gloss_tokens": pred.gloss_tokens or [],
                    "clinical_analysis": pred.clinical_analysis or {},
                    "confidence_score": pred.confidence_score,
                    "is_confirmed": False,
                    "uncertainty_note": pred.uncertainty_note,
                    "timestamp_ms": payload["timestamp_ms"],
                },
                exclude_user_id=user_id,
            )

    try:
        while True:
            msg = await websocket.receive()
            if msg["type"] == "websocket.disconnect":
                break

            if msg.get("bytes") is not None:
                raw_bytes = msg["bytes"]
                if len(raw_bytes) > settings.max_frame_bytes:
                    continue
                try:
                    _seq, _fid, _cts, jpeg_view = parse_binary_frame_packet(raw_bytes)
                except ValueError:
                    continue
                if mp_session is None:
                    mp_session = await asyncio.to_thread(MediaPipeHolisticSession)

                def _extract_raw_94(jpeg_bytes: bytes) -> dict[str, Any]:
                    bgr = decode_jpeg_bytes(jpeg_bytes)
                    payload_obj, _diag, _w, _h, _ms = mp_session.process_bgr_frame(bgr)  # type: ignore[union-attr]
                    return payload_obj.model_dump()

                try:
                    lm_dict = await asyncio.get_running_loop().run_in_executor(
                        mp_executor, _extract_raw_94, bytes(jpeg_view)
                    )
                    buf_len, hand_cnt, should_infer = islim_service.push_frame(session_key, lm_dict)
                except Exception as exc:
                    await websocket.send_text(
                        json.dumps(
                            {
                                "type": "isl.prediction",
                                "status": "inference_failed",
                                "text": None,
                                "confidence_score": None,
                                "avg_logprob": None,
                                "frames_used": 0,
                                "hand_frames_count": 0,
                                "inference_ms": 0.0,
                                "is_duplicate": False,
                                "error": f"Failed to extract 94-landmark sequence frame: {exc}",
                                "timestamp_ms": int(time.time() * 1000),
                            }
                        )
                    )
                    continue
                await websocket.send_text(
                    json.dumps(
                        {
                            "type": "isl.buffer",
                            "frames_buffered": buf_len,
                            "hand_frames_count": hand_cnt,
                            "window_target": settings.isl_window_frames,
                        }
                    )
                )
                if should_infer:
                    await _run_and_emit(emit_live_preview=True)
                continue

            if msg.get("text") is not None:
                try:
                    data = json.loads(msg["text"])
                except json.JSONDecodeError:
                    continue
                msg_type = data.get("type")
                if msg_type == "landmarks":
                    lm_payload = data.get("landmarks") or {}
                    emit_preview = bool(data.get("emit_live_preview", allow_room_preview))
                    try:
                        buf_len, hand_cnt, should_infer = islim_service.push_frame(session_key, lm_payload)
                    except Exception as exc:
                        await websocket.send_text(
                            json.dumps(
                                {
                                    "type": "isl.prediction",
                                    "status": "inference_failed",
                                    "text": None,
                                    "confidence_score": None,
                                    "avg_logprob": None,
                                    "frames_used": 0,
                                    "hand_frames_count": 0,
                                    "inference_ms": 0.0,
                                    "is_duplicate": False,
                                    "error": f"Failed to buffer landmark frame: {exc}",
                                    "timestamp_ms": int(time.time() * 1000),
                                }
                            )
                        )
                        continue
                    await websocket.send_text(
                        json.dumps(
                            {
                                "type": "isl.buffer",
                                "frames_buffered": buf_len,
                                "hand_frames_count": hand_cnt,
                                "window_target": settings.isl_window_frames,
                            }
                        )
                    )
                    if should_infer:
                        await _run_and_emit(emit_live_preview=emit_preview)
                elif msg_type == "flush":
                    await _run_and_emit(
                        emit_live_preview=bool(data.get("emit_live_preview", allow_room_preview)),
                        boundary_override="manual_flush",
                    )
                elif msg_type == "set_model_provider":
                    req_p = str(data.get("model_provider") or "").strip().lower()
                    if req_p in ("islim", "isign", "dual"):
                        active_provider = req_p
                        if req_p in ("isign", "dual"):
                            await asyncio.to_thread(isign_service.ensure_loaded)
                        if req_p in ("islim", "dual"):
                            await asyncio.to_thread(islim_service.ensure_loaded)
                        await websocket.send_text(
                            json.dumps(
                                {
                                    "type": "isl.ready",
                                    "consultation_id": consultation_id or "preflight",
                                    "active_provider": active_provider,
                                    "model_status": islim_service.status_summary(),
                                    "loaded": True,
                                }
                            )
                        )
                elif msg_type == "clear":
                    islim_service.clear_session(session_key)
                    await websocket.send_text(json.dumps({"type": "isl.cleared"}))
    except WebSocketDisconnect:
        pass
    finally:
        islim_service.clear_session(session_key)
        if mp_session is not None:
            await asyncio.to_thread(mp_session.close)
        mp_executor.shutdown(wait=False)


@router.websocket("/ws/isl/preflight")
async def isl_preflight_websocket(websocket: WebSocket) -> None:
    """
    Authenticated patient pre-flight ISL recognition stream running outside
    a consultation session so the Patient Portal Camera Pre-Flight tab executes
    genuine temporal ISLiM inference over live webcam landmarks.
    """
    with SessionLocal() as db:
        try:
            user = verify_ws_user(websocket, db)
        except HTTPException:
            await websocket.close(code=1008)
            return

    await _run_isl_ws_loop(
        websocket,
        consultation_id=None,
        session_key=f"preflight:{user.user_id}",
        user_id=user.user_id,
        allow_room_preview=False,
    )


@router.websocket("/ws/isl/{consultation_id}")
async def isl_recognition_websocket(websocket: WebSocket, consultation_id: str) -> None:
    """
    Authenticated real-time ISL recognition channel for a consultation.
    """
    with SessionLocal() as db:
        try:
            user = verify_ws_user(websocket, db)
        except HTTPException:
            await websocket.close(code=1008)
            return
        sess = db.get(ConsultationSession, consultation_id)
        if sess is None or user.user_id not in (sess.patient_id, sess.doctor_id):
            await websocket.close(code=1008)
            return
        if user.user_id != sess.patient_id:
            await websocket.close(code=1008)
            return

    await _run_isl_ws_loop(
        websocket,
        consultation_id=consultation_id,
        session_key=f"{consultation_id}:{user.user_id}",
        user_id=user.user_id,
        allow_room_preview=True,
    )
