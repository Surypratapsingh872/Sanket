from __future__ import annotations

from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field


class ConsentUpdateRequest(BaseModel):
    doctor_id: str | None = None
    scope: Literal["medical_profile", "queries", "consultation_recording", "qr_identity"]
    granted: bool


class ConsentOut(BaseModel):
    id: str
    patient_id: str
    doctor_id: str | None
    scope: str
    granted: bool
    granted_at: datetime | None
    revoked_at: datetime | None
    updated_at: datetime


class PatientProfileUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, max_length=200)
    preferred_language: str | None = Field(default=None, max_length=16)
    date_of_birth: date | None = None
    gender: str | None = Field(default=None, max_length=32)
    blood_group: str | None = Field(default=None, max_length=8)
    height_cm: float | None = Field(default=None, ge=30.0, le=300.0)
    weight_kg: float | None = Field(default=None, ge=1.0, le=500.0)
    phone: str | None = Field(default=None, max_length=40)
    address: str | None = Field(default=None, max_length=1000)
    accessibility_preferences: dict[str, Any] | None = None
    emergency_contact_name: str | None = Field(default=None, max_length=200)
    emergency_contact_phone: str | None = Field(default=None, max_length=40)
    medical_history: str | None = Field(default=None, max_length=4000)
    allergies: str | None = Field(default=None, max_length=2000)
    existing_conditions: str | None = Field(default=None, max_length=2000)
    current_medications: str | None = Field(default=None, max_length=2000)
    consent_to_share_records: bool | None = None


class DoctorProfileUpdateRequest(BaseModel):
    full_name: str | None = Field(default=None, max_length=200)
    preferred_language: str | None = Field(default=None, max_length=16)
    phone: str | None = Field(default=None, max_length=40)
    specialization: str | None = Field(default=None, max_length=150)
    registration_number: str | None = Field(default=None, max_length=100)
    qualification: str | None = Field(default=None, max_length=200)
    years_experience: int | None = Field(default=None, ge=0, le=80)
    bio: str | None = Field(default=None, max_length=2000)
    languages_spoken: list[str] | None = None
    consultation_modes: list[Literal["video", "isl_assisted_video", "audio"]] | None = None
    consultation_fee_inr: int | None = Field(default=None, ge=0, le=100000)
    accepting_appointments: bool | None = None
    availability_status: Literal["online", "offline", "available", "busy", "in_call", "away"] | None = None
    # Guard fields: if a doctor attempts to tamper with these, router rejects HTTP 403
    verification_status: str | None = None
    account_status: str | None = None
    is_verified: bool | None = None


class DoctorOnboardRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=200)
    preferred_language: str = Field(default="en", max_length=16)
    phone: str | None = Field(default=None, max_length=40)
    qualification: str = Field(..., min_length=2, max_length=200)
    specialization: str = Field(..., min_length=2, max_length=150)
    registration_number: str = Field(..., min_length=2, max_length=100)
    years_experience: int = Field(default=0, ge=0, le=80)
    languages_spoken: list[str] = Field(default_factory=lambda: ["en", "hi"])
    consultation_modes: list[Literal["video", "isl_assisted_video", "audio"]] = Field(
        default_factory=lambda: ["video", "isl_assisted_video", "audio"]
    )
    consultation_fee_inr: int | None = Field(default=None, ge=0, le=100000)
    bio: str | None = Field(default=None, max_length=2000)


class DoctorPresenceHeartbeatRequest(BaseModel):
    availability_status: Literal["online", "offline", "available", "busy", "in_call", "away"] = "online"


class DoctorAdminVerifyRequest(BaseModel):
    verification_status: Literal[
        "registered",
        "verification_pending",
        "under_review",
        "approved",
        "rejected",
        "suspended",
    ]
    account_status: Literal["active", "inactive", "suspended"] | None = None
    reviewer_id: str | None = Field(default="clinic_admin", max_length=120)
    reason: str | None = Field(default=None, max_length=1000)
    notes: str | None = Field(default=None, max_length=2000)


class DoctorPublicSummary(BaseModel):
    id: str
    full_name: str | None
    preferred_language: str
    specialization: str
    qualification: str | None
    years_experience: int
    bio: str | None
    languages_spoken: list[str]
    consultation_modes: list[str]
    consultation_fee_inr: int | None
    is_verified: bool
    verification_status: str
    account_status: str = "active"
    availability_status: str = "offline"
    is_online: bool = False
    last_seen_at: datetime | None = None
    has_avatar: bool = False
    is_following: bool = False
    accepting_appointments: bool


class AvailabilityCreateRequest(BaseModel):
    day_of_week: int | None = Field(default=None, ge=0, le=6)
    specific_date: date | None = None
    start_time: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    end_time: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    slot_duration_minutes: int = Field(default=30, ge=10, le=120)
    is_unavailable: bool = False


class AvailabilityOut(BaseModel):
    id: str
    doctor_id: str
    day_of_week: int | None
    specific_date: date | None
    start_time: str
    end_time: str
    slot_duration_minutes: int
    is_unavailable: bool
    is_active: bool


