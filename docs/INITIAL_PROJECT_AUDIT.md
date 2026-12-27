# MED-04 Initial Project Audit

**Audit Date**: 2026-12-18  
**Repository Root**: `c:\Users\HP\Downloads\med04\med04`

---

## 1. Repository Overview & Current Architecture

MED-04 currently consists of:
1. **Frontend (`src/`)**: React `19.3.1` + TypeScript `6.0.3` + Vite `6.4.6` + Tailwind CSS v4 (`@tailwindcss/vite`).
   - Authentication & Role Routing via `@supabase/supabase-js` (`src/context/AuthContext.tsx`, `src/services/authService.ts`, `src/components/auth/ProtectedRoute.tsx`).
   - Landing page (`src/pages/LandingPage.tsx`), Login/Registration (`src/pages/LoginPage.tsx`), Patient Dashboard (`src/pages/PatientDashboardPage.tsx`), Doctor shell (`src/pages/DoctorDashboardShellPage.tsx`), Consultation shell (`src/pages/ConsultationShellPage.tsx`).
   - Patient webcam & real-time binary JPEG MediaPipe landmark streaming (`src/hooks/useWebcam.ts`, `src/hooks/useLandmarkStream.ts`, `src/components/patient/PatientCameraPreview.tsx`, `src/components/patient/LandmarkStatusPanel.tsx`).
2. **Backend (`backend/`)**: Python `3.12.5` + FastAPI `0.168.3` + MediaPipe `0.10.21` + OpenCV `4.11.0` + NumPy `1.26.4`.
   - `GET /health` and `WS /ws/landmarks` (`backend/app/main.py`, `backend/app/landmark_extractor.py`) with CPU-optimized `model_complexity=0`, `MLF1` binary JPEG support, bounded latest-frame queue, and serialized worker execution.
   - Offline dataset pipeline (`backend/isl_pipeline/`): manifest validation, INCLUDE-50 Zenodo/HF fetcher, signer-independent splitting, and 1662-feature shoulder-centered video normalizer (`backend/isl_pipeline/normalizer.py`).
3. **Database (`supabase/`)**:
   - Remote Supabase project (`https://lzuxaabhnydgxebuulik.supabase.co`, publishable key in `.env.local`; no `SUPABASE_SERVICE_ROLE_KEY` or `DATABASE_URL` in repo).
   - Verified existing tables: `public.profiles` (id, full_name, role, preferred_language, created_at, updated_at), `public.consultations` (id, patient_id, doctor_id, status, created_at — RLS enabled), and starter-era `public.translation_events`.
   - Missing telehealth tables in Supabase (`PGRST205` 404): `patient_profiles`, `doctor_profiles`, `appointments`, `doctor_availability`, `consultation_sessions`, `patient_queries`, `notifications`, `prescriptions`, etc.
   - Supabase JWKS (`ES256` P-256) verified reachable at `/auth/v1/.well-known/jwks.json`.

---

## 2. Pretrained Models & Local Assets Verified

1. **ISLiM Pretrained Checkpoint (`C:\Users\HP\Downloads\ISLiM_full_posestitch_pre_processed.pt`, ~858 MB)**:
   - Verified from official `ahmedshoaib/ISLiM` repository (`epoch=103`, `val PS-B4=6.19`, `ROUGE-L=19.76`, `208` state_dict keys).
   - **Critical Architecture Finding**: This checkpoint uses the **full-frame 128-token `VisualEncoder`** variant (`attention_query`, `attention_proj`, `num_query_tokens=0`, `norm_first=True`, `pos_embedding (1, 1000, 512)`, `keypoint_proj (376 -> 376)`, 2x `TemporalConv1D(k=5)`, 4-layer Transformer encoder, `output_proj (512 -> 512)`) + full `t5-small` weights (`vocab_size=32128`, `d_model=512`, `6` layers, `8` heads).
   - Loaded strictly (`strict=True`, `missing=[]`, `unexpected=[]`) and verified text generation (`t5.generate(inputs_embeds=...)`).
   - **Critical Preprocessing Finding**: Expects `(B, 4, 94, 128)` input (`6` body pose landmarks `[11,12,13,14,23,24]`, `21` left hand, `21` right hand, `20` lips, `16` eyes, `10` eyebrows; `[x, y, z, vis]`), gap interpolation (`<=5` frames), global per-sequence min-max normalization on `x, y, z`, uniform sampling/zero-padding to `128` frames, and transpose `(T, 94, 4) -> (4, 94, 128)`. Incompatible with `isl_pipeline/normalizer.py`'s `(T, 1662)` format—a dedicated ISLiM preprocessing adapter is required.
