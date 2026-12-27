# MED-04 All Feature Root Causes & Remediation Matrix

This document records verified root causes for every incomplete, defective, or untested area surfaced during the Complete Repository Audit.

---

### 1. Missing Doctor Onboarding, Multi-Stage Verification & Lifecycle Controls
- **Root Cause**:
  - `src/pages/LoginPage.tsx` and `src/services/authService.ts` prohibited doctor account creation (`selectedRole === 'doctor'` forced login-only), while `backend/data/med04.db` had `0` provisioned doctor profiles.
  - `DoctorProfile` (`backend/app/models.py`) lacked `phone`, `account_status` (`active` | `inactive` | `suspended`), `availability_status` (`online` | `offline` | `available` | `busy`), `last_seen_at`, `rejection_reason`, `avatar_storage_path`, private verification document storage (`doctor_verification_documents`), and verification audit history (`doctor_verification_audits`).
  - `update_doctor_profile` (`backend/app/routers/profiles.py`) allowed unconstrained edits to `qualification` / `registration_number` without triggering verification re-review, and lacked an authorized administrator review endpoint (`POST /api/admin/doctors/{doctor_id}/verify`).
  - `GET /api/doctors/{doctor_id}` (individual public doctor profile endpoint) and doctor avatar endpoints were missing.
- **Affected Files**: `backend/app/models.py`, `backend/app/schemas_api.py`, `backend/app/routers/profiles.py`, `backend/app/routers/doctors_admin.py` (new), `backend/app/config.py`, `backend/alembic/versions/`, `supabase/migrations/`, `src/pages/LoginPage.tsx`, `src/services/authService.ts`, `src/components/doctor/DoctorProfilePanel.tsx` (new).

### 2. Missing Real-Time Doctor Online Presence & Stale Status Risk
- **Root Cause**: No heartbeat endpoint or WebSocket presence tracker existed, meaning doctor online status could never transition cleanly between online/available/busy/offline or expire on unexpected disconnect/sign-out.
- **Affected Files**: `backend/app/routers/profiles.py` (or `doctors_portal.py`), `backend/app/routers/notifications.py`, `src/hooks/useDoctorPresence.ts` (new), `src/components/patient/PatientAppointmentsPanel.tsx`.
- **Fix**: Store `last_seen_at` + explicit `availability_status`; add `POST /api/doctors/me/heartbeat` + offline beacon on sign-out/disconnect + WebSocket presence tracking; compute live `is_online` dynamically using TTL (e.g. `60s`) so disconnected clinicians accurately show as offline in the Patient Portal even if `verification_status == 'approved'`.

### 3. Incomplete Doctor Portal Modules (`DoctorDashboardShellPage.tsx`)
- **Root Cause**:
  - Top summary cards only computed 3 counts client-side; no recent activity feed, today's schedule breakdown, assigned patients count, or clinical metrics endpoint (`GET /api/doctors/me/dashboard`).
  - Queue appointment cards only exposed `Ring Patient`, `Start Video Workspace`, and `Complete`, hiding **Accept/Confirm**, **Reject** (with reason), **Cancel**, and **Reschedule**, as well as patient details drawer and consultation mode badge.
  - No **My Patients** tab/workspace existed for doctors to inspect authorized patients (`GET /api/doctors/me/patients`), consent status, allergies, medications, medical history, uploaded Medical Records (`GET /api/medical-records?patient_id=...`), queries, or prior prescriptions.
  - Prescriptions could only be written inside a live consultation call; no standalone **Prescriptions** tab existed for issuing or reviewing digital prescriptions across authorized patients.
  - `DoctorQueriesPanel` lacked status transition dropdown (`under_review`, `responded`, `closed`) and editable draft/transcript review workflow.
- **Affected Files**: `backend/app/routers/doctors_portal.py` (new), `backend/app/routers/appointments.py`, `backend/app/routers/queries.py`, `src/pages/DoctorDashboardShellPage.tsx`, `src/components/doctor/DoctorPatientsPanel.tsx` (new), `src/components/doctor/DoctorPrescriptionsPanel.tsx` (new), `src/components/doctor/DoctorProfilePanel.tsx` (new), `src/components/doctor/DoctorQueriesPanel.tsx`.

### 4. WebRTC Peer Reconnection & Call Lifecycle Bugs (`useWebRTC.ts` & `ConsultationShellPage.tsx`)
- **Root Cause**:
  - In `src/hooks/useWebRTC.ts` line 232, `peer.left` checked `if (iceConfig && ...)` using React state captured in the initial `startCall` closure (before `setIceConfig(ice)` flushed), evaluating `null` and skipping peer reset.
  - Lines 236, 246, and 253 of `src/hooks/useWebRTC.ts` called `pc.setRemoteDescription` / `pc.addIceCandidate` on the initial closed local `const pc` reference rather than `pcRef.current` after `peer.left` recreated the `RTCPeerConnection`.
  - `ConsultationShellPage.tsx` did not handle `call.declined` or `call.accepted` events from signaling to update the doctor's UI banner, and showed `Missing local track` / `ICE failed` only generically.
- **Affected Files**: `src/hooks/useWebRTC.ts`, `src/pages/ConsultationShellPage.tsx`.

### 5. RAG Document Upload & Extraction Gap & Centralized API Error Handling
- **Root Cause**:
  - `rag_service.py` indexed static Markdown files on disk (`backend/data/knowledge_base/*.md`) but exposed no HTTP endpoint (`POST /api/rag/documents` / `GET /api/rag/documents`) to upload, extract, clean, chunk, embed, and persist new clinical documents at runtime (Workflow E), and lacked a pure-Python text/PDF extraction fallback (`pypdf` absent in `.venv`).
  - `src/services/apiClient.ts` did not extract Pydantic `422` validation field arrays (`Array.isArray(detail)`) or classify `429 Too Many Requests` cleanly.
- **Affected Files**: `backend/app/services/rag_service.py`, `backend/app/routers/rag.py`, `src/components/patient/RagHealthcareChatbot.tsx`, `src/services/apiClient.ts`.

### 6. Pre-Provisioned Test / Local Data Gap
- **Root Cause**: `backend/data/med04.db` currently has `0` rows in `doctor_profiles`, causing `GET /api/doctors/verified` to legitimately return `[]` until a clinic administrator verifies/provisions a doctor account.
- **Fix**: Keep discovery strictly verified-only (no hardcoded fake UI doctors), document CLI/API admin verification (`backend/scripts/provision_doctor.py` & `/api/admin/doctors/{id}/verify`), and cover full Registration -> Pending -> Admin Approval -> Patient Discovery -> Consultation lifecycle in automated integration and browser E2E tests!
