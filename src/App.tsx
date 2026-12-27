import { Suspense, lazy } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { Spinner } from './components/ui';
import { AuthProvider } from './context/AuthContext';
import { PublicLayout } from './layouts/PublicLayout';

const LandingPage = lazy(() =>
  import('./pages/LandingPage').then((m) => ({ default: m.LandingPage })),
);
const LoginPage = lazy(() =>
  import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })),
);
const ForgotPasswordPage = lazy(() =>
  import('./pages/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })),
);
const ResetPasswordPage = lazy(() =>
  import('./pages/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })),
);
const PatientDashboardPage = lazy(() =>
  import('./pages/PatientDashboardPage').then((m) => ({ default: m.PatientDashboardPage })),
);
const DoctorDashboardShellPage = lazy(() =>
  import('./pages/DoctorDashboardShellPage').then((m) => ({ default: m.DoctorDashboardShellPage })),
);
const ConsultationShellPage = lazy(() =>
  import('./pages/ConsultationShellPage').then((m) => ({ default: m.ConsultationShellPage })),
);
const NotFoundPage = lazy(() =>
  import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })),
);

function RouteFallback() {
  return (
    <div className="flex min-h-[55vh] items-center justify-center bg-white">
      <Spinner size="lg" label="Loading workspace..." />
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <PublicLayout>
          <ErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/" element={<LandingPage />} />
                <Route path="/login" element={<LoginPage />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/reset-password" element={<ResetPasswordPage />} />
                <Route
                  path="/patient"
                  element={
                    <ProtectedRoute allowedRole="patient">
                      <PatientDashboardPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/doctor"
                  element={
                    <ProtectedRoute allowedRole="doctor">
                      <DoctorDashboardShellPage />
                    </ProtectedRoute>
                  }
                />
                <Route
                  path="/consultation/:id"
                  element={
                    <ProtectedRoute>
                      <ConsultationShellPage />
                    </ProtectedRoute>
                  }
                />
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </PublicLayout>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
