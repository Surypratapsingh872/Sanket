from __future__ import annotations

import time
from typing import Any

import jwt
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..auth import verify_password
from ..config import settings
from ..db import get_db
from ..models import DevDoctorCredential, DoctorProfile, Profile, utc_now

router = APIRouter(prefix="/api/auth", tags=["dev-auth"])


class DevDoctorLoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=320)
    password: str = Field(..., min_length=1, max_length=256)


@router.get("/dev-auth-status")
def dev_auth_status() -> dict[str, Any]:
    """Reports whether development demo doctor authentication is enabled."""
    return {
        "dev_doctor_auth_enabled": bool(settings.allow_dev_doctor_auth and settings.dev_auth_jwt_secret),
        "require_doctor_verification": bool(settings.require_doctor_verification),
        "demo_instant_consultation": bool(settings.demo_instant_consultation),
    }


@router.post("/dev-doctor-login")
def dev_doctor_login(
    payload: DevDoctorLoginRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """
    Development-only login endpoint for seeded database-backed demo doctors.
    Disabled (HTTP 403) unless ALLOW_DEV_DOCTOR_AUTH=true and DEV_AUTH_JWT_SECRET are set.
    """
    if not settings.allow_dev_doctor_auth or not settings.dev_auth_jwt_secret:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Development demo doctor login is disabled in this environment.",
        )

    normalized_email = payload.email.strip().lower()
    cred = db.scalar(
        select(DevDoctorCredential).where(DevDoctorCredential.email == normalized_email)
    )
    if cred is None or not verify_password(payload.password, cred.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password. Please check your credentials and try again.",
        )

    profile = db.get(Profile, cred.user_id)
    if profile is None or profile.role != "doctor" or not profile.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Doctor account is inactive or missing.",
        )

    # Doctor transitions to ONLINE once the authenticated dashboard connects and starts heartbeats;
    # keep DB presence untouched here unless already online so seeded accounts never auto-online.
    dp = db.get(DoctorProfile, profile.id)
    if dp is not None and dp.availability_status not in ("online", "available", "busy", "in_call", "away"):
        dp.availability_status = "offline"
        db.commit()

    now = int(time.time())
    exp = now + 12 * 3600
    token = jwt.encode(
        {
            "sub": profile.id,
            "email": normalized_email,
            "role": "doctor",
            "iss": "med04-dev-auth",
            "aud": "authenticated",
            "iat": now,
            "exp": exp,
            "user_metadata": {
                "full_name": profile.full_name,
                "role": "doctor",
                "is_dev_demo": bool(cred.is_dev_demo),
            },
        },
        settings.dev_auth_jwt_secret,
        algorithm="HS256",
    )

    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_at": exp,
        "is_dev_demo": bool(cred.is_dev_demo),
        "user": {
            "id": profile.id,
            "email": normalized_email,
            "aud": "authenticated",
            "role": "authenticated",
            "user_metadata": {
                "full_name": profile.full_name,
                "role": "doctor",
                "is_dev_demo": bool(cred.is_dev_demo),
            },
        },
        "profile": {
            "id": profile.id,
            "role": profile.role,
            "full_name": profile.full_name,
            "preferred_language": profile.preferred_language,
            "created_at": profile.created_at.isoformat(),
            "updated_at": profile.updated_at.isoformat(),
        },
    }
