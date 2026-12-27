# SanketCare (MED-04) Project Audit

**Audit Date:** 2026-12-19  
**Repository:** `c:/Users/HP/Downloads/med04/med04`

## 1. Architecture & Ownership Map

| Layer | Technology | Owns |
| --- | --- | --- |
| **Frontend** | React 19 + TypeScript + Vite (`:5173`) + Tailwind CSS | `SanketCare` UI, left-sidebar Patient Portal & Doctor Portal, Unified Consultation View, WebRTC `RTCPeerConnection`, MediaPipe Capture, 3D Avatar |
| **Backend API** | Python 3.12 + FastAPI (`:8000`) | REST APIs, WebSocket Signaling (`/ws/signaling/{id}`), Notifications (`/ws/notifications`), ISL Streaming (`/ws/isl/{id}`), Speech/TTS/Translation, RAG, AI Clinical Assistant |
| **Primary Identity (Production)** | Supabase Auth (`ES256`/`RS256` JWKS) | Patient signup/login and Supabase-provisioned clinician accounts |
| **Development Demo Doctor Auth** | SQLite `dev_doctor_credentials` (`scrypt` + `HS256` signed via `DEV_AUTH_JWT_SECRET`, gated behind `ALLOW_DEV_DOCTOR_AUTH=true`) | Allows 3 seeded database-backed demo doctors to authenticate cleanly during development without requiring `SUPABASE_SERVICE_ROLE_KEY` |
| **Application Database** | SQLite (`backend/data/med04.db`, SQLAlchemy ORM; PostgreSQL-ready) | Profiles, doctor profiles, availability/presence, follows, appointments, consultation sessions, clinical messages, translations, records, prescriptions, prescription versions, AI query analyses, QR tokens, audit logs |

## 2. Root Cause Analysis: Doctor Creation, Visibility & Login Failures

Direct inspection of `backend/data/med04.db`, `backend/.env`, `backend/app/auth.py`, `backend/app/routers/profiles.py`, and `backend/scripts/provision_doctor.py` identified four exact root causes (all resolved for local development):

1. **Zero Verified Doctors Initially in SQLite DB**:
   - `profiles` contained 3 patient rows and only 1 doctor row (`ayushmaan0801@gmail.com`).
   - `doctor_profiles` showed `ayushmaan0801` had `is_verified = 0` and `verification_status = 'verification_pending'`.
   - `is_doctor_discoverable()` and `GET /api/doctors/verified` strictly filtered `is_verified == True AND verification_status IN ('approved', 'verified')`, so the Patient Portal returned **0 doctors**.
2. **Missing `SUPABASE_SERVICE_ROLE_KEY` for CLI Provisioning**:
   - `backend/scripts/provision_doctor.py` requires `SUPABASE_SERVICE_ROLE_KEY` to call Supabase Admin Auth API.
   - `backend/.env` only defines `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`, so CLI doctor provisioning could not create Supabase Auth doctor accounts.
3. **No Development Doctor Login Credentials**:
   - Because no approved doctor accounts were seeded in Supabase Auth, attempting to log into the Doctor Portal returned `"Incorrect email or password. Please check your credentials and try again."`
4. **Misleading Verification Pending Block Banner**:
   - `DoctorDashboardShellPage.tsx` and `DoctorProfileVerificationPanel.tsx` showed a hardcoded block message saying pending doctors could not appear publicly or accept consultations even when `REQUIRE_DOCTOR_VERIFICATION=false`. Both components now read `require_doctor_verification` dynamically from `GET /api/auth/dev-auth-status`.

## 3. Existing Database Snapshot (`backend/data/med04.db`, Verified 2026-12-19)
- `profiles`: `7` (`3` patients, `1` pending Supabase doctor `ayushmaan0801`, `3` demo doctors).
- `doctor_profiles`: `4`; `dev_doctor_credentials`: `3` (all 3 demo doctors start `offline` with `last_seen_at=None`).
- `doctor_availability`: `10` active windows (`3` each = `9` for demo doctors, `1` for `ayushmaan0801`).
- `rag_documents`: `9`; `patient_queries`: `1`; `notifications`: `1`; `appointments` / `consultation_sessions` / `prescriptions` / `medical_records`: `0`.

## 3. Existing Pretrained Models & Assets Found Locally

- **`ISLiM_full_posestitch_pre_processed.pt`** (`C:/Users/HP/Downloads/`, `899.97 MB`, epoch `103`, `74,976,697` params) — loaded and verified.
- **`manavdhamecha77/iSign-t5-pose-to-text`** (`t5-small-motion`, cached in HF hub, `60,792,064` params) — downloaded and verified.
- **`openai/whisper-tiny`** (cached in HF hub, `37,760,640` params) — downloaded and verified for offline PCM `.wav` STT.
- **`sentence-transformers/all-MiniLM-L6-v2` & `deepset/roberta-base-squad2`** — cached and active for grounded RAG.
- **`backend/data/sign_assets/`** — absent (`INCLUDE` archives total `45.5 GB`), so reverse avatar honestly falls back to `captions_and_audio`.

## 4. Existing WebRTC & Signaling Status
- Real `RTCPeerConnection` (`src/hooks/useWebRTC.ts`) + authenticated `WS /ws/signaling/{consultation_id}` (`backend/app/routers/consultations.py`) + dynamic `/api/webrtc/ice-config` already exist and pass two-browser headless Chrome E2E verification.
- Dynamic `resolveApiBaseUrl()` in `src/services/apiClient.ts` already adapts to `window.location.hostname` when `VITE_API_BASE_URL` is unset, supporting LAN access across laptops.
