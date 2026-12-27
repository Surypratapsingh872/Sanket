import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import type { BadgeVariant } from '../../types';

const badgeStyles: Record<BadgeVariant, string> = {
  navy: 'bg-navy-100 text-navy-900 border-navy-200',
  teal: 'bg-teal-50 text-teal-800 border-teal-200',
  success: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  warning: 'bg-amber-50 text-amber-800 border-amber-200',
  error: 'bg-red-50 text-red-800 border-red-200',
  neutral: 'bg-slate-100 text-slate-700 border-slate-200',
};

export interface BadgeProps {
  children: ReactNode;
  variant?: BadgeVariant;
  icon?: ReactNode;
  className?: string;
}

/**
 * High-contrast status or category pill badge.
 */
export function Badge({
  children,
  variant = 'navy',
  icon,
  className,
}: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold tracking-wide',
        badgeStyles[variant],
        className
      )}
    >
      {icon && <span className="shrink-0">{icon}</span>}
      <span>{children}</span>
    </span>
  );
}
