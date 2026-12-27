# MED-04 Environment Configuration & Runbook

## 1. Required Backend Environment Variables (`backend/.env`)

- **Database**: `DATABASE_URL=sqlite:///./data/med04.db` (or PostgreSQL URI).
- **Authentication**:
  - `SUPABASE_URL=https://lzuxaabhnydgxebuulik.supabase.co`
  - `SUPABASE_PUBLISHABLE_KEY=<anon_or_publishable_key>`
  - `SUPABASE_SERVICE_ROLE_KEY=<optional_server_only_key>`
  - `ADMIN_API_KEY=<server_admin_verification_key>`
- **WebRTC ICE (STUN/TURN)** *(keep secrets server-side only; `WEBRTC_*` aliases preferred if set)*:
  - `WEBRTC_STUN_URLS=stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302`
  - `WEBRTC_TURN_URL=` (optional external coturn/metered TURN URL for restrictive NATs)
  - `WEBRTC_TURN_USERNAME=`
  - `WEBRTC_TURN_CREDENTIAL=`
- **ISLiM Pretrained Model**:
  - `ISLIM_CHECKPOINT_PATH=C:\Users\HP\Downloads\ISLiM_full_posestitch_pre_processed.pt` (auto-discovered if omitted)
  - `ISLIM_T5_CONFIG_PATH=C:\Users\HP\Downloads\t5_config.json` (auto-discovered if omitted)
  - `T5_MODEL_NAME=t5-small`
  - `ISLIM_PRELOAD_ON_STARTUP=true`

## 2. Frontend Configuration (`.env`)
- `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (public client auth).
- Optional `VITE_API_BASE_URL` (defaults dynamically to `window.location.hostname:8000` when unset so LAN devices work cleanly).

## 3. Run & Test Commands

```powershell
# 1. Apply migrations & start Backend
cd c:\Users\HP\Downloads\med04\med04\backend
$env:USE_TF="0"; $env:TRANSFORMERS_NO_TF="1"
.\.venv\Scripts\python.exe -m alembic upgrade head
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000

# 2. Start Frontend
cd c:\Users\HP\Downloads\med04\med04
npm run dev -- --host --port 5173

# 3. Full Verification Suites
cd c:\Users\HP\Downloads\med04\med04\backend
.\.venv\Scripts\python.exe -m pytest -v
cd c:\Users\HP\Downloads\med04\med04
npm run lint; npx vitest run; npm run build
```

## 4. Exact Steps to Test Across Two Physical Devices
1. Provision a TURN relay (`WEBRTC_TURN_URL`, `WEBRTC_TURN_USERNAME`, `WEBRTC_TURN_CREDENTIAL`) in `backend/.env` if devices are behind symmetric NAT / cellular networks (HTTPS is required by Chrome/Safari for `getUserMedia()` on non-localhost hostnames!).
2. Ensure an admin-approved doctor exists (`Doctor Onboarding` on `/login` -> approve via `POST /api/admin/doctors/{id}/verify` with `X-Admin-Key`, or run `backend/scripts/provision_doctor.py`).
3. On Device A (Doctor): sign into `/doctor`, stay online, configure open availability slots under `Profile, Verification & Availability`.
4. On Device B (Patient): sign into `/patient`, select the approved doctor under `Find Doctors & Appointments`, book a slot, click **Start Video Consultation**.
5. On Device A (Doctor): click **Accept & Join Call** on the incoming call banner -> verify bidirectional video/audio, mute/camera toggles, Patient ISL capture, and **End Consultation**.
