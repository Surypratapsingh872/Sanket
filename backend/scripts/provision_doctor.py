r"""
Administrator CLI script to provision a verified Doctor account in Supabase Auth +
public.profiles + local MED-04 SQLAlchemy database.

Requires server-side `SUPABASE_SERVICE_ROLE_KEY` in `backend/.env` or environment.
Usage:
  .\.venv\Scripts\python.exe scripts\provision_doctor.py \
      --email doctor@example.com \
      --password "StrongPassword1!" \
      --full-name "Dr. Meera Iyer" \
      --specialization "General Medicine"
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import os
import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config import settings
from app.db import SessionLocal, init_db
from app.models import DoctorProfile, Profile


def provision_doctor(
    *,
    email: str,
    password: str,
    full_name: str,
    specialization: str = "General Medicine",
    qualification: str = "MBBS, MD",
    registration_number: str = "MED-04-REG",
    preferred_language: str = "en",
    pending_only: bool = False,
) -> None:
    service_key = settings.supabase_service_role_key or os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    supabase_url = settings.supabase_url.rstrip("/")
    if not supabase_url or not service_key:
        raise RuntimeError(
            "SUPABASE_SERVICE_ROLE_KEY is required to provision Supabase Auth doctor accounts via CLI. "
            "Alternatively, add the user in Supabase Dashboard -> Authentication -> Users and run supabase/provision_doctor.sql."
        )

    headers = {
        "apikey": service_key,
        "Authorization": f"Bearer {service_key}",
        "Content-Type": "application/json",
    }

    with httpx.Client(timeout=15.0) as client:
        # 1. Create verified Supabase Auth user via Admin API
        auth_resp = client.post(
            f"{supabase_url}/auth/v1/admin/users",
            headers=headers,
            json={
                "email": email.strip().lower(),
                "password": password,
                "email_confirm": True,
                "user_metadata": {"full_name": full_name.strip(), "role": "doctor"},
            },
        )
        if auth_resp.status_code not in (200, 201):
            raise RuntimeError(f"Supabase Admin create-user failed ({auth_resp.status_code}): {auth_resp.text}")
        user_data = auth_resp.json()
        user_id = str(user_data["id"])

        # 2. Upsert public.profiles with role='doctor' via PostgREST service_role
        prof_resp = client.post(
            f"{supabase_url}/rest/v1/profiles",
            headers={**headers, "Prefer": "resolution=merge-duplicates,return=representation"},
            json={
                "id": user_id,
                "role": "doctor",
                "full_name": full_name.strip(),
                "preferred_language": preferred_language,
            },
        )
        if prof_resp.status_code not in (200, 201):
            raise RuntimeError(f"Supabase public.profiles upsert failed ({prof_resp.status_code}): {prof_resp.text}")

    # 3. Mirror into local MED-04 SQLAlchemy database immediately
    init_db()
    with SessionLocal() as db:
        prof = db.get(Profile, user_id)
        if prof is None:
            prof = Profile(
                id=user_id,
                role="doctor",
                full_name=full_name.strip(),
                preferred_language=preferred_language,
                email=email.strip().lower(),
            )
            db.add(prof)
            db.flush()
        else:
            prof.role = "doctor"
            prof.full_name = full_name.strip()
            prof.preferred_language = preferred_language
            prof.email = email.strip().lower()

        dp = db.get(DoctorProfile, user_id)
        now = datetime.now(timezone.utc)
        target_status = "verification_pending" if pending_only else "approved"
        is_verified = not pending_only
        if dp is None:
            dp = DoctorProfile(
                id=user_id,
                specialization=specialization.strip(),
                qualification=qualification.strip(),
                registration_number=registration_number.strip(),
                is_verified=is_verified,
                verification_status=target_status,
                account_status="active",
                availability_status="offline",
                verified_at=now if is_verified else None,
                verified_by="admin_provision" if is_verified else None,
                accepting_appointments=True,
            )
            db.add(dp)
        else:
            dp.specialization = specialization.strip()
            dp.qualification = qualification.strip()
            dp.registration_number = registration_number.strip()
            dp.is_verified = is_verified
            dp.verification_status = target_status
            dp.account_status = "active"
            dp.verified_at = (dp.verified_at or now) if is_verified else None
            dp.verified_by = (dp.verified_by or "admin_provision") if is_verified else None
        db.commit()

    print(f"Doctor account provisioned successfully: id={user_id}, email={email}, role=doctor, status={target_status}")


def main() -> int:
    parser = argparse.ArgumentParser(description="Provision an admin-verified MED-04 doctor account.")
    parser.add_argument("--email", required=True)
    parser.add_argument("--password", required=True)
    parser.add_argument("--full-name", required=True)
    parser.add_argument("--specialization", default="General Medicine")
    parser.add_argument("--qualification", default="MBBS, MD")
    parser.add_argument("--registration-number", default="MED-04-REG")
    parser.add_argument("--preferred-language", default="en")
    parser.add_argument("--pending", action="store_true", help="Provision in verification_pending instead of approved")
    args = parser.parse_args()

    try:
        provision_doctor(
            email=args.email,
            password=args.password,
            full_name=args.full_name,
            specialization=args.specialization,
            qualification=args.qualification,
            registration_number=args.registration_number,
            preferred_language=args.preferred_language,
            pending_only=bool(args.pending),
        )
        return 0
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
