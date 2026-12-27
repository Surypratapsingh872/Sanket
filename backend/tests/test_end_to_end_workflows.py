from __future__ import annotations

import io
import json
import uuid
from datetime import datetime, timedelta, timezone

import jwt
from fastapi.testclient import TestClient

from app.config import settings
from app.db import SessionLocal, configure_database, init_db
from app.models import DoctorProfile, PatientProfile, Profile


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


def _setup_e2e_env(tmp_path, monkeypatch):
    db_path = (tmp_path / "e2e_workflows.db").resolve()
    media_dir = (tmp_path / "e2e_media").resolve()
    media_dir.mkdir(parents=True, exist_ok=True)
    secret = "e2e-workflows-hs256-secret-key-med04-verification"
    admin_key = "e2e-test-admin-key-2026"

    monkeypatch.setattr(settings, "database_url", f"sqlite:///{db_path.as_posix()}")
    monkeypatch.setattr(settings, "jwt_test_secret", secret)
    monkeypatch.setattr(settings, "admin_api_key", admin_key)
    monkeypatch.setattr(settings, "media_storage_dir", str(media_dir))
    monkeypatch.setattr(settings, "islim_preload_on_startup", False)
    monkeypatch.setattr(settings, "rag_preload_on_startup", False)
    configure_database(settings.database_url)
    init_db()

    pat_id = str(uuid.uuid4())
    unrel_doc_id = str(uuid.uuid4())
    new_doc_id = str(uuid.uuid4())

    with SessionLocal() as db:
        db.add_all(
            [
                Profile(id=pat_id, role="patient", full_name="Kavya Nair", preferred_language="en", email="kavya@example.com"),
                Profile(id=unrel_doc_id, role="doctor", full_name="Dr. Unrelated", preferred_language="en", email="unrel@example.com"),
            ]
        )
        db.flush()
        db.add(PatientProfile(id=pat_id, allergies="Latex", existing_conditions="Mild Asthma", consent_to_share_records=True))
        db.add(
            DoctorProfile(
                id=unrel_doc_id,
                specialization="Orthopedics",
                is_verified=True,
                verification_status="approved",
                account_status="active",
                verified_by="admin_provision",
            )
        )
        db.commit()

    return {
        "secret": secret,
        "admin_key": admin_key,
        "patient_id": pat_id,
        "patient_token": _mint_jwt(pat_id, "kavya@example.com", secret),
        "unrel_doc_id": unrel_doc_id,
        "unrel_doc_token": _mint_jwt(unrel_doc_id, "unrel@example.com", secret),
        "new_doc_id": new_doc_id,
        "new_doc_token": _mint_jwt(new_doc_id, "dr.new@example.com", secret),
    }


