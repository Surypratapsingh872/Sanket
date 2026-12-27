-- MED-04: Safe, idempotent migration to allow authenticated patients to create
-- and manage only their own public.profiles record without weakening RLS or
-- doctor/consultation security.

-- 1. Ensure Row Level Security remains enabled on public.profiles.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- 2. Restrict anonymous writes and grant minimal privileges to authenticated users.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.profiles FROM anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.profiles FROM PUBLIC;

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT, INSERT ON TABLE public.profiles TO authenticated;

-- Prevent column-level privilege escalation on id and role during updates.
REVOKE UPDATE ON TABLE public.profiles FROM authenticated;
GRANT UPDATE (full_name, preferred_language, updated_at) ON TABLE public.profiles TO authenticated;

-- 3. Idempotent RLS policies for a user's own profile.
--    Note: Existing policies for doctor provisioning or consultations are preserved.
DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (id = auth.uid());

DROP POLICY IF EXISTS "profiles_insert_own_patient" ON public.profiles;
CREATE POLICY "profiles_insert_own_patient"
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (
    id = auth.uid()
    AND role = 'patient'
  );

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());
