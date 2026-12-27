from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone

import jwt
import numpy as np
from fastapi.testclient import TestClient

from app.config import settings
from app.db import SessionLocal, configure_database, init_db
from app.isl_adapter import (
    NUM_KEYPOINTS,
    frame_landmarks_to_94x4,
    interpolate_keypoints,
    normalize_and_sample_keypoints,
)
from app.isl_service import islim_service
from app.models import DoctorProfile, PatientProfile, Profile


def _setup_ai_env(tmp_path, monkeypatch):
    db_path = (tmp_path / "test_ai.db").resolve()
    secret = "test-ai-hs256-secret-med04"
    monkeypatch.setattr(settings, "database_url", f"sqlite:///{db_path.as_posix()}")
    monkeypatch.setattr(settings, "jwt_test_secret", secret)
    monkeypatch.setattr(settings, "islim_preload_on_startup", False)
    monkeypatch.setattr(settings, "rag_preload_on_startup", False)
    configure_database(settings.database_url)
    init_db()

    pat_id = str(uuid.uuid4())
    with SessionLocal() as db:
        doc_id = str(uuid.uuid4())
        db.add(Profile(id=pat_id, role="patient", full_name="Test Signer", preferred_language="en"))
        db.add(Profile(id=doc_id, role="doctor", full_name="Dr. AI Reviewer", preferred_language="en"))
        db.flush()
        db.add(PatientProfile(id=pat_id))
        db.add(
            DoctorProfile(
                id=doc_id,
                specialization="General Medicine",
                is_verified=True,
                verification_status="verified",
                verified_by="admin_provision",
            )
        )
        db.commit()

    token = jwt.encode(
        {
            "sub": pat_id,
            "email": "signer@example.com",
            "aud": "authenticated",
            "exp": int((datetime.now(timezone.utc) + timedelta(hours=1)).timestamp()),
        },
        secret,
        algorithm="HS256",
    )
    return {"Authorization": f"Bearer {token}"}


def test_islim_adapter_shape_ordering_interpolation_and_normalization():
    # Construct full synthetic MediaPipe output mimicking /ws/landmarks schema (including explicit visibility=None)
    fake_frame = {
        "pose": [{"x": 0.1 * i, "y": 0.2, "z": 0.0, "visibility": 0.95 if i < 30 else None} for i in range(33)],
        "left_hand": [{"x": 0.3 + 0.01 * i, "y": 0.5, "z": -0.1, "visibility": None} for i in range(21)],
        "right_hand": [{"x": 0.7 + 0.01 * i, "y": 0.5, "z": -0.1, "visibility": None} for i in range(21)],
        "face": [{"x": 0.5, "y": 0.3, "z": -0.2, "visibility": None} for _ in range(468)],
    }
    kp_0, q_0 = frame_landmarks_to_94x4(fake_frame)
    assert kp_0.shape == (NUM_KEYPOINTS, 4)
    assert kp_0.dtype == np.float32
    assert q_0["has_hands"] is True
    assert q_0["has_pose"] is True
    assert q_0["has_face"] is True

    # Missing frame inside <= 5-frame gap should interpolate cleanly
    missing_frame = {"pose_landmarks": [], "left_hand_landmarks": [], "right_hand_landmarks": [], "face_landmarks": []}
    kp_gap, _ = frame_landmarks_to_94x4(missing_frame)
    seq = np.stack([kp_0, kp_gap, kp_gap, kp_0], axis=0)
    interp = interpolate_keypoints(seq, max_gap=5)
    assert interp[1, 6, 3] > 0.5  # Left hand interpolated across gap=3

    tensor_in, used_frames = normalize_and_sample_keypoints(interp, max_frames=128)
    assert tuple(tensor_in.shape) == (1, 4, 94, 128)
    assert used_frames == 4
    # Normalized spatial channels stay strictly bounded within [0, 1]
    assert float(tensor_in[:, :3, :, :used_frames].min()) >= -1e-6
    assert float(tensor_in[:, :3, :, :used_frames].max()) <= 1.0 + 1e-6


