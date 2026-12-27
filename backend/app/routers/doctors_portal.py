from __future__ import annotations

import hashlib
import json
import secrets
import uuid
from datetime import datetime, time, timezone
from pathlib import Path
from typing import Any

import httpx
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    Header,
    HTTPException,
    Request,
    UploadFile,
    status,
)
from fastapi.responses import FileResponse
from sqlalchemy import desc, or_, select
from sqlalchemy.orm import Session

from ..auth import AuthenticatedUser, get_verified_jwt_claims, require_doctor
from ..config import settings
from ..db import get_db
from ..models import (
    Appointment,
    ConsultationSession,
    DoctorAvailability,
    DoctorProfile,
    DoctorVerificationAudit,
    DoctorVerificationDocument,
    MedicalRecord,
    Notification,
    PatientProfile,
    PatientQuery,
    Prescription,
    Profile,
    utc_now,
)
from ..schemas_api import (
    DoctorAdminVerifyRequest,
    DoctorOnboardRequest,
    DoctorPresenceHeartbeatRequest,
)
from ..services.audit import record_audit_event
from ..services.notifications import create_notification, dispatch_notification
from .profiles import compute_doctor_presence, doctor_can_access_patient_data

router = APIRouter(tags=["doctors-lifecycle-portal"])

ALLOWED_DOC_MIMES = {
    "application/pdf": ".pdf",
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/webp": ".webp",
}
ALLOWED_DOC_TYPES = {"medical_license", "degree_certificate", "government_id", "other"}


def _resolve_verif_dir() -> Path:
    raw = Path(settings.media_storage_dir)
    if not raw.is_absolute():
        backend_root = Path(__file__).resolve().parent.parent.parent
        raw = (backend_root / raw).resolve()
    target = (raw / "doctor_verifications").resolve()
    target.mkdir(parents=True, exist_ok=True)
    return target


def require_admin_api_key(x_admin_key: str | None = Header(default=None, alias="X-Admin-Key")) -> str:
    expected = (settings.admin_api_key or "").strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Administrator verification API key is not configured on this server.",
        )
    if not x_admin_key or not secrets.compare_digest(x_admin_key.strip(), expected):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Authorized administrator credentials required.",
        )
    return "admin_key"


def _sync_supabase_doctor_profile(user_id: str, full_name: str, preferred_language: str) -> None:
    if not settings.supabase_url or not settings.supabase_service_role_key:
        return
    try:
        with httpx.Client(timeout=5.0) as client:
            client.post(
                f"{settings.supabase_url.rstrip('/')}/rest/v1/profiles",
                headers={
                    "apikey": settings.supabase_service_role_key,
                    "Authorization": f"Bearer {settings.supabase_service_role_key}",
                    "Content-Type": "application/json",
                    "Prefer": "resolution=merge-duplicates",
                },
                json={
                    "id": user_id,
                    "role": "doctor",
                    "full_name": full_name,
                    "preferred_language": preferred_language,
                },
            )
    except Exception:
        pass


