import asyncio
import json
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import cv2
import httpx
import numpy as np
import pytest
import websockets
from fastapi.testclient import TestClient

from app.landmark_extractor import (
    BINARY_FRAME_MAGIC,
    BINARY_HEADER_STRUCT,
    MediaPipeHolisticSession,
    decode_jpeg_bytes,
    parse_binary_frame_packet,
)
from app.main import _LatestFrameSlot, _QueuedFrame, app
from app.schemas import HealthResponse, LandmarkErrorResponse, LandmarkFrameResponse

FIXTURES_DIR = Path(__file__).resolve().parent.parent / "benchmarks" / "fixtures"
TWO_HANDS_FIXTURE = FIXTURES_DIR / "two_hands_640x480.jpg"
ONE_HAND_FIXTURE = FIXTURES_DIR / "one_hand_640x480.jpg"


def _encode_jpeg_bytes(width: int = 480, height: int = 360) -> bytes:
    frame = np.zeros((height, width, 3), dtype=np.uint8)
    ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
    assert ok is True
    return buf.tobytes()


def _pack_mlf1(seq: int, client_ts_ms: int, jpeg_bytes: bytes) -> bytes:
    return BINARY_HEADER_STRUCT.pack(BINARY_FRAME_MAGIC, seq, float(client_ts_ms)) + jpeg_bytes


def test_parse_binary_frame_packet_and_decode_jpeg_bytes() -> None:
    jpeg_bytes = _encode_jpeg_bytes(480, 360)

    # Framed MLF1 packet
    pkt = _pack_mlf1(42, 1700000001234, jpeg_bytes)
    seq, frame_id, client_ts, view = parse_binary_frame_packet(pkt)
    assert seq == 42
    assert frame_id == "f-42"
    assert client_ts == 1700000001234
    bgr = decode_jpeg_bytes(view)
    assert bgr.shape == (360, 480, 3)

    # Raw JPEG bytes without MLF1 header
    seq2, frame_id2, client_ts2, view2 = parse_binary_frame_packet(jpeg_bytes)
    assert seq2 is None
    assert frame_id2 is None
    assert client_ts2 is None
    bgr2 = decode_jpeg_bytes(view2)
    assert bgr2.shape == (360, 480, 3)

    # Reject invalid/truncated inputs
    with pytest.raises(ValueError, match="Truncated MLF1"):
        parse_binary_frame_packet(b"MLF1\x01\x00\x00\x00")
    with pytest.raises(ValueError, match="Unsupported binary frame format"):
        parse_binary_frame_packet(b"NOT_JPEG_OR_MLF1")
    with pytest.raises(ValueError, match="empty"):
        decode_jpeg_bytes(b"")


def test_health_reports_optimization_capabilities() -> None:
    with TestClient(app) as client:
        resp = client.get("/health")
        assert resp.status_code == 200
        parsed = HealthResponse.model_validate(resp.json())
        assert parsed.mediapipe_ready is True
        assert parsed.binary_frames_supported is True
        assert parsed.model_complexity in (0, 1)


def test_binary_mlf1_and_raw_jpeg_websocket_streaming() -> None:
    jpeg_blank = _encode_jpeg_bytes(480, 360)

    with TestClient(app) as client:
        with client.websocket_connect("/ws/landmarks") as ws:
            ready = ws.receive_json()
            assert ready["type"] == "ready"
            assert ready["binary_frames_supported"] is True

            # 1. MLF1 binary frame
            ws.send_bytes(_pack_mlf1(7, 1700000007777, jpeg_blank))
            msg1 = LandmarkFrameResponse.model_validate(ws.receive_json())
            assert msg1.frame_id == "f-7"
            assert msg1.frame_seq == 7
            assert msg1.client_timestamp_ms == 1700000007777
            assert msg1.image_width == 480
            assert msg1.image_height == 360
            assert msg1.decode_ms is not None and msg1.decode_ms >= 0.0
            assert msg1.inference_ms is not None and msg1.inference_ms >= 0.0
            assert msg1.queue_wait_ms is not None and msg1.queue_wait_ms >= 0.0
            assert msg1.processing_status == "no_landmarks_detected"

            # 2. Malformed binary frame returns structured error and keeps session alive
            ws.send_bytes(b"BAD_PACKET")
            err = LandmarkErrorResponse.model_validate(ws.receive_json())
            assert "Unsupported binary frame format" in err.error

            # 3. Raw JPEG binary frame without MLF1 header recovers cleanly
            ws.send_bytes(jpeg_blank)
            msg2 = LandmarkFrameResponse.model_validate(ws.receive_json())
            assert msg2.frame_seq is not None and msg2.frame_seq >= 1
            assert msg2.image_width == 480
            assert msg2.image_height == 360


