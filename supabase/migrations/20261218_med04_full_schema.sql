-- MED-04 ISL Telehealth Bridge: Complete Idempotent Supabase PostgreSQL + RLS Schema
-- Apply in Supabase SQL Editor or via `supabase db push` when provisioning cloud DB.
-- Preserves existing `public.profiles` and `public.consultations` safely.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Core Profiles (already created in starter; ensure columns exist)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('patient', 'doctor')),
  full_name text,
  preferred_language text NOT NULL DEFAULT 'en',
  email text,
  avatar_url text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Patient Profiles
CREATE TABLE IF NOT EXISTS public.patient_profiles (
  id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  date_of_birth date,
  gender text,
  blood_group text,
  height_cm double precision,
  weight_kg double precision,
  avatar_storage_path text,
  phone text,
  address text,
  accessibility_preferences jsonb NOT NULL DEFAULT '{"isl_preferred":true,"captions":true,"high_contrast":false}'::jsonb,
  emergency_contact_name text,
  emergency_contact_phone text,
  medical_history text,
  allergies text,
  existing_conditions text,
  current_medications text,
  consent_to_share_records boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Doctor Profiles
CREATE TABLE IF NOT EXISTS public.doctor_profiles (
  id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  specialization text NOT NULL DEFAULT 'General Medicine',
  registration_number text,
  qualification text,
  years_experience integer NOT NULL DEFAULT 0,
  bio text,
  languages_spoken jsonb NOT NULL DEFAULT '["en","hi"]'::jsonb,
  consultation_modes jsonb NOT NULL DEFAULT '["video","isl_assisted_video","audio"]'::jsonb,
  consultation_fee_inr integer,
  is_verified boolean NOT NULL DEFAULT false,
  verification_status text NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending','verified','rejected')),
  verified_at timestamptz,
  verified_by text,
  accepting_appointments boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4. Doctor Availability
CREATE TABLE IF NOT EXISTS public.doctor_availability (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  day_of_week integer CHECK (day_of_week BETWEEN 0 AND 6),
  specific_date date,
  start_time text NOT NULL,
  end_time text NOT NULL,
  slot_duration_minutes integer NOT NULL DEFAULT 30,
  is_unavailable boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 5. Appointments + Double-Booking Prevention
CREATE TABLE IF NOT EXISTS public.appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  scheduled_start timestamptz NOT NULL,
  scheduled_end timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('pending','confirmed','in_progress','completed','cancelled','rejected','rescheduled')),
  consultation_mode text NOT NULL DEFAULT 'video',
  reason text,
  preferred_language text NOT NULL DEFAULT 'en',
  cancellation_reason text,
  rescheduled_from_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_active_slot
  ON public.appointments (doctor_id, scheduled_start)
  WHERE status IN ('pending','confirmed','in_progress') AND deleted_at IS NULL;

-- 6. Consultation Sessions & Participants
CREATE TABLE IF NOT EXISTS public.consultation_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid UNIQUE REFERENCES public.appointments(id) ON DELETE SET NULL,
  patient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'initiated' CHECK (status IN ('scheduled','initiated','requested','ringing','waiting','accepted','connecting','connected','active','ended','rejected','missed','cancelled','failed')),
  consultation_mode text NOT NULL DEFAULT 'isl_assisted_video',
  request_note text,
  requested_at timestamptz,
  accepted_at timestamptz,
  started_at timestamptz,
  ended_at timestamptz,
  termination_reason text,
  recording_patient_consent boolean NOT NULL DEFAULT false,
  recording_doctor_consent boolean NOT NULL DEFAULT false,
  recording_active boolean NOT NULL DEFAULT false,
  isl_recognition_enabled boolean NOT NULL DEFAULT false,
  clinical_notes text,
  summary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.consultation_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consultation_id uuid NOT NULL REFERENCES public.consultation_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('patient','doctor')),
  joined_at timestamptz,
  left_at timestamptz,
  connection_state text NOT NULL DEFAULT 'disconnected',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (consultation_id, user_id)
);

-- 7. Patient Queries & Private Media
CREATE TABLE IF NOT EXISTS public.patient_queries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  doctor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  title text NOT NULL,
  description text,
  medical_context text,
  query_type text NOT NULL DEFAULT 'text' CHECK (query_type IN ('audio','video_isl','text','document','image')),
  status text NOT NULL DEFAULT 'submitted'
    CHECK (status IN ('draft','uploading','submitted','received','under_review','responded','closed')),
  transcript text,
  detected_language text,
  translated_transcript text,
  summary text,
  isl_status text,
  doctor_response text,
  responded_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.query_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  query_id uuid NOT NULL REFERENCES public.patient_queries(id) ON DELETE CASCADE,
  media_kind text NOT NULL CHECK (media_kind IN ('audio','video')),
  storage_path text NOT NULL,
  mime_type text NOT NULL,
  file_size_bytes integer NOT NULL,
  duration_seconds double precision,
  checksum_sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 8. Clinical Messages, Translations & Prescriptions
