import type { Session, User } from '@supabase/supabase-js';

export type UserRole = 'patient' | 'doctor';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

export interface Profile {
  id: string;
  full_name: string | null;
  role: UserRole;
  preferred_language: string | null;
  created_at: string;
  updated_at: string;
}

export interface PatientSignUpInput {
  fullName: string;
  email: string;
  password: string;
}

export interface LoginInput {
  email: string;
  password: string;
  expectedRole: UserRole;
}

export interface PatientSignUpResult {
  outcome: 'signed_in' | 'verification_required';
  profile: Profile | null;
  message: string;
}

export interface VerifiedLoginResult {
  session: Session;
  user: User;
  profile: Profile;
}
