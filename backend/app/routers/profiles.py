from __future__ import annotations

import json
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import desc, or_, select
from sqlalchemy.orm import Session

from ..auth import AuthenticatedUser, get_current_user, require_doctor, require_patient
from ..config import settings
from ..db import get_db
from ..models import (
    Appointment,
    AuditLog,
    ConsultationSession,
    DoctorFollow,
    DoctorProfile,
    DoctorVerificationAudit,
    PatientConsent,
    PatientProfile,
    PatientQuery,
    Profile,
    utc_now,
)
from ..schemas_api import (
    ConsentOut,
    ConsentUpdateRequest,
    DoctorProfileUpdateRequest,
    DoctorPublicSummary,
    PatientProfileUpdateRequest,
)
from ..services.audit import record_audit_event

router = APIRouter(prefix="/api", tags=["profiles-consents"])

APPROVED_DOCTOR_STATUSES = ("approved", "verified")


def _ensure_utc(dt):
    from datetime import timezone
    if dt is None:
        return None
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def is_doctor_discoverable(profile: Profile | None, doc: DoctorProfile | None) -> bool:
    if (
        profile is None
        or profile.role != "doctor"
        or not profile.is_active
        or doc is None
        or doc.account_status != "active"
    ):
        return False
    if not settings.require_doctor_verification:
        return True
    return bool(doc.is_verified and doc.verification_status in APPROVED_DOCTOR_STATUSES)


def compute_doctor_presence(doc: DoctorProfile) -> tuple[str, bool]:
    """Compute effective availability_status and online boolean using presence TTL."""
    if doc.availability_status == "offline" or doc.last_seen_at is None:
        return ("offline", False)
    age_sec = (utc_now() - _ensure_utc(doc.last_seen_at)).total_seconds()
    if age_sec > settings.doctor_presence_ttl_seconds:
        return ("offline", False)
    return (doc.availability_status or "online", True)


def _safe_json_loads(raw: str | None, fallback: Any) -> Any:
    if not raw:
        return fallback
    try:
        return json.loads(raw)
    except Exception:
        return fallback


def doctor_can_access_patient_data(
    db: Session,
    *,
    doctor_id: str,
    patient_id: str,
    scope: str = "medical_profile",
) -> bool:
    has_relationship = db.scalar(
        select(Appointment.id).where(
            Appointment.doctor_id == doctor_id,
            Appointment.patient_id == patient_id,
            Appointment.deleted_at.is_(None),
            Appointment.status.in_(["pending", "confirmed", "in_progress", "completed"]),
        )
    ) or db.scalar(
        select(ConsultationSession.id).where(
            ConsultationSession.doctor_id == doctor_id,
            ConsultationSession.patient_id == patient_id,
        )
    ) or db.scalar(
        select(PatientQuery.id).where(
            PatientQuery.doctor_id == doctor_id,
            PatientQuery.patient_id == patient_id,
        )
    )
    if not has_relationship:
        return False

    explicit_consent = db.scalar(
        select(PatientConsent).where(
            PatientConsent.patient_id == patient_id,
            PatientConsent.scope == scope,
            PatientConsent.granted.is_(True),
            PatientConsent.revoked_at.is_(None),
            or_(PatientConsent.doctor_id == doctor_id, PatientConsent.doctor_id.is_(None)),
        )
    )
    if explicit_consent is not None:
        return True

    if scope == "medical_profile":
        pp = db.get(PatientProfile, patient_id)
        return bool(pp and pp.consent_to_share_records)
    return False


