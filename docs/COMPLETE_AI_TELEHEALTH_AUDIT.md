# MED-04 Complete AI Telehealth Audit

**Audit Scope:** Full-stack inspection of `c:/Users/HP/Downloads/med04/med04` prior to Phase 3–16 complementary multi-model integration.

## 1. Repository Architecture Overview
- **Frontend (`src/`)**: React + TypeScript + Vite (`5173`), React Router, TanStack Query, Tailwind CSS, Three.js (`Isl3DAvatarCanvas.tsx`), MediaPipe WebRTC + Canvas capture, centralized API client (`src/services/apiClient.ts`) & WebRTC hook (`src/hooks/useWebRTC.ts`).
- **Backend (`backend/app/`)**: Python 3.12 + FastAPI + SQLAlchemy (`sqlite:///./data/med04.db`, PostgreSQL-ready) + Supabase JWKS/HS256 Auth (`auth.py`) + WebSockets (`/ws/landmarks`, `/ws/isl/{id}`, `/ws/signaling/{id}`) + PyTorch (`torch 2.16.0+cpu`), Hugging Face `transformers`, `mediapipe`, `deep-translator`, `edge-tts`, `sentence-transformers`.
- **Database Schema (`backend/app/models.py`)**: `profiles`, `patient_profiles`, `doctor_profiles`, `doctor_verification_reviews`, `doctor_follows`, `appointments`, `consultation_sessions`, `consultation_participants`, `clinical_messages`, `message_translations`, `notifications`, `patient_consents`, `prescriptions`, `medical_records`, `patient_queries`, `health_qr_tokens`, `rag_documents`, `rag_chunks`, `audit_logs`.

## 2. Feature & Pipeline Audit Matrix

| Domain | Status | Evidence / File Reference | Notes |
| --- | --- | --- | --- |
| Auth & RBAC | **WORKING** | `backend/app/auth.py`, `src/contexts/AuthContext.tsx` | Supabase JWKS (`ES256`/`RS256`) + `jwt_test_secret` HS256; patient & doctor role separation. |
| Doctor Registration, Admin Review & Presence | **WORKING** | `backend/app/routers/profiles.py`, `src/pages/DoctorDashboardShellPage.tsx` | Explicit verification state machine, admin review log, TTL heartbeat presence (`doctor_presence_ttl_seconds=90`). |
| Follow Doctor & Direct Video Call Requests | **WORKING** | `backend/app/routers/consultations.py`, `src/pages/PatientDashboardPage.tsx` | `POST /api/doctors/{id}/follow`, `POST /api/consultations/request` (`REQUESTED -> ACCEPTED -> CONNECTING -> CONNECTED -> ENDED`). |
| WebRTC P2P Video/Audio Call | **WORKING** | `src/hooks/useWebRTC.ts`, `backend/app/routers/consultations.py` | Real `RTCPeerConnection` SDP/ICE over authenticated `WS /ws/signaling/{id}`. STUN configured; TURN optional via env. |
| Patient -> Doctor MediaPipe + ISLiM Recognition | **WORKING (Baseline Single Model)** | `backend/app/landmark_extractor.py`, `backend/app/isl_adapter.py`, `backend/app/isl_service.py` | Real CPU MediaPipe (`33+21+21+468` -> `94x4`) + loaded `ISLiM` epoch 103 (`74,976,697` params). |
| Patient -> Doctor Complementary iSign Continuous Model | **GAP (Being Added)** | Evaluated `manavdhamecha77/iSign-t5-pose-to-text` | Downloaded & verified (`60.79M` params, `300+300` motion features); requires runtime adapter & model router. |
| Patient -> Doctor Draft Review & Clinical Safety | **WORKING** | `src/components/consultation/PatientIslComposer.tsx`, `backend/app/isl_service.py` | Motion/pause segmentation, unconfirmed vs confirmed separation, negation/dosage keyword extraction. |
| Doctor -> Patient Voice STT (Offline Fallback) | **PARTIAL** | `backend/app/services/speech_translation.py`, `src/components/consultation/DoctorSpeechPanel.tsx` | Browser Web Speech works in Chrome; server `/api/speech/transcribe` previously returned `provider_unconfigured` without `OPENAI_API_KEY`. Upgrading with local `openai/whisper-tiny`. |
| Doctor -> Patient Multilingual Translation & TTS | **WORKING** | `backend/app/services/speech_translation.py`, `backend/app/routers/speech.py` | `deep_translator` MyMemory + `edge-tts` server MP3 + Web Speech fallback. Optional NLLB offline support documented/added. |
| Doctor -> Patient Sign Avatar & Motion Library | **PARTIAL (Honest Fallback)** | `backend/app/services/avatar_service.py`, `src/components/consultation/Isl3DAvatarCanvas.tsx` | Interactive 3D Three.js skeletal rig works; `backend/data/sign_assets/` is unpopulated because INCLUDE archives total `45.5 GB` (`835 MB` min zip) & clinical vocabulary is awaiting curation. Returns explicit `supported=False` fallback rather than faking gestures. |
| RAG AI Assistant, Prescriptions, Records, QR, Queries | **WORKING** | `backend/app/routers/{rag,prescriptions,medical_records,qr,queries}.py` | Indexed local clinical guidance (`all-MiniLM-L6-v2` + `roberta-base-squad2`), HMAC/JWT short-lived QR tokens, file uploads. |
| Automated Tests | **WORKING** | `backend/tests/` (`52 passed`), `src/**/*.test.*` (`26 passed`), `verify_webrtc_e2e.py` | Verified pre-upgrade baseline across backend pytest, frontend Vitest/ESLint/Vite build, and dual-Chrome WebRTC E2E. |
