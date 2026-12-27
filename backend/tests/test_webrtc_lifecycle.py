from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone

import jwt
import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.db import SessionLocal, configure_database, init_db
from app.models import DoctorProfile, Notification, PatientProfile, Profile
from app.routers.consultations import _INVITE_RATE_WINDOWS


def _mint(user_id: str, email: str, secret: str) -> str:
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


def _setup_webrtc_env(tmp_path, monkeypatch):
    _INVITE_RATE_WINDOWS.clear()
    db_path = (tmp_path / "test_webrtc_lifecycle.db").resolve()
    secret = "test-webrtc-lifecycle-hs256-secret-med04-key"
    monkeypatch.setattr(settings, "database_url", f"sqlite:///{db_path.as_posix()}")
    monkeypatch.setattr(settings, "jwt_test_secret", secret)
    monkeypatch.setattr(settings, "islim_preload_on_startup", False)
    monkeypatch.setattr(settings, "rag_preload_on_startup", False)
    configure_database(settings.database_url)
    init_db()

    ids = {
        "patient1": str(uuid.uuid4()),
        "patient2": str(uuid.uuid4()),
        "doctor1": str(uuid.uuid4()),
        "unapproved_doc": str(uuid.uuid4()),
    }
    with SessionLocal() as db:
        db.add_all(
            [
                Profile(id=ids["patient1"], role="patient", full_name="Asha Verma", preferred_language="en", email="asha@example.com"),
                Profile(id=ids["patient2"], role="patient", full_name="Outsider Patient", preferred_language="en", email="outsider@example.com"),
                Profile(id=ids["doctor1"], role="doctor", full_name="Dr. Meera Iyer", preferred_language="en", email="meera@example.com"),
                Profile(id=ids["unapproved_doc"], role="doctor", full_name="Dr. Unverified", preferred_language="en", email="unverif@example.com"),
            ]
        )
        db.flush()
        db.add_all(
            [
                PatientProfile(id=ids["patient1"]),
                PatientProfile(id=ids["patient2"]),
                DoctorProfile(
                    id=ids["doctor1"],
                    specialization="General Medicine",
                    qualification="MBBS, MD",
                    is_verified=True,
                    verification_status="approved",
                    account_status="active",
                    availability_status="online",
                    accepting_appointments=True,
                ),
                DoctorProfile(
                    id=ids["unapproved_doc"],
                    specialization="General Medicine",
                    is_verified=False,
                    verification_status="verification_pending",
                    account_status="active",
                    accepting_appointments=True,
                ),
            ]
        )
        db.commit()

    tokens = {k: _mint(uid, f"{k}@example.com", secret) for k, uid in ids.items()}
    return ids, tokens