CREATE TABLE IF NOT EXISTS public.clinical_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consultation_id uuid NOT NULL REFERENCES public.consultation_sessions(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  sender_role text NOT NULL CHECK (sender_role IN ('patient','doctor')),
  source_type text NOT NULL,
  original_text text NOT NULL,
  original_language text NOT NULL DEFAULT 'en',
  raw_prediction text,
  confidence_score double precision,
  uncertainty_note text,
  is_confirmed boolean NOT NULL DEFAULT true,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.message_translations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.clinical_messages(id) ON DELETE CASCADE,
  target_language text NOT NULL,
  translated_text text NOT NULL,
  provider text NOT NULL,
  status text NOT NULL DEFAULT 'translated',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.prescriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  consultation_id uuid REFERENCES public.consultation_sessions(id) ON DELETE SET NULL,
  patient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  medicine_name text NOT NULL,
  dosage text NOT NULL,
  frequency text NOT NULL,
  duration text NOT NULL,
  instructions text,
  status text NOT NULL DEFAULT 'issued',
  issued_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 9. Consents, QR Tokens, Audit Logs, Notifications
CREATE TABLE IF NOT EXISTS public.patient_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  doctor_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  scope text NOT NULL,
  granted boolean NOT NULL DEFAULT false,
  granted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (patient_id, doctor_id, scope)
);

CREATE TABLE IF NOT EXISTS public.qr_identity_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  token_prefix text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_scanned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role text,
  action text NOT NULL,
  resource_type text NOT NULL,
  resource_id text,
  patient_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  outcome text NOT NULL DEFAULT 'allowed',
  details_json text,
  ip_address text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  related_resource_type text,
  related_resource_id text,
  is_read boolean NOT NULL DEFAULT false,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 10. RAG Knowledge Base & Chatbot
CREATE TABLE IF NOT EXISTS public.chatbot_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  language text NOT NULL DEFAULT 'en',
  title text NOT NULL DEFAULT 'Health Assistant',
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.chatbot_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES public.chatbot_conversations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user','assistant')),
  content text NOT NULL,
  language text NOT NULL DEFAULT 'en',
  citations_json text NOT NULL DEFAULT '[]',
  safety_flag text,
  retrieval_verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rag_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  source_name text NOT NULL,
  source_url text,
  category text NOT NULL DEFAULT 'general',
  language text NOT NULL DEFAULT 'en',
  content_hash text NOT NULL UNIQUE,
  chunk_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.rag_document_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES public.rag_documents(id) ON DELETE CASCADE,
  chunk_index integer NOT NULL,
  content text NOT NULL,
  metadata_json text NOT NULL DEFAULT '{}',
  embedding_json text NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Row Level Security Policies
ALTER TABLE public.patient_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.doctor_availability ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consultation_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consultation_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_queries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.query_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinical_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prescriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_identity_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chatbot_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chatbot_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rag_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rag_document_chunks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "patient_profiles_own" ON public.patient_profiles;
CREATE POLICY "patient_profiles_own" ON public.patient_profiles
  FOR ALL TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS "patient_profiles_consented_doctor_read" ON public.patient_profiles;
