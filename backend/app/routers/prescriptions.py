from __future__ import annotations

import html
import json
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy import asc, desc, select
from sqlalchemy.orm import Session

from ..auth import AuthenticatedUser, get_current_user, require_doctor
from ..db import get_db
from ..models import (
    Appointment,
    ConsultationSession,
    PatientProfile,
    PatientQuery,
    Prescription,
    PrescriptionVersion,
    Profile,
    utc_now,
)
from ..schemas_api import PrescriptionCreateRequest
from ..services.notifications import create_notification, dispatch_notification

router = APIRouter(prefix="/api/prescriptions", tags=["prescriptions"])

PATIENT_VISIBLE_STATUSES = ("issued", "published")


class PrescriptionAiDraftRequest(BaseModel):
    patient_id: str
    consultation_id: str | None = None
    query_id: str | None = None
    clinical_note: str | None = Field(default=None, max_length=2000)


class PrescriptionUpdateRequest(BaseModel):
    medicine_name: str | None = Field(default=None, min_length=1, max_length=200)
    dosage: str | None = Field(default=None, min_length=1, max_length=120)
    frequency: str | None = Field(default=None, min_length=1, max_length=120)
    duration: str | None = Field(default=None, min_length=1, max_length=120)
    instructions: str | None = Field(default=None, max_length=2000)


def _snapshot(item: Prescription) -> dict[str, Any]:
    return {
        "medicine_name": item.medicine_name,
        "dosage": item.dosage,
        "frequency": item.frequency,
        "duration": item.duration,
        "instructions": item.instructions,
        "status": item.status,
    }


def _record_version(
    db: Session,
    item: Prescription,
    *,
    version_type: str,
    actor_id: str | None,
    actor_role: str,
) -> None:
    existing_count = len(
        db.scalars(
            select(PrescriptionVersion.id).where(PrescriptionVersion.prescription_id == item.id)
        ).all()
    )
    db.add(
        PrescriptionVersion(
            prescription_id=item.id,
            version_number=existing_count + 1,
            version_type=version_type,
            actor_id=actor_id,
            actor_role=actor_role,
            snapshot_json=json.dumps(_snapshot(item)),
        )
    )


def _serialize_prescription(db: Session, item: Prescription) -> dict[str, object]:
    doctor = db.get(Profile, item.doctor_id)
    patient = db.get(Profile, item.patient_id)
    return {
        "id": item.id,
        "consultation_id": item.consultation_id,
        "patient_id": item.patient_id,
        "doctor_id": item.doctor_id,
        "patient_name": patient.full_name if patient else None,
        "doctor_name": doctor.full_name if doctor else None,
        "medicine_name": item.medicine_name,
        "dosage": item.dosage,
        "frequency": item.frequency,
        "duration": item.duration,
        "instructions": item.instructions,
        "status": item.status,
        "issued_at": item.issued_at.isoformat(),
    }


@router.get("")
def list_prescriptions(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, object]]:
    if user.role == "patient":
        # Patients NEVER see unpublished AI drafts or rejected drafts!
        stmt = (
            select(Prescription)
            .where(
                Prescription.patient_id == user.user_id,
                Prescription.status.in_(PATIENT_VISIBLE_STATUSES),
            )
            .order_by(desc(Prescription.issued_at))
        )
    else:
        stmt = (
            select(Prescription)
            .where(Prescription.doctor_id == user.user_id)
            .order_by(desc(Prescription.issued_at))
        )
    items = db.scalars(stmt).all()
    return [_serialize_prescription(db, p) for p in items]


def _verify_doctor_patient_relationship(
    db: Session,
    *,
    doctor_id: str,
    patient_id: str,
    consultation_id: str | None = None,
    query_id: str | None = None,
) -> None:
    if consultation_id:
        sess = db.get(ConsultationSession, consultation_id)
        if sess is None or sess.doctor_id != doctor_id or sess.patient_id != patient_id:
            raise HTTPException(status_code=403, detail="Doctor is not authorized for this consultation/patient.")
        return
    if query_id:
        q = db.get(PatientQuery, query_id)
        if q is not None and q.doctor_id == doctor_id and q.patient_id == patient_id:
            return
    rel = db.scalar(
        select(Appointment.id).where(
            Appointment.doctor_id == doctor_id,
            Appointment.patient_id == patient_id,
            Appointment.deleted_at.is_(None),
            Appointment.status.in_(["confirmed", "in_progress", "completed"]),
        )
    ) or db.scalar(
        select(ConsultationSession.id).where(
            ConsultationSession.doctor_id == doctor_id,
            ConsultationSession.patient_id == patient_id,
        )
    )
    if rel is None:
        raise HTTPException(
            status_code=403,
            detail="An active or completed consultation relationship is required to prepare or issue a prescription.",
        )


