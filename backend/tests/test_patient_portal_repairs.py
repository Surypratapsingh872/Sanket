from __future__ import annotations

import io
import json
import uuid
from datetime import date, datetime, timedelta, timezone

import jwt
from fastapi.testclient import TestClient

from app.config import settings
from app.db import SessionLocal, configure_database, init_db
from app.models import (
    DoctorProfile,
    Notification,
    PatientProfile,
    Profile,
    QrIdentityToken,
)


def _mint_jwt(user_id: str, email: str, secret: str) -> str:
    return jwt.encode(
        {
            "sub": user_id,
            "email": email,
            "aud": "authenticated",
            "exp": int((datetime.now(timezone.utc) + timedelta(hours=2)).timestamp()),
        },
        secret,
        algorithm="HS256",
    )


def _setup_portal_env(tmp_path, monkeypatch):
    db_path = (tmp_path / "portal_repairs.db").resolve()
    media_dir = (tmp_path / "portal_media").resolve()
    media_dir.mkdir(parents=True, exist_ok=True)
    secret = "test-portal-repairs-hs256-secret-key"

    monkeypatch.setattr(settings, "database_url", f"sqlite:///{db_path.as_posix()}")
    monkeypatch.setattr(settings, "jwt_test_secret", secret)
    monkeypatch.setattr(settings, "media_storage_dir", str(media_dir))
    monkeypatch.setattr(settings, "islim_preload_on_startup", False)
    monkeypatch.setattr(settings, "rag_preload_on_startup", False)
    configure_database(settings.database_url)
    init_db()

    ids = {
        "patient1": str(uuid.uuid4()),
        "patient2": str(uuid.uuid4()),
        "verified_doc": str(uuid.uuid4()),
        "pending_doc": str(uuid.uuid4()),
    }
    with SessionLocal() as db:
        db.add_all(
            [
                Profile(id=ids["patient1"], role="patient", full_name="Priya Sharma", preferred_language="hi", email="priya@example.com"),
                Profile(id=ids["patient2"], role="patient", full_name="Arjun Mehta", preferred_language="en", email="arjun@example.com"),
                Profile(id=ids["verified_doc"], role="doctor", full_name="Dr. Ananya Rao", preferred_language="en", email="ananya@example.com"),
                Profile(id=ids["pending_doc"], role="doctor", full_name="Dr. Pending Dev", preferred_language="mr", email="pending@example.com"),
            ]
        )
        db.flush()
        db.add_all(
            [
                PatientProfile(id=ids["patient1"], allergies="Dust"),
                PatientProfile(id=ids["patient2"]),
                DoctorProfile(
                    id=ids["verified_doc"],
                    specialization="Dermatology",
                    qualification="MBBS, MD",
                    years_experience=8,
                    languages_spoken=json.dumps(["en", "hi"]),
                    consultation_modes=json.dumps(["video", "isl_assisted_video"]),
                    is_verified=True,
                    verification_status="verified",
                    verified_by="admin_provision",
                    accepting_appointments=True,
                ),
                DoctorProfile(
                    id=ids["pending_doc"],
                    specialization="Cardiology",
                    is_verified=False,
                    verification_status="pending",
                    accepting_appointments=True,
                ),
            ]
        )
        db.commit()

    tokens = {
        role_key: _mint_jwt(uid, f"{role_key}@example.com", secret)
        for role_key, uid in ids.items()
    }
    return ids, tokens


