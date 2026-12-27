-- MED-04 Administrator Doctor Provisioning Script (Run in Supabase Dashboard -> SQL Editor)
-- Prerequisites:
--   1. Create the clinician account in Supabase Dashboard -> Authentication -> Users -> Add user
--      (check "Auto Confirm User" and set a password meeting complexity rules: a-z, A-Z, 0-9, symbol).
--   2. Replace 'doctor@example.com' and 'Dr. Clinician Name' below, then run this query.

INSERT INTO public.profiles (id, role, full_name, preferred_language)
SELECT
  u.id,
  'doctor',
  'Dr. Clinician Name',
  'en'
FROM auth.users AS u
WHERE lower(u.email) = lower('doctor@example.com')
ON CONFLICT (id) DO UPDATE
SET
  role = 'doctor',
  full_name = COALESCE(EXCLUDED.full_name, public.profiles.full_name),
  updated_at = now();

-- Optional: if you have applied supabase/migrations/20261218_med04_full_schema.sql,
-- also create the matching doctor_profiles metadata row cleanly:
DO $$
BEGIN
  IF to_regclass('public.doctor_profiles') IS NOT NULL THEN
    INSERT INTO public.doctor_profiles (
      id, specialization, is_verified, verification_status, account_status, availability_status, verified_at, verified_by, accepting_appointments
    )
    SELECT p.id, 'General Medicine', true, 'approved', 'active', 'offline', now(), 'admin_provision', true
    FROM public.profiles AS p
    JOIN auth.users AS u ON u.id = p.id
    WHERE lower(u.email) = lower('doctor@example.com')
    ON CONFLICT (id) DO UPDATE
    SET
      is_verified = true,
      verification_status = 'approved',
      account_status = 'active',
      verified_at = COALESCE(public.doctor_profiles.verified_at, now()),
      verified_by = COALESCE(public.doctor_profiles.verified_by, 'admin_provision');
  END IF;
END $$;
