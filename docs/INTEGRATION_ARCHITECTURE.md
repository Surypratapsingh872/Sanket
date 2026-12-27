# MED-04 Integration Architecture

## 1. End-to-End Two-Way Communication Flow

### Patient → Doctor (ISL / Text / Voice → Confirmed Clinical Text)
```
Patient Webcam (MediaStream)
  ├─► Local WebRTC RTCPeerConnection ──────────────────────► Doctor Remote Video
  └─► Binary MLF1 JPEG WS (/ws/landmarks?token=...)
        └─► MediaPipe Holistic (33 pose, 468 face, 21+21 hands)
              ├─► Landmark Overlay Canvas (Patient preview)
              └─► ISLiM 94-Landmark Adapter + 128-Frame Buffer (/ws/isl?token=... or integrated session)
                    └─► ISLiMEncoderWrapper + T5-small Decoder (ISLiM_full_posestitch_pre_processed.pt)
                          └─► Clinical Text Draft + Sequence Score
                                └─► Patient Review / Edit / Explicit Confirm
                                      └─► Consultation Channel + DB (`clinical_messages`) ──► Doctor Live Panel
```

### Doctor → Patient (Speech → Multilingual Captions + TTS + Sign Avatar)
```
Doctor Microphone
  ├─► Local WebRTC Audio Track ────────────────────────────► Patient Remote Audio
  └─► Doctor Speech-to-Text (Streaming Browser WebSpeech / Backend STT)
        └─► Original Transcript (Doctor reviews/edits)
              └─► Translation Service (Configurable provider -> patient.preferred_language)
                    ├─► Live High-Contrast Captions (WebSocket -> Patient)
                    ├─► Neural TTS Audio (/api/speech/tts -> Edge-TTS -> Patient Play/Pause/Replay)
                    └─► ISL Gloss Mapper + Modular Avatar Renderer (validated sign assets or honest fallback)
```

---

## 2. Database & Authentication Hybrid Design

1. **Identity & Role Authority**:
   - Supabase Auth remains the sole identity provider (registration, login, password reset).
   - FastAPI verifies Supabase `access_token` JWTs locally via the project's `ES256` JWKS endpoint (`/auth/v1/.well-known/jwks.json`, cached with refresh) and resolves verified user role (`patient` or `doctor`) from `public.profiles`.
2. **Persistence Layer**:
   - **SQLAlchemy + Alembic** manages all normalized clinical/telehealth tables (`patient_profiles`, `doctor_profiles`, `doctor_availability`, `appointments`, `consultation_sessions`, `consultation_participants`, `patient_queries`, `query_media`, `clinical_messages`, `message_translations`, `prescriptions`, `patient_consents`, `qr_identity_tokens`, `audit_logs`, `notifications`, `chatbot_conversations`, `chatbot_messages`, `rag_documents`, `rag_document_chunks`).
   - Targets PostgreSQL when `DATABASE_URL` is configured, and persistent local SQLite (`backend/data/med04.db`) by default on localhost so full transactional integrity works immediately without requiring `SUPABASE_SERVICE_ROLE_KEY`.
   - Equivalent Supabase PostgreSQL + Row Level Security SQL migrations are maintained in `supabase/migrations/`.
