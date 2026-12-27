from __future__ import annotations

import json
import re
from typing import Any

import httpx
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from ..config import settings
from ..models import (
    MedicalRecord,
    PatientProfile,
    PatientQuery,
    Prescription,
    Profile,
    QueryAiAnalysis,
)
from ..routers.profiles import doctor_can_access_patient_data
from .rag_service import rag_service

CLINICAL_DISCLAIMER = (
    "AI-assisted clinical decision support only. This summary is NOT a diagnosis or final "
    "prescription. The treating clinician must independently verify all symptoms, allergies, "
    "lab values, reference ranges, and medication dosages before advising the patient."
)

_SYMPTOM_LEXICON: dict[str, list[str]] = {
    "fever": ["fever", "temperature", "pyrexia", "chills"],
    "cough": ["cough", "coughing", "phlegm", "sputum"],
    "headache": ["headache", "migraine", "head pain"],
    "chest pain": ["chest pain", "chest tightness", "pressure in chest"],
    "shortness of breath": ["shortness of breath", "breathless", "dyspnea", "difficulty breathing", "wheezing"],
    "abdominal pain": ["stomach pain", "abdominal pain", "belly pain", "cramps"],
    "nausea / vomiting": ["nausea", "vomit", "vomiting", "throwing up"],
    "dizziness": ["dizzy", "dizziness", "vertigo", "lightheaded"],
    "rash / skin lesion": ["rash", "itching", "hives", "redness"],
    "joint / back pain": ["joint pain", "knee pain", "back pain", "shoulder pain", "stiffness", "swelling"],
    "fatigue": ["fatigue", "tired", "weakness"],
    "sore throat": ["sore throat", "throat pain", "swallowing pain"],
}

_RED_FLAG_PATTERNS: list[tuple[str, str]] = [
    (r"\bchest\s+pain\b|\bchest\s+tightness\b", "Reported chest pain/tightness — assess urgently for cardiopulmonary causes."),
    (r"\bshortness\s+of\s+breath\b|\bdifficulty\s+breathing\b|\bbreathless\b", "Reported breathing difficulty — assess oxygen saturation and airway urgency."),
    (r"\b(fainting|unconscious|seizure|confusion|slurred speech|one[- ]sided weakness)\b", "Neurological emergency red flag mentioned — evaluate immediately."),
    (r"\b(coughing blood|blood in vomit|severe bleeding|black stool)\b", "Potential active bleeding red flag — requires immediate clinical evaluation."),
    (r"\b(high fever|103|104|105)\b", "High-grade fever referenced — confirm actual temperature and duration."),
]

_DURATION_RE = re.compile(
    r"\b(?:since\s+\w+|for\s+\d+\s*(?:hour|hours|day|days|week|weeks|month|months)|\d+\s*(?:hour|hours|day|days|week|weeks|month|months))\b",
    re.IGNORECASE,
)
_SEVERITY_RE = re.compile(r"\b(mild|moderate|severe|worst|sharp|dull|throbbing|acute|chronic)\b", re.IGNORECASE)
_NEGATION_RE = re.compile(r"\b(no|not|never|without|denies|negative for)\s+([a-z][a-z\s]{1,25})", re.IGNORECASE)


def _extract_provider_info() -> dict[str, Any]:
    provider = (settings.llm_provider or "local_extractive_qa").strip().lower()
    if provider == "openai" and settings.openai_api_key:
        return {"provider": "openai", "configured": True, "mode": "llm"}
    if provider == "gemini" and settings.gemini_api_key:
        return {"provider": "gemini", "configured": True, "mode": "llm"}
    return {
        "provider": "local_clinical_extractor",
        "configured": True,
        "mode": "local_grounded",
        "note": (
            "External LLM API key (OPENAI_API_KEY / GEMINI_API_KEY) is not configured. "
            "Using grounded local entity extraction + RAG reference snippets without fabricating patient data."
        ),
    }


def get_ai_provider_status() -> dict[str, Any]:
    return _extract_provider_info()


