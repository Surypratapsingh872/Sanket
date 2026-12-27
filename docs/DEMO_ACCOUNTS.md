# SanketCare Development Demo Doctor Accounts

> **Important Notice:** These accounts exist **only for development and local/two-laptop testing** (`ALLOW_DEV_DOCTOR_AUTH=true`). They are clearly labelled `DEMO / TEST DOCTOR` and do **not** represent licensed or professionally verified medical practitioners.

## 1. Seeded Accounts (SQLite `profiles`, `doctor_profiles`, `dev_doctor_credentials`)

| Name | Email | Specialization | Password Source | Initial Presence |
| --- | --- | --- | --- | --- |
| `Demo Doctor 1 (Test Profile)` | `demo.doctor1@med04.local` | General Physician | `DEMO_DOCTOR_1_PASSWORD` or generated via script | `OFFLINE` until dashboard connects |
| `Demo Doctor 2 (Test Profile)` | `demo.doctor2@med04.local` | Neurologist | `DEMO_DOCTOR_2_PASSWORD` or generated via script | `OFFLINE` until dashboard connects |
| `Demo Doctor 3 (Test Profile)` | `demo.doctor3@med04.local` | Orthopedic Specialist | `DEMO_DOCTOR_3_PASSWORD` or generated via script | `OFFLINE` until dashboard connects |

Passwords are **intentionally never committed or documented in plaintext** in markdown, frontend source code, or API responses. They are hashed with stdlib `scrypt` (random per-account salt) in SQLite and printed only in the local terminal when created or reset.

## 2. Seeding & Password Reset Commands

Create or update accounts idempotently (keeps existing passwords):
```powershell
cd c:\Users\HP\Downloads\med04\med04\backend
.\.venv\Scripts\python.exe scripts\seed_demo_doctors.py --allow-dev
```

Regenerate fresh random passwords and print them locally in the terminal:
```powershell
cd c:\Users\HP\Downloads\med04\med04\backend
.\.venv\Scripts\python.exe scripts\seed_demo_doctors.py --reset --allow-dev
```

## 3. Patient Account Process
Patients register and sign in normally through **Supabase Auth** at `https://<SECURE_HOST>/login?role=patient` (or `http://localhost:5173/login?role=patient` on Laptop A).
