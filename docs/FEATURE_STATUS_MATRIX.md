# SanketCare — Feature Status Matrix

**Total Features:** `38` (`26` WORKING, `3` PARTIALLY WORKING, `0` OPEN BROKEN, `1` MISSING, `4` BLOCKED, `4` NOT TESTED)

| # | Area | Feature | Status | Evidence |
| --- | --- | --- | --- | --- |
| 1 | Infra | Health probes (`/health`, `/health/live`, `/health/ready`) | **WORKING** | Live HTTP `200`, `pytest` |
| 2 | DB | SQLite integrity, FKs, ORM schema sync (`28` DB / `27` ORM) | **WORKING** | `task-3085` (`ok`, `0` drift) |
| 3 | Contract | Frontend↔Backend `/api` & `/ws` route matching (`77`/`107`) | **WORKING** | `task-3103` (`0` unmatched) |
| 4 | Patient | Registration & Supabase Auth login/logout | **WORKING** | `AuthContext.tsx`, `vitest`, `pytest` |
| 5 | Patient | Health profile & record-sharing consent | **WORKING** | `test_patient_portal_repairs.py`, `vitest` |
| 6 | Patient | Verified doctor directory & honest demo badge | **WORKING** | `PatientAppointmentsPanel.tsx`, `task-3009` |
| 7 | Patient | Follow/unfollow doctor & direct call request | **WORKING** | `test_webrtc_lifecycle.py` |
| 8 | Patient | Instant `CALL NOW` (no appointment required, auto-enter room) | **WORKING** | `task-3009` (`STEP 4 PASS`) |
| 9 | Patient | `DEMO_INSTANT_CONSULTATION` (`BOOK AND START`, `409` lock) | **WORKING** | `test_dev_demo_doctors.py` |
| 10 | Patient | Scheduled appointment booking (UTC/IST), reschedule, cancel | **WORKING** | `test_telehealth_api.py`, `vitest` |
| 11 | Patient | Multimodal queries (text/voice/PDF/image) | **WORKING** | `test_patient_portal_repairs.py` |
| 12 | Patient | Private medical records CRUD + SHA-256 + isolation | **WORKING** | `test_patient_portal_repairs.py` |
| 13 | Patient/Doc | QR health identity (`15`-min TTL) & Doctor consent-checked scanner | **WORKING** | `test_telehealth_api.py`, `vitest` |
| 14 | AI | RAG AI Health Assistant (`all-MiniLM-L6-v2` + `roberta-base-squad2`) | **WORKING** | `test_ai_islim_and_rag.py`, `9` docs / `26` chunks |
| 15 | Doctor | 3 idempotent demo doctors (`scrypt`, `OFFLINE` initial) & dev login | **WORKING** | `test_dev_demo_doctors.py`, `task-3009` |
| 16 | Doctor | Presence heartbeat (`20s`/`90s` TTL) & instant `OFFLINE` on Sign Out | **WORKING** | `task-3009` (`STEP 3` & `STEP 9 PASS`) |
| 17 | Doctor | Left-sidebar nav (`Video Consultations`, `Incoming Calls`, WS bell) | **WORKING** | `DoctorDashboardShellPage.tsx`, `vitest` |
| 18 | Doctor | Call accept/reject/cancel, rate limit & cross-doctor `403` | **WORKING** | `test_webrtc_lifecycle.py` |
| 19 | WebRTC | Two-browser P2P `Connected (DTLS-SRTP)` `1V/1A`, Mute/Cam/End via Vite proxy | **WORKING** | `task-3009` (`9/9 PASS`, `0` runtime errors) |
| 20 | CV | MediaPipe Holistic (`pose=33, lh=21, rh=21, face=468`, dedup, binary WS) | **WORKING** | `task-3068`, `test_landmarks_ws.py`, `test_streaming_optimization.py` |
| 21 | AI | ISLiM checkpoint (`epoch 103`, `TemporalConv1D` → `Transformer` → `T5-Small`) | **WORKING** | `task-3068` (`strict=True`, `327.99 ms` CPU) |
| 22 | Clinical | Patient-confirmed clinical messages & doctor review/edit/notes | **WORKING** | `test_webrtc_lifecycle.py`, `vitest` |
| 23 | AI | Doctor AI Clinical Assistant (query analysis, scoped chat) | **WORKING** | `test_ai_clinical_and_rx.py` |
| 24 | Clinical | Versioned AI-draft prescriptions (doctor publish gate, printable HTML) | **WORKING** | `test_ai_clinical_and_rx.py`, `vitest` |
| 25 | Speech | Offline `openai/whisper-tiny` PCM WAV ASR (`37.76M` params) | **WORKING** | `task-3056`, `test_ai_islim_and_rag.py` |
| 26 | UI/Perf | Blue-White SaaS theme, lazy chunks (`-85.9%` entry JS), `ErrorBoundary`, WebGL cleanup | **WORKING** | `task-3048`, `task-3104` |
| 27 | Avatar | Reverse 3D ISL Sign Avatar (`Three.js` viewport + validated registry) | **PARTIALLY WORKING** | Viewport works; `validated_sign_count=0`, `captions_and_audio` fallback |
| 28 | Speech | Doctor live mic ASR + multilingual caption delivery | **PARTIALLY WORKING** | Code wired; tested on synthetic WAV only, not live human speech |
| 29 | Admin | Doctor verification flow (`ayushmaan0801` pending) | **PARTIALLY WORKING** | API/CLI `X-Admin-Key` works; no in-app Admin Portal UI |
| 30 | Admin | Dedicated in-app Admin Portal UI | **MISSING** | Not implemented (admin APIs exist) |
| 31 | Network | Public HTTPS tunnel CLI (`cloudflared`/`ngrok`/`mkcert`/`openssl`) | **BLOCKED** | Not installed on Laptop A |
| 32 | Network | Windows Firewall inbound rules (`5173`/`8000`) | **BLOCKED** | Not configured (requires elevated PowerShell) |
| 33 | AI | Medical vocabulary ISL fine-tuning | **BLOCKED** | No labeled clinical ISL dataset (`awaiting_clinical_annotation_curation`) |
| 34 | AI | Automated Lab Report OCR (`OCR_PROVIDER=none`) | **BLOCKED** | No OCR engine configured |
| 35 | Network | Physical two-laptop video call (Laptop A ↔ Laptop B) | **NOT TESTED** | Automated Chromium E2E ran on Laptop A only |
| 36 | Network | Cross-network TURN relay traversal | **NOT TESTED** | `WEBRTC_TURN_URL` / creds not configured (`STUN Only`) |
| 37 | E2E | Full live consultation with human ISL signing & speech WER | **NOT TESTED** | Requires live human webcam + microphone across two laptops |
| 38 | AI | External LLM integration (`OPENAI_API_KEY` / `GEMINI_API_KEY`) | **NOT TESTED** | Keys not configured; grounded local extractor active |
