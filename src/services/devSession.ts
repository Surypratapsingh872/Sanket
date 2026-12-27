import type { Profile } from '../types';

export interface StoredDevDoctorSession {
  access_token: string;
  expires_at: number; // unix seconds
  is_dev_demo: boolean;
  user: {
    id: string;
    email: string;
    aud: string;
    role: string;
    user_metadata: Record<string, unknown>;
  };
  profile: Profile;
}

const STORAGE_KEY = 'med04_dev_doctor_session';

export function getStoredDevDoctorSession(): StoredDevDoctorSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredDevDoctorSession;
    if (!parsed?.access_token || !parsed?.user?.id || !parsed?.profile?.role) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (parsed.expires_at && parsed.expires_at <= nowSec + 30) {
      window.localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveDevDoctorSession(session: StoredDevDoctorSession): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignore quota errors
  }
}

export function clearDevDoctorSession(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