@router.get("/profiles/me")
def get_my_profile(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    profile = db.get(Profile, user.user_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Profile not found.")

    base = {
        "id": profile.id,
        "role": profile.role,
        "full_name": profile.full_name,
        "preferred_language": profile.preferred_language,
        "email": profile.email,
        "created_at": profile.created_at.isoformat(),
        "updated_at": profile.updated_at.isoformat(),
    }
    if profile.role == "patient":
        pp = db.get(PatientProfile, profile.id)
        if pp is None:
            pp = PatientProfile(id=profile.id)
            db.add(pp)
            db.commit()
            db.refresh(pp)
        base["patient_profile"] = {
            "date_of_birth": pp.date_of_birth.isoformat() if pp.date_of_birth else None,
            "gender": pp.gender,
            "blood_group": pp.blood_group,
            "height_cm": pp.height_cm,
            "weight_kg": pp.weight_kg,
            "has_avatar": bool(pp.avatar_storage_path),
            "phone": pp.phone,
            "address": pp.address,
            "accessibility_preferences": _safe_json_loads(pp.accessibility_preferences, {}),
            "emergency_contact_name": pp.emergency_contact_name,
            "emergency_contact_phone": pp.emergency_contact_phone,
            "medical_history": pp.medical_history,
            "allergies": pp.allergies,
            "existing_conditions": pp.existing_conditions,
            "current_medications": pp.current_medications,
            "consent_to_share_records": pp.consent_to_share_records,
        }
    else:
        dp = db.get(DoctorProfile, profile.id)
        if dp is None:
            dp = DoctorProfile(id=profile.id)
            db.add(dp)
            db.commit()
            db.refresh(dp)
        eff_avail, is_online = compute_doctor_presence(dp)
        base["doctor_profile"] = {
            "phone": dp.phone,
            "has_avatar": bool(dp.avatar_storage_path),
            "specialization": dp.specialization,
            "registration_number": dp.registration_number,
            "qualification": dp.qualification,
            "years_experience": dp.years_experience,
            "bio": dp.bio,
            "languages_spoken": _safe_json_loads(dp.languages_spoken, ["en", "hi"]),
            "consultation_modes": _safe_json_loads(dp.consultation_modes, ["video", "isl_assisted_video", "audio"]),
            "consultation_fee_inr": dp.consultation_fee_inr,
            "is_verified": dp.is_verified,
            "verification_status": dp.verification_status,
            "account_status": dp.account_status,
            "availability_status": eff_avail,
            "is_online": is_online,
            "last_seen_at": dp.last_seen_at.isoformat() if dp.last_seen_at else None,
            "rejection_reason": dp.rejection_reason,
            "verification_notes": dp.verification_notes,
            "verified_at": dp.verified_at.isoformat() if dp.verified_at else None,
            "accepting_appointments": dp.accepting_appointments,
        }
    return base


def _resolve_avatar_dir() -> Path:
    raw = Path(settings.media_storage_dir)
    if not raw.is_absolute():
        backend_root = Path(__file__).resolve().parent.parent.parent
        raw = (backend_root / raw).resolve()
    out = (raw / "avatars").resolve()
    out.mkdir(parents=True, exist_ok=True)
    return out


ALLOWED_AVATAR_MIMES = {"image/png": ".png", "image/jpeg": ".jpg", "image/jpg": ".jpg", "image/webp": ".webp"}


@router.post("/profiles/avatar")
async def upload_profile_avatar(
    request: Request,
    file: UploadFile = File(...),
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    raw_mime = (file.content_type or "").split(";")[0].strip().lower()
    if raw_mime not in ALLOWED_AVATAR_MIMES:
        raise HTTPException(status_code=400, detail="Upload a PNG, JPG, or WEBP profile image.")
    data = await file.read(5_000_001)
    if len(data) == 0 or len(data) > 5_000_000:
        raise HTTPException(status_code=400, detail="Profile photo must be between 1 byte and 5 MB.")

    pp = db.get(PatientProfile, user.user_id)
    if pp is None:
        pp = PatientProfile(id=user.user_id)
        db.add(pp)

    avatar_dir = _resolve_avatar_dir()
    ext = ALLOWED_AVATAR_MIMES[raw_mime]
    safe_name = f"{user.user_id}_{uuid.uuid4().hex}{ext}"
    (avatar_dir / safe_name).write_bytes(data)

    pp.avatar_storage_path = safe_name
    record_audit_event(
        db,
        action="patient_profile.avatar_uploaded",
        resource_type="patient_profile",
        resource_id=user.user_id,
        actor_id=user.user_id,
        actor_role=user.role,
        patient_id=user.user_id,
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {"uploaded": True, "has_avatar": True}


@router.get("/profiles/avatar")
def get_my_profile_avatar(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> FileResponse:
    pp = db.get(PatientProfile, user.user_id)
    if pp is None or not pp.avatar_storage_path:
        raise HTTPException(status_code=404, detail="No profile photo uploaded.")
    avatar_dir = _resolve_avatar_dir()
    target = (avatar_dir / pp.avatar_storage_path).resolve()
    if target.parent != avatar_dir or not target.is_file():
        raise HTTPException(status_code=404, detail="Profile photo file missing.")
    return FileResponse(path=str(target))


@router.put("/profiles/patient")
def update_patient_profile(
    payload: PatientProfileUpdateRequest,
    request: Request,
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    profile = db.get(Profile, user.user_id)
    pp = db.get(PatientProfile, user.user_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Profile not found.")
    if pp is None:
        pp = PatientProfile(id=user.user_id)
        db.add(pp)

    if payload.full_name is not None:
        profile.full_name = payload.full_name.strip()
    if payload.preferred_language is not None:
        profile.preferred_language = payload.preferred_language.strip().lower()
    if payload.date_of_birth is not None:
        pp.date_of_birth = payload.date_of_birth
    if payload.gender is not None:
        pp.gender = payload.gender.strip()
    if payload.blood_group is not None:
        pp.blood_group = payload.blood_group.strip().upper()
    if payload.height_cm is not None:
        pp.height_cm = payload.height_cm
    if payload.weight_kg is not None:
        pp.weight_kg = payload.weight_kg
    if payload.phone is not None:
        pp.phone = payload.phone.strip()
    if payload.address is not None:
        pp.address = payload.address.strip()
    if payload.accessibility_preferences is not None:
        pp.accessibility_preferences = json.dumps(payload.accessibility_preferences)
    if payload.emergency_contact_name is not None:
        pp.emergency_contact_name = payload.emergency_contact_name.strip()
    if payload.emergency_contact_phone is not None:
        pp.emergency_contact_phone = payload.emergency_contact_phone.strip()
    if payload.medical_history is not None:
        pp.medical_history = payload.medical_history.strip()
    if payload.allergies is not None:
        pp.allergies = payload.allergies.strip()
    if payload.existing_conditions is not None:
        pp.existing_conditions = payload.existing_conditions.strip()
    if payload.current_medications is not None:
        pp.current_medications = payload.current_medications.strip()
    if payload.consent_to_share_records is not None:
        pp.consent_to_share_records = payload.consent_to_share_records
        now = utc_now()
        consent = db.scalar(
            select(PatientConsent).where(
                PatientConsent.patient_id == user.user_id,
                PatientConsent.doctor_id.is_(None),
                PatientConsent.scope == "medical_profile",
            )
        )
        if consent is None:
            consent = PatientConsent(
                patient_id=user.user_id,
                doctor_id=None,
                scope="medical_profile",
            )
            db.add(consent)
        consent.granted = payload.consent_to_share_records
        if payload.consent_to_share_records:
            consent.granted_at = now
            consent.revoked_at = None
        else:
            consent.revoked_at = now

    record_audit_event(
        db,
        action="patient_profile.updated",
        resource_type="patient_profile",
        resource_id=user.user_id,
        actor_id=user.user_id,
        actor_role=user.role,
        patient_id=user.user_id,
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return get_my_profile(user=user, db=db)


@router.put("/profiles/doctor")
def update_doctor_profile(
    payload: DoctorProfileUpdateRequest,
    request: Request,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if (
        payload.verification_status is not None
        or payload.account_status is not None
        or payload.is_verified is not None
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Doctors cannot modify their own verification_status, account_status, or is_verified fields.",
        )

    profile = db.get(Profile, user.user_id)
    dp = db.get(DoctorProfile, user.user_id)
    if profile is None:
        raise HTTPException(status_code=404, detail="Profile not found.")
    if dp is None:
        dp = DoctorProfile(id=user.user_id)
        db.add(dp)

    if payload.full_name is not None:
        profile.full_name = payload.full_name.strip()
    if payload.preferred_language is not None:
        profile.preferred_language = payload.preferred_language.strip().lower()
    if payload.phone is not None:
        dp.phone = payload.phone.strip()

    # Detect verification-sensitive credential changes after approval -> re-review workflow
    sensitive_changed = False
    if (
        payload.registration_number is not None
        and payload.registration_number.strip() != (dp.registration_number or "")
    ):
        sensitive_changed = True
        dp.registration_number = payload.registration_number.strip()
    if (
        payload.qualification is not None
        and payload.qualification.strip() != (dp.qualification or "")
    ):
        sensitive_changed = True
        dp.qualification = payload.qualification.strip()

    if sensitive_changed and dp.verification_status in APPROVED_DOCTOR_STATUSES:
        prev_status = dp.verification_status
        dp.verification_status = "under_review"
        dp.is_verified = False
        dp.verification_notes = "Credential update (qualification/license) queued for admin re-review."
        db.add(
            DoctorVerificationAudit(
                doctor_id=user.user_id,
                previous_status=prev_status,
                new_status="under_review",
                reviewer_id="system:credential_change",
                reason="Qualification or registration number updated by doctor.",
            )
        )

    if payload.specialization is not None:
        dp.specialization = payload.specialization.strip()
    if payload.years_experience is not None:
        dp.years_experience = payload.years_experience
    if payload.bio is not None:
        dp.bio = payload.bio.strip()
    if payload.languages_spoken is not None:
        dp.languages_spoken = json.dumps(payload.languages_spoken)
    if payload.consultation_modes is not None:
        dp.consultation_modes = json.dumps(payload.consultation_modes)
    if payload.consultation_fee_inr is not None:
        dp.consultation_fee_inr = payload.consultation_fee_inr
    if payload.accepting_appointments is not None:
        dp.accepting_appointments = payload.accepting_appointments
    if payload.availability_status is not None:
        dp.availability_status = payload.availability_status
        dp.last_seen_at = None if payload.availability_status == "offline" else utc_now()

    record_audit_event(
        db,
        action="doctor_profile.updated",
        resource_type="doctor_profile",
        resource_id=user.user_id,
        actor_id=user.user_id,
        actor_role=user.role,
        details={"sensitive_recheck_triggered": sensitive_changed},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return get_my_profile(user=user, db=db)


@router.post("/profiles/doctor/avatar")
async def upload_doctor_avatar(
    request: Request,
    file: UploadFile = File(...),
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    raw_mime = (file.content_type or "").split(";")[0].strip().lower()
    if raw_mime not in ALLOWED_AVATAR_MIMES:
        raise HTTPException(status_code=400, detail="Upload a PNG, JPG, or WEBP profile image.")
    data = await file.read(5_000_001)
    if len(data) == 0 or len(data) > 5_000_000:
        raise HTTPException(status_code=400, detail="Profile photo must be between 1 byte and 5 MB.")

    dp = db.get(DoctorProfile, user.user_id)
    if dp is None:
        dp = DoctorProfile(id=user.user_id)
        db.add(dp)

    avatar_dir = _resolve_avatar_dir()
    ext = ALLOWED_AVATAR_MIMES[raw_mime]
    safe_name = f"doc_{user.user_id}_{uuid.uuid4().hex}{ext}"
    (avatar_dir / safe_name).write_bytes(data)
    dp.avatar_storage_path = safe_name
    record_audit_event(
        db,
        action="doctor_profile.avatar_uploaded",
        resource_type="doctor_profile",
        resource_id=user.user_id,
        actor_id=user.user_id,
        actor_role=user.role,
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {"uploaded": True, "has_avatar": True}


@router.get("/doctors/{doctor_id}/avatar")
def get_doctor_avatar(
    doctor_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> FileResponse:
    prof = db.get(Profile, doctor_id)
    dp = db.get(DoctorProfile, doctor_id)
    is_owner = user.user_id == doctor_id
    if dp is None or not dp.avatar_storage_path:
        raise HTTPException(status_code=404, detail="No doctor photo uploaded.")
    if not is_owner and not is_doctor_discoverable(prof, dp):
        raise HTTPException(status_code=404, detail="Doctor profile not publicly available.")
    avatar_dir = _resolve_avatar_dir()
    target = (avatar_dir / dp.avatar_storage_path).resolve()
    if target.parent != avatar_dir or not target.is_file():
        raise HTTPException(status_code=404, detail="Doctor photo missing.")
    return FileResponse(path=str(target))


def _serialize_doctor_public(
    prof: Profile,
    doc: DoctorProfile,
    *,
    is_following: bool = False,
) -> DoctorPublicSummary:
    langs = [str(l).lower() for l in _safe_json_loads(doc.languages_spoken, ["en", "hi"])]
    modes = [
        str(m).lower()
        for m in _safe_json_loads(doc.consultation_modes, ["video", "isl_assisted_video", "audio"])
    ]
    eff_avail, is_online = compute_doctor_presence(doc)
    return DoctorPublicSummary(
        id=prof.id,
        full_name=prof.full_name,
        preferred_language=prof.preferred_language,
        specialization=doc.specialization,
        qualification=doc.qualification,
        years_experience=doc.years_experience,
        bio=doc.bio,
        languages_spoken=langs,
        consultation_modes=modes,
        consultation_fee_inr=doc.consultation_fee_inr,
        is_verified=bool(doc.is_verified and doc.verification_status in APPROVED_DOCTOR_STATUSES),
        verification_status="approved" if doc.verification_status in APPROVED_DOCTOR_STATUSES else doc.verification_status,
        account_status=doc.account_status,
        availability_status=eff_avail,
        is_online=is_online,
        last_seen_at=doc.last_seen_at,
        has_avatar=bool(doc.avatar_storage_path),
        is_following=is_following,
        accepting_appointments=doc.accepting_appointments,
    )


def _filter_and_serialize_doctors(
    db: Session,
    *,
    q: str | None = None,
    specialization: str | None = None,
    language: str | None = None,
    consultation_mode: str | None = None,
    online_only: bool = False,
    verified_only: bool = True,
    viewer_patient_id: str | None = None,
) -> list[DoctorPublicSummary]:
    stmt = (
        select(Profile, DoctorProfile)
        .join(DoctorProfile, DoctorProfile.id == Profile.id)
        .where(Profile.role == "doctor", Profile.is_active.is_(True))
    )
    if verified_only and settings.require_doctor_verification:
        stmt = stmt.where(
            DoctorProfile.account_status == "active",
            DoctorProfile.is_verified.is_(True),
            DoctorProfile.verification_status.in_(APPROVED_DOCTOR_STATUSES),
        )
    elif verified_only:
        stmt = stmt.where(DoctorProfile.account_status == "active")
    rows = db.execute(stmt).all()

    followed_ids: set[str] = set()
    if viewer_patient_id:
        followed_ids = set(
            db.scalars(
                select(DoctorFollow.doctor_id).where(DoctorFollow.patient_id == viewer_patient_id)
            ).all()
        )

    results: list[DoctorPublicSummary] = []
    q_lower = q.strip().lower() if q else None
    spec_lower = specialization.strip().lower() if specialization else None
    lang_lower = language.strip().lower() if language else None
    mode_lower = consultation_mode.strip().lower() if consultation_mode else None

    for prof, doc in rows:
        summary = _serialize_doctor_public(
            prof, doc, is_following=(prof.id in followed_ids)
        )
        if online_only and not summary.is_online:
            continue
        if spec_lower and spec_lower not in summary.specialization.lower():
            continue
        if lang_lower and lang_lower not in summary.languages_spoken and summary.preferred_language.lower() != lang_lower:
            continue
        if mode_lower and mode_lower not in summary.consultation_modes:
            continue
        if q_lower:
            haystack = f"{summary.full_name or ''} {summary.specialization} {summary.qualification or ''} {summary.bio or ''}".lower()
            if q_lower not in haystack:
                continue
        results.append(summary)
    return results


@router.get("/doctors/verified", response_model=list[DoctorPublicSummary])
def list_verified_doctors(
    q: str | None = None,
    specialization: str | None = None,
    language: str | None = None,
    consultation_mode: str | None = None,
    online_only: bool = False,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[DoctorPublicSummary]:
    """Return ONLY admin-verified active clinicians for patient discovery and booking."""
    return _filter_and_serialize_doctors(
        db,
        q=q,
        specialization=specialization,
        language=language,
        consultation_mode=consultation_mode,
        online_only=online_only,
        verified_only=True,
        viewer_patient_id=user.user_id if user.role == "patient" else None,
    )


@router.get("/doctors/following", response_model=list[DoctorPublicSummary])
def list_followed_doctors(
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> list[DoctorPublicSummary]:
    """Return approved active doctors followed by the authenticated patient."""
    rows = db.execute(
        select(Profile, DoctorProfile)
        .join(DoctorProfile, DoctorProfile.id == Profile.id)
        .join(DoctorFollow, DoctorFollow.doctor_id == Profile.id)
        .where(
            DoctorFollow.patient_id == user.user_id,
            Profile.role == "doctor",
            Profile.is_active.is_(True),
            DoctorProfile.account_status == "active",
            DoctorProfile.is_verified.is_(True),
            DoctorProfile.verification_status.in_(APPROVED_DOCTOR_STATUSES),
        )
        .order_by(desc(DoctorFollow.created_at))
    ).all()
    return [_serialize_doctor_public(prof, doc, is_following=True) for prof, doc in rows]


@router.post("/doctors/{doctor_id}/follow")
def follow_doctor(
    doctor_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    prof = db.get(Profile, doctor_id)
    doc = db.get(DoctorProfile, doctor_id)
    if prof is None or doc is None or not is_doctor_discoverable(prof, doc):
        raise HTTPException(
            status_code=403,
            detail="Only admin-approved active doctors can be followed.",
        )

    existing = db.scalar(
        select(DoctorFollow).where(
            DoctorFollow.patient_id == user.user_id,
            DoctorFollow.doctor_id == doctor_id,
        )
    )
    if existing is None:
        db.add(DoctorFollow(patient_id=user.user_id, doctor_id=doctor_id))
        record_audit_event(
            db,
            action="doctor.followed",
            resource_type="doctor_profile",
            resource_id=doctor_id,
            actor_id=user.user_id,
            actor_role=user.role,
            patient_id=user.user_id,
            ip_address=request.client.host if request.client else None,
        )
        db.commit()
    return {"following": True, "doctor_id": doctor_id}


@router.delete("/doctors/{doctor_id}/follow")
def unfollow_doctor(
    doctor_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    existing = db.scalar(
        select(DoctorFollow).where(
            DoctorFollow.patient_id == user.user_id,
            DoctorFollow.doctor_id == doctor_id,
        )
    )
    if existing is not None:
        db.delete(existing)
        record_audit_event(
            db,
            action="doctor.unfollowed",
            resource_type="doctor_profile",
            resource_id=doctor_id,
            actor_id=user.user_id,
            actor_role=user.role,
            patient_id=user.user_id,
            ip_address=request.client.host if request.client else None,
        )
        db.commit()
    return {"following": False, "doctor_id": doctor_id}


@router.get("/doctors", response_model=list[DoctorPublicSummary])
def list_doctors(
    q: str | None = None,
    specialization: str | None = None,
    language: str | None = None,
    consultation_mode: str | None = None,
    online_only: bool = False,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[DoctorPublicSummary]:
    """Directory endpoint defaulting strictly to admin-verified active clinicians."""
    return _filter_and_serialize_doctors(
        db,
        q=q,
        specialization=specialization,
        language=language,
        consultation_mode=consultation_mode,
        online_only=online_only,
        verified_only=True,
        viewer_patient_id=user.user_id if user.role == "patient" else None,
    )


@router.get("/doctors/{doctor_id}", response_model=DoctorPublicSummary)
def get_verified_doctor_detail(
    doctor_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DoctorPublicSummary:
    prof = db.get(Profile, doctor_id)
    doc = db.get(DoctorProfile, doctor_id)
    if prof is None or doc is None or (user.user_id != doctor_id and not is_doctor_discoverable(prof, doc)):
        raise HTTPException(status_code=404, detail="Verified active doctor profile not found.")
    followed = False
    if user.role == "patient":
        followed = bool(
            db.scalar(
                select(DoctorFollow.id).where(
                    DoctorFollow.patient_id == user.user_id,
                    DoctorFollow.doctor_id == doctor_id,
                )
            )
        )
    return _serialize_doctor_public(prof, doc, is_following=followed)


@router.get("/consents", response_model=list[ConsentOut])
def list_my_consents(
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> list[ConsentOut]:
    items = db.scalars(
        select(PatientConsent).where(PatientConsent.patient_id == user.user_id)
    ).all()
    return [
        ConsentOut(
            id=c.id,
            patient_id=c.patient_id,
            doctor_id=c.doctor_id,
            scope=c.scope,
            granted=c.granted,
            granted_at=c.granted_at,
            revoked_at=c.revoked_at,
            updated_at=c.updated_at,
        )
        for c in items
    ]


@router.put("/consents", response_model=ConsentOut)
def upsert_consent(
    payload: ConsentUpdateRequest,
    request: Request,
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> ConsentOut:
    query = select(PatientConsent).where(
        PatientConsent.patient_id == user.user_id,
        PatientConsent.scope == payload.scope,
    )
    if payload.doctor_id is None:
        query = query.where(PatientConsent.doctor_id.is_(None))
    else:
        doc = db.get(Profile, payload.doctor_id)
        if doc is None or doc.role != "doctor":
            raise HTTPException(status_code=404, detail="Target doctor not found.")
        query = query.where(PatientConsent.doctor_id == payload.doctor_id)

    consent = db.scalar(query)
    if consent is None:
        consent = PatientConsent(
            patient_id=user.user_id,
            doctor_id=payload.doctor_id,
            scope=payload.scope,
        )
        db.add(consent)

    now = utc_now()
    consent.granted = payload.granted
    if payload.granted:
        consent.granted_at = now
        consent.revoked_at = None
    else:
        consent.revoked_at = now

    if payload.scope == "medical_profile" and payload.doctor_id is None:
        pp = db.get(PatientProfile, user.user_id)
        if pp is not None:
            pp.consent_to_share_records = payload.granted

    record_audit_event(
        db,
        action="patient_consent.updated",
        resource_type="patient_consent",
        resource_id=consent.id,
        actor_id=user.user_id,
        actor_role=user.role,
        patient_id=user.user_id,
        details={"scope": payload.scope, "doctor_id": payload.doctor_id, "granted": payload.granted},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(consent)
    return ConsentOut(
        id=consent.id,
        patient_id=consent.patient_id,
        doctor_id=consent.doctor_id,
        scope=consent.scope,
        granted=consent.granted,
        granted_at=consent.granted_at,
        revoked_at=consent.revoked_at,
        updated_at=consent.updated_at,
    )


@router.get("/doctors/patients/{patient_id}")
def doctor_view_patient_summary(
    patient_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    patient = db.get(Profile, patient_id)
    if patient is None or patient.role != "patient":
        raise HTTPException(status_code=404, detail="Patient not found.")

    allowed = doctor_can_access_patient_data(
        db, doctor_id=user.user_id, patient_id=patient_id, scope="medical_profile"
    )
    if not allowed:
        record_audit_event(
            db,
            action="patient_medical_summary.read",
            resource_type="patient_profile",
            resource_id=patient_id,
            actor_id=user.user_id,
            actor_role=user.role,
            patient_id=patient_id,
            outcome="denied",
            details={"reason": "missing_relationship_or_consent"},
            ip_address=request.client.host if request.client else None,
        )
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Patient consent or active consultation relationship is required to view medical records.",
        )

    pp = db.get(PatientProfile, patient_id)
    record_audit_event(
        db,
        action="patient_medical_summary.read",
        resource_type="patient_profile",
        resource_id=patient_id,
        actor_id=user.user_id,
        actor_role=user.role,
        patient_id=patient_id,
        outcome="allowed",
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {
        "patient_id": patient.id,
        "full_name": patient.full_name,
        "preferred_language": patient.preferred_language,
        "accessibility_preferences": _safe_json_loads(pp.accessibility_preferences if pp else None, {}),
        "date_of_birth": pp.date_of_birth.isoformat() if pp and pp.date_of_birth else None,
        "emergency_contact_name": pp.emergency_contact_name if pp else None,
        "medical_history": pp.medical_history if pp else None,
        "allergies": pp.allergies if pp else None,
        "existing_conditions": pp.existing_conditions if pp else None,
        "current_medications": pp.current_medications if pp else None,
    }


@router.get("/audit-logs")
def get_audit_logs(
    limit: int = 50,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    safe_limit = max(1, min(limit, 200))
    if user.role == "patient":
        stmt = select(AuditLog).where(AuditLog.patient_id == user.user_id)
    else:
        stmt = select(AuditLog).where(AuditLog.actor_id == user.user_id)
    rows = db.scalars(stmt.order_by(desc(AuditLog.created_at)).limit(safe_limit)).all()
    return [
        {
            "id": r.id,
            "actor_id": r.actor_id,
            "actor_role": r.actor_role,
            "action": r.action,
            "resource_type": r.resource_type,
            "resource_id": r.resource_id,
            "outcome": r.outcome,
            "details": _safe_json_loads(r.details_json, {}),
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]
