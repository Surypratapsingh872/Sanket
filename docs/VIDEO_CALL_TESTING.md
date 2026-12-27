# SanketCare — Video Call Testing & Root Cause Report

**Updated:** 2026-12-19

## 1. Root Causes Discovered & Fixed
1. **`CALL NOW` & `BOOK AND START CONSULTATION` did not enter the call room** ([PatientAppointmentsPanel.tsx](../src/components/patient/PatientAppointmentsPanel.tsx)): `onSuccess` showed a quiet text banner instead of navigating to `/consultation/{id}`. Fixed to navigate immediately into the live consultation waiting room.
2. **Dev proxy bypassed on alternate dev ports** ([apiClient.ts](../src/services/apiClient.ts)): `resolveApiBaseUrl()` only returned same-origin on ports `5173`, `4173`, and `https:`. Fixed to also include `import.meta.env.DEV` so Vite proxies `/api`, `/health`, and `/ws` (`ws: true`) on any dev port and HTTPS tunnel.
3. **Demo doctor session cleared on non-auth errors** ([AuthContext.tsx](../src/context/AuthContext.tsx)): `catch` unconditionally called `clearDevDoctorSession()`. Fixed to clear only on `ApiError` `401`/`403`.
4. **`Navbar` `Sign Out` left doctors `ONLINE` for `90s`** ([AuthContext.tsx](../src/context/AuthContext.tsx)): `Navbar`'s `Sign Out` button bypassed `DoctorDashboardShellPage`'s offline heartbeat. Fixed globally in `AuthContext.signOut()` to send `heartbeat('offline')` before clearing the token.
5. **Doctor navigation unmount prematurely marked doctors `offline` on call accept** ([useDoctorPresence.ts](../src/hooks/useDoctorPresence.ts)): Moved offline keepalive to `beforeunload`, `pagehide`, and explicit `Sign Out`.
6. **WebRTC renegotiation & polling gaps** ([useWebRTC.ts](../src/hooks/useWebRTC.ts), [NotificationBell.tsx](../src/components/common/NotificationBell.tsx)): Added polite-peer rollback on offer glare, `2.5s` debounced ICE restart, `iceFailed` handling, exponential WS reconnect backoff, `iceConnectionState` display, and instant WS cache invalidation (`consultation-detail`, `my-consultations`, `doctor-consultations`, `verified-doctors`).

## 2. Test A — Two-Browser `CALL NOW` + Real WebRTC via Vite Proxy (`task-3009`)
- **Command:** Isolated FastAPI (`127.0.0.1:8011`) + Vite proxy (`127.0.0.1:5174`, `VITE_PROXY_TARGET=http://127.0.0.1:8011`, no `VITE_API_BASE_URL`) + two separate headless Chromium profiles (`--use-fake-device-for-media-stream`).
- **Result:** **PASSED** (`exit code 0`, `RUNTIME_ERRORS doctor=0 patient=0`):
  1. `STEP 1 PASS` — Isolated backend + Vite HTTP/WS proxy online.
  2. `STEP 2 PASS` — `demo.doctor1@med04.local` authenticated via proxy & initially `OFFLINE`.
  3. `STEP 3 PASS` — Doctor Portal loaded & heartbeat registered `ONLINE`.
  4. `STEP 4 PASS` — Patient clicked **`CALL NOW`** (no appointment/follow required) → immediately navigated to `/consultation/{id}`.
  5. `STEP 5 PASS` — Doctor received instant incoming call alert & clicked **`Accept & Join Call`** into the same room.
  6. `STEP 6 PASS` — Real P2P WebRTC reached **`Connected (DTLS-SRTP)`** on **both** browsers with **`1V/1A`** remote tracks each way.
  7. `STEP 7 PASS` — **Mute/Unmute** and **Camera On/Off** toggled cleanly.
  8. `STEP 8 PASS` — **End Consultation** persisted `status=ended`, `started_at`, and `ended_at` in SQLite.
  9. `STEP 9 PASS` — Doctor returned immediately to **`OFFLINE`** after clicking `Navbar` **`Sign Out`**.

## 3. Test B — Pretrained ISLiM Direct CPU Load & Inference (`task-2940`)
- **Checkpoint:** `C:\Users\HP\Downloads\ISLiM_full_posestitch_pre_processed.pt` (`epoch 103`, `899,966,348` bytes, `strict=True` load)
- **Result:** **PASSED (model loading & forward pass)**: `LOADED: True`, `load_time_ms: 3453.5 ms`, synthetic `(32, 94, 4)` keypoint sequence → `status: "predicted"`, `text: "unknown"`, `confidence_score: 0.5984`, `inference_ms: 560.45 ms`.
- **Human ISL Accuracy / Medical Vocabulary Fine-Tuning:** **BLOCKED** (no labeled clinical ISL dataset bundled; `clinical_vocabulary_manifest.json` stays `awaiting_clinical_annotation_curation`).

## 4. Test C & Remaining Environment Status
| Item | Status | Notes |
| --- | --- | --- |
| Live frontend (`eslint`, `vitest` 26/26, `vite build`) | **PASSED** | `task-3010`, initial entry `241.64 kB` (`75.68 kB` gzip) |
| Backend WebRTC & Demo Doctors (`pytest`) | **PASSED** | `5/5` (`task-2906`), full `57/57` prior run (`task-2650`) |
| Live `http://127.0.0.1:5173` & `10.23.15.194:5173` proxy | **PASSED** | `/health/ready` → `ready`, WS unauth → `HTTP 403` |
| Physical Laptop A ↔ Laptop B video call | **NOT TESTED** | Run steps in [TWO_LAPTOP_TESTING.md](TWO_LAPTOP_TESTING.md) |
| Public HTTPS tunnel (`cloudflared`/`ngrok`/`mkcert`) | **BLOCKED** | Not installed on Laptop A (`winget install --id Cloudflare.cloudflared -e`) |
| TURN relay (`WEBRTC_TURN_URL` / creds) | **NOT CONFIGURED** | `STUN Only` active (`stun.l.google.com:19302`) |
| Doctor STT (`openai/whisper-tiny`, `37.76M`) | **IMPLEMENTED / TESTED (Unit)** | Real PCM WAV test passed in `test_ai_islim_and_rag.py` |
| Reverse 3D ISL avatar motion assets (`backend/data/sign_assets/`) | **PARTIALLY IMPLEMENTED** | Three.js viewport works; no validated motion clips bundled, honest `captions_and_audio` fallback |
| Live full integrated consultation with human ISL signing | **NOT TESTED** | Requires live human webcam + microphone across both laptops |