CREATE POLICY "patient_profiles_consented_doctor_read" ON public.patient_profiles
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM public.patient_consents c
      WHERE c.patient_id = patient_profiles.id
        AND (c.doctor_id = auth.uid() OR c.doctor_id IS NULL)
        AND c.scope = 'medical_profile'
        AND c.granted = true
        AND c.revoked_at IS NULL
    )
    AND EXISTS (
      SELECT 1 FROM public.appointments a
      WHERE a.patient_id = patient_profiles.id AND a.doctor_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "doctor_profiles_read_authenticated" ON public.doctor_profiles;
CREATE POLICY "doctor_profiles_read_authenticated" ON public.doctor_profiles
  FOR SELECT TO authenticated USING (is_verified = true OR id = auth.uid());

DROP POLICY IF EXISTS "doctor_profiles_own_write" ON public.doctor_profiles;
CREATE POLICY "doctor_profiles_own_write" ON public.doctor_profiles
  FOR ALL TO authenticated USING (id = auth.uid()) WITH CHECK (id = auth.uid());

DROP POLICY IF EXISTS "doctor_availability_read" ON public.doctor_availability;
CREATE POLICY "doctor_availability_read" ON public.doctor_availability
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "doctor_availability_own" ON public.doctor_availability;
CREATE POLICY "doctor_availability_own" ON public.doctor_availability
  FOR ALL TO authenticated USING (doctor_id = auth.uid()) WITH CHECK (doctor_id = auth.uid());

DROP POLICY IF EXISTS "appointments_participant" ON public.appointments;
CREATE POLICY "appointments_participant" ON public.appointments
  FOR ALL TO authenticated
  USING (patient_id = auth.uid() OR doctor_id = auth.uid())
  WITH CHECK (patient_id = auth.uid() OR doctor_id = auth.uid());

DROP POLICY IF EXISTS "consultation_sessions_participant" ON public.consultation_sessions;
CREATE POLICY "consultation_sessions_participant" ON public.consultation_sessions
  FOR ALL TO authenticated
  USING (patient_id = auth.uid() OR doctor_id = auth.uid())
  WITH CHECK (patient_id = auth.uid() OR doctor_id = auth.uid());

DROP POLICY IF EXISTS "patient_queries_participant" ON public.patient_queries;
CREATE POLICY "patient_queries_participant" ON public.patient_queries
  FOR ALL TO authenticated
  USING (patient_id = auth.uid() OR doctor_id = auth.uid())
  WITH CHECK (patient_id = auth.uid() OR doctor_id = auth.uid());

DROP POLICY IF EXISTS "prescriptions_participant" ON public.prescriptions;
CREATE POLICY "prescriptions_participant" ON public.prescriptions
  FOR SELECT TO authenticated
  USING (patient_id = auth.uid() OR doctor_id = auth.uid());

DROP POLICY IF EXISTS "prescriptions_doctor_write" ON public.prescriptions;
CREATE POLICY "prescriptions_doctor_write" ON public.prescriptions
  FOR INSERT TO authenticated WITH CHECK (doctor_id = auth.uid());

DROP POLICY IF EXISTS "qr_identity_tokens_own" ON public.qr_identity_tokens;
CREATE POLICY "qr_identity_tokens_own" ON public.qr_identity_tokens
  FOR ALL TO authenticated USING (patient_id = auth.uid()) WITH CHECK (patient_id = auth.uid());

DROP POLICY IF EXISTS "patient_consents_own" ON public.patient_consents;
CREATE POLICY "patient_consents_own" ON public.patient_consents
  FOR ALL TO authenticated USING (patient_id = auth.uid()) WITH CHECK (patient_id = auth.uid());

DROP POLICY IF EXISTS "notifications_recipient" ON public.notifications;
CREATE POLICY "notifications_recipient" ON public.notifications
  FOR ALL TO authenticated USING (recipient_id = auth.uid()) WITH CHECK (recipient_id = auth.uid());

DROP POLICY IF EXISTS "chatbot_conversations_own" ON public.chatbot_conversations;
CREATE POLICY "chatbot_conversations_own" ON public.chatbot_conversations
  FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "rag_documents_public_read" ON public.rag_documents;
CREATE POLICY "rag_documents_public_read" ON public.rag_documents
  FOR SELECT TO authenticated USING (true);

-- 11. Medical Records
CREATE TABLE IF NOT EXISTS public.medical_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL,
  category text NOT NULL DEFAULT 'Other Documents'
    CHECK (category IN ('Lab Reports','Prescriptions','Diagnosis','Medical History','Imaging Reports','Other Documents')),
  record_date date,
  description text,
  file_storage_path text NOT NULL,
  original_filename text NOT NULL,
  mime_type text NOT NULL,
  file_size_bytes integer NOT NULL,
  checksum_sha256 text NOT NULL,
  ocr_status text NOT NULL DEFAULT 'not_configured',
  ocr_text text,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.medical_records ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "medical_records_patient_own" ON public.medical_records;
CREATE POLICY "medical_records_patient_own" ON public.medical_records
  FOR ALL TO authenticated USING (patient_id = auth.uid()) WITH CHECK (patient_id = auth.uid());

-- 12. Doctor Verification Extensions, Private License Docs & Audit Trail
ALTER TABLE public.doctor_profiles
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS avatar_storage_path text,
  ADD COLUMN IF NOT EXISTS account_status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS availability_status text NOT NULL DEFAULT 'offline',
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS verification_notes text;

CREATE TABLE IF NOT EXISTS public.doctor_verification_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  document_type text NOT NULL DEFAULT 'medical_license'
    CHECK (document_type IN ('medical_license','degree_certificate','government_id','other')),
  title text NOT NULL,
  file_storage_path text NOT NULL,
  original_filename text NOT NULL,
  mime_type text NOT NULL,
  file_size_bytes integer NOT NULL,
  checksum_sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.doctor_verification_audits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  previous_status text,
  new_status text NOT NULL,
  reviewer_id text NOT NULL,
  reason text,
  reviewed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.doctor_verification_documents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "doctor_verif_docs_owner_only" ON public.doctor_verification_documents;
CREATE POLICY "doctor_verif_docs_owner_only" ON public.doctor_verification_documents
  FOR ALL TO authenticated USING (doctor_id = auth.uid()) WITH CHECK (doctor_id = auth.uid());

ALTER TABLE public.doctor_verification_audits ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "doctor_verif_audits_owner_read" ON public.doctor_verification_audits;

-- 13. Patient -> Doctor Follow Relationships & Direct Call Requests
CREATE TABLE IF NOT EXISTS public.doctor_follows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  doctor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (patient_id, doctor_id)
);

ALTER TABLE public.doctor_follows ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "doctor_follows_patient_rw" ON public.doctor_follows;
CREATE POLICY "doctor_follows_patient_rw" ON public.doctor_follows
  FOR ALL TO authenticated USING (patient_id = auth.uid() OR doctor_id = auth.uid()) WITH CHECK (patient_id = auth.uid());
CREATE POLICY "doctor_verif_audits_owner_read" ON public.doctor_verification_audits
  FOR SELECT TO authenticated USING (doctor_id = auth.uid());
