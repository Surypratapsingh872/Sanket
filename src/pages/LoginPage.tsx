import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Eye,
  EyeOff,
  Lock,
  Mail,
  ShieldCheck,
  Stethoscope,
  User,
  UserPlus,
} from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Container,
  Spinner,
} from '../components/ui';
import { PasswordChecklist } from '../components/auth/PasswordChecklist';
import { evaluatePasswordPolicy } from '../utils/passwordPolicy';
import { useAuth } from '../hooks/useAuth';
import { cn } from '../lib/cn';
import {
  registerDoctorApplication,
  registerPatient,
  signInWithVerifiedRole,
} from '../services/authService';
import type { UserRole } from '../types';

type AuthMode = 'login' | 'register';

/**
 * Role-selected authentication portal for SanketCare using Supabase Auth
 * and verified database role checks from public.profiles.
 */
export function LoginPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { status, profile, refreshProfile } = useAuth();

  const selectedRole: UserRole =
    searchParams.get('role') === 'doctor' ? 'doctor' : 'patient';

  const [authMode, setAuthMode] = useState<AuthMode>('login');

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [qualification, setQualification] = useState('');
  const [specialization, setSpecialization] = useState('General Medicine');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [yearsExperience, setYearsExperience] = useState(1);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  function handleRoleSelect(role: UserRole) {
    setErrorMessage(null);
    setInfoMessage(null);
    setAuthMode('login');
    setSearchParams({ role }, { replace: true });
  }

  function handleModeChange(mode: AuthMode) {
    setAuthMode(mode);
    setErrorMessage(null);
    setInfoMessage(null);
  }

  // Wait until form submission completes before auto-redirecting so Doctor Login
  // role denials are never raced by onAuthStateChange.
  if (!isSubmitting && status === 'loading') {
    return (
      <Container className="flex min-h-[65vh] items-center justify-center py-16">
        <Card padding="lg">
          <Spinner size="lg" label="Checking active session..." />
        </Card>
      </Container>
    );
  }

  if (!isSubmitting && status === 'authenticated' && profile) {
    const destination = profile.role === 'doctor' ? '/doctor' : '/patient';
    return <Navigate to={destination} replace />;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    if (!email.trim()) {
      setErrorMessage('Please enter your email address.');
      return;
    }

    if (!password) {
      setErrorMessage('Please enter your password.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (selectedRole === 'doctor' && authMode === 'register') {
        if (!fullName.trim() || !qualification.trim() || !registrationNumber.trim()) {
          setErrorMessage('Full name, medical qualification, and license/registration number are required.');
          setIsSubmitting(false);
          return;
        }
        const pwdCheck = evaluatePasswordPolicy(password);
        if (!pwdCheck.valid && pwdCheck.errorMessage) {
          setErrorMessage(pwdCheck.errorMessage);
          setIsSubmitting(false);
          return;
        }
        const result = await registerDoctorApplication({
          fullName,
          email,
          password,
          phone,
          qualification,
          specialization,
          registrationNumber,
          yearsExperience,
        });
        if (result.outcome === 'verification_required') {
          setInfoMessage(result.message);
          setAuthMode('login');
          setPassword('');
          return;
        }
        await refreshProfile();
        navigate('/doctor', { replace: true });
        return;
      }

      if (selectedRole === 'patient' && authMode === 'register') {
        if (!fullName.trim()) {
          setErrorMessage('Please enter your full name.');
          setIsSubmitting(false);
          return;
        }
        const pwdCheck = evaluatePasswordPolicy(password);
        if (!pwdCheck.valid && pwdCheck.errorMessage) {
          setErrorMessage(pwdCheck.errorMessage);
          setIsSubmitting(false);
          return;
        }

        const result = await registerPatient({
          fullName,
          email,
          password,
        });

        if (result.outcome === 'verification_required') {
          setInfoMessage(result.message);
          setAuthMode('login');
          setPassword('');
          return;
        }

        const verifiedProfile = await refreshProfile();
        const target =
          verifiedProfile?.role === 'doctor' ? '/doctor' : '/patient';
        navigate(target, { replace: true });
        return;
      }

      const result = await signInWithVerifiedRole({
        email,
        password,
        expectedRole: selectedRole,
      });

      await refreshProfile();
      const destination =
        result.profile.role === 'doctor' ? '/doctor' : '/patient';
      navigate(destination, { replace: true });
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Authentication failed. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  const isRegisteringAccount = authMode === 'register';
  const isRegisteringPatient =
    selectedRole === 'patient' && isRegisteringAccount;
  const isRegisteringDoctor =
    selectedRole === 'doctor' && isRegisteringAccount;

  return (
    <section className="bg-surface-canvas py-12 sm:py-16 lg:py-20">
      <Container>
        <div className="mx-auto max-w-xl">
          <div className="mb-8 text-center space-y-3">
            <Badge
              variant="teal"
              icon={<ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              Supabase Role-Verified Access
            </Badge>
            <h1 className="text-3xl font-extrabold tracking-tight text-navy-900 sm:text-4xl">
              Sign in to SanketCare
            </h1>
            <p className="text-sm leading-relaxed text-slate-600 sm:text-base">
              Choose your clinical portal below. Access is verified strictly
              against your database profile role.
            </p>
          </div>

          <Card padding="lg" className="bg-white">
            {/* Role Selector */}
            <div
              role="group"
              aria-label="Select portal role"
              className="grid grid-cols-1 gap-3 sm:grid-cols-2"
            >
              <button
                type="button"
                onClick={() => handleRoleSelect('patient')}
                aria-pressed={selectedRole === 'patient'}
                className={cn(
                  'flex items-center gap-3.5 rounded-2xl border p-4 text-left transition-all cursor-pointer',
                  selectedRole === 'patient'
                    ? 'border-teal-600 bg-teal-50/80 ring-2 ring-teal-600/20'
                    : 'border-border-subtle bg-white hover:border-teal-500/40 hover:bg-surface-canvas'
                )}
              >
                <span
                  className={cn(
                    'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl',
                    selectedRole === 'patient'
                      ? 'bg-teal-600 text-white'
                      : 'bg-teal-50 text-teal-700'
                  )}
                >
                  <User className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <span className="block text-sm font-bold text-navy-900">
                    Continue as Patient
                  </span>
                  <span className="block text-xs text-slate-600">
                    Sign in or register
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleRoleSelect('doctor')}
                aria-pressed={selectedRole === 'doctor'}
                className={cn(
                  'flex items-center gap-3.5 rounded-2xl border p-4 text-left transition-all cursor-pointer',
                  selectedRole === 'doctor'
                    ? 'border-navy-900 bg-navy-50 ring-2 ring-navy-900/15'
                    : 'border-border-subtle bg-white hover:border-navy-700/40 hover:bg-surface-canvas'
                )}
              >
                <span
                  className={cn(
                    'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl',
                    selectedRole === 'doctor'
                      ? 'bg-navy-900 text-white'
                      : 'bg-navy-50 text-navy-800'
                  )}
                >
                  <Stethoscope className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <span className="block text-sm font-bold text-navy-900">
                    Continue as Doctor
                  </span>
                  <span className="block text-xs text-slate-600">
                    Provisioned clinicians
                  </span>
                </div>
              </button>
            </div>

            {/* Patient / Doctor Auth Mode Switcher */}
            {selectedRole === 'patient' ? (
              <div
                role="tablist"
                aria-label="Patient authentication mode"
                className="mt-6 grid grid-cols-2 rounded-xl border border-border-subtle bg-surface-canvas p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMode === 'login'}
                  onClick={() => handleModeChange('login')}
                  className={cn(
                    'min-h-10 rounded-lg px-3 py-2 text-sm font-semibold transition-colors cursor-pointer',
                    authMode === 'login'
                      ? 'bg-white text-navy-900 shadow-xs'
                      : 'text-slate-600 hover:text-navy-900'
                  )}
                >
                  Patient Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMode === 'register'}
                  onClick={() => handleModeChange('register')}
                  className={cn(
                    'min-h-10 rounded-lg px-3 py-2 text-sm font-semibold transition-colors cursor-pointer',
                    authMode === 'register'
                      ? 'bg-white text-navy-900 shadow-xs'
                      : 'text-slate-600 hover:text-navy-900'
                  )}
                >
                  Create Patient Account
                </button>
              </div>
            ) : (
              <div className="mt-6 space-y-4">
                <div
                  role="tablist"
                  aria-label="Doctor authentication mode"
                  className="grid grid-cols-2 rounded-xl border border-border-subtle bg-surface-canvas p-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMode === 'login'}
                    onClick={() => handleModeChange('login')}
                    className={cn(
                      'min-h-10 rounded-lg px-3 py-2 text-sm font-semibold transition-colors cursor-pointer',
                      authMode === 'login'
                        ? 'bg-white text-navy-900 shadow-xs'
                        : 'text-slate-600 hover:text-navy-900'
                    )}
                  >
                    Doctor Sign In
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMode === 'register'}
                    onClick={() => handleModeChange('register')}
                    className={cn(
                      'min-h-10 rounded-lg px-3 py-2 text-sm font-semibold transition-colors cursor-pointer',
                      authMode === 'register'
                        ? 'bg-white text-navy-900 shadow-xs'
                        : 'text-slate-600 hover:text-navy-900'
                    )}
                  >
                    Register for Verification
                  </button>
                </div>
                <Alert
                  variant="info"
                  title={
                    isRegisteringDoctor
                      ? 'Clinician Verification Required'
                      : 'Verified Clinician Access'
                  }
                >
                  {isRegisteringDoctor
                    ? 'New clinician registrations start strictly in Verification Pending status. You will not appear in the Patient Portal until an administrator reviews and approves your license.'
                    : 'Sign in with an administrator-provisioned or onboarded doctor account to manage consultations, patients, and verification documents.'}
                </Alert>
              </div>
            )}

            {/* Feedback Alerts */}
            {errorMessage && (
              <Alert
                variant="error"
                title={
                  selectedRole === 'doctor'
                    ? 'Doctor Sign-In Denied'
                    : 'Authentication Error'
                }
                className="mt-5"
              >
                {errorMessage}
              </Alert>
            )}

            {infoMessage && (
              <Alert
                variant="success"
                title="Verification Required"
                className="mt-5"
              >
                {infoMessage}
              </Alert>
            )}

            {/* Auth Form */}
            <form onSubmit={handleSubmit} className="mt-6 space-y-5" noValidate>
              {isRegisteringAccount && (
                <div>
                  <label
                    htmlFor="full-name"
                    className="block text-sm font-semibold text-navy-900"
                  >
                    Full Name
                  </label>
                  <div className="relative mt-2">
                    <User
                      className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      id="full-name"
                      name="fullName"
                      type="text"
                      autoComplete="name"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder={isRegisteringDoctor ? 'Dr. Full Name' : 'Enter your full name'}
                      className="min-h-12 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-4 text-base text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {isRegisteringDoctor && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="doc-qual" className="block text-xs font-semibold text-navy-900">
                      Medical Qualification
                    </label>
                    <input
                      id="doc-qual"
                      type="text"
                      value={qualification}
                      onChange={(e) => setQualification(e.target.value)}
                      placeholder="e.g., MBBS, MD"
                      className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="doc-spec" className="block text-xs font-semibold text-navy-900">
                      Specialization
                    </label>
                    <input
                      id="doc-spec"
                      type="text"
                      value={specialization}
                      onChange={(e) => setSpecialization(e.target.value)}
                      placeholder="General Medicine"
                      className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="doc-reg" className="block text-xs font-semibold text-navy-900">
                      Registration / License No.
                    </label>
                    <input
                      id="doc-reg"
                      type="text"
                      value={registrationNumber}
                      onChange={(e) => setRegistrationNumber(e.target.value)}
                      placeholder="e.g., NMC-2026-12345"
                      className="mt-1 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="doc-phone" className="block text-xs font-semibold text-navy-900">
                      Phone &bull; Experience (yrs)
                    </label>
                    <div className="mt-1 flex gap-2">
                      <input
                        id="doc-phone"
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+91-..."
                        className="min-h-11 w-2/3 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
                      />
                      <input
                        aria-label="Years experience"
                        type="number"
                        min={0}
                        max={70}
                        value={yearsExperience}
                        onChange={(e) => setYearsExperience(Number(e.target.value))}
                        className="min-h-11 w-1/3 rounded-xl border border-slate-300 bg-white px-2 text-sm text-slate-900"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="email"
                  className="block text-sm font-semibold text-navy-900"
                >
                  {selectedRole === 'doctor'
                    ? 'Doctor Email Address'
                    : 'Patient Email Address'}
                </label>
                <div className="relative mt-2">
                  <Mail
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="min-h-12 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-4 text-base text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="password"
                  className="block text-sm font-semibold text-navy-900"
                >
                  Password
                </label>
                <div className="relative mt-2">
                  <Lock
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={
                      isRegisteringAccount ? 'new-password' : 'current-password'
                    }
                    required
                    minLength={isRegisteringAccount ? 8 : undefined}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      isRegisteringAccount
                        ? 'Min. 8 chars (A-Z, a-z, 0-9, symbol)'
                        : 'Enter your password'
                    }
                    className="min-h-12 w-full rounded-xl border border-slate-300 bg-white pl-10 pr-12 text-base text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    className="absolute right-2 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-navy-900 cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                {isRegisteringAccount && (
                  <>
                    <PasswordChecklist password={password} />
                    <p className="mt-1.5 text-xs text-slate-500">
                      Passwords are handled exclusively by Supabase Auth and are
                      never stored in database tables.
                    </p>
                  </>
                )}
                {!isRegisteringAccount && (
                  <div className="mt-1.5 text-right">
                    <Link
                      to="/forgot-password"
                      className="text-xs font-medium text-teal-700 hover:underline"
                    >
                      Forgot password?
                    </Link>
                  </div>
                )}
              </div>

              <Button
                type="submit"
                variant={selectedRole === 'patient' ? 'secondary' : 'primary'}
                size="lg"
                fullWidth
                isLoading={isSubmitting}
                leftIcon={
                  isRegisteringAccount ? (
                    <UserPlus className="h-5 w-5" aria-hidden="true" />
                  ) : selectedRole === 'doctor' ? (
                    <Stethoscope className="h-5 w-5" aria-hidden="true" />
                  ) : (
                    <User className="h-5 w-5" aria-hidden="true" />
                  )
                }
                rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
              >
                {isRegisteringDoctor
                  ? 'Submit Doctor Application (Pending Review)'
                  : isRegisteringPatient
                    ? 'Register Patient Account'
                    : selectedRole === 'doctor'
                      ? 'Sign In to Doctor Portal'
                      : 'Sign In to Patient Portal'}
              </Button>
            </form>
          </Card>
        </div>
      </Container>
    </section>
  );
}
