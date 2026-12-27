import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, AlertTriangle } from 'lucide-react';
import { cn } from '../../lib/cn';

type AlertVariant = 'info' | 'success' | 'warning' | 'error';

const alertConfig: Record<
  AlertVariant,
  { classes: string; icon: ReactNode; role: 'status' | 'alert' }
> = {
  info: {
    classes: 'bg-navy-50 border-navy-200 text-navy-900',
    icon: <Info className="h-5 w-5 text-navy-700 shrink-0" aria-hidden="true" />,
    role: 'status',
  },
  success: {
    classes: 'bg-emerald-50 border-emerald-200 text-emerald-950',
    icon: <CheckCircle2 className="h-5 w-5 text-emerald-700 shrink-0" aria-hidden="true" />,
    role: 'status',
  },
  warning: {
    classes: 'bg-amber-50 border-amber-200 text-amber-950',
    icon: <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0" aria-hidden="true" />,
    role: 'alert',
  },
  error: {
    classes: 'bg-red-50 border-red-200 text-red-950',
    icon: <AlertCircle className="h-5 w-5 text-red-700 shrink-0" aria-hidden="true" />,
    role: 'alert',
  },
};

export interface AlertProps {
  variant?: AlertVariant;
  title?: string;
  children: ReactNode;
  className?: string;
}

/**
 * Accessible alert banner for clinical notices, validation, and system errors.
 */
export function Alert({
  variant = 'info',
  title,
  children,
  className,
}: AlertProps) {
  const config = alertConfig[variant];

  return (
    <div
      role={config.role}
      className={cn(
        'flex items-start gap-3 rounded-xl border p-4 text-sm',
        config.classes,
        className
      )}
    >
      {config.icon}
      <div className="min-w-0 flex-1 space-y-1">
        {title && <p className="font-semibold leading-snug">{title}</p>}
        <div className="leading-relaxed opacity-90">{children}</div>
      </div>
    </div>
  );
}