def _hdr(tok: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {tok}"}


def test_bidirectional_call_lifecycle_timestamps_and_ice_aliases(tmp_path, monkeypatch):
    ids, tokens = _setup_webrtc_env(tmp_path, monkeypatch)
    monkeypatch.setattr(settings, "webrtc_stun_urls", "stun:custom.example.org:3478")
    monkeypatch.setattr(settings, "webrtc_turn_url", "turn:relay.example.org:3478")
    monkeypatch.setattr(settings, "webrtc_turn_username", "turn_user")
    monkeypatch.setattr(settings, "webrtc_turn_credential", "turn_cred")

    from app.main import app

    with TestClient(app) as client:
        # 1. Verify WEBRTC_* ICE alias support cleanly
        ice_cfg = client.get("/api/webrtc/ice-config", headers=_hdr(tokens["patient1"]))
        assert ice_cfg.status_code == 200
        assert ice_cfg.json()["turnConfigured"] is True
        assert ice_cfg.json()["iceServers"][1]["urls"] == ["turn:relay.example.org:3478"]

        # 2. Book appointment -> consultation starts in `initiated` with null timestamps
        future_start = (datetime.now(timezone.utc) + timedelta(hours=2)).replace(microsecond=0)
        appt = client.post(
            "/api/appointments",
            json={"doctor_id": ids["doctor1"], "scheduled_start": future_start.isoformat(), "consultation_mode": "isl_assisted_video"},
            headers=_hdr(tokens["patient1"]),
        )
        assert appt.status_code == 201
        cid = appt.json()["consultation_id"]

        detail0 = client.get(f"/api/consultations/{cid}", headers=_hdr(tokens["patient1"])).json()
        assert detail0["status"] == "initiated"
        assert detail0["created_at"] is not None
        assert detail0["accepted_at"] is None
        assert detail0["started_at"] is None
        assert detail0["ended_at"] is None

        # 3. Outsider patient cannot initiate/access or connect WebSocket
        assert client.post(f"/api/consultations/{cid}/call-invite", headers=_hdr(tokens["patient2"])).status_code == 403
        with pytest.raises(Exception):
            with client.websocket_connect(f"/ws/signaling/{cid}?token={tokens['patient2']}"):
                pass

        # 4. Patient initiates call -> Doctor receives `consultation.incoming_call` notification & state becomes `ringing`
        ring = client.post(f"/api/consultations/{cid}/call-invite", headers=_hdr(tokens["patient1"]))
        assert ring.status_code == 200
        assert ring.json()["status"] == "ringing"
        assert ring.json()["recipient_id"] == ids["doctor1"]

        with SessionLocal() as db:
            doc_notifs = db.query(Notification).filter(Notification.recipient_id == ids["doctor1"]).all()
            assert any(n.event_type == "consultation.incoming_call" and n.related_resource_id == cid for n in doc_notifs)

        # 5. Doctor accepts -> status becomes `accepted` with accepted_at (NOT `connected` until real WebRTC connects!)
        acc = client.post(
            f"/api/consultations/{cid}/call-respond",
            json={"action": "accept"},
            headers=_hdr(tokens["doctor1"]),
        )
        assert acc.status_code == 200
        assert acc.json()["status"] == "accepted"
        assert acc.json()["accepted_at"] is not None

        # Joining via HTTP keeps session in `accepted` (never prematurely `connected`)
        joined = client.post(f"/api/consultations/{cid}/join", headers=_hdr(tokens["doctor1"]))
        assert joined.status_code == 200
        assert joined.json()["status"] == "accepted"
        assert joined.json()["started_at"] is None

        # 6. Genuine WebRTC peer connected state advances session -> `connected` and sets started_at
        conn = client.post(
            f"/api/consultations/{cid}/connection-state",
            json={"state": "connected"},
            headers=_hdr(tokens["patient1"]),
        )
        assert conn.status_code == 200
        assert conn.json()["status"] == "connected"
        assert conn.json()["started_at"] is not None

        # 7. End consultation persists ended_at + termination_reason
        end = client.post(
            f"/api/consultations/{cid}/end",
            json={"reason": "clinical_consultation_complete"},
            headers=_hdr(tokens["doctor1"]),
        )
        assert end.status_code == 200
        assert end.json()["status"] == "ended"
        assert end.json()["ended_at"] is not None
        assert end.json()["termination_reason"] == "clinical_consultation_complete"


def test_call_rejection_cancellation_failure_and_rate_limiting(tmp_path, monkeypatch):
    ids, tokens = _setup_webrtc_env(tmp_path, monkeypatch)
    from app.main import app

    with TestClient(app) as client:
        dt = (datetime.now(timezone.utc) + timedelta(hours=4)).replace(microsecond=0)
        cid = client.post(
            "/api/appointments",
            json={"doctor_id": ids["doctor1"], "scheduled_start": dt.isoformat()},
            headers=_hdr(tokens["patient1"]),
        ).json()["consultation_id"]

        # Reject flow
        client.post(f"/api/consultations/{cid}/call-invite", headers=_hdr(tokens["patient1"]))
        rej = client.post(
            f"/api/consultations/{cid}/call-respond",
            json={"action": "reject", "reason": "Doctor in emergency rounds"},
            headers=_hdr(tokens["doctor1"]),
        )
        assert rej.status_code == 200
        assert rej.json()["status"] == "rejected"
        assert rej.json()["termination_reason"] == "Doctor in emergency rounds"

        # Cancel flow
        client.post(f"/api/consultations/{cid}/call-invite", headers=_hdr(tokens["patient1"]))
        canc = client.post(
            f"/api/consultations/{cid}/call-respond",
            json={"action": "cancel", "reason": "Caller hung up before answer"},
            headers=_hdr(tokens["patient1"]),
        )
        assert canc.status_code == 200
        assert canc.json()["status"] == "cancelled"

        # WebRTC failure persisted cleanly
        fail = client.post(
            f"/api/consultations/{cid}/connection-state",
            json={"state": "failed", "reason": "ice_connection_timeout"},
            headers=_hdr(tokens["patient1"]),
        )
        assert fail.status_code == 200
        assert fail.json()["status"] == "failed"
        assert fail.json()["termination_reason"] == "ice_connection_timeout"

        # Invite flooding (>5 calls in 15s) returns 429
        for _ in range(3):
            ok = client.post(f"/api/consultations/{cid}/call-invite", headers=_hdr(tokens["patient1"]))
            assert ok.status_code == 200
        blocked = client.post(f"/api/consultations/{cid}/call-invite", headers=_hdr(tokens["patient1"]))
        assert blocked.status_code == 429

        # Signaling WS relays ICE/renegotiate and rejects malformed message type cleanly
        with client.websocket_connect(f"/ws/signaling/{cid}?token={tokens['patient1']}") as ws_pat:
            ws_pat.receive_json()  # signaling.ready
            ws_pat.send_text(json.dumps({"type": "bad_event_type"}))
            err = ws_pat.receive_json()
            assert err["type"] == "error"


def test_patient_follow_doctor_direct_call_request_and_clinical_edit(tmp_path, monkeypatch):
    ids, tokens = _setup_webrtc_env(tmp_path, monkeypatch)
    from app.main import app

    with TestClient(app) as client:
        # 1. Cannot follow unapproved doctor (403)
        bad_follow = client.post(f"/api/doctors/{ids['unapproved_doc']}/follow", headers=_hdr(tokens["patient1"]))
        assert bad_follow.status_code == 403

        # 2. Cannot send direct call request before following approved doctor (403)
        blocked_req = client.post(
            f"/api/doctors/{ids['doctor1']}/call-request",
            json={"consultation_mode": "isl_assisted_video", "reason": "Acute fever"},
            headers=_hdr(tokens["patient1"]),
        )
        assert blocked_req.status_code == 403

        # 3. Follow approved active doctor -> verify in /doctors/following and is_following flag
        ok_follow = client.post(f"/api/doctors/{ids['doctor1']}/follow", headers=_hdr(tokens["patient1"]))
        assert ok_follow.status_code == 200
        assert ok_follow.json()["following"] is True

        following = client.get("/api/doctors/following", headers=_hdr(tokens["patient1"])).json()
        assert len(following) == 1
        assert following[0]["id"] == ids["doctor1"]
        assert following[0]["is_following"] is True

        # 4. Initiate direct consultation request (no appointment required) -> REQUESTED state
        req1 = client.post(
            f"/api/doctors/{ids['doctor1']}/call-request",
            json={"consultation_mode": "isl_assisted_video", "reason": "Cough & shortness of breath"},
            headers=_hdr(tokens["patient1"]),
        )
        assert req1.status_code == 201
        cid1 = req1.json()["id"]
        assert req1.json()["appointment_id"] is None
        assert req1.json()["is_direct_request"] is True
        assert req1.json()["status"] == "requested"
        assert req1.json()["requested_at"] is not None

        # Patient can cancel pending request cleanly
        cancel_r = client.post(
            f"/api/consultations/{cid1}/call-respond",
            json={"action": "cancel", "reason": "Patient cancelled request"},
            headers=_hdr(tokens["patient1"]),
        )
        assert cancel_r.status_code == 200
        assert cancel_r.json()["status"] == "cancelled"

        # 5. Second direct request -> REQUESTED -> ACCEPTED -> CONNECTING -> CONNECTED -> Clinical Edit -> ENDED
        cid2 = client.post(
            f"/api/doctors/{ids['doctor1']}/call-request",
            json={"consultation_mode": "isl_assisted_video", "reason": "Chest discomfort check"},
            headers=_hdr(tokens["patient1"]),
        ).json()["id"]

        acc = client.post(
            f"/api/consultations/{cid2}/call-respond",
            json={"action": "accept"},
            headers=_hdr(tokens["doctor1"]),
        )
        assert acc.status_code == 200
        assert acc.json()["status"] == "accepted"

        conn_ing = client.post(
            f"/api/consultations/{cid2}/connection-state",
            json={"state": "connecting"},
            headers=_hdr(tokens["patient1"]),
        )
        assert conn_ing.status_code == 200
        assert conn_ing.json()["status"] == "connecting"

        conn_ed = client.post(
            f"/api/consultations/{cid2}/connection-state",
            json={"state": "connected"},
            headers=_hdr(tokens["doctor1"]),
        )
        assert conn_ed.status_code == 200
        assert conn_ed.json()["status"] == "connected"

        # Patient confirms ISL draft preserving negation; Doctor edits/reviews clinically
        pat_msg = client.post(
            f"/api/consultations/{cid2}/messages",
            json={
                "source_type": "isl_confirmed",
                "original_text": "I do not have fever, only dry cough.",
                "raw_prediction": "I DO NOT HAVE FEVER ONLY DRY COUGH",
                "is_confirmed": True,
            },
            headers=_hdr(tokens["patient1"]),
        ).json()

        doc_edit = client.put(
            f"/api/consultations/{cid2}/messages/{pat_msg['id']}",
            json={
                "original_text": "No fever reported; dry cough since 2 days (clinician verified).",
                "is_confirmed": True,
            },
            headers=_hdr(tokens["doctor1"]),
        )
        assert doc_edit.status_code == 200
        assert "clinician verified" in doc_edit.json()["original_text"]

        # Unfollow cleanup works
        assert client.delete(f"/api/doctors/{ids['doctor1']}/follow", headers=_hdr(tokens["patient1"])).status_code == 200
        assert client.get("/api/doctors/following", headers=_hdr(tokens["patient1"])).json() == []
