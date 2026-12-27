from __future__ import annotations

import uuid

import jwt
from fastapi.testclient import TestClient

from app.config import settings
from app.db import SessionLocal, configure_database, init_db
from app.models import DevDoctorCredential, PatientProfile, Profile
from scripts.seed_demo_doctors import seed_demo_doctors


def test_seed_demo_doctors_idempotent_login_and_isolation(tmp_path, monkeypatch):
    db_path = (tmp_path / "demo_doctors.db").resolve()
    monkeypatch.setattr(settings, "database_url", f"sqlite:///{db_path.as_posix()}")
    monkeypatch.setattr(settings, "allow_dev_doctor_auth", True)
    monkeypatch.setattr(settings, "dev_auth_jwt_secret", "test-dev-auth-secret-med04-2026-32bytes!")
    monkeypatch.setattr(settings, "require_doctor_verification", False)
    monkeypatch.setattr(settings, "jwt_test_secret", "test-patient-hs256-secret-med04-2026-32!")
    monkeypatch.setattr(settings, "islim_preload_on_startup", False)
    monkeypatch.setattr(settings, "rag_preload_on_startup", False)

    configure_database(settings.database_url)
    init_db()

    # 1. Seed twice -> idempotent, exactly 3 dev doctor credentials
    first_run = seed_demo_doctors(reset_passwords=True, allow_dev=True)
    second_run = seed_demo_doctors(reset_passwords=False, allow_dev=True)
    assert len(first_run) == 3
    assert len(second_run) == 3
    assert [r["action"] for r in second_run] == ["updated", "updated", "updated"]

    with SessionLocal() as db:
        creds = db.query(DevDoctorCredential).all()
        assert len(creds) == 3

        pat_id = str(uuid.uuid4())
        db.add(Profile(id=pat_id, role="patient", full_name="Demo Patient", email="pat.demo@example.com"))
        db.flush()
        db.add(PatientProfile(id=pat_id))
        db.commit()

    pat_tok = jwt.encode(
        {"sub": pat_id, "email": "pat.demo@example.com", "aud": "authenticated"},
        settings.jwt_test_secret,
        algorithm="HS256",
    )
    pat_hdr = {"Authorization": f"Bearer {pat_tok}"}

    from app.main import app

    with TestClient(app) as client:
        # 2. All 3 doctors authenticate and load /api/profiles/me with role='doctor'
        doc_tokens: list[str] = []
        doc_ids: list[str] = []
        for row in first_run:
            r_login = client.post(
                "/api/auth/dev-doctor-login",
                json={"email": row["email"], "password": row["password"]},
            )
            assert r_login.status_code == 200, r_login.text
            body = r_login.json()
            assert body["profile"]["role"] == "doctor"
            tok = body["access_token"]
            doc_tokens.append(tok)
            doc_ids.append(body["profile"]["id"])

            r_me = client.get("/api/profiles/me", headers={"Authorization": f"Bearer {tok}"})
            assert r_me.status_code == 200
            assert r_me.json()["role"] == "doctor"

        # Wrong password rejected
        r_bad = client.post(
            "/api/auth/dev-doctor-login",
            json={"email": first_run[0]["email"], "password": "WrongPassword123!"},
        )
        assert r_bad.status_code == 401

        # 3. Patient directory returns all 3 demo doctors, all initially OFFLINE (never auto-online on seed)
        r_docs = client.get("/api/doctors/verified", headers=pat_hdr)
        assert r_docs.status_code == 200
        docs_by_id = {d["id"]: d for d in r_docs.json()}
        assert set(doc_ids).issubset(docs_by_id.keys())
        for did in doc_ids:
            assert docs_by_id[did]["is_online"] is False
            assert docs_by_id[did]["availability_status"] == "offline"

        # Offline doctor CANNOT receive CALL NOW (409)
        r_offline_call = client.post(
            f"/api/doctors/{doc_ids[0]}/call-now",
            json={"consultation_mode": "isl_assisted_video", "reason": "Offline check"},
            headers=pat_hdr,
        )
        assert r_offline_call.status_code == 409

        # Doctor 1 sends heartbeat -> becomes ONLINE; Patient initiates CALL NOW without appointment or follow!
        d1_hdr = {"Authorization": f"Bearer {doc_tokens[0]}"}
        d2_hdr = {"Authorization": f"Bearer {doc_tokens[1]}"}
        d3_hdr = {"Authorization": f"Bearer {doc_tokens[2]}"}
        r_hb = client.post("/api/doctors/me/heartbeat", json={"availability_status": "online"}, headers=d1_hdr)
        assert r_hb.status_code == 200 and r_hb.json()["is_online"] is True

        r_call_now = client.post(
            f"/api/doctors/{doc_ids[0]}/call-now",
            json={"consultation_mode": "isl_assisted_video", "reason": "Instant CALL NOW"},
            headers=pat_hdr,
        )
        assert r_call_now.status_code == 201, r_call_now.text
        cid = r_call_now.json()["id"]
        assert r_call_now.json()["appointment_id"] is None
        assert r_call_now.json()["status"] == "requested"

        d1_list = client.get("/api/consultations", headers=d1_hdr).json()
        d2_list = client.get("/api/consultations", headers=d2_hdr).json()
        d3_list = client.get("/api/consultations", headers=d3_hdr).json()
        assert any(c["id"] == cid for c in d1_list)
        assert all(c["id"] != cid for c in d2_list)
        assert all(c["id"] != cid for c in d3_list)

        # Doctor 2 & Doctor 3 blocked from accessing/accepting Doctor 1's call
        assert client.get(f"/api/consultations/{cid}", headers=d2_hdr).status_code == 403
        assert (
            client.post(
                f"/api/consultations/{cid}/call-respond",
                json={"action": "accept"},
                headers=d3_hdr,
            ).status_code
            == 403
        )

        # Doctor 1 accepts cleanly -> status becomes accepted & presence becomes in_call
        r_acc = client.post(
            f"/api/consultations/{cid}/call-respond",
            json={"action": "accept"},
            headers=d1_hdr,
        )
        assert r_acc.status_code == 200
        assert r_acc.json()["status"] == "accepted"
        r_me1 = client.get("/api/profiles/me", headers=d1_hdr).json()
        assert r_me1["doctor_profile"]["availability_status"] == "in_call"

        # Doctor 1 ends consultation -> returns to online; then logs out (offline heartbeat) -> becomes OFFLINE
        r_end = client.post(f"/api/consultations/{cid}/end", headers=d1_hdr)
        assert r_end.status_code == 200
        r_off = client.post("/api/doctors/me/heartbeat", json={"availability_status": "offline"}, headers=d1_hdr)
        assert r_off.status_code == 200 and r_off.json()["is_online"] is False

        # 5. Disabled dev auth blocks login (403)
        monkeypatch.setattr(settings, "allow_dev_doctor_auth", False)
        r_disabled = client.post(
            "/api/auth/dev-doctor-login",
            json={"email": first_run[0]["email"], "password": first_run[0]["password"]},
        )
        assert r_disabled.status_code == 403