def test_one_hand_and_two_hand_visibility_with_smart_fallback() -> None:
    if not TWO_HANDS_FIXTURE.is_file() or not ONE_HAND_FIXTURE.is_file():
        pytest.skip("Benchmark image fixtures missing.")

    two_bgr = cv2.resize(cv2.imread(str(TWO_HANDS_FIXTURE)), (480, 360))
    one_bgr = cv2.resize(cv2.imread(str(ONE_HAND_FIXTURE)), (480, 360))
    ok2, buf2 = cv2.imencode(".jpg", two_bgr, [cv2.IMWRITE_JPEG_QUALITY, 80])
    ok1, buf1 = cv2.imencode(".jpg", one_bgr, [cv2.IMWRITE_JPEG_QUALITY, 80])
    assert ok2 and ok1

    session = MediaPipeHolisticSession(
        model_complexity=0,
        enable_hands_fallback=True,
        smart_hands_fallback=True,
        hands_fallback_model_complexity=0,
    )
    try:
        # Two hands visible: 33 pose, 468 face, 21 left, 21 right, no fallback needed
        res_two = LandmarkFrameResponse.model_validate_json(
            session.process_encoded_frame_json(
                buf2.tobytes(), is_binary=True, frame_id="f-1", frame_seq=1, client_timestamp_ms=1000
            )
        )
        assert res_two.processing_status == "landmarks_detected"
        assert res_two.landmarks.counts.pose == 33
        assert res_two.landmarks.counts.face == 468
        assert res_two.landmarks.counts.left_hand == 21
        assert res_two.landmarks.counts.right_hand == 21
        assert res_two.diagnostics is not None
        assert res_two.diagnostics.hands_fallback_used is False

        # One hand visible with other wrist out-of-frame: smart fallback avoids wasted pass
        res_one = LandmarkFrameResponse.model_validate_json(
            session.process_encoded_frame_json(
                buf1.tobytes(), is_binary=True, frame_id="f-2", frame_seq=2, client_timestamp_ms=1040
            )
        )
        assert res_one.processing_status == "landmarks_detected"
        assert res_one.landmarks.counts.pose == 33
        assert res_one.landmarks.counts.face == 468
        assert res_one.landmarks.counts.right_hand == 21
        assert res_one.landmarks.counts.left_hand == 0
        assert res_one.diagnostics is not None
        assert res_one.diagnostics.left_hand.wrist_in_frame is False
        assert res_one.diagnostics.hands_fallback_used is False
    finally:
        session.close()


