import { Link } from 'react-router-dom';
import { cn } from '../../lib/cn';

export interface LogoProps {
  showSubtitle?: boolean;
  className?: string;
}

/**
 * MED-04 clinical brand mark combining a medical cross and bidirectional bridge motif.
 */
export function Logo({ showSubtitle = false, className }: LogoProps) {
  return (
    <Link
      to="/"
      className={cn(
        'inline-flex items-center gap-3 no-underline group focus-visible:rounded-lg',
        className
      )}
      aria-label="SanketCare Home"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs transition-colors group-hover:bg-blue-700">
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M12 4V20M4 12H20"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          <circle cx="12" cy="12" r="2.8" fill="#dbeafe" />
        </svg>
      </span>
      <span className="flex flex-col leading-none">
        <span className="text-lg font-bold tracking-tight text-slate-900">
          SanketCare
        </span>
        {showSubtitle && (
          <span className="mt-1 text-[11px] font-medium tracking-wide text-blue-600">
            ISL Telehealth
          </span>
        )}
      </span>
    </Link>
  );
}