def _gather_patient_context(
    db: Session,
    *,
    patient_id: str,
    doctor_id: str,
    query: PatientQuery | None = None,
) -> dict[str, Any]:
    patient = db.get(Profile, patient_id)
    pp = db.get(PatientProfile, patient_id)
    consented = doctor_can_access_patient_data(
        db, doctor_id=doctor_id, patient_id=patient_id, scope="medical_profile"
    )

    medical_info: dict[str, Any] = {"consent_granted": consented}
    if consented and pp is not None:
        medical_info.update(
            {
                "date_of_birth": pp.date_of_birth.isoformat() if pp.date_of_birth else None,
                "gender": pp.gender,
                "blood_group": pp.blood_group,
                "height_cm": pp.height_cm,
                "weight_kg": pp.weight_kg,
                "allergies": pp.allergies,
                "existing_conditions": pp.existing_conditions,
                "current_medications": pp.current_medications,
                "medical_history": pp.medical_history,
            }
        )

    records_info: list[dict[str, Any]] = []
    if consented:
        recs = db.scalars(
            select(MedicalRecord)
            .where(MedicalRecord.patient_id == patient_id, MedicalRecord.deleted_at.is_(None))
            .order_by(desc(MedicalRecord.created_at))
            .limit(10)
        ).all()
        for r in recs:
            records_info.append(
                {
                    "id": r.id,
                    "title": r.title,
                    "category": r.category,
                    "record_date": r.record_date.isoformat() if r.record_date else None,
                    "notes": r.notes,
                    "ocr_status": (
                        "not_configured"
                        if settings.ocr_provider.lower() == "none"
                        else f"provider:{settings.ocr_provider}"
                    ),
                }
            )

    prev_rx = db.scalars(
        select(Prescription)
        .where(
            Prescription.patient_id == patient_id,
            Prescription.status.in_(["issued", "published"]),
        )
        .order_by(desc(Prescription.issued_at))
        .limit(8)
    ).all()
    rx_list = [
        {
            "id": p.id,
            "medicine_name": p.medicine_name,
            "dosage": p.dosage,
            "frequency": p.frequency,
            "duration": p.duration,
            "issued_at": p.issued_at.isoformat(),
        }
        for p in prev_rx
    ]

    query_block: dict[str, Any] | None = None
    if query is not None:
        query_block = {
            "id": query.id,
            "title": query.title,
            "description": query.description,
            "medical_context": query.medical_context,
            "transcript": query.transcript,
            "translated_transcript": query.translated_transcript,
            "query_type": query.query_type,
            "status": query.status,
            "attachments_count": len(query.media_items),
            "attachments": [
                {"id": m.id, "media_kind": m.media_kind, "mime_type": m.mime_type}
                for m in query.media_items
            ],
        }

    return {
        "patient_id": patient_id,
        "patient_name": patient.full_name if patient else "Patient",
        "preferred_language": patient.preferred_language if patient else "en",
        "profile": medical_info,
        "records": records_info,
        "previous_prescriptions": rx_list,
        "query": query_block,
    }


def _call_external_llm(prompt: str, system_prompt: str) -> tuple[str | None, str | None, str | None]:
    provider = (settings.llm_provider or "").strip().lower()
    if provider == "openai" and settings.openai_api_key:
        try:
            with httpx.Client(timeout=20.0) as client:
                r = client.post(
                    "https://api.openai.com/v1/chat/completions",
                    headers={"Authorization": f"Bearer {settings.openai_api_key}"},
                    json={
                        "model": "gpt-4o-mini",
                        "temperature": 0.2,
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": prompt},
                        ],
                    },
                )
                r.raise_for_status()
                text = r.json()["choices"][0]["message"]["content"]
                return text, "openai/gpt-4o-mini", None
        except Exception as exc:
            return None, None, f"OpenAI request failed: {exc}"
    if provider == "gemini" and settings.gemini_api_key:
        try:
            with httpx.Client(timeout=20.0) as client:
                r = client.post(
                    "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent",
                    params={"key": settings.gemini_api_key},
                    json={
                        "contents": [{"parts": [{"text": f"{system_prompt}\n\n{prompt}"}]}],
                    },
                )
                r.raise_for_status()
                text = r.json()["candidates"][0]["content"]["parts"][0]["text"]
                return text, "gemini/gemini-1.5-flash", None
        except Exception as exc:
            return None, None, f"Gemini request failed: {exc}"
    return None, None, None


