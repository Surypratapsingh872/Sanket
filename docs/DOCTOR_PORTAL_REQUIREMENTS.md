# MED-04 Doctor Lifecycle, Verification & Doctor Portal Requirements

## 1. Doctor Registration, Identity & Multi-State Lifecycle

### Required `DoctorProfile` Columns & Related Tables
1. **`doctor_profiles` extensions**:
   - `phone: str | None`
   - `avatar_storage_path: str | None`
   - `verification_status: str` (`registered` | `verification_pending` | `under_review` | `approved` | `rejected` | `suspended`; normalizes legacy `'verified'` -> `'approved'` cleanly on read/filter)
   - `account_status: str` (`active` | `inactive` | `suspended`)
   - `availability_status: str` (`online` | `offline` | `available` | `busy`)
   - `last_seen_at: datetime | None`
   - `rejection_reason: str | None`
   - `verification_notes: str | None`
   - `verified_at`, `verified_by`
2. **`doctor_verification_documents`**:
   - `id`, `doctor_id`, `document_type` (`medical_license` | `degree_certificate` | `government_id` | `other`), `title`, `file_storage_path`, `original_filename`, `mime_type`, `file_size_bytes`, `checksum_sha256`, `created_at`
   - **Strict Privacy**: Never exposed in public `/api/doctors` or `/api/doctors/verified` responses; downloadable only by the owning doctor or authorized admin reviewer.
3. **`doctor_verification_audits`**:
   - `id`, `doctor_id`, `previous_status`, `new_status`, `reviewer_id`, `reason`, `reviewed_at`

### Lifecycle Rules
- **Doctor Onboarding (`POST /api/doctors/onboard`)**: Authenticated new doctor submits Full Name, Email, Phone, Qualification, Specialization, Registration/License Number, Experience, Languages, Consultation Modes, Fee. Status starts as `verification_pending` (`is_verified=False`). Never self-approves!
- **Profile Update Sensitivity (`PUT /api/profiles/doctor`)**: Doctor can freely update `bio`, `languages_spoken`, `consultation_modes`, `consultation_fee_inr`, `accepting_appointments`, and `availability_status` (`online`|`offline`|`available`|`busy`). If a doctor updates `qualification` or `registration_number` after being `approved`, `verification_status` transitions to `under_review` (`is_verified=False`) and records an audit entry. Doctors attempting to pass `verification_status` or `account_status` in `PUT /api/profiles/doctor` receive HTTP `403`.
- **Admin Verification (`POST /api/admin/doctors/{doctor_id}/verify` & `GET /api/admin/doctors`)**: Authorized via `ADMIN_API_KEY` header (`X-Admin-Key`) or admin CLI (`provision_doctor.py`); sets status to `under_review`, `approved`, `rejected` (with `rejection_reason`), or `suspended`, updates `account_status`, writes `DoctorVerificationAudit` + notification to doctor.
- **Public Discovery (`GET /api/doctors`, `GET /api/doctors/verified`, `GET /api/doctors/{doctor_id}`)**:
  - Eligibility: `Profile.is_active == True`, `DoctorProfile.account_status == 'active'`, `DoctorProfile.is_verified == True`, `DoctorProfile.verification_status IN ('approved', 'verified')`.
  - Computes real-time `is_online`: `True` iff `availability_status IN ('online', 'available', 'busy')` AND `last_seen_at` within `90` seconds; otherwise returns `'offline'`.

## 2. Doctor Portal End-to-End Tabs & Features
1. **Dashboard Overview & Appointment Queue (`queue`)**:
   - Real DB analytics via `GET /api/doctors/me/dashboard`: `total_assigned_patients`, `todays_appointments`, `upcoming_appointments`, `pending_queries`, `completed_consultations`, `pending_prescriptions`, `active_availability_windows`, `unread_notifications`, `recent_activity[]`.
   - Appointment actions: **Accept/Confirm** (`pending` -> `confirmed`), **Reject** (with reason), **Reschedule** (slot conflict check), **Cancel**, **Mark Completed**, **Ring Patient**, **Start Video Workspace**, plus patient summary peek & consultation mode badge.
2. **My Patients Workspace (`patients`)**:
   - Real assigned patient list (`GET /api/doctors/me/patients` based strictly on existing appointments, queries, or consultations).
   - Inspect patient demographics, consent state, allergies, existing conditions, current medications, medical history, uploaded Medical Records (with private download when consented), prior queries, and prior prescriptions.
3. **Incoming Patient Queries (`queries`)**:
   - Text, ISL video playback, voice audio playback, transcription & ISL draft display, editable clinical review notes, image & PDF document download/preview, status selector (`under_review`, `responded`, `closed`), persistent response sync to Patient Portal + DB notification.
4. **Prescriptions Management (`prescriptions`)**:
   - Dedicated view + form (`POST /api/prescriptions`): select authorized patient (and optional consultation), optional clinical notes context, medicine name, dosage, frequency, duration, instructions, plus full list of previously issued prescriptions.
5. **Doctor Profile, Verification & Availability (`availability`)**:
   - Prominent Verification Banner (`Verification Pending`, `Under Review`, `Approved`, `Rejected` + reason, `Suspended`) + `account_status` + live presence switcher (`Online & Available`, `Busy`, `Offline`).
   - Editable doctor profile fields, Doctor photo upload (`POST /api/profiles/doctor/avatar`), verification document uploader (`POST /api/doctors/me/verification-documents`), and weekly/specific-date availability + leave blocker (`DoctorAvailabilityPanel`).
6. **QR Scanner (`scanner`)** & **Clinical RAG Reference (`rag`)**.
