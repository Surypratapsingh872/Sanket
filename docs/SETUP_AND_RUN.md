# MED-04 Setup and Run Guide

## 1. Prerequisites
- Python 3.12 with `backend/.venv` already installed
- Node.js / npm with root `node_modules` already installed
- Pretrained local models already cached:
  - `C:/Users/HP/Downloads/ISLiM_full_posestitch_pre_processed.pt` (`epoch 103`)
  - Hugging Face cache: `manavdhamecha77/iSign-t5-pose-to-text` (`t5-small-motion`), `openai/whisper-tiny`, `sentence-transformers/all-MiniLM-L6-v2`, `deepset/roberta-base-squad2`

## 2. Development Demo Doctor Accounts
The seed script `backend/scripts/seed_demo_doctors.py` is restricted to development environments (`ALLOW_DEV_DOCTOR_AUTH=true` in `backend/.env` or `--allow-dev`).

Create/update the 3 demo doctors (idempotent, keeps existing passwords):
```powershell
cd c:\Users\HP\Downloads\med04\med04\backend
.\.venv\Scripts\python.exe scripts\seed_demo_doctors.py
```

Reset and print fresh randomly generated passwords:
```powershell
cd c:\Users\HP\Downloads\med04\med04\backend
.\.venv\Scripts\python.exe scripts\seed_demo_doctors.py --reset
```

Optional: provide custom passwords via environment variables `DEMO_DOCTOR_1_PASSWORD`, `DEMO_DOCTOR_2_PASSWORD`, `DEMO_DOCTOR_3_PASSWORD` (or `DEMO_DOCTOR_PASSWORD`).

| Doctor | Email | Specialization |
| --- | --- | --- |
| Demo Doctor 1 (Test Profile) | `demo.doctor1@med04.local` | General Physician |
| Demo Doctor 2 (Test Profile) | `demo.doctor2@med04.local` | Neurologist |
| Demo Doctor 3 (Test Profile) | `demo.doctor3@med04.local` | General Medicine |

> Passwords are never hardcoded in frontend source files. Read the generated output from the CLI when running `seed_demo_doctors.py --reset`.

## 3. Patient Account Setup
Patients continue to register and sign in normally via **Supabase Auth** on:
- `http://localhost:5173/login?role=patient`

## 4. Start Backend (FastAPI on `0.0.0.0:8000`)
```powershell
cd c:\Users\HP\Downloads\med04\med04\backend
$env:USE_TF="0"; $env:TRANSFORMERS_NO_TF="1"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```

## 5. Start Frontend (Vite on `0.0.0.0:5173`)
```powershell
cd c:\Users\HP\Downloads\med04\med04
npm run dev -- --host --port 5173
```

## 6. Access URLs
- **Patient Portal:** `http://localhost:5173/login?role=patient`
- **Doctor Portal:** `http://localhost:5173/login?role=doctor`
- **API Docs:** `http://127.0.0.1:8000/docs`
- **Readiness Probe:** `http://127.0.0.1:8000/health/ready`

For **cross-laptop testing** across Laptop A and Laptop B, see [TWO_LAPTOP_TESTING.md](./TWO_LAPTOP_TESTING.md).
