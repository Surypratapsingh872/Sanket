from __future__ import annotations

import asyncio
import hashlib
import json
import uuid
from pathlib import Path
from typing import Any

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    HTTPException,
    Request,
    UploadFile,
    status,
)
from fastapi.responses import FileResponse
from sqlalchemy import desc, or_, select
from sqlalchemy.orm import Session

from ..auth import AuthenticatedUser, get_current_user, require_doctor, require_patient
from ..config import settings
from ..db import get_db
from ..isl_service import islim_service
from ..models import Appointment, PatientQuery, Profile, QueryMedia, utc_now
from ..schemas_api import QueryDoctorRespondRequest
from ..services.audit import record_audit_event
from ..services.notifications import create_notification, dispatch_notification
from ..services.speech_translation import transcribe_audio_sync, translate_text_sync

router = APIRouter(prefix="/api/queries", tags=["patient-queries"])

ALLOWED_AUDIO_MIME = {
    "audio/webm",
    "audio/x-webm",
    "audio/ogg",
    "audio/wav",
    "audio/x-wav",
    "audio/mp4",
    "audio/mpeg",
    "audio/mp3",
    "audio/aac",
    "audio/flac",
}
ALLOWED_VIDEO_MIME = {
    "video/webm",
    "video/x-matroska",
    "video/mp4",
    "video/quicktime",
}
ALLOWED_DOCUMENT_MIME = {
    "application/pdf": ".pdf",
    "text/plain": ".txt",
}
ALLOWED_IMAGE_MIME = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/webp": ".webp",
}


def _resolve_media_dir() -> Path:
    raw = Path(settings.media_storage_dir)
    if raw.is_absolute():
        raw.mkdir(parents=True, exist_ok=True)
        return raw
    backend_root = Path(__file__).resolve().parent.parent.parent
    out = (backend_root / raw).resolve()
    out.mkdir(parents=True, exist_ok=True)
    return out


def _serialize_query(db: Session, q: PatientQuery) -> dict[str, Any]:
    patient = db.get(Profile, q.patient_id)
    doctor = db.get(Profile, q.doctor_id) if q.doctor_id else None
    return {
        "id": q.id,
        "patient_id": q.patient_id,
        "doctor_id": q.doctor_id,
        "appointment_id": q.appointment_id,
        "patient_name": patient.full_name if patient else None,
        "doctor_name": doctor.full_name if doctor else None,
        "title": q.title,
        "description": q.description,
        "medical_context": q.medical_context,
        "query_type": q.query_type,
        "status": q.status,
        "transcript": q.transcript,
        "detected_language": q.detected_language,
        "translated_transcript": q.translated_transcript,
        "summary": q.summary,
        "isl_status": q.isl_status,
        "doctor_response": q.doctor_response,
        "responded_at": q.responded_at.isoformat() if q.responded_at else None,
        "created_at": q.created_at.isoformat(),
        "updated_at": q.updated_at.isoformat(),
        "media": [
            {
                "id": m.id,
                "media_kind": m.media_kind,
                "mime_type": m.mime_type,
                "file_size_bytes": m.file_size_bytes,
                "duration_seconds": m.duration_seconds,
                "created_at": m.created_at.isoformat(),
            }
            for m in q.media_items
        ],
    }


