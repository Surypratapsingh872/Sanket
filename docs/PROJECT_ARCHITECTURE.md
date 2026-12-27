# MED-04 ISL Telehealth Bridge — Project Architecture

## Overview
MED-04 is a two-way accessible telehealth web platform enabling Deaf, speech-impaired, and multilingual patients to consult with verified doctors over live WebRTC video calls backed by real Indian Sign Language (ISL) translation, multilingual speech/captions/TTS, pre-consultation query recording, revocable QR health identity, and grounded clinical RAG guidance.

## System Topology

```
Frontend (React 19 + TypeScript + Tailwind + TanStack Query + Vite)
 ├── Auth & Session: Supabase Auth (ES256 JWT + Role Profiles)
 ├── Patient Portal: Overview, Appointment Booking, Audio/ISL Query Recorder,
 │   QR Identity Generator, RAG Chatbot, Health Profile & Consents, Practice Stream
 ├── Doctor Portal: Queue & Active Consultations, Availability Manager,
 │   Patient Query Queue, Camera/Manual QR Scanner, Clinical RAG Reference
 └── Video Consultation Workspace:
     ├── WebRTC PeerConnection (useWebRTC -> /ws/signaling/{consultationId})
     ├── Patient -> Doctor: Webcam -> MediaPipe Holistic -> ISLiM 94-Landmark Adapter
     │   -> Pretrained ISLiM T5 Decoder -> Patient Review & Confirmation -> Clinical Message
     └── Doctor -> Patient: Microphone Web Speech STT / Text -> Translation ->
         Live Captions + Edge-TTS Audio Playback + Modular Sign Avatar Renderer

Backend (Python 3.12 + FastAPI + SQLAlchemy 2.0 + Alembic + PyTorch)
 ├── Auth / RBAC (app/auth.py): Verifies Supabase JWKS (ES256/RS256) + DB role profiles
 ├── Relational DB (app/db.py, app/models.py): 20 normalized entities + Alembic + Supabase RLS
 ├── WebRTC Signaling (app/routers/consultations.py): Room-isolated WS relay & TURN config
 ├── AI Sign Pipeline (app/isl_adapter.py, app/isl_service.py, app/routers/isl.py):
 │   Exact 94-keypoint adapter + ISLiM_full_posestitch_pre_processed.pt checkpoint
 ├── Speech, Translation & Avatar (app/services/speech_translation.py, avatar_service.py)
 ├── Private Media & Queries (app/routers/queries.py): MIME/size checks + authenticated streaming
 ├── QR Identity & Audit (app/routers/qr.py): Opaque SHA-256 hashed expiring tokens + audit logs
 └── RAG Assistant (app/services/rag_service.py): Vector retrieval (all-MiniLM-L6-v2) + safety rules
```

## Key Design Principles
1. **Verified Role Isolation**: Role (`patient` or `doctor`) is verified server-side against `profiles`, never trusted from client request headers.
2. **Patient Confirmation Before Clinical Persistence**: Pretrained ISLiM outputs are presented to the patient as editable drafts with uncertainty notices and model score metadata; clinical persistence preserves negation, duration, dosage, and severity.
3. **Honest Fallbacks Everywhere**: Unsupported services (`TURN` unset, missing STT provider key, unavailable sign avatar animations, or unretrieved RAG topics) report explicit status rather than fabricating data or fake connections.