@router.post("/api/doctors/onboard", status_code=status.HTTP_201_CREATED)
def register_doctor_application(
    payload: DoctorOnboardRequest,
    request: Request,
    claims_and_token: tuple[dict[str, Any], str] = Depends(get_verified_jwt_claims),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """
    Create or update an unverified pending Doctor application for an authenticated user.
    Strictly blocks existing patients from self-promoting and NEVER auto-approves doctors.
    """
    claims, _token = claims_and_token
    user_id = str(claims.get("sub") or "").strip()
    if not user_id:
        raise HTTPException(status_code=401, detail="JWT subject is missing.")
    email = claims.get("email")

    existing_profile = db.get(Profile, user_id)
    if existing_profile is not None:
        if existing_profile.role == "patient":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Patient accounts cannot self-promote to doctor role.",
            )
        dp = db.get(DoctorProfile, user_id)
        if dp is not None and dp.is_verified and dp.verification_status in ("approved", "verified"):
            raise HTTPException(
                status_code=409,
                detail="Verified doctor profile already exists. Use PUT /api/profiles/doctor instead.",
            )

    if existing_profile is None:
        existing_profile = Profile(
            id=user_id,
            role="doctor",
            full_name=payload.full_name.strip(),
            preferred_language=payload.preferred_language.strip().lower() or "en",
            email=email,
            is_active=True,
        )
        db.add(existing_profile)
        db.flush()
    else:
        existing_profile.full_name = payload.full_name.strip()
        existing_profile.preferred_language = payload.preferred_language.strip().lower() or "en"
        if email:
            existing_profile.email = email

    dp = db.get(DoctorProfile, user_id)
    prev_status = dp.verification_status if dp else None
    if dp is None:
        dp = DoctorProfile(
            id=user_id,
            phone=payload.phone.strip() if payload.phone else None,
            specialization=payload.specialization.strip(),
            qualification=payload.qualification.strip(),
            registration_number=payload.registration_number.strip(),
            years_experience=payload.years_experience,
            languages_spoken=json.dumps([l.strip().lower() for l in payload.languages_spoken if l.strip()]),
            consultation_modes=json.dumps(payload.consultation_modes),
            consultation_fee_inr=payload.consultation_fee_inr,
            bio=payload.bio.strip() if payload.bio else None,
            is_verified=False,
            verification_status="verification_pending",
            account_status="active",
            availability_status="offline",
            accepting_appointments=True,
        )
        db.add(dp)
    else:
        dp.phone = payload.phone.strip() if payload.phone else dp.phone
        dp.specialization = payload.specialization.strip()
        dp.qualification = payload.qualification.strip()
        dp.registration_number = payload.registration_number.strip()
        dp.years_experience = payload.years_experience
        dp.languages_spoken = json.dumps([l.strip().lower() for l in payload.languages_spoken if l.strip()])
        dp.consultation_modes = json.dumps(payload.consultation_modes)
        dp.consultation_fee_inr = payload.consultation_fee_inr
        dp.bio = payload.bio.strip() if payload.bio else dp.bio
        dp.is_verified = False
        dp.verification_status = "verification_pending"

    db.add(
        DoctorVerificationAudit(
            doctor_id=user_id,
            previous_status=prev_status or "registered",
            new_status="verification_pending",
            reviewer_id="system:onboarding",
            reason="Doctor submitted credentials for administrator verification.",
        )
    )
    create_notification(
        db,
        recipient_id=user_id,
        event_type="doctor.verification_pending",
        title="Doctor Verification Pending",
        body="Your clinician credentials are queued for administrator approval before public listing.",
        related_resource_type="doctor_profile",
        related_resource_id=user_id,
    )
    record_audit_event(
        db,
        action="doctor_application.submitted",
        resource_type="doctor_profile",
        resource_id=user_id,
        actor_id=user_id,
        actor_role="doctor",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    _sync_supabase_doctor_profile(user_id, existing_profile.full_name or "Doctor", existing_profile.preferred_language)

    return {
        "id": user_id,
        "role": "doctor",
        "verification_status": dp.verification_status,
        "account_status": dp.account_status,
        "is_verified": dp.is_verified,
        "message": "Doctor application submitted cleanly and awaiting administrator verification.",
    }


@router.post("/api/doctors/me/heartbeat")
def doctor_presence_heartbeat(
    payload: DoctorPresenceHeartbeatRequest,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    dp = db.get(DoctorProfile, user.user_id)
    if dp is None:
        dp = DoctorProfile(id=user.user_id)
        db.add(dp)
    if dp.account_status != "active":
        dp.availability_status = "offline"
        dp.last_seen_at = None
        db.commit()
        return {"availability_status": "offline", "is_online": False, "last_seen_at": None}

    dp.availability_status = payload.availability_status
    dp.last_seen_at = None if payload.availability_status == "offline" else utc_now()
    db.commit()
    eff_avail, is_online = compute_doctor_presence(dp)
    return {
        "availability_status": eff_avail,
        "is_online": is_online,
        "last_seen_at": dp.last_seen_at.isoformat() if dp.last_seen_at else None,
    }


@router.get("/api/doctors/me/verification-documents")
def list_my_verification_documents(
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    docs = db.scalars(
        select(DoctorVerificationDocument)
        .where(DoctorVerificationDocument.doctor_id == user.user_id)
        .order_by(desc(DoctorVerificationDocument.created_at))
    ).all()
    audits = db.scalars(
        select(DoctorVerificationAudit)
        .where(DoctorVerificationAudit.doctor_id == user.user_id)
        .order_by(desc(DoctorVerificationAudit.reviewed_at))
    ).all()
    return [
        {
            "id": d.id,
            "document_type": d.document_type,
            "title": d.title,
            "original_filename": d.original_filename,
            "mime_type": d.mime_type,
            "file_size_bytes": d.file_size_bytes,
            "created_at": d.created_at.isoformat(),
            "audit_count": len(audits),
        }
        for d in docs
    ]


@router.post("/api/doctors/me/verification-documents", status_code=status.HTTP_201_CREATED)
async def upload_doctor_verification_document(
    request: Request,
    document_type: str = Form(default="medical_license"),
    title: str = Form(..., min_length=1, max_length=255),
    file: UploadFile = File(...),
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if document_type not in ALLOWED_DOC_TYPES:
        raise HTTPException(status_code=400, detail=f"document_type must be one of {sorted(ALLOWED_DOC_TYPES)}")
    raw_mime = (file.content_type or "").split(";")[0].strip().lower()
    if raw_mime not in ALLOWED_DOC_MIMES:
        raise HTTPException(status_code=400, detail="Upload a PDF, PNG, JPG, or WEBP verification document.")

    raw_bytes = await file.read(settings.max_upload_bytes + 1)
    if len(raw_bytes) == 0 or len(raw_bytes) > settings.max_upload_bytes:
        raise HTTPException(status_code=400, detail="Invalid verification file size.")

    ext = ALLOWED_DOC_MIMES[raw_mime]
    safe_name = f"verif_{user.user_id}_{uuid.uuid4().hex}{ext}"
    (_resolve_verif_dir() / safe_name).write_bytes(raw_bytes)

    doc = DoctorVerificationDocument(
        doctor_id=user.user_id,
        document_type=document_type,
        title=title.strip(),
        file_storage_path=safe_name,
        original_filename=(file.filename or f"{document_type}{ext}")[:255],
        mime_type=raw_mime,
        file_size_bytes=len(raw_bytes),
        checksum_sha256=hashlib.sha256(raw_bytes).hexdigest(),
    )
    db.add(doc)
    dp = db.get(DoctorProfile, user.user_id)
    if dp is not None and dp.verification_status in ("registered", "rejected"):
        dp.verification_status = "verification_pending"

    record_audit_event(
        db,
        action="doctor_verification_doc.uploaded",
        resource_type="doctor_verification_document",
        resource_id=doc.id,
        actor_id=user.user_id,
        actor_role=user.role,
        details={"document_type": document_type},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(doc)
    return {
        "id": doc.id,
        "document_type": doc.document_type,
        "title": doc.title,
        "original_filename": doc.original_filename,
        "mime_type": doc.mime_type,
        "file_size_bytes": doc.file_size_bytes,
        "created_at": doc.created_at.isoformat(),
    }


@router.get("/api/doctors/me/verification-documents/{doc_id}/download")
def download_my_verification_document(
    doc_id: str,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> FileResponse:
    doc = db.get(DoctorVerificationDocument, doc_id)
    if doc is None or doc.doctor_id != user.user_id:
        raise HTTPException(status_code=404, detail="Verification document not found.")
    verif_dir = _resolve_verif_dir()
    target = (verif_dir / doc.file_storage_path).resolve()
    if target.parent != verif_dir or not target.is_file():
        raise HTTPException(status_code=404, detail="Verification file missing on server.")
    return FileResponse(path=str(target), media_type=doc.mime_type, filename=doc.original_filename)


@router.get("/api/doctors/me/dashboard")
def get_doctor_dashboard_summary(
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    now = utc_now()
    today_start = datetime.combine(now.date(), time(0, 0), tzinfo=timezone.utc)
    today_end = datetime.combine(now.date(), time(23, 59, 59), tzinfo=timezone.utc)

    appts = db.scalars(
        select(Appointment).where(
            Appointment.doctor_id == user.user_id,
            Appointment.deleted_at.is_(None),
        )
    ).all()
    queries = db.scalars(
        select(PatientQuery).where(PatientQuery.doctor_id == user.user_id)
    ).all()
    sessions = db.scalars(
        select(ConsultationSession).where(ConsultationSession.doctor_id == user.user_id)
    ).all()
    rxs = db.scalars(
        select(Prescription).where(Prescription.doctor_id == user.user_id)
    ).all()
    avails = db.scalars(
        select(DoctorAvailability).where(
            DoctorAvailability.doctor_id == user.user_id,
            DoctorAvailability.is_active.is_(True),
        )
    ).all()
    notifs = db.scalars(
        select(Notification)
        .where(Notification.recipient_id == user.user_id)
        .order_by(desc(Notification.created_at))
        .limit(10)
    ).all()

    assigned_patients = (
        {a.patient_id for a in appts}
        | {q.patient_id for q in queries}
        | {s.patient_id for s in sessions}
    )

    def _utc(dt: datetime) -> datetime:
        return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)

    todays_appts = [
        a for a in appts
        if today_start <= _utc(a.scheduled_start) <= today_end
        and a.status in ("pending", "confirmed", "in_progress", "scheduled")
    ]
    upcoming_appts = [
        a for a in appts
        if _utc(a.scheduled_start) >= now
        and a.status in ("pending", "confirmed", "in_progress", "scheduled")
    ]
    pending_appts = [a for a in appts if a.status == "pending"]
    pending_queries = [q for q in queries if q.status in ("submitted", "received", "under_review")]
    completed_sessions = [s for s in sessions if s.status == "ended"]
    completed_appts = [a for a in appts if a.status == "completed"]
    rx_consult_ids = {r.consultation_id for r in rxs if r.consultation_id}
    pending_rx_consultations = [
        s for s in completed_sessions if s.id not in rx_consult_ids
    ]

    dp = db.get(DoctorProfile, user.user_id)
    eff_avail, is_online = compute_doctor_presence(dp) if dp else ("offline", False)

    activity: list[dict[str, Any]] = []
    for n in notifs[:8]:
        activity.append(
            {
                "id": n.id,
                "type": n.event_type,
                "title": n.title,
                "description": n.body,
                "timestamp": n.created_at.isoformat(),
                "is_read": n.is_read,
            }
        )

    return {
        "total_assigned_patients": len(assigned_patients),
        "todays_appointments": len(todays_appts),
        "upcoming_appointments": len(upcoming_appts),
        "pending_appointments": len(pending_appts),
        "pending_queries": len(pending_queries),
        "completed_consultations": max(len(completed_sessions), len(completed_appts)),
        "pending_prescriptions": len(pending_rx_consultations),
        "total_prescriptions": len(rxs),
        "active_availability_windows": len(avails),
        "unread_notifications": sum(1 for n in notifs if not n.is_read),
        "verification_status": dp.verification_status if dp else "verification_pending",
        "account_status": dp.account_status if dp else "active",
        "availability_status": eff_avail,
        "is_online": is_online,
        "recent_activity": activity,
    }


@router.get("/api/doctors/me/patients")
def list_doctor_assigned_patients(
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    """Return ONLY patients who have a real appointment, query, or consultation relationship with this doctor."""
    appts = db.scalars(
        select(Appointment)
        .where(Appointment.doctor_id == user.user_id, Appointment.deleted_at.is_(None))
        .order_by(desc(Appointment.scheduled_start))
    ).all()
    queries = db.scalars(
        select(PatientQuery).where(PatientQuery.doctor_id == user.user_id)
    ).all()
    sessions = db.scalars(
        select(ConsultationSession).where(ConsultationSession.doctor_id == user.user_id)
    ).all()
    rxs = db.scalars(
        select(Prescription).where(Prescription.doctor_id == user.user_id)
    ).all()

    patient_ids: list[str] = []
    seen: set[str] = set()
    for pid in [a.patient_id for a in appts] + [s.patient_id for s in sessions] + [q.patient_id for q in queries]:
        if pid not in seen:
            seen.add(pid)
            patient_ids.append(pid)

    output: list[dict[str, Any]] = []
    for pid in patient_ids:
        pat = db.get(Profile, pid)
        if pat is None:
            continue
        pp = db.get(PatientProfile, pid)
        consent_ok = doctor_can_access_patient_data(
            db, doctor_id=user.user_id, patient_id=pid, scope="medical_profile"
        )
        pat_appts = [a for a in appts if a.patient_id == pid]
        pat_queries = [q for q in queries if q.patient_id == pid]
        pat_rxs = [r for r in rxs if r.patient_id == pid]
        record_count = (
            len(
                db.scalars(
                    select(MedicalRecord.id).where(
                        MedicalRecord.patient_id == pid,
                        MedicalRecord.deleted_at.is_(None),
                    )
                ).all()
            )
            if consent_ok
            else 0
        )

        output.append(
            {
                "patient_id": pid,
                "full_name": pat.full_name,
                "preferred_language": pat.preferred_language,
                "consent_granted": consent_ok,
                "gender": pp.gender if (pp and consent_ok) else None,
                "blood_group": pp.blood_group if (pp and consent_ok) else None,
                "date_of_birth": pp.date_of_birth.isoformat() if (pp and pp.date_of_birth and consent_ok) else None,
                "allergies": pp.allergies if (pp and consent_ok) else None,
                "existing_conditions": pp.existing_conditions if (pp and consent_ok) else None,
                "current_medications": pp.current_medications if (pp and consent_ok) else None,
                "medical_history": pp.medical_history if (pp and consent_ok) else None,
                "appointments_count": len(pat_appts),
                "queries_count": len(pat_queries),
                "prescriptions_count": len(pat_rxs),
                "medical_records_count": record_count,
                "latest_consultation_id": next(
                    (s.id for s in sessions if s.patient_id == pid and s.status != "ended"),
                    next((s.id for s in sessions if s.patient_id == pid), None),
                ),
                "next_appointment_at": pat_appts[0].scheduled_start.isoformat() if pat_appts else None,
            }
        )
    return output


@router.get("/api/admin/doctors")
def admin_list_doctors(
    status_filter: str | None = None,
    _admin: str = Depends(require_admin_api_key),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    stmt = (
        select(Profile, DoctorProfile)
        .join(DoctorProfile, DoctorProfile.id == Profile.id)
        .where(Profile.role == "doctor")
    )
    if status_filter:
        stmt = stmt.where(DoctorProfile.verification_status == status_filter)
    rows = db.execute(stmt.order_by(desc(DoctorProfile.created_at))).all()
    return [
        {
            "id": prof.id,
            "full_name": prof.full_name,
            "email": prof.email,
            "phone": dp.phone,
            "specialization": dp.specialization,
            "qualification": dp.qualification,
            "registration_number": dp.registration_number,
            "years_experience": dp.years_experience,
            "is_verified": dp.is_verified,
            "verification_status": dp.verification_status,
            "account_status": dp.account_status,
            "rejection_reason": dp.rejection_reason,
            "verified_by": dp.verified_by,
            "verified_at": dp.verified_at.isoformat() if dp.verified_at else None,
            "created_at": dp.created_at.isoformat(),
        }
        for prof, dp in rows
    ]


@router.get("/api/admin/doctors/{doctor_id}/verification-documents")
def admin_list_doctor_documents(
    doctor_id: str,
    _admin: str = Depends(require_admin_api_key),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    docs = db.scalars(
        select(DoctorVerificationDocument).where(DoctorVerificationDocument.doctor_id == doctor_id)
    ).all()
    return [
        {
            "id": d.id,
            "document_type": d.document_type,
            "title": d.title,
            "original_filename": d.original_filename,
            "mime_type": d.mime_type,
            "file_size_bytes": d.file_size_bytes,
            "created_at": d.created_at.isoformat(),
        }
        for d in docs
    ]


@router.post("/api/admin/doctors/{doctor_id}/verify")
def admin_verify_doctor(
    doctor_id: str,
    payload: DoctorAdminVerifyRequest,
    background_tasks: BackgroundTasks,
    _admin: str = Depends(require_admin_api_key),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    prof = db.get(Profile, doctor_id)
    dp = db.get(DoctorProfile, doctor_id)
    if prof is None or prof.role != "doctor" or dp is None:
        raise HTTPException(status_code=404, detail="Doctor profile not found.")

    prev_status = dp.verification_status
    new_status = payload.verification_status
    dp.verification_status = new_status
    dp.is_verified = new_status == "approved"
    if payload.account_status is not None:
        dp.account_status = payload.account_status
    elif new_status == "suspended":
        dp.account_status = "suspended"
    elif new_status == "approved" and dp.account_status == "suspended":
        dp.account_status = "active"

    if new_status == "rejected":
        dp.rejection_reason = payload.reason or "Verification credentials rejected by reviewer."
    elif new_status == "approved":
        dp.rejection_reason = None
        dp.verified_at = utc_now()
        dp.verified_by = payload.reviewer_id or "clinic_admin"

    if payload.notes:
        dp.verification_notes = payload.notes

    audit = DoctorVerificationAudit(
        doctor_id=doctor_id,
        previous_status=prev_status,
        new_status=new_status,
        reviewer_id=payload.reviewer_id or "clinic_admin",
        reason=payload.reason or payload.notes,
    )
    db.add(audit)
    notif = create_notification(
        db,
        recipient_id=doctor_id,
        event_type=f"doctor.verification_{new_status}",
        title=f"Doctor verification status: {new_status.replace('_', ' ').title()}",
        body=payload.reason or payload.notes or f"Your verification status updated to {new_status}.",
        related_resource_type="doctor_profile",
        related_resource_id=doctor_id,
    )
    db.commit()
    background_tasks.add_task(dispatch_notification, notif)
    return {
        "doctor_id": doctor_id,
        "previous_status": prev_status,
        "verification_status": dp.verification_status,
        "account_status": dp.account_status,
        "is_verified": dp.is_verified,
        "verified_by": dp.verified_by,
        "rejection_reason": dp.rejection_reason,
    }
