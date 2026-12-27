# MED-04 Security, Authorization & Privacy Controls

## Authentication & Role Isolation
- All REST APIs and sensitive WebSockets validate Supabase-issued `ES256`/`RS256` JWTs against `{SUPABASE_URL}/auth/v1/.well-known/jwks.json`. `HS256` verification is strictly disabled in runtime unless `JWT_TEST_SECRET` is explicitly injected in an isolated test harness.
- Authoritative user roles (`patient` vs `doctor`) are read strictly from `profiles` in PostgreSQL/Supabase/SQLite, enforcing `require_patient` and `require_doctor` RBAC dependencies.

## Consent, Ownership & Auditability
- **Appointments, Consultations & Prescriptions**: Every read and write checks participant ownership (`patient_id == user_id` or `doctor_id == user_id`). Doctors can issue prescriptions only for patients with an active/completed consultation relationship.
- **Patient Medical Summary**: Doctor access to `GET /api/doctors/patients/{patient_id}` requires BOTH a verified clinical relationship AND active patient consent (`PatientConsent` or `consent_to_share_records`); denied and allowed attempts are recorded in `audit_logs`.
- **Private Query Media**: Audio and video uploads validate MIME allowlists and byte caps (`MAX_UPLOAD_BYTES`), persist with randomized UUID filenames under `MEDIA_STORAGE_DIR` (preventing path traversal), compute SHA-256 checksums, and stream only via authenticated `GET /api/queries/{id}/media/{media_id}` — never exposed as public URLs.
- **QR Health Identity**: Tokens use `secrets.token_urlsafe(32)`, persist only SHA-256 hashes (`qr_identity_tokens`), contain zero PHI, enforce expiration (`QR_TOKEN_TTL_MINUTES`) and patient-controlled revocation, and require explicit patient consent before surfacing medical summaries upon doctor verification.
- **Credential Hygiene**: TURN passwords, OpenAI/Gemini keys, and Supabase `service_role` keys exist solely in backend environment templates and are never bundled into frontend source artifacts.
