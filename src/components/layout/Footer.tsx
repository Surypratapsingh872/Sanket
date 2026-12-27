import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { Logo } from '../brand/Logo';
import { Container } from '../ui';

/**
 * Spacious clinical SaaS footer with portal links and clinical integrity disclosure.
 */
export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="mt-auto border-t border-slate-200 bg-white">
      <Container className="py-8">
        <div className="flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
          <div className="space-y-1.5">
            <Logo showSubtitle />
            <p className="text-xs text-slate-500">
              Accessible Indian Sign Language telehealth consultations.
            </p>
          </div>
          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-5 text-xs font-medium text-slate-600">
            <Link to="/login?role=patient" className="no-underline hover:text-blue-600">
              Patient Portal
            </Link>
            <Link to="/login?role=doctor" className="no-underline hover:text-blue-600">
              Doctor Portal
            </Link>
            <span className="inline-flex items-center gap-1.5 text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
              Encrypted WebRTC (DTLS-SRTP)
            </span>
          </nav>
        </div>
        <div className="mt-6 border-t border-slate-100 pt-4 text-[11px] text-slate-400">
          © {year} SanketCare
        </div>
      </Container>
    </footer>
  );
}
