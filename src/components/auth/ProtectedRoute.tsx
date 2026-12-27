import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { LogOut, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import type { UserRole } from '../../types';
import { Alert, Button, Card, Container, Spinner } from '../ui';

export interface ProtectedRouteProps {
  children: ReactNode;
  allowedRole?: UserRole;
}

/**
 * Guards routes using verified Supabase Auth session and public.profiles role.
 * Never trusts URL parameters or client metadata.
 */
export function ProtectedRoute({ children, allowedRole }: ProtectedRouteProps) {
  const { status, user, profile, profileError, signOut } = useAuth();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <Container className="flex min-h-[60vh] items-center justify-center py-16">
        <Card padding="lg" className="text-center">
          <Spinner size="lg" label="Verifying your clinical session..." />
        </Card>
      </Container>
    );
  }

  if (status === 'unauthenticated' || !user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (profileError || !profile) {
    return (
      <Container className="py-16 sm:py-24">
        <div className="mx-auto max-w-lg">
          <Card padding="lg" className="space-y-5">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-red-50 text-red-700 border border-red-200">
                <ShieldAlert className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h1 className="text-xl font-bold text-navy-900">
                  Profile Verification Required
                </h1>
                <p className="text-xs text-slate-500">
                  Unable to confirm your database role
                </p>
              </div>
            </div>

            <Alert variant="error" title="Access could not be verified">
              {profileError ??
                'No verified profile record was found for this account in public.profiles.'}
            </Alert>

            <Button
              variant="outline"
              onClick={() => void signOut()}
              leftIcon={<LogOut className="h-4 w-4" aria-hidden="true" />}
            >
              Sign Out
            </Button>
          </Card>
        </div>
      </Container>
    );
  }

  if (allowedRole && profile.role !== allowedRole) {
    const targetRoute = profile.role === 'doctor' ? '/doctor' : '/patient';
    return <Navigate to={targetRoute} replace />;
  }

  return <>{children}</>;
}
