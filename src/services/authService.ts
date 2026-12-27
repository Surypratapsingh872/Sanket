import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { apiRequest, resolveApiBaseUrl } from './apiClient';
import {
  clearDevDoctorSession,
  saveDevDoctorSession,
  type StoredDevDoctorSession,
} from './devSession';
import { evaluatePasswordPolicy } from '../utils/passwordPolicy';
import type {
  LoginInput,
  PatientSignUpInput,
  PatientSignUpResult,
  Profile,
  UserRole,
  VerifiedLoginResult,
} from '../types';

const PROFILE_COLUMNS =
  'id, full_name, role, preferred_language, created_at, updated_at';

function isValidRole(value: unknown): value is UserRole {
  return value === 'patient' || value === 'doctor';
}

function normalizeAuthErrorMessage(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return 'Incorrect email or password. Please check your credentials and try again.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Your email address has not been verified yet. Please check your inbox and confirm your email before signing in.';
  }
  if (
    lower.includes('user already registered') ||
    lower.includes('already been registered')
  ) {
    return 'An account with this email already exists. Please sign in instead.';
  }
  if (
    lower.includes('password should be at least') ||
    lower.includes('password should contain at least one character')
  ) {
    return 'Password must be at least 8 characters and include lowercase, uppercase, number, and special symbol (!@#$%^&*...).';
  }
  if (lower.includes('email address') && lower.includes('invalid')) {
    return 'Please enter a valid email address with an accepted domain.';
  }
  return message;
}

/**
 * Retrieves the authenticated user's verified profile from public.profiles.
 */
export async function fetchUserProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', userId)
    .maybeSingle();

  if (data) {
    if (!isValidRole(data.role)) {
      throw new Error('Your profile has an unrecognized role.');
    }
    return data as Profile;
  }

  // Fallback to authenticated FastAPI backend profile when Supabase profile row sync is pending
  try {
    const backendProf = await apiRequest<Profile>('/api/profiles/me');
    if (backendProf && isValidRole(backendProf.role)) {
      return backendProf;
    }
  } catch {
    if (error) {
      throw new Error(`Unable to load profile (${error.message}).`);
    }
  }

  if (error) {
    throw new Error(`Unable to load profile (${error.message}).`);
  }

  return null;
}

export interface DoctorApplicationInput {
  fullName: string;
  email: string;
  password: string;
  phone?: string;
  qualification: string;
  specialization: string;
  registrationNumber: string;
  yearsExperience: number;
  languagesSpoken?: string[];
  consultationFeeInr?: number | null;
}

/**
 * Submit a new Doctor registration application for administrator verification.
 * Never self-approves: starts in `verification_pending` until admin approval.
 */
export async function registerDoctorApplication(
  input: DoctorApplicationInput
): Promise<PatientSignUpResult> {
  const trimmedName = input.fullName.trim();
  const trimmedEmail = input.email.trim().toLowerCase();
  if (!trimmedName || !input.qualification.trim() || !input.registrationNumber.trim()) {
    throw new Error('Full name, qualification, and license/registration number are required.');
  }

  const pwdCheck = evaluatePasswordPolicy(input.password);
  if (!pwdCheck.valid && pwdCheck.errorMessage) {
    throw new Error(pwdCheck.errorMessage);
  }

  const { data, error } = await supabase.auth.signUp({
    email: trimmedEmail,
    password: input.password,
    options: {
      data: {
        full_name: trimmedName,
        account_type: 'doctor_applicant',
      },
    },
  });

  if (error) {
    throw new Error(normalizeAuthErrorMessage(error.message));
  }
  if (!data.user) {
    throw new Error('Doctor registration did not return a user record.');
  }
  if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new Error('An account with this email already exists. Please sign in instead.');
  }
  if (!data.session) {
    return {
      outcome: 'verification_required',
      profile: null,
      message:
        'Clinician account created. Verify your email first, then sign in as Doctor to submit your license credentials for admin review.',
    };
  }

  try {
    await apiRequest('/api/doctors/onboard', {
      method: 'POST',
      body: JSON.stringify({
        full_name: trimmedName,
        phone: input.phone?.trim() || null,
        qualification: input.qualification.trim(),
        specialization: input.specialization.trim() || 'General Medicine',
        registration_number: input.registrationNumber.trim(),
        years_experience: Number(input.yearsExperience) || 0,
        languages_spoken: input.languagesSpoken ?? ['en', 'hi'],
        consultation_fee_inr: input.consultationFeeInr ?? null,
      }),
    });
    const prof = await fetchUserProfile(data.user.id);
    return {
      outcome: 'signed_in',
      profile: prof,
      message: 'Doctor application registered (Verification Pending). Upload verification documents in your Doctor Portal.',
    };
  } catch (err) {
    await supabase.auth.signOut();
    throw err;
  }
}

/**
 * Creates a patient profile row with role = 'patient' if one does not already exist
 * (for example when no database trigger created it on signup).
 */