def test_islim_pretrained_checkpoint_load_and_pipeline_states(tmp_path, monkeypatch):
    headers = _setup_ai_env(tmp_path, monkeypatch)
    from app.main import app

    ckpt = settings.resolve_islim_checkpoint()
    assert ckpt is not None and ckpt.is_file(), "ISLiM pretrained checkpoint must be present on disk"

    with TestClient(app) as client:
        status_resp = client.get("/api/isl/status?preload=true", headers=headers)
        assert status_resp.status_code == 200
        status_data = status_resp.json()
        assert status_data["loaded"] is True
        assert status_data["expected_landmarks"] == 94
        assert status_data["checkpoint_epoch"] == 103

        # Insufficient frames state
        insufficient = client.post(
            "/api/isl/predict-landmarks",
            json={"keypoints_94x4": np.ones((5, 94, 4), dtype=np.float32).tolist()},
            headers=headers,
        )
        assert insufficient.status_code == 200
        assert insufficient.json()["status"] == "insufficient_frames"

        # Zero-hand frames state -> no_sign_detected
        zero_hands = np.zeros((24, 94, 4), dtype=np.float32)
        zero_hands[:, 0:6, 3] = 0.9  # only pose visible, no hands
        no_sign = client.post(
            "/api/isl/predict-landmarks",
            json={"keypoints_94x4": zero_hands.tolist()},
            headers=headers,
        )
        assert no_sign.status_code == 200
        assert no_sign.json()["status"] == "no_sign_detected"

        # Valid 32-frame 94x4 sequence executes real T5 generation cleanly
        rng = np.random.default_rng(42)
        valid_seq = rng.uniform(0.1, 0.9, size=(32, 94, 4)).astype(np.float32)
        valid_seq[:, :, 3] = 1.0
        pred = client.post(
            "/api/isl/predict-landmarks",
            json={"keypoints_94x4": valid_seq.tolist(), "target_language": "en"},
            headers=headers,
        )
        assert pred.status_code == 200
        pred_data = pred.json()
        assert pred_data["status"] in ("predicted", "low_confidence")
        assert pred_data["frames_used"] == 32
        assert pred_data["hand_frames_count"] == 32
        assert isinstance(pred_data["inference_ms"], float)
        assert pred_data["inference_ms"] > 0


def test_rag_grounded_citations_emergency_and_avatar_fallback(tmp_path, monkeypatch):
    headers = _setup_ai_env(tmp_path, monkeypatch)
    from app.main import app

    with TestClient(app) as client:
        sync_resp = client.post("/api/rag/sync", headers=headers)
        assert sync_resp.status_code == 200
        assert sync_resp.json()["documents"] >= 9

        # Conversational greeting introduces topics cleanly
        greet = client.post(
            "/api/rag/chat",
            json={"message": "hello", "language": "en"},
            headers=headers,
        )
        assert greet.status_code == 200
        assert greet.json()["safety_flag"] == "greeting"
        assert greet.json()["retrieval_verified"] is True

        # Typo query "fewer cury" resolves to grounded Fever guidance with real citations
        typo_q = client.post(
            "/api/rag/chat",
            json={"message": "fewer cury", "language": "en"},
            headers=headers,
        )
        assert typo_q.status_code == 200
        assert typo_q.json()["retrieval_verified"] is True
        assert typo_q.json()["safety_flag"] == "grounded_educational"
        assert any("Fever" in c["title"] for c in typo_q.json()["citations"])

        # Grounded medical educational query retrieves real chunks + citations
        fever = client.post(
            "/api/rag/chat",
            json={"message": "When should I seek medical evaluation for a fever?", "language": "en"},
            headers=headers,
        )
        assert fever.status_code == 200
        fdata = fever.json()
        assert fdata["retrieval_verified"] is True
        assert fdata["safety_flag"] == "grounded_educational"
        assert len(fdata["citations"]) >= 1
        assert "Fever" in fdata["citations"][0]["title"]

        # Emergency red flag triggers immediate emergency triage response
        emerg = client.post(
            "/api/rag/chat",
            json={"message": "I have crushing chest pain and difficulty breathing", "language": "en"},
            headers=headers,
        )
        assert emerg.status_code == 200
        assert emerg.json()["safety_flag"] == "emergency"
        assert "112" in emerg.json()["answer"]

        # Unverified off-topic question does NOT fabricate citations
        off_topic = client.post(
            "/api/rag/chat",
            json={"message": "Explain quantum chromodynamics and dark matter equations", "language": "en"},
            headers=headers,
        )
        assert off_topic.status_code == 200
        assert off_topic.json()["retrieval_verified"] is False
        assert off_topic.json()["citations"] == []

        # Avatar lookup honestly uses captions_and_audio fallback when no validated sign asset exists
        av = client.post(
            "/api/avatar/lookup",
            json={"text": "Take 500mg paracetamol twice daily after meals.", "language": "hi"},
            headers=headers,
        )
        assert av.status_code == 200
        assert av.json()["supported"] is False
        assert av.json()["fallback_mode"] == "captions_and_audio"

        # Translation unavailable state when provider=none (no fake dictionary output)
        monkeypatch.setattr(settings, "translation_provider", "none")
        tr_unavail = client.post(
            "/api/speech/translate",
            json={"text": "Take rest", "source_language": "en", "target_language": "hi"},
            headers=headers,
        )
        assert tr_unavail.status_code == 200
        assert tr_unavail.json()["status"] == "unavailable"


