import { useState } from 'react';
import { LayoutDashboard, LogOut, Menu, Stethoscope, User, X } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { Logo } from '../brand/Logo';
import { Badge, Button, ButtonLink, Container } from '../ui';

const navLinks: Array<{ label: string; href: string }> = [
  { label: 'Home', href: '/' },
  { label: 'Patient Portal', href: '/login?role=patient' },
  { label: 'Doctor Portal', href: '/login?role=doctor' },
];

/**
 * Navigation bar reflecting live Supabase session state and Patient/Doctor login links.
 */
export function Navbar() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { status, profile, user, signOut } = useAuth();

  const isAuthenticated = status === 'authenticated' && !!user && !!profile;
  const dashboardPath = profile?.role === 'doctor' ? '/doctor' : '/patient';

  async function handleSignOut() {
    setMobileMenuOpen(false);
    await signOut();
  }

  return (
    <header className="sticky top-0 z-40 border-b border-border-subtle/80 bg-white/95 backdrop-blur-md">
      <Container>
        <div className="flex h-20 items-center justify-between gap-6">
          <Logo showSubtitle />

          <nav
            aria-label="Primary"
            className="hidden items-center gap-8 md:flex"
          >
            {navLinks.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="text-[15px] font-medium text-slate-600 no-underline transition-colors hover:text-navy-900"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="hidden items-center gap-3 md:flex">
            {isAuthenticated ? (
              <>
                <Badge variant={profile.role === 'doctor' ? 'navy' : 'teal'}>
                  {profile.role === 'doctor' ? 'Doctor' : 'Patient'}
                </Badge>
                <ButtonLink
                  to={dashboardPath}
                  variant="outline"
                  size="sm"
                  leftIcon={<LayoutDashboard className="h-4 w-4" aria-hidden="true" />}
                >
                  Dashboard
                </ButtonLink>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleSignOut()}
                  leftIcon={<LogOut className="h-4 w-4" aria-hidden="true" />}
                >
                  Sign Out
                </Button>
              </>
            ) : (
              <>
                <ButtonLink
                  to="/login?role=patient"
                  variant="secondary"
                  size="sm"
                  leftIcon={<User className="h-4 w-4" aria-hidden="true" />}
                >
                  Patient Login
                </ButtonLink>
                <ButtonLink
                  to="/login?role=doctor"
                  variant="outline"
                  size="sm"
                  leftIcon={<Stethoscope className="h-4 w-4 text-navy-900" aria-hidden="true" />}
                >
                  Doctor Login
                </ButtonLink>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-primary-nav"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-border-subtle bg-white text-navy-900 hover:bg-navy-50 md:hidden cursor-pointer"
          >
            {mobileMenuOpen ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Menu className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </div>

        {mobileMenuOpen && (
          <div
            id="mobile-primary-nav"
            className="border-t border-border-subtle py-5 md:hidden"
          >
            <nav aria-label="Mobile" className="flex flex-col gap-1.5">
              {navLinks.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-xl px-3.5 py-2.5 text-base font-medium text-slate-700 no-underline hover:bg-navy-50 hover:text-navy-900"
                >
                  {item.label}
                </a>
              ))}
            </nav>
            <div className="mt-4 flex flex-col gap-3 border-t border-border-subtle pt-4">
              {isAuthenticated ? (
                <>
                  <ButtonLink
                    to={dashboardPath}
                    variant="secondary"
                    size="md"
                    fullWidth
                    onClick={() => setMobileMenuOpen(false)}
                    leftIcon={<LayoutDashboard className="h-4 w-4" aria-hidden="true" />}
                  >
                    Go to Dashboard ({profile.role})
                  </ButtonLink>
                  <Button
                    variant="outline"
                    size="md"
                    fullWidth
                    onClick={() => void handleSignOut()}
                    leftIcon={<LogOut className="h-4 w-4" aria-hidden="true" />}
                  >
                    Sign Out
                  </Button>
                </>
              ) : (
                <>
                  <ButtonLink
                    to="/login?role=patient"
                    variant="secondary"
                    size="md"
                    fullWidth
                    onClick={() => setMobileMenuOpen(false)}
                    leftIcon={<User className="h-4 w-4" aria-hidden="true" />}
                  >
                    Patient Login
                  </ButtonLink>
                  <ButtonLink
                    to="/login?role=doctor"
                    variant="outline"
                    size="md"
                    fullWidth
                    onClick={() => setMobileMenuOpen(false)}
                    leftIcon={<Stethoscope className="h-4 w-4 text-navy-900" aria-hidden="true" />}
                  >
                    Doctor Login
                  </ButtonLink>
                </>
              )}
            </div>
          </div>
        )}
      </Container>
    </header>
  );
}