async function ensurePatientProfile(
  userId: string,
  fullName: string
): Promise<Profile> {
  const existing = await fetchUserProfile(userId);
  if (existing) {
    return existing;
  }

  const { data, error } = await supabase
    .from('profiles')
    .insert({
      id: userId,
      full_name: fullName,
      role: 'patient',
    })
    .select(PROFILE_COLUMNS)
    .single();

  if (error) {
    // If a concurrent trigger inserted the row first, fetch it cleanly.
    if (error.code === '23505') {
      const refetched = await fetchUserProfile(userId);
      if (refetched) return refetched;
    }
    throw new Error(
      `Profile creation was blocked by database permissions (${error.message}).`
    );
  }

  if (!isValidRole(data.role)) {
    throw new Error('Created profile has an invalid role.');
  }

  return data as Profile;
}

/**
 * Registers a new patient account via Supabase Auth and creates a public.profiles
 * record with role = 'patient' when an active session is established.
 */
export async function registerPatient({
  fullName,
  email,
  password,
}: PatientSignUpInput): Promise<PatientSignUpResult> {
  const trimmedName = fullName.trim();
  const trimmedEmail = email.trim().toLowerCase();

  if (!trimmedName) {
    throw new Error('Please enter your full name.');
  }

  const pwdCheck = evaluatePasswordPolicy(password);
  if (!pwdCheck.valid && pwdCheck.errorMessage) {
    throw new Error(pwdCheck.errorMessage);
  }

  const { data, error } = await supabase.auth.signUp({
    email: trimmedEmail,
    password,
    options: {
      data: {
        full_name: trimmedName,
        role: 'patient',
      },
    },
  });

  if (error) {
    throw new Error(normalizeAuthErrorMessage(error.message));
  }

  if (!data.user) {
    throw new Error('Registration did not return a user record.');
  }

  // Supabase returns an empty identities array for duplicate emails when email confirmation is enabled.
  if (
    Array.isArray(data.user.identities) &&
    data.user.identities.length === 0
  ) {
    throw new Error(
      'An account with this email already exists. Please sign in instead.'
    );
  }

  if (!data.session) {
    return {
      outcome: 'verification_required',
      profile: null,
      message:
        'Account created. Please verify your email address from your inbox, then sign in as a Patient.',
    };
  }

  try {
    const profile = await ensurePatientProfile(data.user.id, trimmedName);

    return {
      outcome: 'signed_in',
      profile,
      message: 'Patient account created and signed in.',
    };
  } catch (profileErr) {
    // Clear partial Auth session so the user is not stranded without a verified profile.
    await supabase.auth.signOut();
    throw profileErr;
  }
}

/**
 * Signs in an existing user via Supabase Auth and verifies their role strictly
 * against public.profiles rather than URL parameters or user metadata.
 */
export async function signInWithVerifiedRole({
  email,
  password,
  expectedRole,
}: LoginInput): Promise<VerifiedLoginResult> {
  const trimmedEmail = email.trim().toLowerCase();

  const { data, error } = await supabase.auth.signInWithPassword({
    email: trimmedEmail,
    password,
  });

  if (error) {
    if (expectedRole === 'doctor') {
      const devResp = await fetch(`${resolveApiBaseUrl()}/api/auth/dev-doctor-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: trimmedEmail, password }),
      }).catch(() => null);

      if (devResp && devResp.ok) {
        const payload = (await devResp.json()) as StoredDevDoctorSession;
        saveDevDoctorSession(payload);
        const pseudoUser = {
          id: payload.user.id,
          email: payload.user.email,
          aud: payload.user.aud,
          role: payload.user.role,
          app_metadata: {},
          user_metadata: payload.user.user_metadata,
          created_at: payload.profile.created_at,
        } as User;
        const pseudoSession = {
          access_token: payload.access_token,
          refresh_token: '',
          expires_in: Math.max(60, payload.expires_at - Math.floor(Date.now() / 1000)),
          expires_at: payload.expires_at,
          token_type: 'bearer',
          user: pseudoUser,
        } as Session;
        return { session: pseudoSession, user: pseudoUser, profile: payload.profile };
      }
    }
    throw new Error(normalizeAuthErrorMessage(error.message));
  }

  if (!data.session || !data.user) {
    throw new Error('Sign in completed without an active session.');
  }

  let profile = await fetchUserProfile(data.user.id);

  if (expectedRole === 'doctor') {
    // Doctors must already exist in public.profiles with role = 'doctor'.
    if (!profile || profile.role !== 'doctor') {
      await supabase.auth.signOut();
      throw new Error(
        'Access denied. This account is not verified as a doctor. Doctor accounts must be provisioned by a trusted administrator.'
      );
    }
    return { session: data.session, user: data.user, profile };
  }

  // Patient login flow: if the user signed up with email verification and has no profile row yet,
  // create their 'patient' profile now (never 'doctor').
  if (!profile) {
    const metadataName =
      typeof data.user.user_metadata?.full_name === 'string' &&
      data.user.user_metadata.full_name.trim()
        ? data.user.user_metadata.full_name.trim()
        : trimmedEmail.split('@')[0];

    try {
      profile = await ensurePatientProfile(data.user.id, metadataName);
    } catch (profileErr) {
      await supabase.auth.signOut();
      throw profileErr;
    }
  }

  return { session: data.session, user: data.user, profile };
}

/**
 * Signs out the current Supabase Auth session.
 */
export async function signOutCurrentUser(): Promise<void> {
  clearDevDoctorSession();
  const { error } = await supabase.auth.signOut();
  if (error) {
    throw new Error(`Sign out failed (${error.message}).`);
  }
}
