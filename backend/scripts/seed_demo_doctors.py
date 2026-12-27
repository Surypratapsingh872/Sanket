r"""
Development-only seed script creating 3 real database-backed demo doctor accounts
in MED-04 SQLite (profiles, doctor_profiles, dev_doctor_credentials).

IMPORTANT:
- Restricted to development/test environments (requires ALLOW_DEV_DOCTOR_AUTH=true or --allow-dev).
- Idempotent: safe to run repeatedly without creating duplicate accounts.
- Uses stdlib scrypt password hashing with random per-account salt.
- Passwords come from DEMO_DOCTOR_{1,2,3}_PASSWORD / DEMO_DOCTOR_PASSWORD env vars,
  or are securely generated via secrets.token_urlsafe(12) and printed once.
- Never used for real medical claims; all profiles are clearly labelled [TEST PROFILE].

Usage:
  cd backend
  .\.venv\Scripts\python.exe scripts\seed_demo_doctors.py
  .\.venv\Scripts\python.exe scripts\seed_demo_doctors.py --reset
"""

from __future__ import annotations

import argparse
import json
import os
import secrets
import sys
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import select

from app.auth import hash_password
from app.config import settings
from app.db import SessionLocal, init_db
from app.models import DevDoctorCredential, DoctorAvailability, DoctorProfile, Profile

DEMO_DOCTORS = [
    {
        "env_key": "DEMO_DOCTOR_1_PASSWORD",
        "email": "demo.doctor1@med04.local",
        "full_name": "Demo Doctor 1 (Test Profile)",
        "specialization": "General Physician",
        "qualification": "MBBS [TEST DATA]",
        "registration_number": "DEMO-TEST-001",
        "years_experience": 8,
        "bio": "[TEST PROFILE — Development Only] Simulated General Physician account for MED-04 telehealth and WebRTC testing. Not a real registered medical professional.",
        "languages_spoken": ["en", "hi"],
        "consultation_fee_inr": 0,
    },
    {
        "env_key": "DEMO_DOCTOR_2_PASSWORD",
        "email": "demo.doctor2@med04.local",
        "full_name": "Demo Doctor 2 (Test Profile)",
        "specialization": "Neurologist",
        "qualification": "MBBS, DM Neurology [TEST DATA]",
        "registration_number": "DEMO-TEST-002",
        "years_experience": 10,
        "bio": "[TEST PROFILE — Development Only] Simulated Neurologist account for MED-04 telehealth and WebRTC testing. Not a real registered medical professional.",
        "languages_spoken": ["en", "hi", "mr"],
        "consultation_fee_inr": 0,
    },
    {
        "env_key": "DEMO_DOCTOR_3_PASSWORD",
        "email": "demo.doctor3@med04.local",
        "full_name": "Demo Doctor 3 (Test Profile)",
        "specialization": "Orthopedic Specialist",
        "qualification": "MBBS, MS Orthopedics [TEST DATA]",
        "registration_number": "DEMO-TEST-003",
        "years_experience": 6,
        "bio": "[DEMO / TEST DOCTOR — Development Only] Simulated Orthopedic Specialist account for SanketCare / MED-04 telehealth and WebRTC testing. Not a real registered medical professional.",
        "languages_spoken": ["en", "hi", "ta"],
        "consultation_fee_inr": 0,
    },
]


def _deterministic_dev_uuid(email: str) -> str:
    return str(uuid.uuid5(uuid.NAMESPACE_DNS, f"med04.dev.{email.lower()}"))