@router.post("", status_code=status.HTTP_201_CREATED)
def create_prescription(
    payload: PrescriptionCreateRequest,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    patient = db.get(Profile, payload.patient_id)
    if patient is None or patient.role != "patient":
        raise HTTPException(status_code=404, detail="Patient not found.")

    _verify_doctor_patient_relationship(
        db,
        doctor_id=user.user_id,
        patient_id=payload.patient_id,
        consultation_id=payload.consultation_id,
    )

    item = Prescription(
        consultation_id=payload.consultation_id,
        patient_id=payload.patient_id,
        doctor_id=user.user_id,
        medicine_name=payload.medicine_name.strip(),
        dosage=payload.dosage.strip(),
        frequency=payload.frequency.strip(),
        duration=payload.duration.strip(),
        instructions=payload.instructions.strip() if payload.instructions else None,
        status="issued",
    )
    db.add(item)
    db.flush()
    _record_version(db, item, version_type="doctor_issued", actor_id=user.user_id, actor_role="doctor")

    notif = create_notification(
        db,
        recipient_id=payload.patient_id,
        event_type="prescription.issued",
        title="New prescription available",
        body=f"{user.full_name or 'Your doctor'} issued a prescription for {item.medicine_name}.",
        related_resource_type="prescription",
        related_resource_id=item.id,
    )
    db.commit()
    db.refresh(item)
    background_tasks.add_task(dispatch_notification, notif)
    return _serialize_prescription(db, item)


@router.post("/ai-draft", status_code=status.HTTP_201_CREATED)
def create_ai_draft_prescription(
    payload: PrescriptionAiDraftRequest,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    """
    Create an UNPUBLISHED AI-assisted prescription draft (`status='draft'`).
    Never invents unsafe dosages: flags missing allergies/DOB/weight explicitly for clinician entry.
    """
    patient = db.get(Profile, payload.patient_id)
    if patient is None or patient.role != "patient":
        raise HTTPException(status_code=404, detail="Patient not found.")

    _verify_doctor_patient_relationship(
        db,
        doctor_id=user.user_id,
        patient_id=payload.patient_id,
        consultation_id=payload.consultation_id,
        query_id=payload.query_id,
    )

    pp = db.get(PatientProfile, payload.patient_id)
    missing_flags: list[str] = []
    if pp is None or not pp.allergies:
        missing_flags.append("Allergies unrecorded")
    if pp is None or not pp.date_of_birth:
        missing_flags.append("DOB/Age unrecorded")
    if pp is None or not pp.weight_kg:
        missing_flags.append("Weight unrecorded")

    q = db.get(PatientQuery, payload.query_id) if payload.query_id else None
    complaint = q.title if q else (payload.clinical_note or "Clinician review required")
    safety_note = (
        f"[AI DRAFT — NOT PUBLISHED] Context: {complaint}. "
        + (f"SAFETY CHECK — Missing data: {', '.join(missing_flags)}. " if missing_flags else "")
        + "Treating doctor must select exact medication, strength, dose, frequency, and duration before publishing."
    )

    item = Prescription(
        consultation_id=payload.consultation_id,
        patient_id=payload.patient_id,
        doctor_id=user.user_id,
        medicine_name="Clinician Selection Required (AI Draft)",
        dosage="VERIFY DOSE",
        frequency="VERIFY FREQUENCY",
        duration="VERIFY DURATION",
        instructions=safety_note,
        status="draft",
    )
    db.add(item)
    db.flush()
    _record_version(db, item, version_type="ai_draft", actor_id=user.user_id, actor_role="ai_assistant")
    db.commit()
    db.refresh(item)
    return _serialize_prescription(db, item)


@router.put("/{prescription_id}")
def update_prescription(
    prescription_id: str,
    payload: PrescriptionUpdateRequest,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    item = db.get(Prescription, prescription_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Prescription not found.")
    if item.doctor_id != user.user_id:
        raise HTTPException(status_code=403, detail="Only the authoring doctor may edit this prescription.")

    if payload.medicine_name is not None:
        item.medicine_name = payload.medicine_name.strip()
    if payload.dosage is not None:
        item.dosage = payload.dosage.strip()
    if payload.frequency is not None:
        item.frequency = payload.frequency.strip()
    if payload.duration is not None:
        item.duration = payload.duration.strip()
    if payload.instructions is not None:
        item.instructions = payload.instructions.strip()

    _record_version(db, item, version_type="doctor_edited", actor_id=user.user_id, actor_role="doctor")
    db.commit()
    db.refresh(item)
    return _serialize_prescription(db, item)


@router.post("/{prescription_id}/publish")
def publish_prescription(
    prescription_id: str,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    item = db.get(Prescription, prescription_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Prescription not found.")
    if item.doctor_id != user.user_id:
        raise HTTPException(status_code=403, detail="Only the treating doctor may publish this prescription.")
    if "VERIFY " in item.dosage.upper() or "Clinician Selection Required" in item.medicine_name:
        raise HTTPException(
            status_code=400,
            detail="Edit and replace all AI draft placeholders with verified medication & dosage before publishing.",
        )

    item.status = "published"
    item.issued_at = utc_now()
    _record_version(db, item, version_type="doctor_published", actor_id=user.user_id, actor_role="doctor")
    notif = create_notification(
        db,
        recipient_id=item.patient_id,
        event_type="prescription.published",
        title="Doctor-approved prescription published",
        body=f"{user.full_name or 'Your doctor'} approved and published your prescription for {item.medicine_name}.",
        related_resource_type="prescription",
        related_resource_id=item.id,
    )
    db.commit()
    db.refresh(item)
    background_tasks.add_task(dispatch_notification, notif)
    return _serialize_prescription(db, item)


@router.post("/{prescription_id}/reject")
def reject_prescription_draft(
    prescription_id: str,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    item = db.get(Prescription, prescription_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Prescription not found.")
    if item.doctor_id != user.user_id:
        raise HTTPException(status_code=403, detail="Only the treating doctor may reject this draft.")
    item.status = "rejected"
    _record_version(db, item, version_type="doctor_rejected", actor_id=user.user_id, actor_role="doctor")
    db.commit()
    db.refresh(item)
    return _serialize_prescription(db, item)


@router.get("/{prescription_id}/versions")
def list_prescription_versions(
    prescription_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    item = db.get(Prescription, prescription_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Prescription not found.")
    if user.user_id not in (item.doctor_id, item.patient_id):
        raise HTTPException(status_code=403, detail="Unauthorized to view prescription history.")
    if user.role == "patient" and item.status not in PATIENT_VISIBLE_STATUSES:
        raise HTTPException(status_code=403, detail="Draft prescriptions are not accessible to patients.")

    rows = db.scalars(
        select(PrescriptionVersion)
        .where(PrescriptionVersion.prescription_id == prescription_id)
        .order_by(asc(PrescriptionVersion.version_number))
    ).all()
    return [
        {
            "id": r.id,
            "version_number": r.version_number,
            "version_type": r.version_type,
            "actor_role": r.actor_role,
            "snapshot": json.loads(r.snapshot_json),
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]


@router.get("/{prescription_id}/download", response_class=HTMLResponse)
def download_printable_prescription(
    prescription_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> HTMLResponse:
    item = db.get(Prescription, prescription_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Prescription not found.")
    if user.user_id not in (item.doctor_id, item.patient_id):
        raise HTTPException(status_code=403, detail="Unauthorized to download this prescription.")
    if user.role == "patient" and item.status not in PATIENT_VISIBLE_STATUSES:
        raise HTTPException(status_code=403, detail="Unpublished drafts cannot be downloaded by patients.")

    doc = db.get(Profile, item.doctor_id)
    pat = db.get(Profile, item.patient_id)
    page = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>SanketCare Prescription {html.escape(item.id[:8])}</title>
<style>body{{font-family:system-ui,sans-serif;max-width:720px;margin:32px auto;padding:24px;border:1px solid #cbd5e1;border-radius:12px}}
h1{{margin:0 0 4px;color:#0f172a}}.meta{{color:#475569;font-size:13px;margin-bottom:20px}}
table{{width:100%;border-collapse:collapse;margin:16px 0}}th,td{{border:1px solid #e2e8f0;padding:10px;text-align:left;font-size:14px}}
.badge{{display:inline-block;padding:2px 8px;border-radius:99px;background:#ccfbf1;color:#115e59;font-weight:700;font-size:12px}}</style></head>
<body><h1>SanketCare / MED-04 Digital Prescription</h1>
<div class="meta">Rx ID: {html.escape(item.id)} &bull; Status: <span class="badge">{html.escape(item.status.upper())}</span><br>
Doctor: {html.escape(doc.full_name if doc and doc.full_name else 'Clinician')} &bull; Patient: {html.escape(pat.full_name if pat and pat.full_name else 'Patient')}<br>
Consultation: {html.escape(item.consultation_id or 'Direct / Query-linked')} &bull; Issued: {html.escape(item.issued_at.isoformat())}</div>
<table><tr><th>Medication</th><td>{html.escape(item.medicine_name)}</td></tr>
<tr><th>Dosage</th><td>{html.escape(item.dosage)}</td></tr>
<tr><th>Frequency</th><td>{html.escape(item.frequency)}</td></tr>
<tr><th>Duration</th><td>{html.escape(item.duration)}</td></tr>
<tr><th>Instructions</th><td>{html.escape(item.instructions or 'Follow clinician guidance.')}</td></tr></table>
<p style="font-size:12px;color:#64748b">Use your browser Print &rarr; Save as PDF to archive this doctor-approved prescription.</p></body></html>"""
    return HTMLResponse(content=page)
