from __future__ import annotations

import uuid

import jwt
from fastapi.testclient import TestClient

from app.config import settings
from app.db import SessionLocal, configure_database, init_db
from app.models import DoctorProfile, PatientProfile, Profile


def _setup_clinical_env(tmp_path, monkeypatch):
    db_path = (tmp_path / "clinical_ai.db").resolve()
    secret = "test-clinical-ai-secret-med04-2026-32bytes!"
    monkeypatch.setattr(settings, "database_url", f"sqlite:///{db_path.as_posix()}")
    monkeypatch.setattr(settings, "jwt_test_secret", secret)
    monkeypatch.setattr(settings, "islim_preload_on_startup", False)
    monkeypatch.setattr(settings, "rag_preload_on_startup", False)
    monkeypatch.setattr(settings, "ocr_provider", "none")
    monkeypatch.setattr(settings, "llm_provider", "local_extractive_qa")
    configure_database(settings.database_url)
    init_db()

    pat_id = str(uuid.uuid4())
    doc1_id = str(uuid.uuid4())
    doc2_id = str(uuid.uuid4())
    with SessionLocal() as db:
        db.add(Profile(id=pat_id, role="patient", full_name="Ravi Kumar", email="ravi@example.com"))
        db.add(Profile(id=doc1_id, role="doctor", full_name="Dr. Demo One", email="d1@example.com"))
        db.add(Profile(id=doc2_id, role="doctor", full_name="Dr. Demo Two", email="d2@example.com"))
        db.flush()
        db.add(PatientProfile(id=pat_id, consent_to_share_records=True))
        for did in (doc1_id, doc2_id):
            db.add(
                DoctorProfile(
                    id=did,
                    specialization="General Physician",
                    is_verified=True,
                    verification_status="approved",
                    account_status="active",
                    availability_status="online",
                )
            )
        db.commit()

    def _tok(uid: str, email: str) -> dict[str, str]:
        t = jwt.encode({"sub": uid, "email": email, "aud": "authenticated"}, secret, algorithm="HS256")
        return {"Authorization": f"Bearer {t}"}

    return (
        {"pat": pat_id, "doc1": doc1_id, "doc2": doc2_id},
        {"pat": _tok(pat_id, "ravi@example.com"), "doc1": _tok(doc1_id, "d1@example.com"), "doc2": _tok(doc2_id, "d2@example.com")},
    )


