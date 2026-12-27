import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { fetchUserProfile, signOutCurrentUser } from '../services/authService';
import { clearDevDoctorSession, getStoredDevDoctorSession } from '../services/devSession';
import { ApiError, apiRequest } from '../services/apiClient';
import type { AuthStatus, Profile } from '../types';
import { AuthContext } from './authContextValue';

export interface AuthProviderProps {
  children: ReactNode;
}

/**
 * Provides persistent Supabase Auth session state and verified database profile
 * across page reloads and auth state transitions.
 */
export function AuthProvider({ children }: AuthProviderProps) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [profileError, setProfileError] = useState<string | null>(null);

  const loadProfileForUser = useCallback(
    async (targetUser: User | null): Promise<Profile | null> => {
      if (!targetUser) {
        setProfile(null);
        setProfileError(null);
        setStatus('unauthenticated');
        return null;
      }

      try {
        setProfileError(null);
        const loadedProfile = await fetchUserProfile(targetUser.id);
        setProfile(loadedProfile);
        setStatus('authenticated');
        return loadedProfile;
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to verify your database profile.';
        setProfile(null);
        setProfileError(message);
        setStatus('authenticated');
        return null;
      }
    },
    []
  );

  useEffect(() => {
    let mounted = true;

    async function initSession() {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (!mounted) return;

        if (error) {
          setSession(null);
          setUser(null);
          setProfile(null);
          setProfileError(error.message);
          setStatus('unauthenticated');
          return;
        }

        const initialSession = data.session;
        setSession(initialSession);
        setUser(initialSession?.user ?? null);

        if (initialSession?.user) {
          clearDevDoctorSession();
          await loadProfileForUser(initialSession.user);
        } else {
          const devSession = getStoredDevDoctorSession();
          if (devSession) {
            try {
              const verified = await apiRequest<Profile>('/api/profiles/me');
              if (!mounted) return;
              const pseudoUser = {
                id: devSession.user.id,
                email: devSession.user.email,
                aud: devSession.user.aud,
                role: devSession.user.role,
                app_metadata: {},
                user_metadata: devSession.user.user_metadata,
                created_at: verified.created_at,
              } as User;
              const pseudoSession = {
                access_token: devSession.access_token,
                refresh_token: '',
                expires_in: Math.max(60, devSession.expires_at - Math.floor(Date.now() / 1000)),
                expires_at: devSession.expires_at,
                token_type: 'bearer',
                user: pseudoUser,
              } as Session;
              setSession(pseudoSession);
              setUser(pseudoUser);
              setProfile(verified);
              setProfileError(null);
              setStatus('authenticated');
              return;
            } catch (err) {
              if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
                clearDevDoctorSession();
              }
            }
          }
          setStatus('unauthenticated');
        }
      } catch (err) {
        if (!mounted) return;
        setSession(null);
        setUser(null);
        setProfile(null);
        setProfileError(
          err instanceof Error ? err.message : 'Failed to restore session.'
        );
        setStatus('unauthenticated');
      }
    }

    initSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!mounted) return;

      setSession(nextSession);
      setUser(nextSession?.user ?? null);

      if (!nextSession?.user) {
        if (getStoredDevDoctorSession()) {
          return;
        }
        setProfile(null);
        setProfileError(null);
        setStatus('unauthenticated');
        return;
      }

      // Defer DB profile query outside the synchronous auth callback to avoid deadlocks.
      setStatus('loading');
      setTimeout(() => {
        if (mounted) {
          void loadProfileForUser(nextSession.user);
        }
      }, 0);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [loadProfileForUser]);

  const refreshProfile = useCallback(async () => {
    const { data, error } = await supabase.auth.getSession();
    if (error) {
      setSession(null);
      setUser(null);
      setProfile(null);
      setProfileError(error.message);
      setStatus('unauthenticated');
      return null;
    }

    const activeSession = data.session;
    if (activeSession?.user) {
      setSession(activeSession);
      setUser(activeSession.user);
      return loadProfileForUser(activeSession.user);
    }

    const devSession = getStoredDevDoctorSession();
    if (devSession) {
      try {
        const verified = await apiRequest<Profile>('/api/profiles/me');
        const pseudoUser = {
          id: devSession.user.id,
          email: devSession.user.email,
          aud: devSession.user.aud,
          role: devSession.user.role,
          app_metadata: {},
          user_metadata: devSession.user.user_metadata,
          created_at: verified.created_at,
        } as User;
        const pseudoSession = {
          access_token: devSession.access_token,
          refresh_token: '',
          expires_in: Math.max(60, devSession.expires_at - Math.floor(Date.now() / 1000)),
          expires_at: devSession.expires_at,
          token_type: 'bearer',
          user: pseudoUser,
        } as Session;
        setSession(pseudoSession);
        setUser(pseudoUser);
        setProfile(verified);
        setProfileError(null);
        setStatus('authenticated');
        return verified;
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          clearDevDoctorSession();
        }
      }
    }

    setSession(null);
    setUser(null);
    return loadProfileForUser(null);
  }, [loadProfileForUser]);

  const signOut = useCallback(async () => {
    if (profile?.role === 'doctor') {
      try {
        await apiRequest('/api/doctors/me/heartbeat', {
          method: 'POST',
          body: JSON.stringify({ availability_status: 'offline' }),
          timeoutMs: 3_000,
        });
      } catch {
        // Proceed with sign-out even if backend is unreachable
      }
    }
    await signOutCurrentUser();
    setSession(null);
    setUser(null);
    setProfile(null);
    setProfileError(null);
    setStatus('unauthenticated');
  }, [profile?.role]);

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        profile,
        status,
        profileError,
        refreshProfile,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