def seed_demo_doctors(*, reset_passwords: bool = False, allow_dev: bool = False) -> list[dict[str, str]]:
    if not (settings.allow_dev_doctor_auth or allow_dev or os.environ.get("MED04_ENV", "").lower() == "development"):
        raise RuntimeError(
            "Refusing to seed demo doctors: set ALLOW_DEV_DOCTOR_AUTH=true in backend/.env "
            "or pass --allow-dev in a development/test environment."
        )

    init_db()
    now = datetime.now(timezone.utc)
    default_pw = os.environ.get("DEMO_DOCTOR_PASSWORD", "").strip()
    summary: list[dict[str, str]] = []

    with SessionLocal() as db:
        for spec in DEMO_DOCTORS:
            email = spec["email"].strip().lower()
            existing_cred = db.scalar(
                select(DevDoctorCredential).where(DevDoctorCredential.email == email)
            )
            user_id = existing_cred.user_id if existing_cred else _deterministic_dev_uuid(email)

            prof = db.get(Profile, user_id)
            if prof is None:
                prof = Profile(
                    id=user_id,
                    role="doctor",
                    full_name=spec["full_name"],
                    preferred_language="en",
                    email=email,
                    is_active=True,
                )
                db.add(prof)
                db.flush()
            else:
                prof.role = "doctor"
                prof.full_name = spec["full_name"]
                prof.email = email
                prof.is_active = True

            dp = db.get(DoctorProfile, user_id)
            if dp is None:
                dp = DoctorProfile(
                    id=user_id,
                    specialization=spec["specialization"],
                    qualification=spec["qualification"],
                    registration_number=spec["registration_number"],
                    years_experience=spec["years_experience"],
                    bio=spec["bio"],
                    languages_spoken=json.dumps(spec["languages_spoken"]),
                    consultation_modes=json.dumps(["video", "isl_assisted_video", "audio"]),
                    consultation_fee_inr=spec["consultation_fee_inr"],
                    is_verified=True,
                    verification_status="approved",
                    verified_at=now,
                    verified_by="dev_demo_seed",
                    account_status="active",
                    availability_status="offline",
                    last_seen_at=None,
                    accepting_appointments=True,
                )
                db.add(dp)
            else:
                dp.specialization = spec["specialization"]
                dp.qualification = spec["qualification"]
                dp.registration_number = spec["registration_number"]
                dp.years_experience = spec["years_experience"]
                dp.bio = spec["bio"]
                dp.languages_spoken = json.dumps(spec["languages_spoken"])
                dp.consultation_modes = json.dumps(["video", "isl_assisted_video", "audio"])
                dp.is_verified = True
                dp.verification_status = "approved"
                dp.verified_by = dp.verified_by or "dev_demo_seed"
                dp.verified_at = dp.verified_at or now
                dp.account_status = "active"
                dp.availability_status = "offline"
                dp.last_seen_at = None
                dp.accepting_appointments = True

            env_pw = os.environ.get(spec["env_key"], "").strip() or default_pw
            plain_pw_note = "(unchanged — use --reset to regenerate)"

            if existing_cred is None or reset_passwords:
                chosen_pw = env_pw or f"Med04!{secrets.token_urlsafe(9)}"
                pw_hash = hash_password(chosen_pw)
                if existing_cred is None:
                    db.add(
                        DevDoctorCredential(
                            user_id=user_id,
                            email=email,
                            password_hash=pw_hash,
                            is_dev_demo=True,
                        )
                    )
                else:
                    existing_cred.password_hash = pw_hash
                    existing_cred.updated_at = now
                plain_pw_note = chosen_pw
                action = "reset" if existing_cred else "created"
            else:
                action = "updated"

            # Seed idempotent 30-min availability windows for today & next 2 days (UTC)
            # so demo BOOK AND START CONSULTATION slots are immediately available in IST.
            today_utc = datetime.now(timezone.utc).date()
            slot_specs = [
                (today_utc, "00:00", "23:30", 30),
                (today_utc + timedelta(days=1), "03:30", "17:30", 30),
                (today_utc + timedelta(days=2), "03:30", "17:30", 30),
            ]
            for s_date, s_start, s_end, s_dur in slot_specs:
                existing_rule = db.scalar(
                    select(DoctorAvailability).where(
                        DoctorAvailability.doctor_id == user_id,
                        DoctorAvailability.specific_date == s_date,
                        DoctorAvailability.start_time == s_start,
                        DoctorAvailability.end_time == s_end,
                        DoctorAvailability.is_active.is_(True),
                    )
                )
                if existing_rule is None:
                    db.add(
                        DoctorAvailability(
                            doctor_id=user_id,
                            specific_date=s_date,
                            start_time=s_start,
                            end_time=s_end,
                            slot_duration_minutes=s_dur,
                            is_unavailable=False,
                            is_active=True,
                        )
                    )

            summary.append(
                {
                    "id": user_id,
                    "email": email,
                    "full_name": spec["full_name"],
                    "specialization": spec["specialization"],
                    "action": action,
                    "password": plain_pw_note,
                }
            )

        db.commit()

    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Seed 3 development-only MED-04 demo doctor accounts.")
    parser.add_argument("--reset", action="store_true", help="Reset passwords for existing demo doctor accounts.")
    parser.add_argument("--allow-dev", action="store_true", help="Explicitly confirm development/test environment.")
    args = parser.parse_args()

    results = seed_demo_doctors(reset_passwords=args.reset, allow_dev=args.allow_dev)
    print("\nMED-04 Development Demo Doctors Seeded:")
    print("-" * 72)
    for row in results:
        print(
            f"  [{row['action'].upper()}] {row['full_name']} | {row['specialization']}\n"
            f"      ID:       {row['id']}\n"
            f"      Email:    {row['email']}\n"
            f"      Password: {row['password']}"
        )
    print("-" * 72)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