def _build_local_structured_analysis(db: Session, ctx: dict[str, Any]) -> dict[str, Any]:
    q = ctx.get("query") or {}
    combined_parts = [
        str(q.get("title") or ""),
        str(q.get("description") or ""),
        str(q.get("medical_context") or ""),
        str(q.get("transcript") or ""),
        str(q.get("translated_transcript") or ""),
    ]
    raw_text = " ".join(p.strip() for p in combined_parts if p.strip())
    lower_text = raw_text.lower()

    symptoms_found: list[str] = []
    for label, terms in _SYMPTOM_LEXICON.items():
        if any(t in lower_text for t in terms):
            symptoms_found.append(label)

    durations = sorted({m.group(0).strip() for m in _DURATION_RE.finditer(raw_text)})
    severities = sorted({m.group(1).lower() for m in _SEVERITY_RE.finditer(raw_text)})
    negations = sorted({m.group(0).strip() for m in _NEGATION_RE.finditer(raw_text)})

    red_flags: list[str] = []
    for pat, explanation in _RED_FLAG_PATTERNS:
        if re.search(pat, lower_text, flags=re.IGNORECASE):
            red_flags.append(explanation)

    prof = ctx.get("profile") or {}
    missing_info: list[str] = []
    if not prof.get("consent_granted"):
        missing_info.append("Patient has not granted medical_profile consent to review history/allergies.")
    else:
        if not prof.get("allergies"):
            missing_info.append("Known drug/food allergies are not recorded.")
        if not prof.get("date_of_birth"):
            missing_info.append("Date of birth / patient age is not recorded.")
        if not prof.get("weight_kg"):
            missing_info.append("Patient weight is not recorded (verify before weight-based dosing).")
        if not prof.get("current_medications"):
            missing_info.append("Current medications list is empty or unconfirmed.")
    if not durations:
        missing_info.append("Exact symptom onset/duration was not explicitly stated.")
    if not severities:
        missing_info.append("Symptom severity score (mild/moderate/severe or 1-10) is missing.")
    if not symptoms_found:
        missing_info.append("No standard clinical symptom keywords were matched — review the patient's verbatim complaint.")

    follow_up_questions = [
        "When did the primary symptom start, and is it worsening, stable, or improving?",
        "Are there associated symptoms such as fever, breathlessness, rash, or dizziness?",
        "Have you taken any over-the-counter medicines or home remedies already?",
    ]
    if prof.get("consent_granted") and not prof.get("allergies"):
        follow_up_questions.append("Do you have any known medication allergies?")

    citations: list[dict[str, Any]] = []
    if raw_text:
        try:
            hits = rag_service.retrieve(db, raw_text[:400], top_k=3)
            citations = [
                {
                    "title": h["title"],
                    "source_name": h["source_name"],
                    "score": h["score"],
                    "snippet": h["snippet"],
                }
                for h in hits
            ]
        except Exception:
            citations = []

    attachments = q.get("attachments") or []
    records = ctx.get("records") or []
    ocr_note = (
        "Automated OCR is not configured (OCR_PROVIDER=none). Inspect original uploaded PDFs/images directly; "
        "no lab values have been fabricated."
    )

    summary_lines = [
        f"Patient complaint: {q.get('title') or 'Consultation review'}",
        f"Identified symptoms: {', '.join(symptoms_found) if symptoms_found else 'See verbatim complaint'}.",
        f"Duration mentioned: {', '.join(durations) if durations else 'Not specified'}.",
        f"Severity mentioned: {', '.join(severities) if severities else 'Not specified'}.",
    ]
    if negations:
        summary_lines.append(f"Explicit negations preserved: {'; '.join(negations)}.")

    return {
        "patient_reported": {
            "complaint_title": q.get("title"),
            "verbatim_description": q.get("description") or q.get("transcript"),
            "medical_context": q.get("medical_context"),
            "symptoms_detected": symptoms_found,
            "durations_detected": durations,
            "severities_detected": severities,
            "negations_preserved": negations,
        },
        "extracted_document_info": {
            "ocr_status": "not_configured" if settings.ocr_provider.lower() == "none" else settings.ocr_provider,
            "ocr_note": ocr_note,
            "query_attachments_count": len(attachments),
            "patient_records_count": len(records),
            "record_titles": [r["title"] for r in records[:5]],
            "lab_values_extracted": [],
        },
        "ai_interpretation": {
            "structured_summary": " ".join(summary_lines),
            "red_flags": red_flags,
            "follow_up_questions": follow_up_questions,
            "differential_considerations_note": (
                "Deterministic local extractor does not generate differential diagnoses; "
                "configure OPENAI_API_KEY or GEMINI_API_KEY for LLM-assisted differential discussion."
                if settings.llm_provider not in ("openai", "gemini")
                else "Review LLM differential considerations alongside clinical exam."
            ),
            "suggested_investigations": (
                ["Verify vitals (temperature, SpO2, BP, heart rate) during live video consultation."]
                + (["Consider urgent in-person/ER evaluation due to reported red flags."] if red_flags else [])
            ),
            "draft_care_plan": (
                "1. Confirm patient identity, allergies, and symptom onset. "
                "2. Review any attached reports directly. "
                "3. Document clinical impression and approve prescription only after clinician verification."
            ),
        },
        "missing_or_uncertain_info": missing_info,
        "source_references": citations,
        "uncertainty_note": (
            "Structured extraction is grounded strictly in submitted text and consented DB records. "
            "No lab values, allergies, or medication doses were inferred or invented."
        ),
    }