def test_demo_instant_book_and_start_and_double_booking(tmp_path, monkeypatch):
    from datetime import datetime, timedelta, timezone

    db_path = (tmp_path / "demo_instant.db").resolve()
    monkeypatch.setattr(settings, "database_url", f"sqlite:///{db_path.as_posix()}")
    monkeypatch.setattr(settings, "allow_dev_doctor_auth", True)
    monkeypatch.setattr(settings, "dev_auth_jwt_secret", "test-dev-auth-instant-med04-2026-32bytes!")
    monkeypatch.setattr(settings, "require_doctor_verification", False)
    monkeypatch.setattr(settings, "demo_instant_consultation", False)
    monkeypatch.setattr(settings, "jwt_test_secret", "test-patient-instant-med04-2026-32bytes!")
    monkeypatch.setattr(settings, "islim_preload_on_startup", False)
    monkeypatch.setattr(settings, "rag_preload_on_startup", False)

    configure_database(settings.database_url)
    init_db()
    seeded = seed_demo_doctors(reset_passwords=True, allow_dev=True)

    p1_id, p2_id = str(uuid.uuid4()), str(uuid.uuid4())
    with SessionLocal() as db:
        for pid, email in ((p1_id, "p1@example.com"), (p2_id, "p2@example.com")):
            db.add(Profile(id=pid, role="patient", full_name=email, email=email))
            db.flush()
            db.add(PatientProfile(id=pid))
        db.commit()

    p1_hdr = {"Authorization": f"Bearer {jwt.encode({'sub': p1_id, 'aud': 'authenticated'}, settings.jwt_test_secret, algorithm='HS256')}"}
    p2_hdr = {"Authorization": f"Bearer {jwt.encode({'sub': p2_id, 'aud': 'authenticated'}, settings.jwt_test_secret, algorithm='HS256')}"}

    from app.main import app

    start_iso = (datetime.now(timezone.utc) + timedelta(days=1)).replace(minute=0, second=0, microsecond=0).isoformat()
    end_iso = (datetime.now(timezone.utc) + timedelta(days=1)).replace(minute=30, second=0, microsecond=0).isoformat()

    with TestClient(app) as client:
        doc1_id = seeded[0]["id"]
        doc1_tok = client.post(
            "/api/auth/dev-doctor-login",
            json={"email": seeded[0]["email"], "password": seeded[0]["password"]},
        ).json()["access_token"]
        doc1_hdr = {"Authorization": f"Bearer {doc1_tok}"}
        doc2_tok = client.post(
            "/api/auth/dev-doctor-login",
            json={"email": seeded[1]["email"], "password": seeded[1]["password"]},
        ).json()["access_token"]
        doc2_hdr = {"Authorization": f"Bearer {doc2_tok}"}

        # Disabled by default -> 403
        r_blocked = client.post(
            "/api/appointments/book-and-start",
            json={"doctor_id": doc1_id, "scheduled_start": start_iso, "scheduled_end": end_iso, "consultation_mode": "isl_assisted_video"},
            headers=p1_hdr,
        )
        assert r_blocked.status_code == 403

        # Enable DEMO_INSTANT_CONSULTATION -> immediately books & creates `requested` consultation!
        monkeypatch.setattr(settings, "demo_instant_consultation", True)
        r_ok = client.post(
            "/api/appointments/book-and-start",
            json={"doctor_id": doc1_id, "scheduled_start": start_iso, "scheduled_end": end_iso, "consultation_mode": "isl_assisted_video", "reason": "Hackathon demo"},
            headers=p1_hdr,
        )
        assert r_ok.status_code == 201, r_ok.text
        data = r_ok.json()
        assert data["demo_instant_mode"] is True
        assert data["consultation_status"] == "requested"
        assert data["duration_minutes"] == 30
        cid = data["consultation_id"]

        # Second patient attempting same slot -> 409 Conflict!
        r_dup = client.post(
            "/api/appointments/book-and-start",
            json={"doctor_id": doc1_id, "scheduled_start": start_iso, "scheduled_end": end_iso, "consultation_mode": "isl_assisted_video"},
            headers=p2_hdr,
        )
        assert r_dup.status_code == 409

        # Doctor 2 cannot see or accept Doctor 1's instant booking call
        assert client.get(f"/api/consultations/{cid}", headers=doc2_hdr).status_code == 403
        # Doctor 1 sees and accepts immediately!
        client.post("/api/doctors/me/heartbeat", json={"availability_status": "online"}, headers=doc1_hdr)
        r_acc = client.post(f"/api/consultations/{cid}/call-respond", json={"action": "accept"}, headers=doc1_hdr)
        assert r_acc.status_code == 200 and r_acc.json()["status"] == "accepted"
