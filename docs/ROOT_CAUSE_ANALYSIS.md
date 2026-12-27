# MED-04 Patient Portal Root Cause Analysis

This document records the technical root causes, affected files, planned fixes, and verification cases for each of the 15 reported issues.

---

### Issue 1: Appointment Booking Not Working Properly
- **Root Cause**: `Appointment` schema lacked `consultation_mode`; `book_appointment` did not reject unverified doctors (`verification_status != 'verified'`); UI mixed statuses without Upcoming/Past/Cancelled filtering or error/retry controls.
- **Affected Files**: `backend/app/models.py`, `backend/app/schemas_api.py`, `backend/app/routers/appointments.py`, `src/components/patient/PatientAppointmentsPanel.tsx`, `supabase/migrations/20261218_med04_full_schema.sql`.
- **Required Changes**: Add `consultation_mode`, enforce `verification_status == 'verified'` on booking, enrich UI with mode selector and Upcoming/Past/Cancelled views plus explicit error/retry alerts.
- **Test Case**: `test_patient_demographics_avatar_and_verified_doctor_discovery` (`backend/tests/test_patient_portal_repairs.py`) & `PatientAppointmentsPanel` Vitest suite (`src/test/telehealthPanels.test.tsx`).

### Issue 2: Prescriptions Not Loading or Displaying Clearly
- **Root Cause**: No dedicated **My Prescriptions** view, missing loading/error/retry banner in frontend queries.
- **Affected Files**: `src/components/patient/PatientPrescriptionsPanel.tsx` (new), `src/pages/PatientDashboardPage.tsx`, `backend/app/routers/prescriptions.py`.
- **Required Changes**: Add standalone Prescriptions panel with loading, empty, error+retry states, medicine details, issuing clinician, and consultation reference.
- **Test Case**: Patient prescription API isolation test + Vitest Prescriptions rendering test.

### Issue 3: Medical Records Not Working
- **Root Cause**: No database entity (`medical_records`), backend upload/download/delete API, or Patient Portal UI tab existed.
- **Affected Files**: `backend/app/models.py`, `backend/app/routers/medical_records.py` (new), `backend/app/main.py`, `backend/alembic/versions/`, `supabase/migrations/`, `src/components/patient/PatientMedicalRecordsPanel.tsx` (new), `src/pages/PatientDashboardPage.tsx`.
- **Required Changes**: Add `medical_records` schema & Alembic/Supabase migrations, authenticated PDF/image uploads (`Lab Reports`, `Prescriptions`, `Diagnosis`, `Medical History`, `Imaging Reports`, `Other Documents`), private streaming downloads, ownership deletion, honest optional OCR status, and consent-aware doctor read access.
- **Test Case**: `test_medical_records_crud_isolation_and_honest_ocr` (`backend/tests/test_patient_portal_repairs.py`) & `PatientMedicalRecordsPanel` Vitest suite.

### Issue 4: Patient Queries Not Submitted or Processed Completely
- **Root Cause**: `PatientQueryRecorderPanel` lacked uploaded audio files, PDF/image attachments, `medical_context` field, STT transcript preview/editing before send, and verified-doctor selector. `queries.py` rejected document/image MIME types.
- **Affected Files**: `backend/app/models.py`, `backend/app/routers/queries.py`, `src/components/patient/PatientQueryRecorderPanel.tsx`.
- **Required Changes**: Support text, recorded audio, uploaded audio, PDF/image attachments, medical context, pre-send STT transcription/edit endpoint/UI, verified doctor selection, and explicit query delivery status UI.
- **Test Case**: `test_queries_attachments_call_invite_qr_codes_and_preflight_isl_ws` (`backend/tests/test_patient_portal_repairs.py`) & `PatientQueryRecorderPanel` Vitest suite.

