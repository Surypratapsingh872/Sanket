# MED-04 Database Schema & Migrations

## Migration Tooling
- **Local / Self-Hosted Relational DB (SQLAlchemy + Alembic)**: `backend/alembic/versions/20261218_0001_initial_telehealth_schema.py` (`alembic upgrade head`). Default URL: `sqlite:///./data/med04.db`; configurable to PostgreSQL via `DATABASE_URL`.
- **Supabase PostgreSQL + RLS**: `supabase/migrations/20261218_med04_full_schema.sql` provides idempotent DDL, partial unique indexes, and Row Level Security policies across all tables.

## Normalized Entities (20 Tables)
1. `profiles` (`id` UUID PK, `role` in `('patient','doctor')`, `full_name`, `preferred_language`, `email`, `avatar_url`, `is_active`, timestamps)
2. `patient_profiles` (`id` FK -> `profiles.id`, demographics, `accessibility_preferences`, emergency contact, medical history, allergies, conditions, medications, `consent_to_share_records`)
3. `doctor_profiles` (`id` FK -> `profiles.id`, specialization, registration number, qualification, years experience, bio, languages spoken, `accepting_appointments`, `is_verified`)
4. `doctor_availability` (`id`, `doctor_id`, `day_of_week` | `specific_date`, `start_time`, `end_time`, `slot_duration_minutes`, `is_unavailable`, `is_active`)
5. `appointments` (`id`, `patient_id`, `doctor_id`, `scheduled_start`, `scheduled_end`, `status`, `reason`, `preferred_language`, `cancellation_reason`, `rescheduled_from_id`, `deleted_at`)
   - **Double-Booking Prevention**: Unique partial index `uq_appointments_active_slot` on `(doctor_id, scheduled_start)` where `status IN ('pending','confirmed','in_progress') AND deleted_at IS NULL`, plus overlap validation inside the booking transaction.
6. `consultation_sessions` (`id`, `appointment_id` unique, `patient_id`, `doctor_id`, `status`, `started_at`, `ended_at`, `recording_patient_consent`, `recording_doctor_consent`, `recording_active`, `isl_recognition_enabled`, `clinical_notes`, `summary`)
7. `consultation_participants` (`id`, `consultation_id`, `user_id`, `role`, `joined_at`, `left_at`, `connection_state`)
8. `patient_queries` (`id`, `patient_id`, `doctor_id`, `appointment_id`, `title`, `description`, `query_type`, `status`, `transcript`, `detected_language`, `translated_transcript`, `summary`, `isl_status`, `doctor_response`, `responded_at`, `deleted_at`)
9. `query_media` (`id`, `query_id`, `media_kind`, `storage_path`, `mime_type`, `file_size_bytes`, `duration_seconds`, `checksum_sha256`)
10. `clinical_messages` (`id`, `consultation_id`, `sender_id`, `sender_role`, `source_type`, `original_text`, `original_language`, `raw_prediction`, `confidence_score`, `uncertainty_note`, `is_confirmed`, `confirmed_at`)
11. `message_translations` (`id`, `message_id`, `target_language`, `translated_text`, `provider`, `status`)
12. `prescriptions` (`id`, `consultation_id`, `patient_id`, `doctor_id`, `medicine_name`, `dosage`, `frequency`, `duration`, `instructions`, `status`, `issued_at`)
13. `patient_consents` (`id`, `patient_id`, `doctor_id`, `scope`, `granted`, `granted_at`, `revoked_at`, unique `(patient_id, doctor_id, scope)`)
14. `qr_identity_tokens` (`id`, `patient_id`, `token_hash` unique SHA-256, `token_prefix`, `expires_at`, `revoked_at`, `last_scanned_at`)
15. `audit_logs` (`id`, `actor_id`, `actor_role`, `action`, `resource_type`, `resource_id`, `patient_id`, `outcome`, `details_json`, `ip_address`, `created_at`)
16. `notifications` (`id`, `recipient_id`, `event_type`, `title`, `body`, `related_resource_type`, `related_resource_id`, `is_read`, `read_at`)
17. `chatbot_conversations` (`id`, `user_id`, `language`, `title`, `deleted_at`)
18. `chatbot_messages` (`id`, `conversation_id`, `role`, `content`, `language`, `citations_json`, `safety_flag`, `retrieval_verified`)
19. `rag_documents` (`id`, `title`, `source_name`, `source_url`, `category`, `language`, `content_hash` unique, `chunk_count`)
20. `rag_document_chunks` (`id`, `document_id`, `chunk_index`, `content`, `metadata_json`, `embedding_json`)
