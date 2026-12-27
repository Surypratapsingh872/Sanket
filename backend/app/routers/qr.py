from __future__ import annotations

import hashlib
import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status
from fastapi.responses import JSONResponse
from sqlalchemy import desc, or_, select
from sqlalchemy.orm import Session

from ..auth import AuthenticatedUser, require_doctor, require_patient
from ..config import settings
from ..db import get_db
from ..models import (
    Appointment,
    ConsultationSession,
    PatientConsent,
    PatientProfile,
    Profile,
    QrIdentityToken,
    utc_now,
)
from ..schemas_api import QrVerifyRequest
from ..services.audit import record_audit_event
from ..services.notifications import create_notification, dispatch_notification

router = APIRouter(prefix="/api/qr", tags=["qr-health-identity"])


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


@router.post("/tokens", status_code=status.HTTP_201_CREATED)
def generate_qr_identity_token(
    request: Request,
    ttl_minutes: int | None = None,
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """
    Generate an opaque, revocable, expiring QR identity token for the patient.
    The QR token contains NO medical history, password, or auth secrets.
    """
    effective_ttl = max(1, min(ttl_minutes or settings.qr_token_ttl_minutes, 1440))
    now = utc_now()
    raw_token = f"m04qr_{secrets.token_urlsafe(32)}"
    token_hash = _hash_token(raw_token)
    expires_at = now + timedelta(minutes=effective_ttl)

    row = QrIdentityToken(
        patient_id=user.user_id,
        token_hash=token_hash,
        token_prefix=raw_token[:12],
        expires_at=expires_at,
    )
    db.add(row)
    record_audit_event(
        db,
        action="qr_token.generated",
        resource_type="qr_identity_token",
        resource_id=row.id,
        actor_id=user.user_id,
        actor_role=user.role,
        patient_id=user.user_id,
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(row)

    return {
        "id": row.id,
        "token": raw_token,
        "qr_payload": raw_token,
        "token_prefix": row.token_prefix,
        "expires_at": row.expires_at.isoformat(),
        "ttl_minutes": effective_ttl,
    }


@router.get("/tokens")
def list_my_qr_tokens(
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    now = utc_now()
    rows = db.scalars(
        select(QrIdentityToken)
        .where(QrIdentityToken.patient_id == user.user_id)
        .order_by(desc(QrIdentityToken.created_at))
        .limit(20)
    ).all()
    return [
        {
            "id": r.id,
            "token_prefix": r.token_prefix,
            "expires_at": _ensure_utc(r.expires_at).isoformat(),
            "revoked_at": _ensure_utc(r.revoked_at).isoformat() if r.revoked_at else None,
            "last_scanned_at": _ensure_utc(r.last_scanned_at).isoformat() if r.last_scanned_at else None,
            "is_active": r.revoked_at is None and _ensure_utc(r.expires_at) > now,
            "created_at": _ensure_utc(r.created_at).isoformat(),
        }
        for r in rows
    ]


@router.post("/tokens/{token_id}/revoke")
def revoke_qr_token(
    token_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    row = db.get(QrIdentityToken, token_id)
    if row is None or row.patient_id != user.user_id:
        raise HTTPException(status_code=404, detail="QR token not found.")
    if row.revoked_at is None:
        row.revoked_at = utc_now()
        record_audit_event(
            db,
            action="qr_token.revoked",
            resource_type="qr_identity_token",
            resource_id=row.id,
            actor_id=user.user_id,
            actor_role=user.role,
            patient_id=user.user_id,
            ip_address=request.client.host if request.client else None,
        )
        db.commit()
    return {"id": row.id, "revoked": True, "revoked_at": row.revoked_at.isoformat()}


@router.post("/verify")
def verify_patient_qr_token(
    payload: QrVerifyRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    raw_token = payload.token.strip()
    if raw_token.startswith("med04-qr:"):
        raw_token = raw_token.removeprefix("med04-qr:")
    token_hash = _hash_token(raw_token)
    now = utc_now()

    row = db.scalar(select(QrIdentityToken).where(QrIdentityToken.token_hash == token_hash))
    if row is None:
        record_audit_event(
            db,
            action="qr_token.verify",
            resource_type="qr_identity_token",
            actor_id=user.user_id,
            actor_role=user.role,
            outcome="denied",
            details={"reason": "unknown_token"},
            ip_address=request.client.host if request.client else None,
        )
        db.commit()
        return JSONResponse(
            status_code=404,
            content={"code": "invalid", "detail": "Invalid QR identity token."},
        )

    if row.revoked_at is not None:
        record_audit_event(
            db,
            action="qr_token.verify",
            resource_type="qr_identity_token",
            resource_id=row.id,
            actor_id=user.user_id,
            actor_role=user.role,
            patient_id=row.patient_id,
            outcome="denied",
            details={"reason": "revoked"},
            ip_address=request.client.host if request.client else None,
        )
        db.commit()
        return JSONResponse(
            status_code=403,
            content={"code": "revoked", "detail": "This QR identity token has been revoked by the patient."},
        )

    if _ensure_utc(row.expires_at) <= now:
        record_audit_event(
            db,
            action="qr_token.verify",
            resource_type="qr_identity_token",
            resource_id=row.id,
            actor_id=user.user_id,
            actor_role=user.role,
            patient_id=row.patient_id,
            outcome="denied",
            details={"reason": "expired"},
            ip_address=request.client.host if request.client else None,
        )
        db.commit()
        return JSONResponse(
            status_code=403,
            content={"code": "expired", "detail": "This QR identity token has expired. Ask the patient to refresh it."},
        )

    patient = db.get(Profile, row.patient_id)
    if patient is None:
        raise HTTPException(status_code=404, detail="Patient account not found.")

    row.last_scanned_at = now
    explicit_consent = db.scalar(
        select(PatientConsent).where(
            PatientConsent.patient_id == row.patient_id,
            PatientConsent.scope == "medical_profile",
            PatientConsent.granted.is_(True),
            PatientConsent.revoked_at.is_(None),
            or_(PatientConsent.doctor_id == user.user_id, PatientConsent.doctor_id.is_(None)),
        )
    )
    pp = db.get(PatientProfile, row.patient_id)
    consent_granted = bool(explicit_consent is not None or (pp and pp.consent_to_share_records))

    upcoming_appt = db.scalar(
        select(Appointment)
        .where(
            Appointment.patient_id == row.patient_id,
            Appointment.doctor_id == user.user_id,
            Appointment.deleted_at.is_(None),
            Appointment.status.in_(["confirmed", "in_progress"]),
        )
        .order_by(desc(Appointment.scheduled_start))
    )
    active_sess = None
    if upcoming_appt:
        active_sess = db.scalar(
            select(ConsultationSession).where(ConsultationSession.appointment_id == upcoming_appt.id)
        )

    medical_summary = None
    if consent_granted and pp is not None:
        medical_summary = {
            "allergies": pp.allergies,
            "existing_conditions": pp.existing_conditions,
            "current_medications": pp.current_medications,
            "medical_history": pp.medical_history,
            "emergency_contact_name": pp.emergency_contact_name,
            "accessibility_preferences": json.loads(pp.accessibility_preferences or "{}"),
        }

    record_audit_event(
        db,
        action="qr_token.verify",
        resource_type="qr_identity_token",
        resource_id=row.id,
        actor_id=user.user_id,
        actor_role=user.role,
        patient_id=row.patient_id,
        outcome="allowed",
        details={"consent_granted": consent_granted},
        ip_address=request.client.host if request.client else None,
    )
    notif = create_notification(
        db,
        recipient_id=row.patient_id,
        event_type="qr.scanned",
        title="Your QR Health Identity was verified",
        body=f"Dr. {user.full_name or 'Clinician'} verified your temporary QR health identity.",
        related_resource_type="qr_identity_token",
        related_resource_id=row.id,
    )
    db.commit()
    background_tasks.add_task(dispatch_notification, notif)

    return {
        "verified": True,
        "status": "valid" if consent_granted else "consent_required",
        "patient": {
            "id": patient.id,
            "full_name": patient.full_name,
            "preferred_language": patient.preferred_language,
        },
        "consent_granted": consent_granted,
        "consent_message": (
            "Patient consent verified."
            if consent_granted
            else "Identity verified, but patient medical record sharing consent is not enabled. Request consent before viewing medical history."
        ),
        "medical_summary": medical_summary,
        "appointment_id": upcoming_appt.id if upcoming_appt else None,
        "consultation_id": active_sess.id if active_sess else None,
    }
