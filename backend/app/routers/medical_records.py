from __future__ import annotations

import hashlib
import shutil
import uuid
from datetime import date
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from ..auth import AuthenticatedUser, get_current_user, require_patient
from ..config import settings
from ..db import get_db
from ..models import MedicalRecord, utc_now
from ..services.audit import record_audit_event
from .profiles import doctor_can_access_patient_data

router = APIRouter(prefix="/api/medical-records", tags=["medical-records"])

ALLOWED_RECORD_CATEGORIES = {
    "Lab Reports",
    "Prescriptions",
    "Diagnosis",
    "Medical History",
    "Imaging Reports",
    "Other Documents",
}

ALLOWED_RECORD_MIMES = {
    "application/pdf": ".pdf",
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/webp": ".webp",
}


def _resolve_records_dir() -> Path:
    raw = Path(settings.media_storage_dir)
    if not raw.is_absolute():
        backend_root = Path(__file__).resolve().parent.parent.parent
        raw = (backend_root / raw).resolve()
    target = (raw / "medical_records").resolve()
    target.mkdir(parents=True, exist_ok=True)
    return target


def _run_optional_ocr(file_bytes: bytes, mime_type: str) -> tuple[str, str | None]:
    """Run OCR only if explicitly enabled and Tesseract is available; never invent OCR text."""
    if settings.ocr_provider.lower() != "tesseract":
        return "not_configured", None
    if not mime_type.startswith("image/"):
        return "not_applicable", None
    if shutil.which("tesseract") is None:
        return "not_configured", None
    try:
        import io
        import subprocess
        import tempfile

        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tmp:
            tmp.write(file_bytes)
            tmp_path = Path(tmp.name)
        try:
            proc = subprocess.run(
                ["tesseract", str(tmp_path), "stdout"],
                capture_output=True,
                text=True,
                timeout=10,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                return "completed", proc.stdout.strip()[:4000]
            return "failed", None
        finally:
            tmp_path.unlink(missing_ok=True)
    except Exception:
        return "failed", None


def _serialize_record(rec: MedicalRecord) -> dict[str, Any]:
    return {
        "id": rec.id,
        "patient_id": rec.patient_id,
        "title": rec.title,
        "category": rec.category,
        "record_date": rec.record_date.isoformat() if rec.record_date else None,
        "description": rec.description,
        "original_filename": rec.original_filename,
        "mime_type": rec.mime_type,
        "file_size_bytes": rec.file_size_bytes,
        "checksum_sha256": rec.checksum_sha256,
        "ocr_status": rec.ocr_status,
        "ocr_text": rec.ocr_text,
        "created_at": rec.created_at.isoformat(),
        "updated_at": rec.updated_at.isoformat(),
    }


@router.get("")
def list_medical_records(
    patient_id: str | None = None,
    category: str | None = None,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    target_patient_id = user.user_id if user.role == "patient" else (patient_id or "")
    if user.role == "doctor":
        if not target_patient_id:
            raise HTTPException(status_code=400, detail="Doctor queries must specify patient_id.")
        if not doctor_can_access_patient_data(
            db, doctor_id=user.user_id, patient_id=target_patient_id, scope="medical_profile"
        ):
            raise HTTPException(
                status_code=403,
                detail="Patient consent and consultation relationship required to view medical records.",
            )
    elif patient_id and patient_id != user.user_id:
        raise HTTPException(status_code=403, detail="Unauthorized access to another patient's records.")

    stmt = select(MedicalRecord).where(
        MedicalRecord.patient_id == target_patient_id,
        MedicalRecord.deleted_at.is_(None),
    )
    if category and category in ALLOWED_RECORD_CATEGORIES:
        stmt = stmt.where(MedicalRecord.category == category)

    rows = db.scalars(stmt.order_by(desc(MedicalRecord.record_date), desc(MedicalRecord.created_at))).all()
    return [_serialize_record(r) for r in rows]


@router.post("", status_code=status.HTTP_201_CREATED)
async def upload_medical_record(
    request: Request,
    title: str = Form(..., min_length=1, max_length=255),
    category: str = Form(default="Other Documents"),
    record_date: date | None = Form(default=None),
    description: str | None = Form(default=None, max_length=2000),
    file: UploadFile = File(...),
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    if category not in ALLOWED_RECORD_CATEGORIES:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported category. Choose one of: {sorted(ALLOWED_RECORD_CATEGORIES)}",
        )

    raw_mime = (file.content_type or "").split(";")[0].strip().lower()
    if raw_mime not in ALLOWED_RECORD_MIMES:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file format ({raw_mime}). Upload PDF, PNG, JPG, or WEBP.",
        )

    raw_bytes = await file.read(settings.max_upload_bytes + 1)
    if len(raw_bytes) > settings.max_upload_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds maximum allowed size of {settings.max_upload_bytes // (1024 * 1024)} MB.",
        )
    if len(raw_bytes) == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    ext = ALLOWED_RECORD_MIMES[raw_mime]
    safe_filename = f"{uuid.uuid4().hex}{ext}"
    records_dir = _resolve_records_dir()
    dest = records_dir / safe_filename
    dest.write_bytes(raw_bytes)

    sha256 = hashlib.sha256(raw_bytes).hexdigest()
    ocr_status, ocr_text = _run_optional_ocr(raw_bytes, raw_mime)

    rec = MedicalRecord(
        patient_id=user.user_id,
        title=title.strip(),
        category=category,
        record_date=record_date or date.today(),
        description=description.strip() if description else None,
        file_storage_path=safe_filename,
        original_filename=(file.filename or f"record{ext}")[:255],
        mime_type=raw_mime,
        file_size_bytes=len(raw_bytes),
        checksum_sha256=sha256,
        ocr_status=ocr_status,
        ocr_text=ocr_text,
    )
    db.add(rec)
    db.flush()
    record_audit_event(
        db,
        action="medical_record.uploaded",
        resource_type="medical_record",
        resource_id=rec.id,
        actor_id=user.user_id,
        actor_role=user.role,
        patient_id=user.user_id,
        details={"category": category, "mime_type": raw_mime, "size": len(raw_bytes)},
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    db.refresh(rec)
    return _serialize_record(rec)


@router.get("/{record_id}/download")
def download_medical_record(
    record_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> FileResponse:
    rec = db.get(MedicalRecord, record_id)
    if rec is None or rec.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Medical record not found.")

    if user.role == "patient":
        if rec.patient_id != user.user_id:
            raise HTTPException(status_code=403, detail="Unauthorized access to another patient's record.")
    elif not doctor_can_access_patient_data(
        db, doctor_id=user.user_id, patient_id=rec.patient_id, scope="medical_profile"
    ):
        raise HTTPException(
            status_code=403,
            detail="Patient consent and active relationship required to download this medical record.",
        )

    records_dir = _resolve_records_dir()
    target = (records_dir / rec.file_storage_path).resolve()
    if target.parent != records_dir or not target.is_file():
        raise HTTPException(status_code=404, detail="Stored document file not found.")

    record_audit_event(
        db,
        action="medical_record.downloaded",
        resource_type="medical_record",
        resource_id=rec.id,
        actor_id=user.user_id,
        actor_role=user.role,
        patient_id=rec.patient_id,
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return FileResponse(
        path=str(target),
        media_type=rec.mime_type,
        filename=rec.original_filename,
    )


@router.delete("/{record_id}")
def delete_medical_record(
    record_id: str,
    request: Request,
    user: AuthenticatedUser = Depends(require_patient),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    rec = db.get(MedicalRecord, record_id)
    if rec is None or rec.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Medical record not found.")
    if rec.patient_id != user.user_id:
        raise HTTPException(status_code=403, detail="You may only delete your own medical records.")

    rec.deleted_at = utc_now()
    record_audit_event(
        db,
        action="medical_record.deleted",
        resource_type="medical_record",
        resource_id=rec.id,
        actor_id=user.user_id,
        actor_role=user.role,
        patient_id=user.user_id,
        ip_address=request.client.host if request.client else None,
    )
    db.commit()
    return {"deleted": True}