def analyze_patient_query(
    db: Session,
    *,
    query: PatientQuery,
    doctor_id: str,
) -> dict[str, Any]:
    ctx = _gather_patient_context(db, patient_id=query.patient_id, doctor_id=doctor_id, query=query)
    structured = _build_local_structured_analysis(db, ctx)
    provider_label = "local_clinical_extractor"

    llm_err: str | None = None
    if (settings.llm_provider in ("openai", "gemini")) and (settings.openai_api_key or settings.gemini_api_key):
        sys_prompt = (
            "You are a clinical decision-support assistant summarizing a patient query for a licensed doctor. "
            "Never invent patient history, lab values, allergies, or dosages. Return a concise clinician summary, "
            "possible red flags, missing clinical facts, and 3 differential considerations clearly labelled as AI suggestions."
        )
        llm_text, used_model, err = _call_external_llm(json.dumps(ctx, default=str)[:5000], sys_prompt)
        if llm_text and used_model:
            provider_label = used_model
            structured["ai_interpretation"]["llm_narrative"] = llm_text
        elif err:
            llm_err = err
            structured["ai_interpretation"]["llm_error"] = err

    analysis = QueryAiAnalysis(
        query_id=query.id,
        patient_id=query.patient_id,
        doctor_id=doctor_id,
        provider=provider_label,
        structured_json=json.dumps(structured),
        disclaimer=CLINICAL_DISCLAIMER,
    )
    db.add(analysis)
    if not query.summary:
        query.summary = structured["ai_interpretation"]["structured_summary"]
    if query.status in ("submitted", "received"):
        query.status = "under_review"
    db.commit()
    db.refresh(analysis)

    return {
        "id": analysis.id,
        "query_id": analysis.query_id,
        "patient_id": analysis.patient_id,
        "doctor_id": analysis.doctor_id,
        "provider": analysis.provider,
        "llm_error": llm_err,
        "analysis": structured,
        "disclaimer": analysis.disclaimer,
        "created_at": analysis.created_at.isoformat(),
    }