def _hdr(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_health_live_and_ready_endpoints(tmp_path, monkeypatch):
    _setup_portal_env(tmp_path, monkeypatch)
    from app.main import app

    with TestClient(app) as client:
        live = client.get("/health/live")
        assert live.status_code == 200
        assert live.json()["status"] == "ok"

        ready = client.get("/health/ready")
        assert ready.status_code == 200
        body = ready.json()
        assert body["api_status"] == "online"
        assert body["database"]["connected"] is True
        assert "mediapipe" in body
        assert "recognition_service" in body
        assert "websocket_service" in body
        assert "isl_preflight_endpoint" in body["websocket_service"]
        # Ensure sensitive secrets are never exposed in health payload
        raw_text = json.dumps(body)
        assert "test-portal-repairs-hs256-secret-key" not in raw_text


def test_patient_profile_requires_authentication(tmp_path, monkeypatch):
    _setup_portal_env(tmp_path, monkeypatch)
    from app.main import app

    with TestClient(app) as client:
        upd = client.put(
            "/api/profiles/patient",
            json={"gender": "Female", "blood_group": "O+"},
        )
        assert upd.status_code == 401


def test_patient_demographics_avatar_and_verified_doctor_discovery(tmp_path, monkeypatch):
    ids, tokens = _setup_portal_env(tmp_path, monkeypatch)
    from app.main import app

    with TestClient(app) as client:
        upd = client.put(
            "/api/profiles/patient",
            json={
                "gender": "Female",
                "blood_group": "b+",
                "height_cm": 162.5,
                "weight_kg": 58.0,
                "allergies": "Pollen",
            },
            headers=_hdr(tokens["patient1"]),
        )
        assert upd.status_code == 200
        pp = upd.json()["patient_profile"]
        assert pp["gender"] == "Female"
        assert pp["blood_group"] == "B+"
        assert pp["height_cm"] == 162.5
        assert pp["weight_kg"] == 58.0

        # Upload PNG avatar
        png_stub = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
        up_av = client.post(
            "/api/profiles/avatar",
            files={"file": ("avatar.png", io.BytesIO(png_stub), "image/png")},
            headers=_hdr(tokens["patient1"]),
        )
        assert up_av.status_code == 200
        assert up_av.json()["has_avatar"] is True

        # Fetch own avatar succeeds; patient2 has no avatar -> 404
        assert client.get("/api/profiles/avatar", headers=_hdr(tokens["patient1"])).status_code == 200
        assert client.get("/api/profiles/avatar", headers=_hdr(tokens["patient2"])).status_code == 404

        # Verified doctors excludes pending_doc strictly
        vdocs = client.get("/api/doctors/verified", headers=_hdr(tokens["patient1"]))
        assert vdocs.status_code == 200
        returned_ids = [d["id"] for d in vdocs.json()]
        assert ids["verified_doc"] in returned_ids
        assert ids["pending_doc"] not in returned_ids

        # Filter by consultation_mode & language
        isl_docs = client.get(
            "/api/doctors/verified?language=hi&consultation_mode=isl_assisted_video",
            headers=_hdr(tokens["patient1"]),
        )
        assert isl_docs.status_code == 200
        assert len(isl_docs.json()) == 1
        assert isl_docs.json()[0]["verification_status"] in ("approved", "verified")

        # Booking pending/unverified doctor fails with 403
        future_dt = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
        bad_book = client.post(
            "/api/appointments",
            json={"doctor_id": ids["pending_doc"], "scheduled_start": future_dt, "consultation_mode": "video"},
            headers=_hdr(tokens["patient1"]),
        )
        assert bad_book.status_code == 403

        # Booking verified doctor with consultation_mode succeeds
        good_book = client.post(
            "/api/appointments",
            json={
                "doctor_id": ids["verified_doc"],
                "scheduled_start": future_dt,
                "consultation_mode": "isl_assisted_video",
                "reason": "Skin rash",
            },
            headers=_hdr(tokens["patient1"]),
        )
        assert good_book.status_code == 201
        assert good_book.json()["consultation_mode"] == "isl_assisted_video"


def test_medical_records_crud_isolation_and_honest_ocr(tmp_path, monkeypatch):
    ids, tokens = _setup_portal_env(tmp_path, monkeypatch)
    from app.main import app

    with TestClient(app) as client:
        bad = client.post(
            "/api/medical-records",
            data={"title": "Bad", "category": "Lab Reports"},
            files={"file": ("bad.exe", io.BytesIO(b"MZ"), "application/x-msdownload")},
            headers=_hdr(tokens["patient1"]),
        )
        assert bad.status_code == 400

        up = client.post(
            "/api/medical-records",
            data={
                "title": "CBC Blood Report",
                "category": "Lab Reports",
                "record_date": date.today().isoformat(),
                "description": "Routine checkup",
            },
            files={"file": ("cbc.pdf", io.BytesIO(b"%PDF-1.4\ntest"), "application/pdf")},
            headers=_hdr(tokens["patient1"]),
        )
        assert up.status_code == 201
        rec = up.json()
        assert rec["ocr_status"] in ("not_configured", "not_applicable")
        assert rec["ocr_text"] is None

        # Patient1 sees record and can download; patient2 is blocked
        assert len(client.get("/api/medical-records?category=Lab+Reports", headers=_hdr(tokens["patient1"])).json()) == 1
        assert client.get(f"/api/medical-records/{rec['id']}/download", headers=_hdr(tokens["patient1"])).status_code == 200
        assert client.get(f"/api/medical-records/{rec['id']}/download", headers=_hdr(tokens["patient2"])).status_code == 403

        # Delete removes from list
        assert client.delete(f"/api/medical-records/{rec['id']}", headers=_hdr(tokens["patient1"])).status_code == 200
        assert len(client.get("/api/medical-records", headers=_hdr(tokens["patient1"])).json()) == 0


def test_queries_attachments_call_invite_qr_codes_and_preflight_isl_ws(tmp_path, monkeypatch):
    ids, tokens = _setup_portal_env(tmp_path, monkeypatch)
    from app.main import app

    with TestClient(app) as client:
        # Query with document + medical context + transcript override
        q = client.post(
            "/api/queries",
            data={
                "title": "Rash photo & history",
                "query_type": "image",
                "doctor_id": ids["verified_doc"],
                "medical_context": "Lasted 3 days on forearm, no fever.",
                "transcript_override": "Patient notes localized itchiness.",
            },
            files={"attachment_file": ("rash.png", io.BytesIO(b"\x89PNG\r\n\x1a\n123"), "image/png")},
            headers=_hdr(tokens["patient1"]),
        )
        assert q.status_code == 201
        q_body = q.json()
        assert q_body["query_type"] == "image"
        assert q_body["medical_context"] == "Lasted 3 days on forearm, no fever."
        assert len(q_body["media"]) == 1

        # Create appointment -> doctor initiates call-invite -> patient responds
        future_dt = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()
        appt = client.post(
            "/api/appointments",
            json={"doctor_id": ids["verified_doc"], "scheduled_start": future_dt, "consultation_mode": "video"},
            headers=_hdr(tokens["patient1"]),
        ).json()
        cid = appt["consultation_id"]

        inv = client.post(f"/api/consultations/{cid}/call-invite", headers=_hdr(tokens["verified_doc"]))
        assert inv.status_code == 200
        assert inv.json()["invited"] is True

        resp = client.post(
            f"/api/consultations/{cid}/call-respond",
            json={"action": "accept"},
            headers=_hdr(tokens["patient1"]),
        )
        assert resp.status_code == 200
        assert resp.json()["action"] == "accept"

        with SessionLocal() as db:
            pat_notifs = db.query(Notification).filter(Notification.recipient_id == ids["patient1"]).all()
            assert any(n.event_type == "consultation.incoming_call" for n in pat_notifs)

        # Structured QR error codes
        bad_qr = client.post("/api/qr/verify", json={"token": "med04-qr:not-a-real-token"}, headers=_hdr(tokens["verified_doc"]))
        assert bad_qr.status_code == 404
        assert bad_qr.json()["code"] == "invalid"

        tok = client.post("/api/qr/tokens", headers=_hdr(tokens["patient1"])).json()
        ver_ok = client.post("/api/qr/verify", json={"token": tok["token"]}, headers=_hdr(tokens["verified_doc"]))
        assert ver_ok.status_code == 200
        assert ver_ok.json()["status"] == "consent_required"

        client.post(f"/api/qr/tokens/{tok['id']}/revoke", headers=_hdr(tokens["patient1"]))
        ver_rev = client.post("/api/qr/verify", json={"token": tok["token"]}, headers=_hdr(tokens["verified_doc"]))
        assert ver_rev.status_code == 403
        assert ver_rev.json()["code"] == "revoked"

        tok2 = client.post("/api/qr/tokens", headers=_hdr(tokens["patient1"])).json()
        with SessionLocal() as db:
            row = db.get(QrIdentityToken, tok2["id"])
            row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=2)
            db.commit()
        ver_exp = client.post("/api/qr/verify", json={"token": tok2["token"]}, headers=_hdr(tokens["verified_doc"]))
        assert ver_exp.status_code == 403
        assert ver_exp.json()["code"] == "expired"

        # Pre-flight ISLiM WS connects cleanly with auth and buffers landmarks
        fake_frame = {
            "pose": [{"x": 0.5, "y": 0.5, "z": 0.0, "visibility": 0.9} for _ in range(33)],
            "left_hand": [{"x": 0.3, "y": 0.5, "z": 0.0} for _ in range(21)],
            "right_hand": [],
            "face": [{"x": 0.5, "y": 0.3, "z": 0.0} for _ in range(468)],
        }
        with client.websocket_connect(f"/ws/isl/preflight?token={tokens['patient1']}") as ws:
            ready = ws.receive_json()
            assert ready["type"] == "isl.ready"
            assert ready["consultation_id"] == "preflight"
            ws.send_text(json.dumps({"type": "landmarks", "landmarks": fake_frame}))
            buf_msg = ws.receive_json()
            assert buf_msg["type"] == "isl.buffer"
            assert buf_msg["frames_buffered"] == 1
            ws.send_text(json.dumps({"type": "flush"}))
            pred = ws.receive_json()
            assert pred["type"] == "isl.prediction"
            assert pred["status"] == "insufficient_frames"