class BookableSlotOut(BaseModel):
    start_at: datetime
    end_at: datetime
    available: bool


class AppointmentCreateRequest(BaseModel):
    doctor_id: str
    scheduled_start: datetime
    scheduled_end: datetime | None = None
    consultation_mode: Literal["video", "isl_assisted_video", "audio"] = "video"
    reason: str | None = Field(default=None, max_length=1000)
    preferred_language: str | None = Field(default=None, max_length=16)


class AppointmentStatusRequest(BaseModel):
    status: Literal["confirmed", "cancelled", "rejected", "completed", "in_progress"]
    reason: str | None = Field(default=None, max_length=500)


class AppointmentRescheduleRequest(BaseModel):
    new_scheduled_start: datetime
    new_scheduled_end: datetime | None = None
    reason: str | None = Field(default=None, max_length=500)


class AppointmentOut(BaseModel):
    id: str
    patient_id: str
    doctor_id: str
    patient_name: str | None = None
    doctor_name: str | None = None
    doctor_specialization: str | None = None
    consultation_id: str | None = None
    scheduled_start: datetime
    scheduled_end: datetime
    status: str
    consultation_mode: str = "video"
    reason: str | None
    preferred_language: str
    cancellation_reason: str | None
    created_at: datetime


class ConsultationUpdateRequest(BaseModel):
    clinical_notes: str | None = Field(default=None, max_length=10000)
    summary: str | None = Field(default=None, max_length=5000)
    isl_recognition_enabled: bool | None = None


class ConsultationCallRespondRequest(BaseModel):
    action: Literal["accept", "decline", "reject", "cancel", "missed"]
    reason: str | None = Field(default=None, max_length=500)


class ConsultationConnectionStateRequest(BaseModel):
    state: Literal["connecting", "connected", "reconnecting", "disconnected", "failed"]
    reason: str | None = Field(default=None, max_length=500)


class ConsultationEndRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=500)


class DirectCallRequestCreate(BaseModel):
    consultation_mode: Literal["video", "isl_assisted_video", "audio"] = "isl_assisted_video"
    reason: str | None = Field(default=None, max_length=1000)


class ClinicalMessageUpdateRequest(BaseModel):
    original_text: str = Field(..., min_length=1, max_length=4000)
    is_confirmed: bool = True


class RecordingConsentRequest(BaseModel):
    consented: bool


class ClinicalMessageCreateRequest(BaseModel):
    source_type: Literal["isl_confirmed", "doctor_speech", "doctor_text", "patient_text"]
    original_text: str = Field(..., min_length=1, max_length=4000)
    original_language: str = Field(default="en", max_length=16)
    target_language: str | None = Field(default=None, max_length=16)
    raw_prediction: str | None = Field(default=None, max_length=4000)
    confidence_score: float | None = None
    uncertainty_note: str | None = Field(default=None, max_length=255)
    is_confirmed: bool = True


class PrescriptionCreateRequest(BaseModel):
    consultation_id: str | None = None
    patient_id: str
    medicine_name: str = Field(..., min_length=1, max_length=200)
    dosage: str = Field(..., min_length=1, max_length=120)
    frequency: str = Field(..., min_length=1, max_length=120)
    duration: str = Field(..., min_length=1, max_length=120)
    instructions: str | None = Field(default=None, max_length=2000)


class IslLandmarkFrame(BaseModel):
    pose: list[list[float]] | None = None
    left_hand: list[list[float]] | None = None
    right_hand: list[list[float]] | None = None
    face: list[list[float]] | None = None
    pose_landmarks: list[dict[str, float]] | None = None
    left_hand_landmarks: list[dict[str, float]] | None = None
    right_hand_landmarks: list[dict[str, float]] | None = None
    face_landmarks: list[dict[str, float]] | None = None


class IslPredictRequest(BaseModel):
    consultation_id: str | None = None
    frames: list[IslLandmarkFrame] | None = None
    keypoints_94x4: list[list[list[float]]] | None = None
    target_language: str = Field(default="en", max_length=16)
    model_provider: Literal["islim", "isign", "dual"] | None = None


class TranslateRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=4000)
    source_language: str = Field(default="auto", max_length=16)
    target_language: str = Field(default="hi", max_length=16)


class TtsRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=2000)
    language: str = Field(default="en", max_length=16)


class AvatarLookupRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=1000)
    language: str = Field(default="en", max_length=16)


class QueryDoctorRespondRequest(BaseModel):
    status: Literal["received", "under_review", "responded", "closed"]
    doctor_response: str | None = Field(default=None, max_length=4000)


class QrVerifyRequest(BaseModel):
    token: str = Field(..., min_length=8, max_length=512)


class RagChatRequest(BaseModel):
    conversation_id: str | None = None
    message: str = Field(..., min_length=1, max_length=2000)
    language: str = Field(default="en", max_length=16)