def build_contextual_doctor_chat_reply(
    db: Session,
    *,
    doctor_id: str,
    patient_id: str,
    message: str,
    query_id: str | None = None,
) -> dict[str, Any]:
    query = db.get(PatientQuery, query_id) if query_id else None
    if query is not None and query.patient_id != patient_id:
        raise ValueError("Query does not belong to the specified patient.")

    ctx = _gather_patient_context(db, patient_id=patient_id, doctor_id=doctor_id, query=query)
    local_struct = _build_local_structured_analysis(db, ctx)

    llm_text, used_model, llm_err = _call_external_llm(
        f"Doctor question: {message}\n\nAuthorized Patient Context:\n{json.dumps(ctx, default=str)[:4500]}",
        (
            "You are SanketCare's contextual AI clinical assistant for doctors. "
            "Answer concisely using ONLY the authorized patient context provided. "
            "Explicitly state any missing facts (allergies, labs, vitals). Never fabricate data or issue final prescriptions."
        ),
    )
    if llm_text and used_model:
        return {
            "provider": used_model,
            "is_ai_suggestion": True,
            "reply": llm_text,
            "missing_info": local_struct["missing_or_uncertain_info"],
            "source_references": local_struct["source_references"],
            "disclaimer": CLINICAL_DISCLAIMER,
            "error": None,
        }

    # Grounded local clinical assistant response (clearly labeled — never pretends to be GPT/Gemini)
    q_lower = message.lower()
    if "missing" in q_lower:
        bullets = "\n".join(f"- {m}" for m in local_struct["missing_or_uncertain_info"]) or "- None detected."
        reply = f"**Missing / Uncertain Clinical Information (Grounded DB Check):**\n{bullets}"
    elif "red flag" in q_lower or "urgent" in q_lower or "risk" in q_lower:
        rf = local_struct["ai_interpretation"]["red_flags"]
        reply = (
            "**Red Flag Screen:**\n" + "\n".join(f"- {r}" for r in rf)
            if rf
            else "**Red Flag Screen:** No high-risk red-flag phrases were matched in the patient's submitted text. Still perform live clinical triage."
        )
    elif "lab" in q_lower or "report" in q_lower:
        recs = ctx.get("records") or []
        rec_lines = "\n".join(f"- {r['title']} ({r['category']}, {r['record_date'] or 'no date'})" for r in recs)
        reply = (
            f"**Consented Records ({len(recs)}):**\n{rec_lines or '- No medical records uploaded yet.'}\n\n"
            f"Note: {local_struct['extracted_document_info']['ocr_note']}"
        )
    elif "draft" in q_lower or "plan" in q_lower or "rx" in q_lower or "prescription" in q_lower:
        reply = (
            "**Draft Care Plan (For Clinician Review Only — Do Not Auto-Publish):**\n"
            f"{local_struct['ai_interpretation']['draft_care_plan']}\n\n"
            "Use **Create AI Draft Prescription** in Prescription Management to prepare a draft safely with missing-info flags."
        )
    else:
        reply = (
            f"**Patient Context Summary ({ctx['patient_name']}):**\n"
            f"{local_struct['ai_interpretation']['structured_summary']}\n\n"
            f"**Previous Approved Rx:** {len(ctx['previous_prescriptions'])} | "
            f"**Consented Records:** {len(ctx['records'])} | "
            f"**Consent Granted:** {'Yes' if ctx['profile'].get('consent_granted') else 'No'}"
        )

    return {
        "provider": "local_clinical_extractor",
        "is_ai_suggestion": True,
        "reply": reply,
        "missing_info": local_struct["missing_or_uncertain_info"],
        "source_references": local_struct["source_references"],
        "disclaimer": CLINICAL_DISCLAIMER,
        "error": llm_err,
    }