def test_query_ai_analysis_contextual_chat_and_versioned_rx_workflow(tmp_path, monkeypatch):
    ids, hdrs = _setup_clinical_env(tmp_path, monkeypatch)
    from app.main import app

    with TestClient(app) as client:
        # 1. Patient submits symptom query assigned to Doctor 1
        r_q = client.post(
            "/api/queries",
            data={
                "title": "Chest pain and mild cough",
                "description": "Chest pain for 2 days, mild cough, no fever.",
                "doctor_id": ids["doc1"],
            },
            headers=hdrs["pat"],
        )
        assert r_q.status_code == 201, r_q.text
        qid = r_q.json()["id"]

        # 2. Doctor 2 cannot analyze Doctor 1's query (403)
        assert client.post(f"/api/queries/{qid}/ai-analyze", headers=hdrs["doc2"]).status_code == 403
        assert (
            client.post(
                "/api/doctor-assistant/chat",
                json={"patient_id": ids["pat"], "query_id": qid, "message": "Summarize"},
                headers=hdrs["doc2"],
            ).status_code
            == 403
        )

        # 3. Doctor 1 runs structured AI clinical analysis -> verifies 4 separated sections + red flags + honest OCR
        r_ai = client.post(f"/api/queries/{qid}/ai-analyze", headers=hdrs["doc1"])
        assert r_ai.status_code == 200, r_ai.text
        analysis = r_ai.json()["analysis"]
        assert "chest pain" in analysis["patient_reported"]["symptoms_detected"]
        assert "for 2 days" in analysis["patient_reported"]["durations_detected"]
        assert any("chest pain" in rf.lower() for rf in analysis["ai_interpretation"]["red_flags"])
        assert analysis["extracted_document_info"]["ocr_status"] == "not_configured"
        assert analysis["extracted_document_info"]["lab_values_extracted"] == []
        assert any("allergies" in m.lower() for m in analysis["missing_or_uncertain_info"])

        # 4. Doctor 1 uses contextual chatbot
        r_chat = client.post(
            "/api/doctor-assistant/chat",
            json={"patient_id": ids["pat"], "query_id": qid, "message": "What information is missing?"},
            headers=hdrs["doc1"],
        )
        assert r_chat.status_code == 200
        assert r_chat.json()["is_ai_suggestion"] is True
        assert "allergies" in r_chat.json()["reply"].lower()

        # 5. Doctor 1 creates AI Draft Rx (status='draft') -> hidden from patient!
        r_draft = client.post(
            "/api/prescriptions/ai-draft",
            json={"patient_id": ids["pat"], "query_id": qid},
            headers=hdrs["doc1"],
        )
        assert r_draft.status_code == 201, r_draft.text
        rx_id = r_draft.json()["id"]
        assert r_draft.json()["status"] == "draft"
        assert "Allergies unrecorded" in r_draft.json()["instructions"]

        # Patient MUST NOT see, download, or inspect versions of unpublished draft
        assert client.get("/api/prescriptions", headers=hdrs["pat"]).json() == []
        assert client.get(f"/api/prescriptions/{rx_id}/download", headers=hdrs["pat"]).status_code == 403
        assert client.get(f"/api/prescriptions/{rx_id}/versions", headers=hdrs["pat"]).status_code == 403

        # Cannot publish placeholder AI draft directly (400)
        assert client.post(f"/api/prescriptions/{rx_id}/publish", headers=hdrs["doc1"]).status_code == 400

        # 6. Doctor 1 edits draft (v2) then publishes (v3) -> patient receives & downloads!
        r_edit = client.put(
            f"/api/prescriptions/{rx_id}",
            json={
                "medicine_name": "Paracetamol",
                "dosage": "500mg",
                "frequency": "Twice daily",
                "duration": "3 days",
                "instructions": "Take after food if mild pain persists; seek ER care if chest pain worsens.",
            },
            headers=hdrs["doc1"],
        )
        assert r_edit.status_code == 200
        r_pub = client.post(f"/api/prescriptions/{rx_id}/publish", headers=hdrs["doc1"])
        assert r_pub.status_code == 200
        assert r_pub.json()["status"] == "published"

        pat_rx = client.get("/api/prescriptions", headers=hdrs["pat"]).json()
        assert len(pat_rx) == 1 and pat_rx[0]["id"] == rx_id
        r_dl = client.get(f"/api/prescriptions/{rx_id}/download", headers=hdrs["pat"])
        assert r_dl.status_code == 200 and "Paracetamol" in r_dl.text

        versions = client.get(f"/api/prescriptions/{rx_id}/versions", headers=hdrs["doc1"]).json()
        assert [v["version_type"] for v in versions] == ["ai_draft", "doctor_edited", "doctor_published"]
        # Original AI draft preserved untouched in v1 snapshot!
        assert "Clinician Selection Required" in versions[0]["snapshot"]["medicine_name"]

        # 7. Reject draft flow stays hidden from patient
        r_draft2 = client.post(
            "/api/prescriptions/ai-draft",
            json={"patient_id": ids["pat"], "query_id": qid},
            headers=hdrs["doc1"],
        )
        rx2_id = r_draft2.json()["id"]
        assert client.post(f"/api/prescriptions/{rx2_id}/reject", headers=hdrs["doc1"]).json()["status"] == "rejected"
        assert all(p["id"] != rx2_id for p in client.get("/api/prescriptions", headers=hdrs["pat"]).json())