### Issue 5: QR Code Generation & Scanning Issues
- **Root Cause**: Network/URL mismatch caused opaque errors; UI lacked countdown expiry display and explicit distinction between Valid/Expired/Revoked/Invalid/Consent-Required/Unauthorized/Backend-Unavailable states in both Patient QR and Doctor Scanner.
- **Affected Files**: `src/components/patient/PatientQrIdentityPanel.tsx`, `src/components/doctor/DoctorQrScannerPanel.tsx`, `backend/app/routers/qr.py`.
- **Required Changes**: Expose structured `status_code` semantics (`valid`, `expired`, `revoked`, `invalid`, `consent_required`, `unauthorized`), display live expiry timer, handle network errors separately from revocation.
- **Test Case**: `test_patient_queries_media_security_and_qr_tokens` (`test_telehealth_api.py`), `test_queries_attachments_call_invite_qr_codes_and_preflight_isl_ws` (`test_patient_portal_repairs.py`), and `DoctorQrScannerPanel`/`PatientQrIdentityPanel` Vitest tests.

### Issue 6: AI Health Assistant Not Responding Properly
- **Root Cause**: `rag_service.py` omitted Gemini support when `LLM_PROVIDER=gemini`, and needed explicit health/unavailability status handling plus expanded clinical KB topics and typo/query normalization.
- **Affected Files**: `backend/app/services/rag_service.py`, `backend/app/routers/rag.py`, `src/components/patient/RagHealthcareChatbot.tsx`.
- **Required Changes**: Add `gemini` provider branch alongside `openai` & `local_extractive_qa`, structured timeout/missing-key error responses, explicit AI health badge in UI.
- **Test Case**: `test_rag_grounded_citations_emergency_and_avatar_fallback` + Vitest chatbot test.

### Issue 7: Patient Health Profile Incomplete
- **Root Cause**: `PatientProfile` lacked `gender`, `blood_group`, `height_cm`, `weight_kg`, and profile photo upload/authenticated retrieval.
- **Affected Files**: `backend/app/models.py`, `backend/app/schemas_api.py`, `backend/app/routers/profiles.py`, `backend/alembic/versions/`, `supabase/migrations/`, `src/components/patient/PatientHealthProfilePanel.tsx`.
- **Required Changes**: Add schema fields, Alembic + Supabase migrations, authenticated profile avatar upload/download (`/api/profiles/avatar`), validation, and complete UI form fields.
- **Test Case**: `test_patient_demographics_avatar_and_verified_doctor_discovery` (`backend/tests/test_patient_portal_repairs.py`) & `PatientHealthProfilePanel` Vitest suite.

### Issue 8 & 9: Video Consultation & Two-Way Calling Workflow
- **Root Cause**: Patient Dashboard had no incoming call notification / Accept-Reject flow when a doctor initiates a call; hardcoded `127.0.0.1` broke cross-device LAN calls.
- **Affected Files**: `src/hooks/useWebRTC.ts`, `backend/app/routers/consultations.py`, `src/components/common/NotificationBell.tsx`, `src/components/patient/IncomingCallBanner.tsx` (new), `src/pages/ConsultationShellPage.tsx`, `src/pages/DoctorDashboardShellPage.tsx`.
- **Required Changes**: Add `POST /api/consultations/{id}/call-invite` & `/call-respond`, push live WS incoming call invite (`call.invite`) to Patient Dashboard with **Accept / Decline** actions, dynamic LAN signaling URL, and track recovery.
- **Test Case**: `test_webrtc_signaling_mutual_consent_and_isolation` (`test_telehealth_api.py`), `test_queries_attachments_call_invite_qr_codes_and_preflight_isl_ws` (`test_patient_portal_repairs.py`), and `IncomingCallBanner` Vitest test.

