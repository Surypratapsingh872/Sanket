from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from ..auth import AuthenticatedUser, require_doctor
from ..db import get_db
from ..models import PatientQuery, Profile, QueryAiAnalysis
from ..services.clinical_assistant import (
    analyze_patient_query,
    build_contextual_doctor_chat_reply,
    get_ai_provider_status,
)
from .profiles import doctor_can_access_patient_data

router = APIRouter(tags=["ai-clinical-assistant"])


class DoctorAssistantChatRequest(BaseModel):
    patient_id: str
    query_id: str | None = None
    message: str = Field(..., min_length=1, max_length=2000)


def _authorize_doctor_for_query(db: Session, doctor_id: str, query_id: str) -> PatientQuery:
    q = db.get(PatientQuery, query_id)
    if q is None or q.deleted_at is not None:
        raise HTTPException(status_code=404, detail="Patient query not found.")
    if q.doctor_id is not None and q.doctor_id != doctor_id:
        raise HTTPException(status_code=403, detail="This query is assigned to another doctor.")
    if q.doctor_id is None and not doctor_can_access_patient_data(
        db, doctor_id=doctor_id, patient_id=q.patient_id, scope="queries"
    ):
        raise HTTPException(status_code=403, detail="Unauthorized to access this patient query.")
    return q


@router.get("/api/doctor-assistant/status")
def doctor_assistant_status(_user: AuthenticatedUser = Depends(require_doctor)) -> dict[str, Any]:
    return get_ai_provider_status()


@router.post("/api/queries/{query_id}/ai-analyze")
def run_query_ai_analysis(
    query_id: str,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    q = _authorize_doctor_for_query(db, user.user_id, query_id)
    return analyze_patient_query(db, query=q, doctor_id=user.user_id)


@router.get("/api/queries/{query_id}/ai-analysis")
def get_latest_query_ai_analysis(
    query_id: str,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, Any] | None:
    _authorize_doctor_for_query(db, user.user_id, query_id)
    row = db.scalar(
        select(QueryAiAnalysis)
        .where(QueryAiAnalysis.query_id == query_id)
        .order_by(desc(QueryAiAnalysis.created_at))
    )
    if row is None:
        return None
    return {
        "id": row.id,
        "query_id": row.query_id,
        "patient_id": row.patient_id,
        "doctor_id": row.doctor_id,
        "provider": row.provider,
        "analysis": json.loads(row.structured_json),
        "disclaimer": row.disclaimer,
        "created_at": row.created_at.isoformat(),
    }


@router.post("/api/doctor-assistant/chat")
def doctor_contextual_chat(
    payload: DoctorAssistantChatRequest,
    user: AuthenticatedUser = Depends(require_doctor),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    patient = db.get(Profile, payload.patient_id)
    if patient is None or patient.role != "patient":
        raise HTTPException(status_code=404, detail="Patient not found.")

    has_query_link = False
    if payload.query_id:
        q = _authorize_doctor_for_query(db, user.user_id, payload.query_id)
        has_query_link = q.patient_id == payload.patient_id

    if not has_query_link and not doctor_can_access_patient_data(
        db, doctor_id=user.user_id, patient_id=payload.patient_id, scope="medical_profile"
    ):
        raise HTTPException(
            status_code=403,
            detail="You do not have an authorized patient relationship or consent for this AI query.",
        )

    try:
        return build_contextual_doctor_chat_reply(
            db,
            doctor_id=user.user_id,
            patient_id=payload.patient_id,
            message=payload.message,
            query_id=payload.query_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
