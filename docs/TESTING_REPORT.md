# SanketCare / MED-04 Testing Report

## 1. Automated Backend Checks
- **Focused WebRTC & Demo Doctor Suite (`task-2906`):** `.\.venv\Scripts\python.exe -m pytest tests/test_dev_demo_doctors.py tests/test_webrtc_lifecycle.py -v` -> **PASSED** (`5 passed, 0 failed` in `19.31s`) after updating `allow_origin_regex` in `backend/app/config.py`.
- **Full Backend Suite (prior run `task-2650`):** **PASSED** (`57 passed, 0 failed, 0 skipped` in `143.88s`).
- Covers idempotent 3 demo doctors (`General Physician`, `Neurologist`, `Orthopedic Specialist`, initially `OFFLINE`), `CALL NOW`, `DEMO_INSTANT_CONSULTATION`, double-booking `409`, cross-doctor `403`, call accept/reject/cancel/rate-limit, `ISLiM` / `iSign` / `whisper-tiny` / RAG, AI Clinical Assistant, and versioned prescriptions.

## 2. Frontend Checks & Bundle Optimization (`task-2889`)
- **`npm run lint` (`eslint .`):** **PASSED** (`0` errors, `0` warnings)
- **`npx vitest run`:** **PASSED** (`26 passed (26)`, `4.36s`)
- **`npm run build` (`tsc -b && vite build`):** **PASSED** (`2417` modules transformed, `4.58s` vs prior `8.01s`)
- **Code Splitting Impact:**
  - Prior monolithic bundle: `1,722.14 kB` (`469.80 kB` gzip)
  - New initial entry (`index.js`): `241.34 kB` (`75.59 kB` gzip) — **86% reduction**
  - Lazy route chunks: `LandingPage` (`3.41 kB`), `LoginPage` (`12.74 kB`), `ConsultationShellPage` (`102.74 kB`), `PatientDashboardPage` (`148.17 kB`), `DoctorDashboardShellPage` (`219.17 kB`), `three-vendor` (`594.50 kB`)

## 3. Live Proxy, Auth Gate & Security Verification
- `http://127.0.0.1:8000/health/ready` -> `ready`
- `http://127.0.0.1:5173/health/ready` (Vite proxy) -> `ready`
- `http://127.0.0.1:5173/api/auth/dev-auth-status` (Vite proxy) -> `dev_doctor_auth_enabled: true`
- `http://10.23.15.194:5173/health/ready` (LAN host proxy) -> `ready`
- `ws://127.0.0.1:5173/ws/notifications` unauthenticated -> `HTTP 403` (proves WS proxy reaches FastAPI auth gate)
- Plaintext demo password grep across `docs/*.md` and `src/**` -> `0` matches

## 3. Two-Browser Headless Chrome E2E (`verify_webrtc_e2e.py`, `task-2262`)
- **Result:** **PASSED** (prior baseline run on two isolated Chromium instances on Laptop A: Follow -> Direct Call -> Accept -> mutual `WebRTC: connected` with active video+audio tracks -> concurrent `WS /ws/isl` -> Pipeline A & B captions -> `SignAvatarPanel` 3D `<canvas>` -> clean DB end).

## 4. Two-Laptop Physical Checklist Status

| Check | Status | Notes |
| --- | --- | --- |
| Shared backend (`0.0.0.0:8000`) & frontend (`0.0.0.0:5173`) on Laptop A | **PASSED** | Live HTTP `200`, DB connected, MediaPipe ready, ISLiM loaded. |
| 3 demo doctors (`General Physician`, `Neurologist`, `Orthopedic Specialist`), initially `OFFLINE` + `9` active availability windows (`10` total incl. `ayushmaan0801`) | **PASSED** | Verified in `backend/data/med04.db` (`last_seen_at=None` for all 3 demo doctors). |
| Patient `CALL NOW` (no appointment required) + Instant vs Scheduled separation | **PASSED** | Implemented in backend & `ConsultationSessionPanel` + `PatientAppointmentsPanel`. |
| Physical cross-laptop audio/video call from **Laptop B** | **NOT TESTED** | Automated Chrome E2E ran on Laptop A only; run steps in `docs/TWO_LAPTOP_TESTING.md`. |
| Automated Lab Report OCR (`OCR_PROVIDER=none`) | **BLOCKED / NOT CONFIGURED** | Honest fallback reported; inspect original uploaded PDFs/images directly. |
| Reverse 3D avatar motion library (`backend/data/sign_assets/`) | **PARTIALLY IMPLEMENTED** | Three.js viewport works; `INCLUDE` archives (`45.5 GB`) not bundled, honest `captions_and_audio` fallback active. |
| External LLM (`OPENAI_API_KEY` / `GEMINI_API_KEY`) | **NOT CONFIGURED** | Grounded `local_clinical_extractor` + `all-MiniLM-L6-v2` RAG active by default without fabricating diagnoses/dosages. |
