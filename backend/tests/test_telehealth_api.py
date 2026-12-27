from __future__ import annotations

import io
import json
import uuid
from datetime import date, datetime, timedelta, timezone

import jwt
import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.db import SessionLocal, configure_database, init_db
from app.models import (
    Appointment,
    DoctorProfile,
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


def _setup_isolated_env(tmp_path, monkeypatch):
    db_path = (tmp_path / "test_med04.db").resolve()
    media_dir = (tmp_path / "private_media").resolve()
    media_dir.mkdir(parents=True, exist_ok=True)
    secret = "test-only-hs256-secret-key-med04-verification"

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
        "doctor1": str(uuid.uuid4()),
        "doctor2": str(uuid.uuid4()),
    }
    with SessionLocal() as db:
        db.add_all(
            [
                Profile(id=ids["patient1"], role="patient", full_name="Asha Verma", preferred_language="hi", email="asha@example.com"),
                Profile(id=ids["patient2"], role="patient", full_name="Ravi Nair", preferred_language="en", email="ravi@example.com"),
                Profile(id=ids["doctor1"], role="doctor", full_name="Dr. Meera Iyer", preferred_language="en", email="meera@example.com"),
                Profile(id=ids["doctor2"], role="doctor", full_name="Dr. Kabir Shah", preferred_language="hi", email="kabir@example.com"),
            ]
        )
        db.flush()
        db.add_all(
            [
                PatientProfile(id=ids["patient1"], allergies="Penicillin", medical_history="Asthma"),
                PatientProfile(id=ids["patient2"]),
                DoctorProfile(
                    id=ids["doctor1"],
                    specialization="General Medicine",
                    qualification="MBBS, MD",
                    years_experience=10,
                    is_verified=True,
                    verification_status="verified",
                    verified_by="admin_provision",
                ),
                DoctorProfile(
                    id=ids["doctor2"],
                    specialization="Cardiology",
                    accepting_appointments=True,
                    is_verified=True,
                    verification_status="verified",
                    verified_by="admin_provision",
                ),
            ]
        )
        db.commit()

    tokens = {
        "patient1": _mint_jwt(ids["patient1"], "asha@example.com", secret),
        "patient2": _mint_jwt(ids["patient2"], "ravi@example.com", secret),
        "doctor1": _mint_jwt(ids["doctor1"], "meera@example.com", secret),
        "doctor2": _mint_jwt(ids["doctor2"], "kabir@example.com", secret),
    }
    return ids, tokens