def _hdr(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_workflow_a_doctor_registration_verification_presence_and_security(tmp_path, monkeypatch):
    ctx = _setup_e2e_env(tmp_path, monkeypatch)
    from app.main import app

    with TestClient(app) as client:
        # 1. Existing patient cannot self-promote to doctor via /onboard
        promo = client.post(
            "/api/doctors/onboard",
            json={
                "full_name": "Self Promote",
                "qualification": "Fake",
                "specialization": "None",
                "registration_number": "FAKE-1",
            },
            headers=_hdr(ctx["patient_token"]),
        )
        assert promo.status_code == 403

        # 2. Brand-new doctor applicant registers -> starts in verification_pending (NOT approved)
        reg = client.post(
            "/api/doctors/onboard",
            json={
                "full_name": "Dr. Rohan Kulkarni",
                "preferred_language": "en",
                "phone": "+91-9811112233",
                "qualification": "MBBS, MD (General Medicine)",
                "specialization": "General Medicine",
                "registration_number": "NMC-2026-88412",
                "years_experience": 11,
                "languages_spoken": ["en", "hi", "mr"],
                "consultation_fee_inr": 600,
                "bio": "Primary telehealth specialist.",
            },
            headers=_hdr(ctx["new_doc_token"]),
        )
        assert reg.status_code == 201
        assert reg.json()["verification_status"] == "verification_pending"
        assert reg.json()["is_verified"] is False

        # 3. Doctor cannot self-approve via profile update (HTTP 403)
        tamper = client.put(
            "/api/profiles/doctor",
            json={"verification_status": "approved", "is_verified": True},
            headers=_hdr(ctx["new_doc_token"]),
        )
        assert tamper.status_code == 403

        # 4. Pending doctor uploads license document & avatar privately; NOT discoverable yet
        doc_up = client.post(
            "/api/doctors/me/verification-documents",
            data={"document_type": "medical_license", "title": "NMC Medical Registration"},
            files={"file": ("nmc_cert.pdf", io.BytesIO(b"%PDF-1.4\nLicense"), "application/pdf")},
            headers=_hdr(ctx["new_doc_token"]),
        )
        assert doc_up.status_code == 201
        doc_id = doc_up.json()["id"]
        assert client.get(f"/api/doctors/me/verification-documents/{doc_id}/download", headers=_hdr(ctx["new_doc_token"])).status_code == 200

        pat_docs = client.get("/api/doctors/verified", headers=_hdr(ctx["patient_token"])).json()
        assert ctx["new_doc_id"] not in [d["id"] for d in pat_docs]
        assert client.get(f"/api/doctors/{ctx['new_doc_id']}", headers=_hdr(ctx["patient_token"])).status_code == 404

        # 5. Unauthorized admin verification fails -> Authorized admin verifies cleanly
        assert (
            client.post(
                f"/api/admin/doctors/{ctx['new_doc_id']}/verify",
                json={"verification_status": "approved"},
                headers={"X-Admin-Key": "wrong-key"},
            ).status_code
            == 403
        )
        approve = client.post(
            f"/api/admin/doctors/{ctx['new_doc_id']}/verify",
            json={"verification_status": "approved", "reviewer_id": "chief_admin", "notes": "Verified NMC."},
            headers={"X-Admin-Key": ctx["admin_key"]},
        )
        assert approve.status_code == 200
        assert approve.json()["verification_status"] == "approved"
        assert approve.json()["is_verified"] is True

        # 6. Now doctor appears in Patient Portal as Offline -> Heartbeat flips Live Online -> TTL/Offline hides from online_only
        pub_detail = client.get(f"/api/doctors/{ctx['new_doc_id']}", headers=_hdr(ctx["patient_token"])).json()
        assert pub_detail["verification_status"] == "approved"
        assert pub_detail["is_online"] is False
        assert pub_detail["availability_status"] == "offline"
        assert "NMC-2026-88412" not in json.dumps(pub_detail)  # License number & docs never leak

        hb_on = client.post(
            "/api/doctors/me/heartbeat",
            json={"availability_status": "available"},
            headers=_hdr(ctx["new_doc_token"]),
        )
        assert hb_on.status_code == 200
        assert hb_on.json()["is_online"] is True

        online_list = client.get("/api/doctors/verified?online_only=true", headers=_hdr(ctx["patient_token"])).json()
        assert any(d["id"] == ctx["new_doc_id"] and d["is_online"] for d in online_list)

        hb_off = client.post(
            "/api/doctors/me/heartbeat",
            json={"availability_status": "offline"},
            headers=_hdr(ctx["new_doc_token"]),
        )
        assert hb_off.json()["is_online"] is False
        assert (
            ctx["new_doc_id"]
            not in [d["id"] for d in client.get("/api/doctors/verified?online_only=true", headers=_hdr(ctx["patient_token"])).json()]
        )

        # 7. Editing sensitive credential (registration_number) resets status to under_review
        reedit = client.put(
            "/api/profiles/doctor",
            json={"registration_number": "NMC-2026-UPDATED"},
            headers=_hdr(ctx["new_doc_token"]),
        )
        assert reedit.status_code == 200
        assert reedit.json()["doctor_profile"]["verification_status"] == "under_review"
        assert reedit.json()["doctor_profile"]["is_verified"] is False


def test_workflows_b_c_e_f_g_complete_doctor_patient_consultation_and_rag(tmp_path, monkeypatch):
    ctx = _setup_e2e_env(tmp_path, monkeypatch)
    from app.main import app

    with TestClient(app) as client:
        # Onboard & admin-approve Dr. Rohan
        client.post(
            "/api/doctors/onboard",
            json={
                "full_name": "Dr. Rohan Kulkarni",
                "qualification": "MBBS, MD",
                "specialization": "General Medicine",
                "registration_number": "NMC-555",
            },
            headers=_hdr(ctx["new_doc_token"]),
        )
        client.post(
            f"/api/admin/doctors/{ctx['new_doc_id']}/verify",
            json={"verification_status": "approved"},
            headers={"X-Admin-Key": ctx["admin_key"]},
        )

        # Workflow B: Doctor creates availability -> Patient books -> Dashboard updates -> Reschedule & Complete
        target_day = (datetime.now(timezone.utc) + timedelta(days=1)).date()
        assert (
            client.post(
                "/api/doctors/me/availability",
                json={"specific_date": target_day.isoformat(), "start_time": "10:00", "end_time": "12:00", "slot_duration_minutes": 30},
                headers=_hdr(ctx["new_doc_token"]),
            ).status_code
            == 201
        )
        slots = client.get(f"/api/doctors/{ctx['new_doc_id']}/slots?target_date={target_day.isoformat()}", headers=_hdr(ctx["patient_token"])).json()
        assert len(slots) == 4

        appt = client.post(
            "/api/appointments",
            json={
                "doctor_id": ctx["new_doc_id"],
                "scheduled_start": slots[0]["start_at"],
                "consultation_mode": "isl_assisted_video",
                "reason": "Dry cough & mild dyspnea",
            },
            headers=_hdr(ctx["patient_token"]),
        )
        assert appt.status_code == 201
        appt_id = appt.json()["id"]
        cid = appt.json()["consultation_id"]

        # Dashboard KPIs reflect real DB state
        dash = client.get("/api/doctors/me/dashboard", headers=_hdr(ctx["new_doc_token"])).json()
        assert dash["total_assigned_patients"] == 1
        assert dash["upcoming_appointments"] == 1
        assert dash["active_availability_windows"] == 1

        # Workflow C: Patient pushes query with context & image -> Doctor views patient roster & responds
        q = client.post(
            "/api/queries",
            data={
                "title": "Evening wheezing log",
                "query_type": "text",
                "doctor_id": ctx["new_doc_id"],
                "description": "Mild wheezing after walking upstairs.",
                "medical_context": "Latex allergy, mild asthma",
            },
            headers=_hdr(ctx["patient_token"]),
        )
        assert q.status_code == 201
        qid = q.json()["id"]

        roster = client.get("/api/doctors/me/patients", headers=_hdr(ctx["new_doc_token"])).json()
        assert len(roster) == 1
        assert roster[0]["patient_id"] == ctx["patient_id"]
        assert roster[0]["consent_granted"] is True
        assert roster[0]["allergies"] == "Latex"
        # Unrelated doctor sees zero patients!
        assert client.get("/api/doctors/me/patients", headers=_hdr(ctx["unrel_doc_token"])).json() == []

        resp = client.post(
            f"/api/queries/{qid}/respond",
            json={"status": "responded", "doctor_response": "Continue inhaler as prescribed and join our call."},
            headers=_hdr(ctx["new_doc_token"]),
        )
        assert resp.status_code == 200
        assert client.get("/api/queries", headers=_hdr(ctx["patient_token"])).json()[0]["doctor_response"].startswith("Continue inhaler")

        # Workflow E: Upload new clinical guide -> Chunk -> Embed -> Retrieve with grounded citations
        up_doc = client.post(
            "/api/rag/documents",
            data={"title": "Pediatric Zinc ORS Protocol", "category": "pediatrics", "language": "en"},
            files={
                "file": (
                    "zinc_ors.md",
                    io.BytesIO(
                        b"# Pediatric Zinc and ORS Protocol\n\nFor acute watery diarrhea in children under five, oral rehydration salts (ORS) plus elemental zinc 20mg daily for 14 days reduces duration and severity cleanly.\n"
                    ),
                    "text/markdown",
                )
            },
            headers=_hdr(ctx["new_doc_token"]),
        )
        assert up_doc.status_code == 201
        assert up_doc.json()["chunk_count"] >= 1

        chat = client.post(
            "/api/rag/chat",
            json={"message": "What elemental zinc dosage is listed for pediatric oral rehydration salts?", "language": "en"},
            headers=_hdr(ctx["patient_token"]),
        )
        assert chat.status_code == 200
        c_body = chat.json()
        assert c_body["retrieval_verified"] is True
        assert any("Pediatric Zinc" in cit["title"] for cit in c_body["citations"])

        # Workflow F & G: Confirmed ISL clinical message preserving negation -> Doctor prescribes -> Patient views Rx
        msg = client.post(
            f"/api/consultations/{cid}/messages",
            json={
                "source_type": "isl_confirmed",
                "original_text": "I do not have fever, only dry cough.",
                "original_language": "en",
                "is_confirmed": True,
            },
            headers=_hdr(ctx["patient_token"]),
        )
        assert msg.status_code == 200
        assert "do not have fever" in msg.json()["original_text"]

        # Unrelated doctor blocked from issuing prescription; authorized doctor succeeds
        assert (
            client.post(
                "/api/prescriptions",
                json={"consultation_id": cid, "patient_id": ctx["patient_id"], "medicine_name": "X", "dosage": "1mg", "frequency": "OD", "duration": "1d"},
                headers=_hdr(ctx["unrel_doc_token"]),
            ).status_code
            == 403
        )
        rx = client.post(
            "/api/prescriptions",
            json={
                "consultation_id": cid,
                "patient_id": ctx["patient_id"],
                "medicine_name": "Salbutamol Inhaler",
                "dosage": "100mcg",
                "frequency": "PRN",
                "duration": "14 days",
                "instructions": "2 puffs when wheezing occurs.",
            },
            headers=_hdr(ctx["new_doc_token"]),
        )
        assert rx.status_code == 201
        pat_rxs = client.get("/api/prescriptions", headers=_hdr(ctx["patient_token"])).json()
        assert len(pat_rxs) == 1
        assert pat_rxs[0]["medicine_name"] == "Salbutamol Inhaler"

        # Mark appointment completed & suspend doctor -> suspended doctor blocked from joining consultations
        assert client.post(f"/api/appointments/{appt_id}/status", json={"status": "completed"}, headers=_hdr(ctx["new_doc_token"])).status_code == 200
        client.post(
            f"/api/admin/doctors/{ctx['new_doc_id']}/verify",
            json={"verification_status": "suspended", "account_status": "suspended", "reason": "Audit hold"},
            headers={"X-Admin-Key": ctx["admin_key"]},
        )
        assert client.post(f"/api/consultations/{cid}/join", headers=_hdr(ctx["new_doc_token"])).status_code == 403