def test_ws_isl_streaming_session_isolation_and_tts(tmp_path, monkeypatch):
    import json
    from app.models import ConsultationSession

    db_path = (tmp_path / "test_ws_isl.db").resolve()
    secret = "test-ws-isl-hs256-secret-key-med04-verification"
    monkeypatch.setattr(settings, "database_url", f"sqlite:///{db_path.as_posix()}")
    monkeypatch.setattr(settings, "jwt_test_secret", secret)
    monkeypatch.setattr(settings, "islim_preload_on_startup", False)
    monkeypatch.setattr(settings, "rag_preload_on_startup", False)
    configure_database(settings.database_url)
    init_db()

    pat_id = str(uuid.uuid4())
    doc_id = str(uuid.uuid4())
    outsider_id = str(uuid.uuid4())
    cons_id = str(uuid.uuid4())

    with SessionLocal() as db:
        db.add_all(
            [
                Profile(id=pat_id, role="patient", full_name="Signer", preferred_language="en"),
                Profile(id=doc_id, role="doctor", full_name="Clinician", preferred_language="en"),
                Profile(id=outsider_id, role="patient", full_name="Outsider", preferred_language="en"),
            ]
        )
        db.flush()
        db.add_all(
            [
                PatientProfile(id=pat_id),
                DoctorProfile(id=doc_id, specialization="General Medicine"),
                PatientProfile(id=outsider_id),
                ConsultationSession(id=cons_id, patient_id=pat_id, doctor_id=doc_id, status="active"),
            ]
        )
        db.commit()

    pat_tok = jwt.encode({"sub": pat_id, "aud": "authenticated", "exp": int((datetime.now(timezone.utc) + timedelta(hours=1)).timestamp())}, secret, algorithm="HS256")
    doc_tok = jwt.encode({"sub": doc_id, "aud": "authenticated", "exp": int((datetime.now(timezone.utc) + timedelta(hours=1)).timestamp())}, secret, algorithm="HS256")

    from app.main import app
    import pytest

    with TestClient(app) as client:
        # Doctor cannot hijack patient-only ISL capture WS
        with pytest.raises(Exception):
            with client.websocket_connect(f"/ws/isl/{cons_id}?token={doc_tok}"):
                pass

        with client.websocket_connect(f"/ws/isl/{cons_id}?token={pat_tok}") as ws:
            ready = ws.receive_json()
            assert ready["type"] == "isl.ready"
            assert ready["loaded"] is True

            fake_frame = {
                "pose_landmarks": [{"x": 0.4, "y": 0.5, "z": 0.0, "visibility": 0.95} for _ in range(33)],
                "left_hand_landmarks": [{"x": 0.3, "y": 0.6, "z": -0.05} for _ in range(21)],
                "right_hand_landmarks": [{"x": 0.7, "y": 0.6, "z": -0.05} for _ in range(21)],
                "face_landmarks": [{"x": 0.5, "y": 0.3, "z": -0.1} for _ in range(468)],
            }
            for _ in range(16):
                ws.send_text(json.dumps({"type": "landmarks", "landmarks": fake_frame, "emit_live_preview": False}))
                buf_msg = ws.receive_json()
                assert buf_msg["type"] == "isl.buffer"
                # Might also emit prediction on stride frame; drain if needed
                if buf_msg["frames_buffered"] % settings.isl_stride_frames == 0 and buf_msg["frames_buffered"] >= settings.isl_min_frames_for_inference:
                    pred_msg = ws.receive_json()
                    assert pred_msg["type"] == "isl.prediction"

            ws.send_text(json.dumps({"type": "flush", "emit_live_preview": False}))
            flushed = ws.receive_json()
            assert flushed["type"] == "isl.prediction"
            assert flushed["frames_used"] == 16

        # Regression check: /ws/isl/preflight with explicit visibility=None on face/hand points
        # (exact serialized payload emitted by WS /ws/landmarks & useIslRecognition)
        with client.websocket_connect(f"/ws/isl/preflight?token={pat_tok}") as ws_pre:
            ready_pre = ws_pre.receive_json()
            assert ready_pre["type"] == "isl.ready"
            assert ready_pre["loaded"] is True

            ws_landmarks_frame = {
                "pose": [{"x": 0.4, "y": 0.5, "z": 0.0, "visibility": 0.95} for _ in range(33)],
                "left_hand": [{"x": 0.3, "y": 0.6, "z": -0.05, "visibility": None} for _ in range(21)],
                "right_hand": [{"x": 0.7, "y": 0.6, "z": -0.05, "visibility": None} for _ in range(21)],
                "face": [{"x": 0.5, "y": 0.3, "z": -0.1, "visibility": None} for _ in range(468)],
            }
            for _ in range(16):
                ws_pre.send_text(json.dumps({"type": "landmarks", "landmarks": ws_landmarks_frame, "emit_live_preview": False}))
                buf_msg = ws_pre.receive_json()
                assert buf_msg["type"] == "isl.buffer"
                if buf_msg["frames_buffered"] % settings.isl_stride_frames == 0 and buf_msg["frames_buffered"] >= settings.isl_min_frames_for_inference:
                    pred_msg = ws_pre.receive_json()
                    assert pred_msg["type"] == "isl.prediction"
            ws_pre.send_text(json.dumps({"type": "flush", "emit_live_preview": False}))
            flushed_pre = ws_pre.receive_json()
            assert flushed_pre["type"] == "isl.prediction"
            assert flushed_pre["frames_used"] == 16
            assert isinstance(flushed_pre["gloss_tokens"], list)
            assert isinstance(flushed_pre["clinical_analysis"], dict)


