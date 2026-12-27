from __future__ import annotations

import asyncio
import json
import time
from collections import defaultdict, deque
from typing import Any

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Body,
    Depends,
    HTTPException,
    WebSocket,
    WebSocketDisconnect,
)
from sqlalchemy import asc, desc, select
from sqlalchemy.orm import Session

from ..auth import (
    AuthenticatedUser,
    get_current_user,
    require_doctor,
    require_patient,
    verify_ws_user,
)
from ..config import settings
from ..db import SessionLocal, get_db
from ..models import (
    Appointment,
    ClinicalMessage,
    ConsultationParticipant,
    ConsultationSession,
    DoctorFollow,
    DoctorProfile,
    MessageTranslation,
    Profile,
    utc_now,
)
from .profiles import APPROVED_DOCTOR_STATUSES, compute_doctor_presence, is_doctor_discoverable
from ..schemas_api import (
    ClinicalMessageCreateRequest,
    ClinicalMessageUpdateRequest,
    ConsultationCallRespondRequest,
    ConsultationConnectionStateRequest,
    ConsultationEndRequest,
    ConsultationUpdateRequest,
    DirectCallRequestCreate,
    RecordingConsentRequest,
)
from ..services.audit import record_audit_event
from ..services.notifications import create_notification, dispatch_notification

router = APIRouter(tags=["consultations-webrtc"])
_INVITE_RATE_WINDOWS: dict[str, deque[float]] = defaultdict(deque)


class SignalingRoomManager:
    """In-memory isolated WebSocket rooms per consultation_id."""

    def __init__(self) -> None:
        self._rooms: dict[str, dict[str, WebSocket]] = defaultdict(dict)
        self._lock = asyncio.Lock()

    async def join(self, consultation_id: str, user_id: str, websocket: WebSocket) -> list[str]:
        async with self._lock:
            room = self._rooms[consultation_id]
            room[user_id] = websocket
            return [uid for uid in room.keys() if uid != user_id]

    async def leave(self, consultation_id: str, user_id: str, websocket: WebSocket) -> None:
        async with self._lock:
            room = self._rooms.get(consultation_id)
            if not room:
                return
            if room.get(user_id) is websocket:
                room.pop(user_id, None)
            if not room:
                self._rooms.pop(consultation_id, None)

    async def broadcast_room(
        self,
        consultation_id: str,
        payload: dict[str, Any],
        *,
        exclude_user_id: str | None = None,
    ) -> None:
        async with self._lock:
            targets = [
                (uid, ws)
                for uid, ws in self._rooms.get(consultation_id, {}).items()
                if uid != exclude_user_id
            ]
        if not targets:
            return
        text = json.dumps(payload, separators=(",", ":"), default=str)
        for uid, ws in targets:
            try:
                await ws.send_text(text)
            except Exception:
                await self.leave(consultation_id, uid, ws)


signaling_rooms = SignalingRoomManager()