2. **Local HuggingFace Cache (`C:\Users\HP\.cache\huggingface\hub\`)**:
   - `t5-small` tokenizer cached (`vocab=32100`, `pad=0`, `eos=1`).
   - `sentence-transformers/all-MiniLM-L6-v2` and `BAAI/bge-small-en-v1.5` cached (for RAG embeddings).
   - `deepset/roberta-base-squad2` cached (for grounded extractive QA).
3. **Environment Mismatch Repaired**:
   - `backend/.venv` lacked `torch`, `transformers`, `sentence-transformers`, `sqlalchemy`, `alembic`, `pyjwt`, `edge-tts`, and `python-multipart` (those packages existed only in global Python 3.12 alongside a broken `numpy 2.2.6` + `tensorflow 2.16.2` conflict).
4. **Sign Avatar Assets**:
   - No validated 3D ISL avatar animation dataset or motion-capture library is present in the repository.

---

## 3. Feature Inventory

| Feature / Component | Classification | Audit Notes |
| :--- | :--- | :--- |
| Supabase Auth (Patient register/login, Doctor role-verified login, session restore) | **Already implemented** | Missing forgot/reset password & profile editor UI |
| `public.profiles` & RLS migration | **Already implemented** | Live in Supabase; JWKS endpoint verified |
| Webcam capture (`useWebcam.ts`) & MediaPipe Holistic WebSocket (`WS /ws/landmarks`) | **Already implemented** | CPU-optimized (20+ FPS, binary `MLF1`, 33 pytest tests passing) |
| Offline dataset manifests & INCLUDE-50 fetcher (`backend/isl_pipeline`) | **Already implemented** | Preserved intact |
| Patient Portal (`PatientDashboardPage.tsx`, `IslTranslationPanel.tsx`, `ConsultationSessionPanel.tsx`) | **Partially implemented** | Displays camera/landmarks & placeholder consultation list; draft confirmation is local-only state; missing appointments, health profile, queries, QR, RAG chatbot, notifications |
| ISLiM Pretrained Recognition | **Partially implemented** | Official checkpoint & T5 weights exist and verify strictly, but not yet wired into FastAPI backend or `backend/.venv` |
| Doctor Portal (`DoctorDashboardShellPage.tsx`) | **Not implemented** | Placeholder shell only |
| Two-Way WebRTC Video Consultation (`ConsultationShellPage.tsx`) | **Not implemented** | Placeholder shell only; no signaling WS or `RTCPeerConnection` |
| Appointment & Doctor Availability Booking | **Not implemented** | Missing DB tables, API, and UI |
| Patient Audio/Video Query Recording & Push | **Not implemented** | Missing recording UI, secure upload API, and doctor queue |
| QR Health Identity & Doctor Scanner | **Not implemented** | Missing token API, audit logs, QR display, and scanner |
| RAG Healthcare Chatbot | **Not implemented** | Embeddings & QA models cached, no backend/DB/UI pipeline yet |
| Multilingual Speech-to-Text, Translation, Text-to-Speech | **Not implemented** | Edge-TTS available; translation/external LLM keys optional via env |
| ISL Sign Avatar | **Not implemented** | No validated sign mocap dataset present; requires modular renderer + honest fallback |
| Backend SQLAlchemy/Alembic Persistence & Auth Middleware | **Not implemented** | No DB ORM, migrations, or JWT middleware in `backend/app/` yet |
| TURN Server / External Paid LLM/STT APIs | **Requires external credentials** | Configurable via environment variables (`TURN_URLS`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, etc.) |