def test_smart_fallback_runs_when_missing_wrist_is_in_frame(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session = MediaPipeHolisticSession(
        model_complexity=0,
        enable_hands_fallback=True,
        smart_hands_fallback=True,
    )
    try:
        assert session._hands is not None
        pose = SimpleNamespace(
            landmark=[
                SimpleNamespace(x=0.5, y=0.5, z=0.0, visibility=0.95) for _ in range(33)
            ]
        )
        pose.landmark[16] = SimpleNamespace(x=0.25, y=0.65, z=-0.05, visibility=0.93)
        only_right = SimpleNamespace(
            landmark=[
                SimpleNamespace(x=0.25 + i * 0.001, y=0.65 + i * 0.001, z=-0.02, visibility=1.0)
                for i in range(21)
            ]
        )
        monkeypatch.setattr(
            session._holistic,
            "process",
            lambda _rgb: SimpleNamespace(
                pose_landmarks=pose,
                face_landmarks=None,
                left_hand_landmarks=None,
                right_hand_landmarks=None,
            ),
        )
        monkeypatch.setattr(
            session._hands,
            "process",
            lambda _rgb: SimpleNamespace(
                multi_hand_landmarks=[only_right],
                multi_handedness=[
                    SimpleNamespace(classification=[SimpleNamespace(label="Left", score=0.96)])
                ],
            ),
        )

        payload, diag, _w, _h, _ms = session.process_bgr_frame(
            np.zeros((360, 480, 3), dtype=np.uint8)
        )
        assert diag.hands_fallback_used is True
        assert payload.counts.right_hand == 21
        assert payload.counts.left_hand == 0
    finally:
        session.close()


def test_disconnect_and_reconnect_recovery() -> None:
    jpeg_blank = _encode_jpeg_bytes(480, 360)

    with TestClient(app) as client:
        with client.websocket_connect("/ws/landmarks") as ws1:
            ready1 = ws1.receive_json()
            assert ready1["type"] == "ready"
            ws1.send_bytes(_pack_mlf1(1, 1700000000100, jpeg_blank))
            resp1 = LandmarkFrameResponse.model_validate(ws1.receive_json())
            assert resp1.frame_seq == 1

        # Reconnect immediately after disconnect
        with client.websocket_connect("/ws/landmarks") as ws2:
            ready2 = ws2.receive_json()
            assert ready2["type"] == "ready"
            ws2.send_bytes(_pack_mlf1(1, 1700000000200, jpeg_blank))
            resp2 = LandmarkFrameResponse.model_validate(ws2.receive_json())
            assert resp2.frame_seq == 1
            assert resp2.client_timestamp_ms == 1700000000200


@pytest.mark.anyio
async def test_latest_frame_slot_drops_stale_frames() -> None:
    slot = _LatestFrameSlot()
    for seq in range(1, 11):
        slot.put(
            _QueuedFrame(
                is_binary=True,
                raw_payload=b"x",
                frame_id=f"f-{seq}",
                frame_seq=seq,
                client_timestamp_ms=1000 + seq,
                enqueued_perf=time.perf_counter(),
            )
        )
    got = await slot.get()
    assert got is not None
    item, dropped = got
    assert item.frame_seq == 10
    assert dropped == 9
    slot.close()
    assert await slot.get() is None


def test_event_loop_non_blocking_ping_during_slow_inference(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    jpeg_blank = _encode_jpeg_bytes(480, 360)
    gate = threading.Event()
    orig_fn = MediaPipeHolisticSession.process_encoded_frame_json

    def slow_process(self, raw_payload, **kwargs):
        gate.wait(timeout=2.0)
        return orig_fn(self, raw_payload, **kwargs)

    monkeypatch.setattr(MediaPipeHolisticSession, "process_encoded_frame_json", slow_process)

    with TestClient(app) as client:
        with client.websocket_connect("/ws/landmarks") as ws:
            ready = ws.receive_json()
            assert ready["type"] == "ready"

            # Start slow inference on worker thread
            ws.send_bytes(_pack_mlf1(1, 1700000000001, jpeg_blank))
            time.sleep(0.02)

            # Event loop must answer ping immediately while worker is blocked in inference
            ws.send_json({"type": "ping", "client_timestamp_ms": 987654})
            pong = ws.receive_json()
            assert pong["type"] == "pong"
            assert pong["client_timestamp_ms"] == 987654

            # Release worker and receive the completed landmark frame
            gate.set()
            frame = LandmarkFrameResponse.model_validate(ws.receive_json())
            assert frame.frame_seq == 1


def test_live_websocket_burst_prevents_stale_frame_backlog() -> None:
    """
    Sends a rapid 20-frame burst at 100 FPS into a real Uvicorn WebSocket server
    running real MediaPipe Holistic and verifies stale frames are dropped instead
    of queued, with monotonic timestamps and the final frame delivered cleanly.
    """
    if not TWO_HANDS_FIXTURE.is_file():
        pytest.skip("Benchmark fixture missing.")

    img = cv2.resize(cv2.imread(str(TWO_HANDS_FIXTURE)), (480, 360))
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 80])
    assert ok
    jpeg_bytes = buf.tobytes()

    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]

    backend_root = Path(__file__).resolve().parent.parent
    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "app.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--log-level",
            "warning",
        ],
        cwd=str(backend_root),
    )

    try:
        ready = False
        for _ in range(60):
            try:
                if httpx.get(f"http://127.0.0.1:{port}/health", timeout=1.0).status_code == 200:
                    ready = True
                    break
            except Exception:
                time.sleep(0.15)
        assert ready is True

        async def run_burst() -> tuple[list[int], list[int], int]:
            seqs: list[int] = []
            client_ts_list: list[int] = []
            max_dropped = 0
            async with websockets.connect(f"ws://127.0.0.1:{port}/ws/landmarks", max_size=5_000_000) as ws:
                await ws.recv()  # ready

                # Warmup 1 frame
                await ws.send(_pack_mlf1(1, 1700000000000, jpeg_bytes))
                await ws.recv()

                total_burst = 20

                async def sender() -> None:
                    for i in range(10, 10 + total_burst):
                        await ws.send(_pack_mlf1(i, 1700000000000 + i * 10, jpeg_bytes))
                        await asyncio.sleep(0.01)  # 100 FPS burst >> CPU inference rate

                async def receiver() -> None:
                    nonlocal max_dropped
                    target_last = 10 + total_burst - 1
                    while True:
                        raw = await asyncio.wait_for(ws.recv(), timeout=5.0)
                        parsed = json.loads(raw)
                        seq = int(parsed["frame_seq"])
                        seqs.append(seq)
                        client_ts_list.append(int(parsed["client_timestamp_ms"]))
                        max_dropped = max(max_dropped, int(parsed.get("dropped_frames") or 0))
                        if seq == target_last:
                            break

                await asyncio.gather(sender(), receiver())
            return seqs, client_ts_list, max_dropped

        seqs, client_ts_list, max_dropped = asyncio.run(run_burst())
        assert seqs[-1] == 29  # Latest frame delivered
        assert seqs == sorted(seqs) and len(seqs) == len(set(seqs))  # Monotonic strictly ordered
        assert client_ts_list == sorted(client_ts_list)
        assert max_dropped > 0  # Intermediate stale frames dropped rather than queued
        assert len(seqs) < 20
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
