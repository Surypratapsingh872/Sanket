import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import type { StatusLevel } from '../../types';

const statusConfig: Record<
  StatusLevel,
  { container: string; dot: string; labelColor: string }
> = {
  ready: {
    container: 'bg-teal-50 border-teal-200',
    dot: 'bg-teal-600',
    labelColor: 'text-teal-900',
  },
  active: {
    container: 'bg-emerald-50 border-emerald-200',
    dot: 'bg-emerald-600',
    labelColor: 'text-emerald-900',
  },
  inactive: {
    container: 'bg-slate-50 border-slate-200',
    dot: 'bg-slate-400',
    labelColor: 'text-slate-700',
  },
  warning: {
    container: 'bg-amber-50 border-amber-200',
    dot: 'bg-amber-500',
    labelColor: 'text-amber-900',
  },
  error: {
    container: 'bg-red-50 border-red-200',
    dot: 'bg-red-600',
    labelColor: 'text-red-900',
  },
  pending: {
    container: 'bg-navy-50 border-navy-100',
    dot: 'bg-navy-700',
    labelColor: 'text-navy-900',
  },
};

export interface StatusIndicatorProps {
  label: string;
  value: string;
  status: StatusLevel;
  icon?: ReactNode;
  className?: string;
}

/**
 * Accessible status indicator showing device, connection, or recognition state.
 */
export function StatusIndicator({
  label,
  value,
  status,
  icon,
  className,
}: StatusIndicatorProps) {
  const styles = statusConfig[status];

  return (
    <div
      className={cn(
        'flex items-center gap-2.5 rounded-xl border px-3.5 py-2',
        styles.container,
        className
      )}
    >
      {icon ? (
        <span className={cn('shrink-0', styles.labelColor)} aria-hidden="true">
          {icon}
        </span>
      ) : (
        <span
          className={cn('h-2.5 w-2.5 shrink-0 rounded-full', styles.dot)}
          aria-hidden="true"
        />
      )}
      <div className="min-w-0 leading-tight">
        <span className="block text-[11px] font-medium uppercase tracking-wider text-slate-600">
          {label}
        </span>
        <span className={cn('block truncate text-xs font-semibold', styles.labelColor)}>
          {value}
        </span>
      </div>
    </div>
  );
}
