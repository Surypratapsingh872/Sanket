from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from sqlalchemy import desc, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..auth import AuthenticatedUser, get_current_user, require_doctor, require_patient
from ..config import settings
from ..db import get_db
from ..models import (
    Appointment,
    ConsultationSession,
    DoctorAvailability,
    DoctorProfile,
    Profile,
    utc_now,
)
from ..schemas_api import (
    AppointmentCreateRequest,
    AppointmentOut,
    AppointmentRescheduleRequest,
    AppointmentStatusRequest,
    AvailabilityCreateRequest,
    AvailabilityOut,
    BookableSlotOut,
)
from ..services.notifications import create_notification, dispatch_notification
from .profiles import APPROVED_DOCTOR_STATUSES, is_doctor_discoverable

router = APIRouter(prefix="/api", tags=["appointments"])

ACTIVE_APPOINTMENT_STATUSES = ("pending", "confirmed", "in_progress")


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _serialize_appointment(db: Session, appt: Appointment) -> AppointmentOut:
    patient = db.get(Profile, appt.patient_id)
    doctor = db.get(Profile, appt.doctor_id)
    dp = db.get(DoctorProfile, appt.doctor_id)
    session = db.scalar(
        select(ConsultationSession).where(ConsultationSession.appointment_id == appt.id)
    )
    return AppointmentOut(
        id=appt.id,
        patient_id=appt.patient_id,
        doctor_id=appt.doctor_id,
        patient_name=patient.full_name if patient else None,
        doctor_name=doctor.full_name if doctor else None,
        doctor_specialization=dp.specialization if dp else None,
        consultation_id=session.id if session else None,
        scheduled_start=_ensure_utc(appt.scheduled_start),
        scheduled_end=_ensure_utc(appt.scheduled_end),
        status=appt.status,
        consultation_mode=appt.consultation_mode or "video",
        reason=appt.reason,
        preferred_language=appt.preferred_language,
        cancellation_reason=appt.cancellation_reason,
        created_at=_ensure_utc(appt.created_at),
    )