def _hdr(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_rbac_profiles_consent_and_audit(tmp_path, monkeypatch):
    ids, tokens = _setup_isolated_env(tmp_path, monkeypatch)
    from app.main import app

    with TestClient(app) as client:
        # Unauthenticated rejected
        assert client.get("/api/profiles/me").status_code == 401

        # Cross-role forbidden
        assert client.put("/api/profiles/doctor", json={"specialization": "Ent"}, headers=_hdr(tokens["patient1"])).status_code == 403
        assert client.put("/api/profiles/patient", json={"phone": "99999"}, headers=_hdr(tokens["doctor1"])).status_code == 403

        # Doctor cannot read patient medical record without relationship & consent
        deny_resp = client.get(f"/api/doctors/patients/{ids['patient1']}", headers=_hdr(tokens["doctor1"]))
        assert deny_resp.status_code == 403

        # Patient updates profile + enables consent, books appointment -> doctor1 gets access
        upd = client.put(
            "/api/profiles/patient",
            json={"phone": "+91-9876543210", "consent_to_share_records": True, "allergies": "Penicillin"},
            headers=_hdr(tokens["patient1"]),
        )
        assert upd.status_code == 200
        assert upd.json()["patient_profile"]["allergies"] == "Penicillin"

        # Still blocked before relationship
        assert client.get(f"/api/doctors/patients/{ids['patient1']}", headers=_hdr(tokens["doctor1"])).status_code == 403

        # Book appointment cleanly
        tomorrow = (datetime.now(timezone.utc) + timedelta(days=1)).replace(hour=10, minute=0, second=0, microsecond=0)
        appt = client.post(
            "/api/appointments",
            json={"doctor_id": ids["doctor1"], "scheduled_start": tomorrow.isoformat(), "reason": "Fever follow-up"},
            headers=_hdr(tokens["patient1"]),
        )
        assert appt.status_code == 201

        # Now doctor1 can view consented records, while doctor2 remains blocked!
        ok_resp = client.get(f"/api/doctors/patients/{ids['patient1']}", headers=_hdr(tokens["doctor1"]))
        assert ok_resp.status_code == 200
        assert ok_resp.json()["allergies"] == "Penicillin"
        assert client.get(f"/api/doctors/patients/{ids['patient1']}", headers=_hdr(tokens["doctor2"])).status_code == 403

        # Audit log reflects denied + allowed accesses for patient1
        audits = client.get("/api/audit-logs", headers=_hdr(tokens["patient1"]))
        assert audits.status_code == 200
        outcomes = {entry["outcome"] for entry in audits.json()}
        assert "denied" in outcomes
        assert "allowed" in outcomes


def test_appointments_double_booking_reschedule_and_notifications(tmp_path, monkeypatch):
    ids, tokens = _setup_isolated_env(tmp_path, monkeypatch)
    from app.main import app

    with TestClient(app) as client:
        target = (datetime.now(timezone.utc) + timedelta(days=2)).date()
        avail = client.post(
            "/api/doctors/me/availability",
            json={"specific_date": target.isoformat(), "start_time": "09:00", "end_time": "11:00", "slot_duration_minutes": 30},
            headers=_hdr(tokens["doctor1"]),
        )
        assert avail.status_code == 201

        slots_resp = client.get(f"/api/doctors/{ids['doctor1']}/slots?target_date={target.isoformat()}", headers=_hdr(tokens["patient1"]))
        assert slots_resp.status_code == 200
        slots = slots_resp.json()
        assert len(slots) == 4
        assert all(s["available"] for s in slots)

        chosen_start = slots[0]["start_at"]
        book1 = client.post(
            "/api/appointments",
            json={"doctor_id": ids["doctor1"], "scheduled_start": chosen_start, "reason": "Cough"},
            headers=_hdr(tokens["patient1"]),
        )
        assert book1.status_code == 201
        appt_id = book1.json()["id"]
        assert book1.json()["consultation_id"] is not None

        # Double-booking prevention (HTTP 409)
        book_dup = client.post(
            "/api/appointments",
            json={"doctor_id": ids["doctor1"], "scheduled_start": chosen_start, "reason": "Duplicate"},
            headers=_hdr(tokens["patient2"]),
        )
        assert book_dup.status_code == 409

        # Reschedule moves to second slot and frees first slot
        resched = client.post(
            f"/api/appointments/{appt_id}/reschedule",
            json={"new_scheduled_start": slots[1]["start_at"], "reason": "Schedule conflict"},
            headers=_hdr(tokens["patient1"]),
        )
        assert resched.status_code == 200
        assert resched.json()["scheduled_start"] == slots[1]["start_at"]

        # Slot 0 is now available again for patient2
        slots_after = client.get(f"/api/doctors/{ids['doctor1']}/slots?target_date={target.isoformat()}", headers=_hdr(tokens["patient2"])).json()
        assert slots_after[0]["available"] is True
        assert slots_after[1]["available"] is False

        # Doctor notifications received
        doc_notifs = client.get("/api/notifications", headers=_hdr(tokens["doctor1"])).json()
        assert doc_notifs["unread_count"] >= 2


def test_webrtc_signaling_mutual_consent_and_isolation(tmp_path, monkeypatch):
    ids, tokens = _setup_isolated_env(tmp_path, monkeypatch)
    from app.main import app

    with TestClient(app) as client:
        start_dt = (datetime.now(timezone.utc) + timedelta(hours=3)).replace(microsecond=0)
        appt = client.post(
            "/api/appointments",
            json={"doctor_id": ids["doctor1"], "scheduled_start": start_dt.isoformat()},
            headers=_hdr(tokens["patient1"]),
        ).json()
        cid = appt["consultation_id"]

        # ICE config hides TURN creds when unset and reports network notice
        ice = client.get("/api/webrtc/ice-config", headers=_hdr(tokens["patient1"]))
        assert ice.status_code == 200
        assert ice.json()["turnConfigured"] is False

        # Join consultation
        assert client.post(f"/api/consultations/{cid}/join", headers=_hdr(tokens["patient1"])).status_code == 200
        assert client.post(f"/api/consultations/{cid}/join", headers=_hdr(tokens["doctor1"])).status_code == 200

        # Unauthorized participant rejected on signaling WS
        with pytest.raises(Exception):
            with client.websocket_connect(f"/ws/signaling/{cid}?token={tokens['patient2']}"):
                pass

        # Authorized 2-participant SDP offer/answer relay
        with client.websocket_connect(f"/ws/signaling/{cid}?token={tokens['patient1']}") as ws_pat:
            ready_pat = json.loads(ws_pat.recv_text()) if hasattr(ws_pat, "recv_text") else ws_pat.receive_json()
            assert ready_pat["type"] == "signaling.ready"
            with client.websocket_connect(f"/ws/signaling/{cid}?token={tokens['doctor1']}") as ws_doc:
                ready_doc = ws_doc.receive_json()
                assert ready_doc["type"] == "signaling.ready"
                joined_evt = ws_pat.receive_json()
                assert joined_evt["type"] == "peer.joined"

                ws_doc.send_text(json.dumps({"type": "webrtc.offer", "sdp": "v=0-mock-sdp"}))
                relayed_offer = ws_pat.receive_json()
                assert relayed_offer["type"] == "webrtc.offer"
                assert relayed_offer["sdp"] == "v=0-mock-sdp"
                assert relayed_offer["from_role"] == "doctor"

        # Mutual recording consent enforcement
        c1 = client.post(f"/api/consultations/{cid}/recording-consent", json={"consented": True}, headers=_hdr(tokens["patient1"])).json()
        assert c1["recording_active"] is False
        c2 = client.post(f"/api/consultations/{cid}/recording-consent", json={"consented": True}, headers=_hdr(tokens["doctor1"])).json()
        assert c2["recording_active"] is True

        # Confirmed clinical message preserves negation cleanly & doctor prescribes
        msg = client.post(
            f"/api/consultations/{cid}/messages",
            json={
                "source_type": "isl_confirmed",
                "original_text": "I do not have chest pain, only mild headache since yesterday.",
                "original_language": "en",
                "is_confirmed": True,
            },
            headers=_hdr(tokens["patient1"]),
        )
        assert msg.status_code == 200
        assert "do not have chest pain" in msg.json()["original_text"]

        rx = client.post(
            "/api/prescriptions",
            json={
                "consultation_id": cid,
                "patient_id": ids["patient1"],
                "medicine_name": "Paracetamol",
                "dosage": "500mg",
                "frequency": "Twice daily after meals",
                "duration": "3 days",
            },
            headers=_hdr(tokens["doctor1"]),
        )
        assert rx.status_code == 201
        assert len(client.get("/api/prescriptions", headers=_hdr(tokens["patient1"])).json()) == 1


def test_patient_queries_media_security_and_qr_tokens(tmp_path, monkeypatch):
    ids, tokens = _setup_isolated_env(tmp_path, monkeypatch)
    from app.main import app

    with TestClient(app) as client:
        # Reject invalid media MIME
        bad = client.post(
            "/api/queries",
            data={"title": "Bad file", "query_type": "video_isl"},
            files={"media_file": ("script.exe", io.BytesIO(b"MZ"), "application/x-msdownload")},
            headers=_hdr(tokens["patient1"]),
        )
        assert bad.status_code == 400

        # Valid video_isl upload without recognition landmarks -> "Awaiting review"
        good = client.post(
            "/api/queries",
            data={"title": "Signing symptom", "query_type": "video_isl", "doctor_id": ids["doctor1"]},
            files={"media_file": ("sign.webm", io.BytesIO(b"WEBM_MOCK_BYTES"), "video/webm")},
            headers=_hdr(tokens["patient1"]),
        )
        assert good.status_code == 201
        q_data = good.json()
        assert q_data["isl_status"] == "Awaiting review"
        media_id = q_data["media"][0]["id"]

        # Assigned doctor and owner can download private media; unrelated doctor2 cannot
        assert client.get(f"/api/queries/{q_data['id']}/media/{media_id}", headers=_hdr(tokens["patient1"])).status_code == 200
        assert client.get(f"/api/queries/{q_data['id']}/media/{media_id}", headers=_hdr(tokens["doctor1"])).status_code == 200
        assert client.get(f"/api/queries/{q_data['id']}/media/{media_id}", headers=_hdr(tokens["doctor2"])).status_code == 403

        # Doctor responds
        resp = client.post(
            f"/api/queries/{q_data['id']}/respond",
            json={"status": "responded", "doctor_response": "Please join our call at 4 PM."},
            headers=_hdr(tokens["doctor1"]),
        )
        assert resp.status_code == 200
        assert resp.json()["status"] == "responded"

        # QR Identity: generate opaque token (contains no PHI)
        qr = client.post("/api/qr/tokens", headers=_hdr(tokens["patient1"])).json()
        assert "Asha" not in qr["token"]
        assert "Asthma" not in qr["token"]

        # Doctor verifies QR token without consent -> basic identity verified, medical_summary is None
        ver = client.post("/api/qr/verify", json={"token": qr["token"]}, headers=_hdr(tokens["doctor1"]))
        assert ver.status_code == 200
        assert ver.json()["verified"] is True
        assert ver.json()["consent_granted"] is False
        assert ver.json()["medical_summary"] is None

        # Revoke QR token -> verification denied 403
        assert client.post(f"/api/qr/tokens/{qr['id']}/revoke", headers=_hdr(tokens["patient1"])).status_code == 200
        revoked_ver = client.post("/api/qr/verify", json={"token": qr["token"]}, headers=_hdr(tokens["doctor1"]))
        assert revoked_ver.status_code == 403

        # Expired QR token denied 403
        qr2 = client.post("/api/qr/tokens", headers=_hdr(tokens["patient1"])).json()
        with SessionLocal() as db:
            row = db.get(QrIdentityToken, qr2["id"])
            row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=5)
            db.commit()
        exp_ver = client.post("/api/qr/verify", json={"token": qr2["token"]}, headers=_hdr(tokens["doctor1"]))
        assert exp_ver.status_code == 403
