import { useContext } from 'react';
import { AuthContext, type AuthContextValue } from '../context/authContextValue';

/**
 * Accesses the authenticated Supabase session and verified database profile.
 */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return ctx;
}