@router.get("/doctors/{doctor_id}/availability", response_model=list[AvailabilityOut])
def get_doctor_availability(
    doctor_id: str,
    _user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[AvailabilityOut]:
    rows = db.scalars(
        select(DoctorAvailability)
        .where(DoctorAvailability.doctor_id == doctor_id, DoctorAvailability.is_active.is_(True))
        .order_by(DoctorAvailability.specific_date, DoctorAvailability.day_of_week, DoctorAvailability.start_time)
    ).all()
    return [
        AvailabilityOut(
            id=r.id,
            doctor_id=r.doctor_id,
            day_of_week=r.day_of_week,
            specific_date=r.specific_date,
            start_time=r.start_time,
            end_time=r.end_time,
            slot_duration_minutes=r.slot_duration_minutes,
            is_unavailable=r.is_unavailable,
            is_active=r.is_active,
        )
        for r in rows
    ]


@router.post("/doctors/me/availability", response_model=AvailabilityOut, status_code=status.HTTP_201_CREATED)
def create_availability(
    payload: AvailabilityCreateRequest,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> AvailabilityOut:
    if payload.day_of_week is None and payload.specific_date is None:
        raise HTTPException(
            status_code=400,
            detail="Provide either day_of_week (0-6) or specific_date.",
        )
    if payload.start_time >= payload.end_time:
        raise HTTPException(status_code=400, detail="start_time must be earlier than end_time.")

    row = DoctorAvailability(
        doctor_id=user.user_id,
        day_of_week=payload.day_of_week,
        specific_date=payload.specific_date,
        start_time=payload.start_time,
        end_time=payload.end_time,
        slot_duration_minutes=payload.slot_duration_minutes,
        is_unavailable=payload.is_unavailable,
        is_active=True,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return AvailabilityOut(
        id=row.id,
        doctor_id=row.doctor_id,
        day_of_week=row.day_of_week,
        specific_date=row.specific_date,
        start_time=row.start_time,
        end_time=row.end_time,
        slot_duration_minutes=row.slot_duration_minutes,
        is_unavailable=row.is_unavailable,
        is_active=row.is_active,
    )


@router.put("/doctors/me/availability/{slot_id}", response_model=AvailabilityOut)
def update_availability(
    slot_id: str,
    payload: AvailabilityCreateRequest,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> AvailabilityOut:
    row = db.get(DoctorAvailability, slot_id)
    if row is None or row.doctor_id != user.user_id or not row.is_active:
        raise HTTPException(status_code=404, detail="Availability rule not found.")
    if payload.start_time >= payload.end_time:
        raise HTTPException(status_code=400, detail="start_time must be earlier than end_time.")
    row.day_of_week = payload.day_of_week
    row.specific_date = payload.specific_date
    row.start_time = payload.start_time
    row.end_time = payload.end_time
    row.slot_duration_minutes = payload.slot_duration_minutes
    row.is_unavailable = payload.is_unavailable
    db.commit()
    db.refresh(row)
    return AvailabilityOut(
        id=row.id,
        doctor_id=row.doctor_id,
        day_of_week=row.day_of_week,
        specific_date=row.specific_date,
        start_time=row.start_time,
        end_time=row.end_time,
        slot_duration_minutes=row.slot_duration_minutes,
        is_unavailable=row.is_unavailable,
        is_active=row.is_active,
    )


@router.delete("/doctors/me/availability/{slot_id}")
def delete_availability(
    slot_id: str,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    row = db.get(DoctorAvailability, slot_id)
    if row is None or row.doctor_id != user.user_id:
        raise HTTPException(status_code=404, detail="Availability rule not found.")
    row.is_active = False
    db.commit()
    return {"deleted": True}


@router.get("/doctors/{doctor_id}/slots", response_model=list[BookableSlotOut])
def get_doctor_bookable_slots(
    doctor_id: str,
    target_date: date = Query(...),
    _user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[BookableSlotOut]:
    doc_profile = db.get(DoctorProfile, doctor_id)
    doc_user = db.get(Profile, doctor_id)
    if (
        doc_profile is None
        or not is_doctor_discoverable(doc_user, doc_profile)
        or not doc_profile.accepting_appointments
    ):
        return []

    weekday = target_date.weekday()
    rules = db.scalars(
        select(DoctorAvailability).where(
            DoctorAvailability.doctor_id == doctor_id,
            DoctorAvailability.is_active.is_(True),
            or_(
                DoctorAvailability.specific_date == target_date,
                DoctorAvailability.day_of_week == weekday,
            ),
        )
    ).all()
    if not rules:
        return []

    # Collect unavailable intervals for target_date first
    unavailable_windows: list[tuple[datetime, datetime]] = []
    available_rules: list[DoctorAvailability] = []
    for r in rules:
        sh, sm = map(int, r.start_time.split(":"))
        eh, em = map(int, r.end_time.split(":"))
        win_start = datetime.combine(target_date, time(sh, sm), tzinfo=timezone.utc)
        win_end = datetime.combine(target_date, time(eh, em), tzinfo=timezone.utc)
        if r.is_unavailable:
            unavailable_windows.append((win_start, win_end))
        else:
            available_rules.append(r)

    day_start = datetime.combine(target_date, time(0, 0), tzinfo=timezone.utc)
    day_end = day_start + timedelta(days=1)
    booked = db.scalars(
        select(Appointment).where(
            Appointment.doctor_id == doctor_id,
            Appointment.deleted_at.is_(None),
            Appointment.status.in_(ACTIVE_APPOINTMENT_STATUSES),
            Appointment.scheduled_start >= day_start,
            Appointment.scheduled_start < day_end,
        )
    ).all()
    booked_ranges = [(_ensure_utc(a.scheduled_start), _ensure_utc(a.scheduled_end)) for a in booked]

    now = utc_now()
    seen_starts: set[datetime] = set()
    slots: list[BookableSlotOut] = []
    for r in available_rules:
        sh, sm = map(int, r.start_time.split(":"))
        eh, em = map(int, r.end_time.split(":"))
        cursor = datetime.combine(target_date, time(sh, sm), tzinfo=timezone.utc)
        end_dt = datetime.combine(target_date, time(eh, em), tzinfo=timezone.utc)
        step = timedelta(minutes=r.slot_duration_minutes)
        while cursor + step <= end_dt:
            slot_end = cursor + step
            if cursor not in seen_starts and cursor > now - timedelta(minutes=5):
                blocked_unavailable = any(cursor < u_end and slot_end > u_start for u_start, u_end in unavailable_windows)
                is_booked = any(cursor < b_end and slot_end > b_start for b_start, b_end in booked_ranges)
                if not blocked_unavailable:
                    seen_starts.add(cursor)
                    slots.append(
                        BookableSlotOut(
                            start_at=cursor,
                            end_at=slot_end,
                            available=not is_booked,
                        )
                    )
            cursor = slot_end

    slots.sort(key=lambda s: s.start_at)
    return slots


@router.post("/appointments", response_model=AppointmentOut, status_code=status.HTTP_201_CREATED)
def book_appointment(
    payload: AppointmentCreateRequest,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> AppointmentOut:
    doc = db.get(Profile, payload.doctor_id)
    doc_meta = db.get(DoctorProfile, payload.doctor_id)
    if doc is None or doc.role != "doctor" or doc_meta is None:
        raise HTTPException(status_code=404, detail="Selected doctor not found.")
    if doc_meta.account_status != "active" or (
        settings.require_doctor_verification
        and (not doc_meta.is_verified or doc_meta.verification_status not in APPROVED_DOCTOR_STATUSES)
    ):
        raise HTTPException(
            status_code=403,
            detail="Only approved active doctors can accept new patient bookings.",
        )
    if not doc_meta.accepting_appointments:
        raise HTTPException(status_code=400, detail="Selected doctor is not accepting appointments.")

    start_utc = _ensure_utc(payload.scheduled_start)
    end_utc = _ensure_utc(payload.scheduled_end) if payload.scheduled_end else start_utc + timedelta(minutes=30)
    if end_utc <= start_utc:
        raise HTTPException(status_code=400, detail="Appointment end time must be after start time.")
    if start_utc < utc_now() - timedelta(minutes=10):
        raise HTTPException(status_code=400, detail="Cannot book an appointment in the past.")

    # Verify slot overlap safely inside DB transaction + unique index guard
    overlap = db.scalar(
        select(Appointment.id).where(
            Appointment.doctor_id == payload.doctor_id,
            Appointment.deleted_at.is_(None),
            Appointment.status.in_(ACTIVE_APPOINTMENT_STATUSES),
            Appointment.scheduled_start < end_utc,
            Appointment.scheduled_end > start_utc,
        )
    )
    if overlap is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Selected slot is already booked. Please choose another available time.",
        )

    appt = Appointment(
        patient_id=user.user_id,
        doctor_id=payload.doctor_id,
        scheduled_start=start_utc,
        scheduled_end=end_utc,
        status="confirmed",
        consultation_mode=payload.consultation_mode,
        reason=payload.reason.strip() if payload.reason else None,
        preferred_language=(payload.preferred_language or user.preferred_language or "en").lower(),
    )
    db.add(appt)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This appointment slot was just booked by another patient.",
        ) from exc

    session = ConsultationSession(
        appointment_id=appt.id,
        patient_id=user.user_id,
        doctor_id=payload.doctor_id,
        status="initiated",
    )
    db.add(session)

    doc_notif = create_notification(
        db,
        recipient_id=payload.doctor_id,
        event_type="appointment.booked",
        title="New appointment booked",
        body=f"{user.full_name or 'A patient'} booked a consultation for {start_utc.strftime('%Y-%m-%d %H:%M UTC')}.",
        related_resource_type="appointment",
        related_resource_id=appt.id,
    )
    pat_notif = create_notification(
        db,
        recipient_id=user.user_id,
        event_type="appointment.confirmed",
        title="Appointment confirmed",
        body=f"Consultation with {doc.full_name or 'Doctor'} confirmed for {start_utc.strftime('%Y-%m-%d %H:%M UTC')}.",
        related_resource_type="appointment",
        related_resource_id=appt.id,
    )
    db.commit()
    db.refresh(appt)
    background_tasks.add_task(dispatch_notification, doc_notif)
    background_tasks.add_task(dispatch_notification, pat_notif)
    return _serialize_appointment(db, appt)


@router.post("/appointments/book-and-start", status_code=status.HTTP_201_CREATED)
def book_and_start_demo_instant_consultation(
    payload: AppointmentCreateRequest,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    """
    Hackathon / Development DEMO INSTANT MODE:
    Atomically books the selected slot AND immediately creates an active `requested`
    consultation request so patient and doctor do not wait until the slot's future clock time.
    Gated behind DEMO_INSTANT_CONSULTATION=true.
    """
    if not settings.demo_instant_consultation:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="DEMO_INSTANT_CONSULTATION is disabled. Use normal scheduled booking or CALL NOW.",
        )

    doc = db.get(Profile, payload.doctor_id)
    doc_meta = db.get(DoctorProfile, payload.doctor_id)
    if doc is None or doc.role != "doctor" or doc_meta is None:
        raise HTTPException(status_code=404, detail="Selected doctor not found.")
    if doc_meta.account_status != "active" or (
        settings.require_doctor_verification
        and (not doc_meta.is_verified or doc_meta.verification_status not in APPROVED_DOCTOR_STATUSES)
    ):
        raise HTTPException(
            status_code=403,
            detail="Only approved active doctors can accept instant demo bookings.",
        )
    if not doc_meta.accepting_appointments:
        raise HTTPException(status_code=400, detail="Selected doctor is not accepting appointments.")

    start_utc = _ensure_utc(payload.scheduled_start)
    end_utc = _ensure_utc(payload.scheduled_end) if payload.scheduled_end else start_utc + timedelta(minutes=30)
    if end_utc <= start_utc:
        raise HTTPException(status_code=400, detail="Appointment end time must be after start time.")
    if start_utc < utc_now() - timedelta(minutes=10):
        raise HTTPException(status_code=400, detail="Cannot book an expired slot in the past.")

    overlap = db.scalar(
        select(Appointment.id).where(
            Appointment.doctor_id == payload.doctor_id,
            Appointment.deleted_at.is_(None),
            Appointment.status.in_(ACTIVE_APPOINTMENT_STATUSES),
            Appointment.scheduled_start < end_utc,
            Appointment.scheduled_end > start_utc,
        )
    )
    if overlap is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Selected slot is already booked. Please choose another available time.",
        )

    now = utc_now()
    duration_minutes = max(1, int((end_utc - start_utc).total_seconds() // 60))
    appt = Appointment(
        patient_id=user.user_id,
        doctor_id=payload.doctor_id,
        scheduled_start=start_utc,
        scheduled_end=end_utc,
        status="confirmed",
        consultation_mode=payload.consultation_mode,
        reason=payload.reason.strip() if payload.reason else None,
        preferred_language=(payload.preferred_language or user.preferred_language or "en").lower(),
    )
    db.add(appt)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This appointment slot was just booked by another patient.",
        ) from exc

    session = ConsultationSession(
        appointment_id=appt.id,
        patient_id=user.user_id,
        doctor_id=payload.doctor_id,
        status="requested",
        consultation_mode=payload.consultation_mode,
        request_note=(
            f"[DEMO INSTANT MODE • {duration_minutes} min] "
            + (payload.reason.strip() if payload.reason else "Immediate booked consultation request")
        ),
        requested_at=now,
    )
    db.add(session)
    db.flush()

    doc_notif = create_notification(
        db,
        recipient_id=payload.doctor_id,
        event_type="consultation.incoming_call",
        title="Incoming DEMO INSTANT Booking & Call",
        body=f"{user.full_name or 'A patient'} booked a {duration_minutes}-min slot and requested to start immediately.",
        related_resource_type="consultation",
        related_resource_id=session.id,
    )
    pat_notif = create_notification(
        db,
        recipient_id=user.user_id,
        event_type="appointment.confirmed",
        title="DEMO INSTANT booking confirmed — waiting for doctor",
        body="Your slot is reserved and the doctor has been notified to start the call immediately.",
        related_resource_type="consultation",
        related_resource_id=session.id,
    )
    db.commit()
    db.refresh(appt)
    db.refresh(session)
    background_tasks.add_task(dispatch_notification, doc_notif)
    background_tasks.add_task(dispatch_notification, pat_notif)

    return {
        "appointment": _serialize_appointment(db, appt).model_dump(mode="json"),
        "consultation_id": session.id,
        "consultation_status": session.status,
        "demo_instant_mode": True,
        "duration_minutes": duration_minutes,
    }


@router.get("/appointments", response_model=list[AppointmentOut])
def list_my_appointments(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[AppointmentOut]:
    col = Appointment.patient_id if user.role == "patient" else Appointment.doctor_id
    rows = db.scalars(
        select(Appointment)
        .where(col == user.user_id, Appointment.deleted_at.is_(None))
        .order_by(desc(Appointment.scheduled_start))
    ).all()
    return [_serialize_appointment(db, r) for r in rows]


@router.post("/appointments/{appointment_id}/status", response_model=AppointmentOut)
def update_appointment_status(
    appointment_id: str,
    payload: AppointmentStatusRequest,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AppointmentOut:
    appt = db.get(Appointment, appointment_id)
    if appt is None or appt.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Appointment not found.")
    if user.user_id not in (appt.patient_id, appt.doctor_id):
        raise HTTPException(status_code=403, detail="Unauthorized to modify this appointment.")

    if user.role == "patient" and payload.status != "cancelled":
        raise HTTPException(status_code=403, detail="Patients may only cancel appointments.")

    if user.role == "doctor":
        doc_meta = db.get(DoctorProfile, user.user_id)
        if doc_meta is None or doc_meta.account_status != "active":
            raise HTTPException(status_code=403, detail="Inactive or suspended doctors cannot modify appointments.")
        if payload.status == "confirmed" and appt.status != "confirmed":
            overlap = db.scalar(
                select(Appointment.id).where(
                    Appointment.doctor_id == appt.doctor_id,
                    Appointment.id != appt.id,
                    Appointment.deleted_at.is_(None),
                    Appointment.status.in_(ACTIVE_APPOINTMENT_STATUSES),
                    Appointment.scheduled_start < appt.scheduled_end,
                    Appointment.scheduled_end > appt.scheduled_start,
                )
            )
            if overlap is not None:
                raise HTTPException(
                    status_code=409,
                    detail="Cannot confirm appointment: another overlapping consultation is active.",
                )

    appt.status = payload.status
    if payload.status in ("cancelled", "rejected") and payload.reason:
        appt.cancellation_reason = payload.reason.strip()

    recipient = appt.doctor_id if user.user_id == appt.patient_id else appt.patient_id
    notif = create_notification(
        db,
        recipient_id=recipient,
        event_type=f"appointment.{payload.status}",
        title=f"Appointment {payload.status}",
        body=f"Appointment scheduled at {_ensure_utc(appt.scheduled_start).strftime('%Y-%m-%d %H:%M UTC')} was marked {payload.status}.",
        related_resource_type="appointment",
        related_resource_id=appt.id,
    )
    db.commit()
    db.refresh(appt)
    background_tasks.add_task(dispatch_notification, notif)
    return _serialize_appointment(db, appt)



@router.post("/appointments/{appointment_id}/reschedule", response_model=AppointmentOut)
def reschedule_appointment(
    appointment_id: str,
    payload: AppointmentRescheduleRequest,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AppointmentOut:
    appt = db.get(Appointment, appointment_id)
    if appt is None or appt.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Appointment not found.")
    if user.user_id not in (appt.patient_id, appt.doctor_id):
        raise HTTPException(status_code=403, detail="Unauthorized to reschedule this appointment.")
    if appt.status in ("completed", "cancelled", "rejected"):
        raise HTTPException(status_code=400, detail=f"Cannot reschedule a {appt.status} appointment.")

    duration = appt.scheduled_end - appt.scheduled_start
    new_start = _ensure_utc(payload.new_scheduled_start)
    new_end = _ensure_utc(payload.new_scheduled_end) if payload.new_scheduled_end else new_start + duration
    if new_start < utc_now() - timedelta(minutes=10):
        raise HTTPException(status_code=400, detail="Cannot reschedule into the past.")

    overlap = db.scalar(
        select(Appointment.id).where(
            Appointment.doctor_id == appt.doctor_id,
            Appointment.id != appt.id,
            Appointment.deleted_at.is_(None),
            Appointment.status.in_(ACTIVE_APPOINTMENT_STATUSES),
            Appointment.scheduled_start < new_end,
            Appointment.scheduled_end > new_start,
        )
    )
    if overlap is not None:
        raise HTTPException(status_code=409, detail="Requested new slot is already booked.")

    appt.status = "rescheduled"
    appt.cancellation_reason = payload.reason
    new_appt = Appointment(
        patient_id=appt.patient_id,
        doctor_id=appt.doctor_id,
        scheduled_start=new_start,
        scheduled_end=new_end,
        status="confirmed",
        consultation_mode=appt.consultation_mode,
        reason=appt.reason,
        preferred_language=appt.preferred_language,
        rescheduled_from_id=appt.id,
    )
    db.add(new_appt)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Requested new slot conflict.") from exc

    session = ConsultationSession(
        appointment_id=new_appt.id,
        patient_id=new_appt.patient_id,
        doctor_id=new_appt.doctor_id,
        status="scheduled",
    )
    db.add(session)

    recipient = appt.doctor_id if user.user_id == appt.patient_id else appt.patient_id
    notif = create_notification(
        db,
        recipient_id=recipient,
        event_type="appointment.rescheduled",
        title="Appointment rescheduled",
        body=f"Appointment moved to {new_start.strftime('%Y-%m-%d %H:%M UTC')}.",
        related_resource_type="appointment",
        related_resource_id=new_appt.id,
    )
    db.commit()
    db.refresh(new_appt)
    background_tasks.add_task(dispatch_notification, notif)
    return _serialize_appointment(db, new_appt)