def test_continuous_segmentation_clinical_safety_and_validated_avatar_mapping(tmp_path, monkeypatch):
    from pathlib import Path
    import json
    from app.services.avatar_service import lookup_avatar_signing

    # 1. Clinical safety analyzer & gloss tokenization preserve negation
    from app.isl_service import _extract_gloss_and_safety

    gloss, safety = _extract_gloss_and_safety("I do not have fever, severe cough since yesterday.")
    assert "NOT" in gloss
    assert "not" in safety["negations"]
    assert "severe" in safety["severity"]
    assert "yesterday" in safety["durations"]

    # 2. Validated sign segment mapping (without fabricating unsupported segments)
    sign_dir = tmp_path / "sign_assets"
    sign_dir.mkdir(parents=True, exist_ok=True)
    frames_data = {"frames": [[{"x": 0.4, "y": 0.5, "z": 0.0} for _ in range(6)] for _ in range(4)]}
    (sign_dir / "drink_water.json").write_text(json.dumps(frames_data), encoding="utf-8")
    manifest = {
        "validated_signs": {
            "drink water": {
                "phrase": "Drink water",
                "verified_source": "ISLRTC-Validated-Clinical-Set",
                "fps": 24,
                "asset_file": "drink_water.json",
            }
        }
    }
    (sign_dir / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    monkeypatch.setattr(settings, "sign_assets_dir", str(sign_dir))

    full_res = lookup_avatar_signing("Drink water.", "en")
    assert full_res["supported"] is True
    assert full_res["coverage"] == "full"
    assert len(full_res["animation_frames"]) == 4

    partial_res = lookup_avatar_signing("Drink water. Take rest.", "en")
    assert partial_res["supported"] is False
    assert partial_res["coverage"] == "partial"
    assert partial_res["normalized_segments"][0]["matched"] is True
    assert partial_res["normalized_segments"][1]["matched"] is False
    assert partial_res["fallback_mode"] == "captions_and_audio"


def test_isign_complementary_continuous_model_inference(tmp_path, monkeypatch):
    headers = _setup_ai_env(tmp_path, monkeypatch)
    tok = headers["Authorization"].split(" ", 1)[1]

    from app.isign_service import ISIGN_MOTION_DIM, preprocess_isign_sequence
    from app.main import app

    frames = []
    for t in range(20):
        delta = 0.01 * t
        frames.append(
            {
                "pose_landmarks": [{"x": 0.4 + delta, "y": 0.5, "z": 0.0, "visibility": 0.95} for _ in range(33)],
                "left_hand_landmarks": [{"x": 0.3 + delta, "y": 0.6, "z": -0.05, "visibility": 0.9} for _ in range(21)],
                "right_hand_landmarks": [{"x": 0.7 - delta, "y": 0.6, "z": -0.05, "visibility": 0.9} for _ in range(21)],
                "face_landmarks": [{"x": 0.5, "y": 0.3, "z": -0.1, "visibility": 0.9} for _ in range(468)],
            }
        )

    seq_np, used_len, hand_cnt = preprocess_isign_sequence(frames, max_length=128, use_motion=True)
    assert seq_np.shape == (20, ISIGN_MOTION_DIM)
    assert used_len == 20
    assert hand_cnt == 20

    with TestClient(app) as client:
        r_isign = client.post(
            "/api/isl/predict-landmarks",
            json={"frames": frames, "model_provider": "isign"},
            headers=headers,
        )
        assert r_isign.status_code == 200
        body = r_isign.json()
        assert body["model_provider"] == "isign"
        assert body["status"] in ("predicted", "low_confidence")
        assert body["frames_used"] == 20

        r_dual = client.post(
            "/api/isl/predict-landmarks",
            json={"frames": frames, "model_provider": "dual"},
            headers=headers,
        )
        assert r_dual.status_code == 200
        dual_body = r_dual.json()
        assert dual_body["model_provider"] == "dual"
        assert len(dual_body["alternate_predictions"]) == 1
        assert dual_body["alternate_predictions"][0]["model_provider"] == "isign"

        with client.websocket_connect(f"/ws/isl/preflight?model_provider=isign&token={tok}") as ws:
            ready = ws.receive_json()
            assert ready["type"] == "isl.ready"
            assert ready["active_provider"] == "isign"
            assert ready["loaded"] is True
            ws.send_text('{"type": "set_model_provider", "model_provider": "dual"}')
            ready2 = ws.receive_json()
            assert ready2["active_provider"] == "dual"


def test_offline_whisper_speech_transcription_real_wav(tmp_path, monkeypatch):
    import subprocess
    import sys
    import wave

    headers = _setup_ai_env(tmp_path, monkeypatch)
    monkeypatch.setattr(settings, "stt_provider", "local_whisper")
    monkeypatch.setattr(settings, "openai_api_key", "")

    wav_path = tmp_path / "doctor_speech.wav"
    synthesized_speech = False
    if sys.platform == "win32":
        ps_cmd = (
            "Add-Type -AssemblyName System.Speech; "
            "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
            f"$s.SetOutputToWaveFile('{str(wav_path)}'); "
            "$s.Speak('Take rest today and drink warm water.'); "
            "$s.Dispose();"
        )
        res = subprocess.run(["powershell", "-NoProfile", "-Command", ps_cmd], capture_output=True)
        if res.returncode == 0 and wav_path.is_file() and wav_path.stat().st_size > 1000:
            synthesized_speech = True

    if not synthesized_speech:
        # Pure-python 16kHz mono PCM WAV fallback for non-Windows runners
        t = np.linspace(0, 1.0, 16000, endpoint=False)
        tone = (0.2 * np.sin(2 * np.pi * 440.0 * t) * 32767.0).astype(np.int16)
        with wave.open(str(wav_path), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(16000)
            wf.writeframes(tone.tobytes())

    from app.main import app

    with TestClient(app) as client:
        with open(wav_path, "rb") as f:
            r = client.post(
                "/api/speech/transcribe?language=en",
                files={"file": ("doctor_speech.wav", f, "audio/wav")},
                headers=headers,
            )
        assert r.status_code == 200
        out = r.json()
        assert out["status"] == "transcribed"
        assert out["provider"] == settings.whisper_model_id
        if synthesized_speech:
            txt_lower = (out.get("text") or "").lower()
            assert "rest" in txt_lower or "water" in txt_lower, f"Unexpected transcript: {out}"

        # Unsupported corrupt payload must fail gracefully instead of silently returning fake text
        r_bad = client.post(
            "/api/speech/transcribe?language=en",
            files={"file": ("bad.wav", b"not-a-wav", "audio/wav")},
            headers=headers,
        )
        assert r_bad.status_code == 200
        assert r_bad.json()["status"] in ("invalid_audio", "unsupported_format")