def _authorize_consultation(
    db: Session, consultation_id: str, user: AuthenticatedUser
) -> ConsultationSession:
    session = db.get(ConsultationSession, consultation_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Consultation session not found.")
    if user.user_id not in (session.patient_id, session.doctor_id):
        raise HTTPException(
            status_code=403,
            detail="You are not an authorized participant in this consultation.",
        )
    return session


def _verify_session_doctor_active(db: Session, session: ConsultationSession) -> DoctorProfile:
    dp = db.get(DoctorProfile, session.doctor_id)
    if dp is None or dp.account_status != "active":
        raise HTTPException(
            status_code=403,
            detail="Inactive or suspended doctors cannot host consultations.",
        )
    if settings.require_doctor_verification and dp.verification_status not in APPROVED_DOCTOR_STATUSES:
        raise HTTPException(
            status_code=403,
            detail="Inactive, unapproved, or suspended doctors cannot host consultations.",
        )
    return dp


def _serialize_message(msg: ClinicalMessage) -> dict[str, Any]:
    return {
        "id": msg.id,
        "consultation_id": msg.consultation_id,
        "sender_id": msg.sender_id,
        "sender_role": msg.sender_role,
        "source_type": msg.source_type,
        "original_text": msg.original_text,
        "original_language": msg.original_language,
        "raw_prediction": msg.raw_prediction,
        "confidence_score": msg.confidence_score,
        "uncertainty_note": msg.uncertainty_note,
        "is_confirmed": msg.is_confirmed,
        "confirmed_at": msg.confirmed_at.isoformat() if msg.confirmed_at else None,
        "created_at": msg.created_at.isoformat(),
        "translations": [
            {
                "id": t.id,
                "target_language": t.target_language,
                "translated_text": t.translated_text,
                "provider": t.provider,
                "status": t.status,
            }
            for t in msg.translations
        ],
    }


def _serialize_session(db: Session, session: ConsultationSession) -> dict[str, Any]:
    patient = db.get(Profile, session.patient_id)
    doctor = db.get(Profile, session.doctor_id)
    participants = db.scalars(
        select(ConsultationParticipant).where(
            ConsultationParticipant.consultation_id == session.id
        )
    ).all()
    messages = db.scalars(
        select(ClinicalMessage)
        .where(ClinicalMessage.consultation_id == session.id)
        .order_by(asc(ClinicalMessage.created_at))
    ).all()
    return {
        "id": session.id,
        "appointment_id": session.appointment_id,
        "patient_id": session.patient_id,
        "doctor_id": session.doctor_id,
        "patient_name": patient.full_name if patient else None,
        "patient_language": patient.preferred_language if patient else "en",
        "doctor_name": doctor.full_name if doctor else None,
        "doctor_language": doctor.preferred_language if doctor else "en",
        "status": session.status,
        "consultation_mode": session.consultation_mode,
        "is_direct_request": bool(session.appointment_id is None),
        "request_note": session.request_note,
        "requested_at": session.requested_at.isoformat() if session.requested_at else None,
        "created_at": session.created_at.isoformat() if session.created_at else None,
        "accepted_at": session.accepted_at.isoformat() if session.accepted_at else None,
        "started_at": session.started_at.isoformat() if session.started_at else None,
        "ended_at": session.ended_at.isoformat() if session.ended_at else None,
        "termination_reason": session.termination_reason,
        "recording_patient_consent": session.recording_patient_consent,
        "recording_doctor_consent": session.recording_doctor_consent,
        "recording_active": session.recording_active,
        "isl_recognition_enabled": session.isl_recognition_enabled,
        "clinical_notes": session.clinical_notes,
        "summary": session.summary,
        "participants": [
            {
                "user_id": p.user_id,
                "role": p.role,
                "joined_at": p.joined_at.isoformat() if p.joined_at else None,
                "left_at": p.left_at.isoformat() if p.left_at else None,
                "connection_state": p.connection_state,
            }
            for p in participants
        ],
        "messages": [_serialize_message(m) for m in messages],
    }


@router.get("/api/webrtc/ice-config")
def get_webrtc_ice_config(
    _user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    ice_servers: list[dict[str, Any]] = []
    if settings.stun_url_list:
        ice_servers.append({"urls": settings.stun_url_list})

    turn_username = settings.effective_turn_username
    turn_credential = settings.effective_turn_credential
    turn_configured = bool(settings.turn_url_list and turn_username and turn_credential)
    if turn_configured:
        ice_servers.append(
            {
                "urls": settings.turn_url_list,
                "username": turn_username,
                "credential": turn_credential,
            }
        )

    return {
        "iceServers": ice_servers,
        "turnConfigured": turn_configured,
        "networkNotice": (
            "STUN + TURN relay configured for cross-network WebRTC."
            if turn_configured
            else "Only STUN is configured (WEBRTC_TURN_URL / TURN_URLS not set). Calls work on same network/open NAT; restrictive NAT networks require TURN credentials."
        ),
    }


@router.get("/api/consultations")
def list_consultations(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    col = ConsultationSession.patient_id if user.role == "patient" else ConsultationSession.doctor_id
    rows = db.scalars(
        select(ConsultationSession)
        .where(col == user.user_id)
        .order_by(desc(ConsultationSession.created_at))
    ).all()
    return [_serialize_session(db, r) for r in rows]


@router.get("/api/consultations/{consultation_id}")
def get_consultation_detail(
    consultation_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    session = _authorize_consultation(db, consultation_id, user)
    return _serialize_session(db, session)


@router.post("/api/consultations/{consultation_id}/join")
def join_consultation(
    consultation_id: str,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    session = _authorize_consultation(db, consultation_id, user)
    if session.status == "ended":
        raise HTTPException(status_code=400, detail="Consultation has already ended.")
    _verify_session_doctor_active(db, session)

    now = utc_now()
    participant = db.scalar(
        select(ConsultationParticipant).where(
            ConsultationParticipant.consultation_id == consultation_id,
            ConsultationParticipant.user_id == user.user_id,
        )
    )
    if participant is None:
        participant = ConsultationParticipant(
            consultation_id=consultation_id,
            user_id=user.user_id,
            role=user.role,
        )
        db.add(participant)
    participant.joined_at = now
    participant.left_at = None
    participant.connection_state = "joined"

    if session.status in ("scheduled", "rejected", "missed", "cancelled", "failed"):
        session.status = "waiting"
        session.termination_reason = None
    if user.role == "doctor" and session.status in ("initiated", "requested", "ringing"):
        session.status = "accepted"
        if session.accepted_at is None:
            session.accepted_at = now

    if user.role == "patient":
        notif = create_notification(
            db,
            recipient_id=session.doctor_id,
            event_type="consultation.patient_joined",
            title="Patient joined consultation room",
            body=f"{user.full_name or 'Your patient'} entered the live video consultation room.",
            related_resource_type="consultation",
            related_resource_id=session.id,
        )
        background_tasks.add_task(dispatch_notification, notif)

    db.commit()
    return _serialize_session(db, session)


@router.post("/api/consultations/{consultation_id}/connection-state")
def report_webrtc_connection_state(
    consultation_id: str,
    payload: ConsultationConnectionStateRequest,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """
    Persist genuine WebRTC RTCPeerConnection state transitions reported by participants.
    Only promotes session to `connected` when an actual media connection succeeds.
    """
    session = _authorize_consultation(db, consultation_id, user)
    _verify_session_doctor_active(db, session)

    now = utc_now()
    participant = db.scalar(
        select(ConsultationParticipant).where(
            ConsultationParticipant.consultation_id == consultation_id,
            ConsultationParticipant.user_id == user.user_id,
        )
    )
    if participant is None:
        participant = ConsultationParticipant(
            consultation_id=consultation_id,
            user_id=user.user_id,
            role=user.role,
            joined_at=now,
        )
        db.add(participant)
    participant.connection_state = payload.state
    if payload.state == "disconnected":
        participant.left_at = now

    if session.status != "ended":
        if payload.state == "connecting" and session.status in (
            "accepted",
            "waiting",
            "scheduled",
            "initiated",
        ):
            session.status = "connecting"
        elif payload.state == "connected":
            session.status = "connected"
            if session.accepted_at is None:
                session.accepted_at = now
            if session.started_at is None:
                session.started_at = now
            session.termination_reason = None
            if session.appointment_id:
                appt = db.get(Appointment, session.appointment_id)
                if appt and appt.status == "confirmed":
                    appt.status = "in_progress"
        elif payload.state == "failed" and session.status not in ("connected", "active"):
            session.status = "failed"
            session.termination_reason = (
                payload.reason.strip() if payload.reason else f"webrtc_failed_{user.role}"
            )

    db.commit()
    background_tasks.add_task(
        signaling_rooms.broadcast_room,
        consultation_id,
        {
            "type": "call.state",
            "status": session.status,
            "participant_role": user.role,
            "connection_state": payload.state,
        },
        exclude_user_id=user.user_id,
    )
    return _serialize_session(db, session)


@router.post("/api/consultations/{consultation_id}/end")
def end_consultation(
    consultation_id: str,
    background_tasks: BackgroundTasks,
    payload: ConsultationEndRequest | None = Body(default=None),
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    session = _authorize_consultation(db, consultation_id, user)
    now = utc_now()
    reason = (
        payload.reason.strip()
        if payload is not None and payload.reason and payload.reason.strip()
        else f"ended_by_{user.role}"
    )
    session.status = "ended"
    session.ended_at = now
    session.termination_reason = reason
    session.recording_active = False

    participant = db.scalar(
        select(ConsultationParticipant).where(
            ConsultationParticipant.consultation_id == consultation_id,
            ConsultationParticipant.user_id == user.user_id,
        )
    )
    if participant is not None:
        participant.left_at = now
        participant.connection_state = "disconnected"

    if session.appointment_id:
        appt = db.get(Appointment, session.appointment_id)
        if appt and appt.status in ("confirmed", "in_progress"):
            appt.status = "completed"

    dp = db.get(DoctorProfile, session.doctor_id)
    if dp is not None and dp.availability_status == "in_call" and dp.last_seen_at is not None:
        dp.availability_status = "online"

    db.commit()
    background_tasks.add_task(
        signaling_rooms.broadcast_room,
        consultation_id,
        {
            "type": "consultation.ended",
            "ended_by": user.role,
            "ended_at": now.isoformat(),
            "termination_reason": reason,
        },
    )
    return _serialize_session(db, session)


@router.post("/api/consultations/{consultation_id}/recording-consent")
def update_recording_consent(
    consultation_id: str,
    payload: RecordingConsentRequest,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    session = _authorize_consultation(db, consultation_id, user)
    if user.role == "patient":
        session.recording_patient_consent = payload.consented
    else:
        session.recording_doctor_consent = payload.consented
    session.recording_active = bool(
        session.recording_patient_consent and session.recording_doctor_consent
    )
    record_audit_event(
        db,
        action="consultation.recording_consent",
        resource_type="consultation_session",
        resource_id=consultation_id,
        actor_id=user.user_id,
        actor_role=user.role,
        patient_id=session.patient_id,
        details={
            "patient_consent": session.recording_patient_consent,
            "doctor_consent": session.recording_doctor_consent,
            "recording_active": session.recording_active,
        },
    )
    db.commit()
    background_tasks.add_task(
        signaling_rooms.broadcast_room,
        consultation_id,
        {
            "type": "recording.consent_update",
            "recording_patient_consent": session.recording_patient_consent,
            "recording_doctor_consent": session.recording_doctor_consent,
            "recording_active": session.recording_active,
        },
    )
    return {
        "recording_patient_consent": session.recording_patient_consent,
        "recording_doctor_consent": session.recording_doctor_consent,
        "recording_active": session.recording_active,
    }


@router.post("/api/consultations/{consultation_id}/call-invite")
def initiate_call_invite(
    consultation_id: str,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """
    Bidirectional call initiation: either the consultation's patient OR approved doctor
    can initiate/ring the counterparty over notifications and WebSocket signaling.
    """
    session = _authorize_consultation(db, consultation_id, user)
    if session.status == "ended":
        raise HTTPException(status_code=400, detail="Consultation has already ended.")
    _verify_session_doctor_active(db, session)

    now_mono = time.monotonic()
    rate_key = f"{consultation_id}:{user.user_id}"
    win = _INVITE_RATE_WINDOWS[rate_key]
    while win and now_mono - win[0] > 15.0:
        win.popleft()
    if len(win) >= 5:
        raise HTTPException(
            status_code=429,
            detail="Too many call invitations sent in quick succession. Please wait a few seconds.",
        )
    win.append(now_mono)

    session.status = "ringing"
    session.termination_reason = None

    is_patient_caller = user.user_id == session.patient_id
    recipient_id = session.doctor_id if is_patient_caller else session.patient_id
    caller_label = user.full_name or ("Your patient" if is_patient_caller else "Your consulting doctor")
    notif_title = (
        "Incoming Patient Video Consultation"
        if is_patient_caller
        else "Incoming Doctor Video Call"
    )
    notif_body = (
        f"{caller_label} started the scheduled video consultation and is waiting for you to accept."
        if is_patient_caller
        else f"{caller_label} is calling you for your live teleconsultation."
    )

    notif = create_notification(
        db,
        recipient_id=recipient_id,
        event_type="consultation.incoming_call",
        title=notif_title,
        body=notif_body,
        related_resource_type="consultation",
        related_resource_id=session.id,
    )
    db.commit()
    background_tasks.add_task(dispatch_notification, notif)
    background_tasks.add_task(
        signaling_rooms.broadcast_room,
        consultation_id,
        {
            "type": "call.invite",
            "consultation_id": consultation_id,
            "caller_id": user.user_id,
            "caller_role": user.role,
            "caller_name": caller_label,
        },
        exclude_user_id=user.user_id,
    )
    return {
        "invited": True,
        "consultation_id": consultation_id,
        "status": session.status,
        "recipient_id": recipient_id,
    }


@router.post("/api/consultations/{consultation_id}/call-respond")
def respond_call_invite(
    consultation_id: str,
    payload: ConsultationCallRespondRequest,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    session = _authorize_consultation(db, consultation_id, user)
    if session.status == "ended":
        raise HTTPException(status_code=400, detail="Consultation has already ended.")
    _verify_session_doctor_active(db, session)

    action = payload.action
    now = utc_now()
    peer_id = session.doctor_id if user.user_id == session.patient_id else session.patient_id
    reason_text = payload.reason.strip() if payload.reason and payload.reason.strip() else None

    if action == "accept":
        if session.status not in ("connected", "active"):
            session.status = "accepted"
        if session.accepted_at is None:
            session.accepted_at = now
        session.termination_reason = None

        dp_doc = db.get(DoctorProfile, session.doctor_id)
        if dp_doc is not None and dp_doc.last_seen_at is not None:
            dp_doc.availability_status = "in_call"

        notif = create_notification(
            db,
            recipient_id=peer_id,
            event_type="consultation.call_accepted",
            title="Video consultation accepted",
            body=f"{user.full_name or user.role.title()} accepted the call — establishing WebRTC media.",
            related_resource_type="consultation",
            related_resource_id=consultation_id,
        )
        db.commit()
        background_tasks.add_task(dispatch_notification, notif)
        ws_evt_type = "call.accepted"
    elif action in ("decline", "reject"):
        session.status = "rejected"
        session.termination_reason = reason_text or f"rejected_by_{user.role}"
        notif = create_notification(
            db,
            recipient_id=peer_id,
            event_type="consultation.call_declined",
            title="Video consultation declined",
            body=f"{user.full_name or user.role.title()} declined the call right now.",
            related_resource_type="consultation",
            related_resource_id=consultation_id,
        )
        db.commit()
        background_tasks.add_task(dispatch_notification, notif)
        ws_evt_type = "call.declined"
    elif action == "cancel":
        session.status = "cancelled"
        session.termination_reason = reason_text or f"cancelled_by_{user.role}"
        db.commit()
        ws_evt_type = "call.cancelled"
    else:  # missed
        session.status = "missed"
        session.termination_reason = reason_text or "no_answer_timeout"
        db.commit()
        ws_evt_type = "call.missed"

    background_tasks.add_task(
        signaling_rooms.broadcast_room,
        consultation_id,
        {
            "type": ws_evt_type,
            "consultation_id": consultation_id,
            "status": session.status,
            "user_id": user.user_id,
            "role": user.role,
            "termination_reason": session.termination_reason,
        },
        exclude_user_id=user.user_id,
    )
    return {
        "action": action,
        "status": session.status,
        "consultation_id": consultation_id,
        "accepted_at": session.accepted_at.isoformat() if session.accepted_at else None,
        "termination_reason": session.termination_reason,
    }


@router.put("/api/consultations/{consultation_id}/notes")
def update_consultation_notes(
    consultation_id: str,
    payload: ConsultationUpdateRequest,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    session = _authorize_consultation(db, consultation_id, user)
    if payload.clinical_notes is not None:
        session.clinical_notes = payload.clinical_notes
    if payload.summary is not None:
        session.summary = payload.summary
    if payload.isl_recognition_enabled is not None:
        session.isl_recognition_enabled = payload.isl_recognition_enabled
    db.commit()
    return _serialize_session(db, session)


@router.post("/api/consultations/{consultation_id}/messages")
def create_clinical_message(
    consultation_id: str,
    payload: ClinicalMessageCreateRequest,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    session = _authorize_consultation(db, consultation_id, user)
    msg = ClinicalMessage(
        consultation_id=consultation_id,
        sender_id=user.user_id,
        sender_role=user.role,
        source_type=payload.source_type,
        original_text=payload.original_text.strip(),
        original_language=payload.original_language.strip().lower(),
        raw_prediction=payload.raw_prediction,
        confidence_score=payload.confidence_score,
        uncertainty_note=payload.uncertainty_note,
        is_confirmed=payload.is_confirmed,
        confirmed_at=utc_now() if payload.is_confirmed else None,
    )
    db.add(msg)
    db.flush()

    if payload.target_language and payload.target_language.lower() != msg.original_language:
        from ..services.speech_translation import translate_text_sync

        res = translate_text_sync(
            msg.original_text,
            source_language=msg.original_language,
            target_language=payload.target_language.lower(),
        )
        if res["status"] == "translated":
            db.add(
                MessageTranslation(
                    message_id=msg.id,
                    target_language=payload.target_language.lower(),
                    translated_text=res["translated_text"],
                    provider=res["provider"],
                    status="translated",
                )
            )

    db.commit()
    db.refresh(msg)
    serialized = _serialize_message(msg)
    background_tasks.add_task(
        signaling_rooms.broadcast_room,
        consultation_id,
        {"type": "clinical.message", "message": serialized},
    )
    return serialized


@router.post("/api/doctors/{doctor_id}/call-request", status_code=201)
def create_direct_consultation_request(
    doctor_id: str,
    payload: DirectCallRequestCreate,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """
    Patient -> Followed Doctor direct consultation request (REQUESTED -> ACCEPTED -> CONNECTING -> CONNECTED -> ENDED).
    Does not bypass doctor approval or explicit media permissions.
    """
    doc_prof = db.get(Profile, doctor_id)
    dp = db.get(DoctorProfile, doctor_id)
    if doc_prof is None or dp is None or not is_doctor_discoverable(doc_prof, dp):
        raise HTTPException(
            status_code=403,
            detail="Only admin-approved active doctors can receive direct consultation requests.",
        )

    followed = db.scalar(
        select(DoctorFollow.id).where(
            DoctorFollow.patient_id == user.user_id,
            DoctorFollow.doctor_id == doctor_id,
        )
    )
    if not followed:
        raise HTTPException(
            status_code=403,
            detail="Please follow this verified doctor before initiating a direct consultation request.",
        )

    now = utc_now()
    note = payload.reason.strip() if payload.reason and payload.reason.strip() else None
    session = ConsultationSession(
        appointment_id=None,
        patient_id=user.user_id,
        doctor_id=doctor_id,
        status="requested",
        consultation_mode=payload.consultation_mode,
        request_note=note,
        requested_at=now,
    )
    db.add(session)
    db.flush()

    notif = create_notification(
        db,
        recipient_id=doctor_id,
        event_type="consultation.incoming_call",
        title="Incoming Direct Patient Call Request",
        body=(
            f"{user.full_name or 'A following patient'} requested a live "
            f"{payload.consultation_mode.replace('_', ' ')} consultation"
            + (f": {note}" if note else ".")
        ),
        related_resource_type="consultation",
        related_resource_id=session.id,
    )
    record_audit_event(
        db,
        action="consultation.direct_request",
        resource_type="consultation_session",
        resource_id=session.id,
        actor_id=user.user_id,
        actor_role=user.role,
        patient_id=user.user_id,
        details={"doctor_id": doctor_id, "mode": payload.consultation_mode},
    )
    db.commit()
    db.refresh(session)
    background_tasks.add_task(dispatch_notification, notif)
    return _serialize_session(db, session)


@router.post("/api/doctors/{doctor_id}/call-now", status_code=201)
def create_instant_call_now_request(
    doctor_id: str,
    payload: DirectCallRequestCreate,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """
    Instant CALL NOW consultation request without any appointment or follow prerequisite.
    Strictly revalidates that the target doctor is genuinely ONLINE and available right now.
    """
    doc_prof = db.get(Profile, doctor_id)
    dp = db.get(DoctorProfile, doctor_id)
    if doc_prof is None or dp is None or not is_doctor_discoverable(doc_prof, dp):
        raise HTTPException(
            status_code=403,
            detail="Only approved active doctors can receive instant calls.",
        )

    eff_avail, is_online = compute_doctor_presence(dp)
    if not is_online or eff_avail not in ("online", "available"):
        raise HTTPException(
            status_code=409,
            detail=f"Selected doctor is currently {eff_avail.upper()} and cannot accept instant CALL NOW requests.",
        )

    duplicate = db.scalar(
        select(ConsultationSession).where(
            ConsultationSession.patient_id == user.user_id,
            ConsultationSession.doctor_id == doctor_id,
            ConsultationSession.status.in_(["requested", "ringing"]),
        )
    )
    if duplicate is not None:
        return _serialize_session(db, duplicate)

    now = utc_now()
    note = payload.reason.strip() if payload.reason and payload.reason.strip() else None
    session = ConsultationSession(
        appointment_id=None,
        patient_id=user.user_id,
        doctor_id=doctor_id,
        status="requested",
        consultation_mode=payload.consultation_mode,
        request_note=note,
        requested_at=now,
    )
    db.add(session)
    db.flush()

    notif = create_notification(
        db,
        recipient_id=doctor_id,
        event_type="consultation.incoming_call",
        title="Incoming CALL NOW Request",
        body=(
            f"{user.full_name or 'A patient'} is calling now ({payload.consultation_mode.replace('_', ' ')})"
            + (f": {note}" if note else ".")
        ),
        related_resource_type="consultation",
        related_resource_id=session.id,
    )
    record_audit_event(
        db,
        action="consultation.call_now",
        resource_type="consultation_session",
        resource_id=session.id,
        actor_id=user.user_id,
        actor_role=user.role,
        patient_id=user.user_id,
        details={"doctor_id": doctor_id, "mode": payload.consultation_mode},
    )
    db.commit()
    db.refresh(session)
    background_tasks.add_task(dispatch_notification, notif)
    return _serialize_session(db, session)


@router.put("/api/consultations/{consultation_id}/messages/{message_id}")
def doctor_review_edit_clinical_message(
    consultation_id: str,
    message_id: str,
    payload: ClinicalMessageUpdateRequest,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Allow the authorized consulting clinician to edit/confirm recognized ISL clinical text safely."""
    session = _authorize_consultation(db, consultation_id, user)
    msg = db.get(ClinicalMessage, message_id)
    if msg is None or msg.consultation_id != consultation_id:
        raise HTTPException(status_code=404, detail="Clinical message not found in consultation.")

    msg.original_text = payload.original_text.strip()
    msg.is_confirmed = payload.is_confirmed
    msg.confirmed_at = utc_now() if payload.is_confirmed else None
    msg.uncertainty_note = "Reviewed and confirmed by attending clinician."
    record_audit_event(
        db,
        action="clinical_message.doctor_edited",
        resource_type="clinical_message",
        resource_id=msg.id,
        actor_id=user.user_id,
        actor_role=user.role,
        patient_id=session.patient_id,
        details={"consultation_id": consultation_id},
    )
    db.commit()
    db.refresh(msg)
    serialized = _serialize_message(msg)
    background_tasks.add_task(
        signaling_rooms.broadcast_room,
        consultation_id,
        {"type": "clinical.message", "message": serialized},
    )
    return serialized


@router.websocket("/ws/signaling/{consultation_id}")
async def webrtc_signaling_websocket(websocket: WebSocket, consultation_id: str) -> None:
    with SessionLocal() as db:
        try:
            user = verify_ws_user(websocket, db)
            session = _authorize_consultation(db, consultation_id, user)
            _verify_session_doctor_active(db, session)
        except HTTPException:
            await websocket.close(code=1008)
            return

    await websocket.accept()
    existing_peers = await signaling_rooms.join(consultation_id, user.user_id, websocket)

    with SessionLocal() as db:
        participant = db.scalar(
            select(ConsultationParticipant).where(
                ConsultationParticipant.consultation_id == consultation_id,
                ConsultationParticipant.user_id == user.user_id,
            )
        )
        if participant is None:
            participant = ConsultationParticipant(
                consultation_id=consultation_id,
                user_id=user.user_id,
                role=user.role,
            )
            db.add(participant)
        participant.joined_at = utc_now()
        participant.left_at = None
        participant.connection_state = "signaling_connected"
        db.commit()

    await websocket.send_text(
        json.dumps(
            {
                "type": "signaling.ready",
                "consultation_id": consultation_id,
                "user_id": user.user_id,
                "role": user.role,
                "peers_present": existing_peers,
                "recording_active": session.recording_active,
            }
        )
    )
    await signaling_rooms.broadcast_room(
        consultation_id,
        {"type": "peer.joined", "user_id": user.user_id, "role": user.role},
        exclude_user_id=user.user_id,
    )

    ws_rate_win: deque[float] = deque()
    try:
        while True:
            raw = await websocket.receive_text()
            now_mono = time.monotonic()
            while ws_rate_win and now_mono - ws_rate_win[0] > 5.0:
                ws_rate_win.popleft()
            if len(ws_rate_win) >= 120:
                await websocket.send_text(
                    json.dumps({"type": "error", "code": "rate_limited", "error": "Signaling rate limit exceeded."})
                )
                continue
            ws_rate_win.append(now_mono)

            if len(raw) > 256_000:
                await websocket.send_text(
                    json.dumps({"type": "error", "error": "Signaling payload too large."})
                )
                continue
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                await websocket.send_text(
                    json.dumps({"type": "error", "error": "Invalid JSON signaling payload."})
                )
                continue

            msg_type = str(msg.get("type") or "")
            allowed_relays = {
                "webrtc.offer",
                "webrtc.answer",
                "webrtc.ice_candidate",
                "webrtc.renegotiate",
                "caption.update",
                "isl.status",
                "ping",
            }
            if msg_type == "ping":
                await websocket.send_text(json.dumps({"type": "pong"}))
                continue
            if msg_type not in allowed_relays:
                await websocket.send_text(
                    json.dumps({"type": "error", "error": f"Unsupported signaling type: {msg_type}"})
                )
                continue

            relay_payload = {
                **msg,
                "from_user_id": user.user_id,
                "from_role": user.role,
            }
            await signaling_rooms.broadcast_room(
                consultation_id,
                relay_payload,
                exclude_user_id=user.user_id,
            )
    except WebSocketDisconnect:
        pass
    finally:
        await signaling_rooms.leave(consultation_id, user.user_id, websocket)
        with SessionLocal() as db:
            participant = db.scalar(
                select(ConsultationParticipant).where(
                    ConsultationParticipant.consultation_id == consultation_id,
                    ConsultationParticipant.user_id == user.user_id,
                )
            )
            if participant is not None:
                participant.left_at = utc_now()
                participant.connection_state = "disconnected"
                db.commit()
        await signaling_rooms.broadcast_room(
            consultation_id,
            {"type": "peer.left", "user_id": user.user_id, "role": user.role},
            exclude_user_id=user.user_id,
        )