@router.post("", status_code=status.HTTP_201_CREATED)
async def submit_patient_query(
    background_tasks: BackgroundTasks,
    title: str = Form(...),
    description: str | None = Form(default=None),
    medical_context: str | None = Form(default=None),
    query_type: str = Form(default="text"),
    doctor_id: str | None = Form(default=None),
    appointment_id: str | None = Form(default=None),
    duration_seconds: float | None = Form(default=None),
    target_language: str = Form(default="en"),
    transcript_override: str | None = Form(default=None),
    landmarks_json: str | None = Form(default=None),
    media_file: UploadFile | None = File(default=None),
    attachment_file: UploadFile | None = File(default=None),
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if query_type not in ("audio", "video_isl", "text", "document", "image"):
        raise HTTPException(status_code=400, detail="Invalid query_type.")

    if doctor_id:
        doc = db.get(Profile, doctor_id)
        if doc is None or doc.role != "doctor":
            raise HTTPException(status_code=404, detail="Selected doctor not found.")
    if appointment_id:
        appt = db.get(Appointment, appointment_id)
        if appt is None or appt.patient_id != user.user_id:
            raise HTTPException(status_code=403, detail="Unauthorized appointment association.")
        if not doctor_id:
            doctor_id = appt.doctor_id

    saved_media_list: list[tuple[str, str, str, int, float | None, str]] = []
    file_bytes: bytes | None = None

    async def _store_uploaded_part(upload: UploadFile, expected_kind: str | None = None) -> tuple[bytes, str, str, str, int, str]:
        raw_mime = (upload.content_type or "").split(";")[0].strip().lower()
        all_docs_and_imgs = {**ALLOWED_DOCUMENT_MIME, **ALLOWED_IMAGE_MIME}
        if expected_kind == "audio" and raw_mime not in ALLOWED_AUDIO_MIME:
            raise HTTPException(status_code=400, detail=f"Unsupported audio MIME type: {raw_mime}")
        if expected_kind == "video_isl" and raw_mime not in ALLOWED_VIDEO_MIME:
            raise HTTPException(status_code=400, detail=f"Unsupported video MIME type: {raw_mime}")
        if expected_kind == "document" and raw_mime not in ALLOWED_DOCUMENT_MIME:
            raise HTTPException(status_code=400, detail=f"Unsupported document MIME type: {raw_mime}")
        if expected_kind == "image" and raw_mime not in ALLOWED_IMAGE_MIME:
            raise HTTPException(status_code=400, detail=f"Unsupported image MIME type: {raw_mime}")
        if expected_kind not in ("audio", "video_isl", "document", "image") and raw_mime not in (
            ALLOWED_AUDIO_MIME | ALLOWED_VIDEO_MIME | set(all_docs_and_imgs.keys())
        ):
            raise HTTPException(status_code=400, detail=f"Unsupported attachment MIME type: {raw_mime}")

        raw_bytes = await upload.read(settings.max_upload_bytes + 1)
        if len(raw_bytes) > settings.max_upload_bytes:
            raise HTTPException(status_code=413, detail="Uploaded media exceeds maximum allowed size.")
        if len(raw_bytes) == 0:
            raise HTTPException(status_code=400, detail="Uploaded media file is empty.")

        if raw_mime in all_docs_and_imgs:
            ext = all_docs_and_imgs[raw_mime]
        elif "webm" in raw_mime:
            ext = ".webm"
        elif "mp4" in raw_mime:
            ext = ".mp4"
        elif "wav" in raw_mime:
            ext = ".wav"
        elif "mpeg" in raw_mime or "mp3" in raw_mime:
            ext = ".mp3"
        else:
            ext = ".bin"

        media_dir = _resolve_media_dir()
        safe_name = f"{uuid.uuid4().hex}{ext}"
        (media_dir / safe_name).write_bytes(raw_bytes)
        sha256 = hashlib.sha256(raw_bytes).hexdigest()
        if raw_mime.startswith("audio/"):
            kind = "audio"
        elif raw_mime.startswith("video/"):
            kind = "video"
        elif raw_mime.startswith("image/"):
            kind = "image"
        else:
            kind = "document"
        return raw_bytes, kind, safe_name, raw_mime, len(raw_bytes), sha256

    if media_file is not None:
        file_bytes, kind, safe_name, raw_mime, size_b, sha256 = await _store_uploaded_part(
            media_file, query_type if query_type in ("audio", "video_isl", "document", "image") else None
        )
        saved_media_list.append((kind, safe_name, raw_mime, size_b, duration_seconds, sha256))

    if attachment_file is not None:
        _ab, a_kind, a_name, a_mime, a_size, a_sha = await _store_uploaded_part(attachment_file, None)
        saved_media_list.append((a_kind, a_name, a_mime, a_size, None, a_sha))

    transcript: str | None = transcript_override.strip() if transcript_override and transcript_override.strip() else None
    detected_lang: str | None = None
    translated: str | None = None
    summary: str | None = None
    isl_status: str | None = None

    if query_type == "audio" and file_bytes is not None:
        if transcript is not None:
            detected_lang = user.preferred_language or "en"
            summary = transcript[:220]
        else:
            stt = await asyncio.to_thread(
                transcribe_audio_sync,
                file_bytes,
                media_file.filename if media_file and media_file.filename else "query.webm",
                user.preferred_language or "en",
            )
            if stt["status"] == "transcribed" and stt["transcript"]:
                transcript = stt["transcript"]
                detected_lang = stt["language"]
                if target_language and target_language.lower() != (detected_lang or "en").lower():
                    tr = await asyncio.to_thread(
                        translate_text_sync,
                        transcript,
                        source_language=detected_lang or "en",
                        target_language=target_language.lower(),
                    )
                    if tr["status"] == "translated":
                        translated = tr["translated_text"]
                summary = transcript[:220]
            else:
                summary = "Audio query uploaded; automatic speech transcription unavailable — awaiting clinician review."

    elif query_type == "video_isl":
        if landmarks_json:
            try:
                import numpy as np

                parsed = json.loads(landmarks_json)
                seq = np.asarray(parsed, dtype=np.float32)
                pred = await asyncio.to_thread(islim_service.predict_sequence, seq)
                if pred.status == "predicted" and pred.text:
                    transcript = pred.text
                    detected_lang = "en"
                    isl_status = "recognized_pending_review"
                    summary = f"ISLiM draft: {pred.text}"
                else:
                    isl_status = "Awaiting review"
                    summary = "Video/ISL query preserved; awaiting clinician review."
            except Exception:
                isl_status = "Awaiting review"
                summary = "Video/ISL query preserved; awaiting clinician review."
        else:
            isl_status = "Awaiting review"
            summary = "Video/ISL query preserved; awaiting clinician review."
    else:
        summary = (description or title)[:220]

    q = PatientQuery(
        patient_id=user.user_id,
        doctor_id=doctor_id,
        appointment_id=appointment_id,
        title=title.strip(),
        description=description.strip() if description else None,
        medical_context=medical_context.strip() if medical_context else None,
        query_type=query_type,
        status="submitted",
        transcript=transcript,
        detected_language=detected_lang,
        translated_transcript=translated,
        summary=summary,
        isl_status=isl_status,
    )
    db.add(q)
    db.flush()

    for kind, safe_name, raw_mime, size_bytes, dur, sha256 in saved_media_list:
        db.add(
            QueryMedia(
                query_id=q.id,
                media_kind=kind,
                storage_path=safe_name,
                mime_type=raw_mime,
                file_size_bytes=size_bytes,
                duration_seconds=dur,
                checksum_sha256=sha256,
            )
        )

    notif = None
    if doctor_id:
        notif = create_notification(
            db,
            recipient_id=doctor_id,
            event_type="query.submitted",
            title="New patient pre-consultation query",
            body=f"{user.full_name or 'A patient'} submitted a {query_type} query: {q.title}",
            related_resource_type="patient_query",
            related_resource_id=q.id,
        )

    db.commit()
    db.refresh(q)
    if notif is not None:
        background_tasks.add_task(dispatch_notification, notif)
    return _serialize_query(db, q)


@router.get("")
def list_queries(
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    if user.role == "patient":
        rows = db.scalars(
            select(PatientQuery)
            .where(PatientQuery.patient_id == user.user_id, PatientQuery.deleted_at.is_(None))
            .order_by(desc(PatientQuery.created_at))
        ).all()
    else:
        rows = db.scalars(
            select(PatientQuery)
            .where(
                PatientQuery.deleted_at.is_(None),
                or_(
                    PatientQuery.doctor_id == user.user_id,
                    PatientQuery.appointment_id.in_(
                        select(Appointment.id).where(Appointment.doctor_id == user.user_id)
                    ),
                ),
            )
            .order_by(desc(PatientQuery.created_at))
        ).all()
    return [_serialize_query(db, q) for q in rows]


@router.get("/{query_id}")
def get_query_detail(
    query_id: str,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    q = db.get(PatientQuery, query_id)
    if q is None or q.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Query not found.")
    if user.user_id not in (q.patient_id, q.doctor_id):
        raise HTTPException(status_code=403, detail="Unauthorized to access this query.")
    return _serialize_query(db, q)


@router.get("/{query_id}/media/{media_id}")
def download_query_media(
    query_id: str,
    media_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> FileResponse:
    q = db.get(PatientQuery, query_id)
    if q is None or q.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Query not found.")
    if user.user_id not in (q.patient_id, q.doctor_id):
        raise HTTPException(status_code=403, detail="Unauthorized to access private query media.")

    media = db.get(QueryMedia, media_id)
    if media is None or media.query_id != q.id:
        raise HTTPException(status_code=404, detail="Media item not found.")

    media_dir = _resolve_media_dir()
    target = (media_dir / media.storage_path).resolve()
    if target.parent != media_dir or not target.is_file():
        raise HTTPException(status_code=404, detail="Media file not found on storage.")

    record_audit_event(
        db,
        action="query_media.read",
        resource_type="query_media",
        resource_id=media_id,
        actor_id=user.user_id,
        actor_role=user.role,
        patient_id=q.patient_id,
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return FileResponse(path=str(target), media_type=media.mime_type)


@router.post("/{query_id}/respond")
def doctor_respond_to_query(
    query_id: str,
    payload: QueryDoctorRespondRequest,
    background_tasks: BackgroundTasks,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    q = db.get(PatientQuery, query_id)
    if q is None or q.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Query not found.")
    if q.doctor_id and q.doctor_id != user.user_id:
        raise HTTPException(status_code=403, detail="Query is assigned to another doctor.")
    if not q.doctor_id:
        rel = db.scalar(
            select(Appointment.id).where(
                Appointment.doctor_id == user.user_id,
                Appointment.patient_id == q.patient_id,
                Appointment.deleted_at.is_(None),
            )
        )
        if rel is None:
            raise HTTPException(status_code=403, detail="Doctor is not authorized for this patient query.")
        q.doctor_id = user.user_id

    q.status = payload.status
    if payload.doctor_response is not None:
        q.doctor_response = payload.doctor_response.strip()
        q.responded_at = utc_now()

    notif = create_notification(
        db,
        recipient_id=q.patient_id,
        event_type=f"query.{payload.status}",
        title=f"Doctor updated your query ({payload.status.replace('_', ' ')})",
        body=q.doctor_response[:160] if q.doctor_response else f"Your query '{q.title}' is now {payload.status}.",
        related_resource_type="patient_query",
        related_resource_id=q.id,
    )
    db.commit()
    db.refresh(q)
    background_tasks.add_task(dispatch_notification, notif)
    return _serialize_query(db, q)


@router.delete("/{query_id}")
def delete_patient_query(
    query_id: str,
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    q = db.get(PatientQuery, query_id)
    if q is None or q.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Query not found.")
    if q.patient_id != user.user_id:
        raise HTTPException(status_code=403, detail="Unauthorized.")
    q.deleted_at = utc_now()
    db.commit()
    return {"deleted": True}
