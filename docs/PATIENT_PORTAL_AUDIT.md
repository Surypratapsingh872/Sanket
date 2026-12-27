# MED-04 Patient Portal Audit (15 Reported Failures)

**Audit Date**: 2026-12-18  
**Scope**: Complete inspection of `src/`, `backend/app/`, `backend/alembic/`, `supabase/`, `.env.example`, and `backend/.env` against the 15 reported Patient Portal and ISL Telehealth issues.

## Audit Findings Summary

| # | Reported Problem | Verified Audit Finding | Severity |
| :---: | :--- | :--- | :---: |
| 1 | Appointment booking not working | No verified-doctor check (`verification_status == 'verified'`) enforced in `POST /api/appointments`; `Appointment` lacks `consultation_mode` (`video`, `isl_assisted_video`, `audio`); UI mixes Past/Upcoming/Cancelled together and only pulls from `/api/doctors`. | High |
| 2 | Prescriptions not loading or displaying cleanly | Prescriptions had no dedicated Patient Portal section/tab, lacked loading/error/retry banner in `PatientAppointmentsPanel`, and only rendered embedded below bookings. | Medium |
| 3 | Medical records not working | **Completely missing module**: no `medical_records` SQLAlchemy/Supabase table, no `/api/medical-records` endpoints for PDF/image uploads/downloads/delete, and no Medical Records UI tab. | Critical |
| 4 | Patient queries not submitted or processed cleanly | `PatientQueryRecorderPanel` only supported live WebRTC `MediaRecorder`; missing audio file upload, PDF/image attachments, `medical_context` field, pre-send STT transcript preview/edit, and verified doctor selection. | High |
| 5 | QR code generation & scanning issues | No persistent expiry countdown badge or reload-safe active token metadata hint, unclear error mapping when scanner hits consent/expired/revoked/offline states, and no backend-connectivity check guard. | Medium |
| 6 | AI Health Assistant not responding cleanly | Missing Gemini provider support (`GEMINI_API_KEY`) when configured, unclear offline/AI-status reporting, and stale initial sessions prior to KB expansion. | Medium |
| 7 | Patient health profile incomplete | Missing `gender`, `blood_group`, `height_cm`, `weight_kg`, and patient profile image upload/authenticated avatar serving. | High |
| 8 | Video consultation not working reliably | Joined directly without an incoming call invite/accept/reject UX or Patient Dashboard incoming-call notification card; signaling WS URL fails on LAN if opened via non-localhost hostname. | High |
| 9 | Two-way video calling (patient + doctor) | Requires dynamic origin-aware signaling/API URL resolution, LAN CORS support (`192.168.*`/`10.*`), incoming call signaling alert (`doctor.calling` / `call.accepted` / `call.rejected`), and explicit peer tracks diagnostics. | High |
| 10 | Camera landmarks extraction issues | `useLandmarkStream.ts` hardcodes `ws://127.0.0.1:8000/ws/landmarks`; `PatientDashboardPage` `"ISL Camera Pre-Flight"` passes `recognitionState = 'not_connected'` statically and never runs temporal sign recognition. | Critical |
| 11 | ISL recognition returns "Recognition Not Found" | `IslTranslationPanel.tsx` renders static `Recognition engine not connected`; no temporal sequence bridge connects `/ws/landmarks` frames in `PatientDashboardPage` to the pretrained `ISLiM` checkpoint (`ISLiM_full_posestitch_pre_processed.pt`). | Critical |
| 12 | Backend shows "Backend Offline" | `apiClient.ts` hardcoded `127.0.0.1:8000` without timeout/error differentiation; no `/health/ready` or `/health/live` probes; `lifespan` blocked port binding while loading `ISLiM` synchronously, and Patient Portal had no global backend status bar. | Critical |
| 13 | Patient cannot reliably connect to recognition backend | Frontend pre-flight WS didn't resolve LAN hostname dynamically, lacked reconnect/backoff diagnostics panel, and didn't expose model loading state (`initializing` vs `model_not_loaded` vs `ready`). | High |
| 14 | Certified/verified doctors not appearing | No `GET /api/doctors/verified` enforcing admin-approved certification (`verification_status == 'verified'`); `DoctorProfile.is_verified` defaulted to `True` rather than requiring admin verification; `PatientAppointmentsPanel` lacked specialty/language/mode filters and clear admin-verification empty state. | High |
| 15 | Patient cannot select doctor & send info/requests | Missing direct doctor profile card + actions to open consultation request / push patient query / book appointment scoped to the selected verified doctor. | High |