### Issue 10 & 11: Landmarks Not Extracted Reliably & "Recognition Not Found"
- **Root Cause**: `PatientDashboardPage` hardcoded `recognitionState = 'not_connected'` and `IslTranslationPanel` ignored MediaPipe snapshots; `useLandmarkStream.ts` hardcoded `ws://127.0.0.1:8000/ws/landmarks`. Pretrained ISLiM was never triggered on the Patient Pre-Flight tab.
- **Affected Files**: `src/hooks/useLandmarkStream.ts`, `src/hooks/useIslRecognition.ts` (new), `src/components/patient/IslTranslationPanel.tsx`, `src/components/patient/PatientCameraPreview.tsx`, `src/components/patient/LandmarkStatusPanel.tsx`, `src/pages/PatientDashboardPage.tsx`, `backend/app/routers/isl.py`.
- **Required Changes**: Use dynamic LAN-safe `buildWsUrl('/ws/landmarks')`, stream temporal landmark sequences from real webcam frames into `ISLiM` via `WS /ws/isl/preflight`, distinguish `Initializing`, `Waiting for hands`, `Collecting frames`, `Processing sequence`, `Sign detected`, `Low confidence`, `No recognized sign`, `Model unavailable`, `Backend unavailable`, add expandable developer telemetry drawer, and never display static `"Recognition engine not connected"` when active.
- **Test Case**: `test_islim_pretrained_checkpoint_load_and_pipeline_states` (`test_ai_islim_and_rag.py`), `test_queries_attachments_call_invite_qr_codes_and_preflight_isl_ws` (`test_patient_portal_repairs.py`), and `IslTranslationPanel` Vitest test.

### Issue 12 & 13: "Backend Offline" & Recognition Backend Connection Failure
- **Root Cause**: Missing `/health/ready` and `/health/live`; `lifespan` synchronously blocked server socket binding during heavy ISLiM weight loading; `apiClient.ts` hardcoded `127.0.0.1:8000` with no timeout or structured error mapping; backend CORS excluded LAN IPs; no global backend connectivity indicator in Patient Portal.
- **Affected Files**: `backend/app/main.py`, `backend/app/config.py`, `src/services/apiClient.ts`, `src/components/common/BackendStatusBanner.tsx` (new), `src/pages/PatientDashboardPage.tsx`.
- **Required Changes**: Non-blocking background startup preload for ISLiM/RAG so HTTP listens immediately; add `/health/live` & `/health/ready` (checking DB, MediaPipe, ISLiM, RAG, WebSockets without exposing secrets); host-aware `resolveApiBaseUrl()`; configurable `ALLOW_ORIGIN_REGEX` for LAN access; `BackendStatusBanner` showing clear differentiated errors (`Backend unreachable`, `Database unavailable`, `Authentication expired`, `Recognition service unavailable`, `Model not loaded`).
- **Test Case**: `test_health_live_and_ready_endpoints` (`test_patient_portal_repairs.py`) & `BackendStatusBanner` Vitest test.

### Issue 14 & 15: Certified Doctor Discovery & Doctor-Scoped Query/Request Flow
- **Root Cause**: `DoctorProfile.is_verified` defaulted to `True` instead of requiring explicit admin approval (`verification_status == 'verified'`); no `GET /api/doctors/verified`; UI lacked specialty/language/mode filters, doctor profile drawer, or direct consultation request / query push actions.
- **Affected Files**: `backend/app/models.py`, `backend/app/routers/profiles.py`, `backend/app/schemas_api.py`, `backend/scripts/provision_doctor.py`, `supabase/provision_doctor.sql`, `src/components/patient/PatientAppointmentsPanel.tsx`, `src/components/patient/PatientQueryRecorderPanel.tsx`.
- **Required Changes**: Add `verification_status` (`pending`|`verified`|`rejected`), `verified_at`, `verified_by`, `consultation_modes`; implement `GET /api/doctors/verified` (and `/api/doctors` filtering verified only by default); update `provision_doctor` scripts for admin verification; integrate Doctor Discovery UI filters (name, specialization, language, mode), empty-state notice explaining admin verification requirement when `0` certified doctors exist, plus direct booking and doctor-targeted query handoff (`Push Query`).
- **Test Case**: `test_patient_demographics_avatar_and_verified_doctor_discovery` (`backend/tests/test_patient_portal_repairs.py`) & `PatientAppointmentsPanel` Vitest tests.
