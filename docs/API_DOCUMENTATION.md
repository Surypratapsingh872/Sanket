# MED-04 API Documentation

All `/api/*` REST endpoints require `Authorization: Bearer <supabase_access_token>` (except `GET /health`).
WebSocket channels authenticate via `?token=<supabase_access_token>` or `Authorization` header (with `/ws/landmarks` preserving optional anonymous pre-flight diagnostics when `REQUIRE_WS_AUTH_ON_LANDMARKS=false`).

## Health & Landmark Pre-Flight
- `GET /health` — Service & MediaPipe readiness probe.
- `WS /ws/landmarks` — Binary `MLF1` JPEG & JSON base64 MediaPipe Holistic extraction with bounded latest-frame slot.

## Profiles, Consents & Audit
- `GET /api/profiles/me` — Fetch caller profile and role sub-profile (`patient_profile` or `doctor_profile`).
- `PUT /api/profiles/patient` — Patient updates demographics, accessibility preferences, clinical history, and record-sharing consent.
- `PUT /api/profiles/doctor` — Doctor updates specialization, qualification, registration number, bio, and languages.
- `GET /api/doctors` — Search verified doctors (`?q=&specialization=`).
- `GET /api/consents` / `PUT /api/consents` — Patient manages per-doctor or global consents (`medical_profile`, `queries`, `consultation_recording`, `qr_identity`).
- `GET /api/doctors/patients/{patient_id}` — Consented patient summary for authorized doctor (audit-logged; `403` otherwise).
- `GET /api/audit-logs` — Access audit trail.

## Availability, Appointments & Prescriptions
- `GET /api/doctors/{doctor_id}/availability` — Doctor schedule windows.
- `POST /api/doctors/me/availability` — Doctor creates recurring/date availability or leave block.
- `DELETE /api/doctors/me/availability/{slot_id}` — Soft-deactivate availability rule.
- `GET /api/doctors/{doctor_id}/slots?target_date=YYYY-MM-DD` — Server-computed open slots excluding booked/unavailable windows.
- `POST /api/appointments` — Transactional patient booking with double-booking guard (`409` on conflict); creates linked consultation session and notifies participants.
- `GET /api/appointments` — Caller's appointments enriched with consultation link.
- `POST /api/appointments/{id}/status` — Confirm, reject, complete, or cancel appointment.
- `POST /api/appointments/{id}/reschedule` — Atomic slot reschedule preventing conflicts.
- `GET /api/prescriptions` / `POST /api/prescriptions` — View own prescriptions; doctors issue explicit verified prescriptions to treated patients.

## Consultations & WebRTC Signaling
- `GET /api/webrtc/ice-config` — Authenticated STUN/TURN configuration (`turnConfigured` + NAT notice).
- `GET /api/consultations` / `GET /api/consultations/{id}` — Participant-isolated session & transcript retrieval.
- `POST /api/consultations/{id}/join` / `POST /api/consultations/{id}/end` — Lifecycle state transitions.
- `POST /api/consultations/{id}/recording-consent` — Mutual consent check (`recording_active = patient && doctor`).
- `PUT /api/consultations/{id}/notes` — Doctor saves clinical notes & patient summary.
- `POST /api/consultations/{id}/messages` — Persists confirmed clinical message + translations and broadcasts via signaling room.
- `WS /ws/signaling/{consultation_id}` — Isolated SDP offer/answer, ICE candidate, peer presence, and live caption relay.

## ISLiM Sign Recognition
- `GET /api/isl/status` — Reports checkpoint loading state, epoch, device, and 94-landmark metadata.
- `POST /api/isl/predict-landmarks` — Runs exact 94-landmark ISLiM inference over submitted sequences.
- `WS /ws/isl/{consultation_id}` — Patient-only streaming frame/landmark channel maintaining sliding buffer and returning editable ISL predictions.

## Multilingual Speech, Translation, TTS & Sign Avatar
- `GET /api/speech/capabilities` — Configured STT/Translation/TTS providers & supported languages.
- `POST /api/speech/translate` — Translates text or returns honest `unavailable` status.
- `POST /api/speech/tts` — Generates MP3 audio (`audio/mpeg`) via Edge-TTS Indian voices.
- `POST /api/speech/transcribe` — Transcribes audio via configured provider or reports `unavailable` status.
- `GET /api/avatar/status` / `POST /api/avatar/lookup` — Queries validated sign asset directory (`SIGN_ASSETS_DIR`) or returns `supported: false, fallback_mode: "captions_and_audio"`.

## Patient Queries, QR Identity, Notifications & RAG Chatbot
- `POST /api/queries`, `GET /api/queries`, `GET /api/queries/{id}`, `GET /api/queries/{id}/media/{media_id}`, `POST /api/queries/{id}/respond`, `DELETE /api/queries/{id}`
- `POST /api/qr/tokens`, `GET /api/qr/tokens`, `POST /api/qr/tokens/{id}/revoke`, `POST /api/qr/verify`
- `GET /api/notifications`, `POST /api/notifications/{id}/read`, `POST /api/notifications/read-all`, `WS /ws/notifications`
- `GET /api/rag/status`, `POST /api/rag/sync`, `GET /api/rag/conversations`, `GET /api/rag/conversations/{id}/messages`, `POST /api/rag/chat`, `DELETE /api/rag/conversations/{id}`
