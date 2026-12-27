import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/cn';
import type { ButtonSize, ButtonVariant } from '../../types';

const variantStyles: Record<ButtonVariant, string> = {
  primary:
    'bg-navy-900 text-white hover:bg-navy-800 active:bg-navy-950 shadow-sm border border-transparent',
  secondary:
    'bg-teal-600 text-white hover:bg-teal-700 active:bg-teal-800 shadow-[var(--shadow-teal)] border border-transparent',
  outline:
    'bg-white text-navy-900 border border-slate-200 hover:border-navy-700/40 hover:bg-navy-50/70 shadow-xs',
  ghost:
    'bg-transparent text-navy-900 hover:bg-navy-50 border border-transparent',
  danger:
    'bg-red-600 text-white hover:bg-red-700 active:bg-red-800 shadow-sm border border-transparent',
};

const sizeStyles: Record<ButtonSize, string> = {
  sm: 'min-h-10 px-4 py-2 text-sm rounded-xl gap-2',
  md: 'min-h-11 px-5 py-2.5 text-sm sm:text-[15px] rounded-xl gap-2',
  lg: 'min-h-13 px-7 py-3.5 text-[15px] sm:text-base rounded-2xl gap-2.5',
};

const baseClasses =
  'inline-flex items-center justify-center font-semibold tracking-tight transition-all duration-150 cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed select-none';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  isLoading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  fullWidth?: boolean;
}

/**
 * Accessible action button with generous touch targets and clear contrast.
 */
export function Button({
  variant = 'primary',
  size = 'md',
  isLoading = false,
  leftIcon,
  rightIcon,
  fullWidth = false,
  className,
  disabled,
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || isLoading}
      className={cn(
        baseClasses,
        variantStyles[variant],
        sizeStyles[size],
        fullWidth && 'w-full',
        className
      )}
      {...props}
    >
      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
      ) : (
        leftIcon && <span className="shrink-0">{leftIcon}</span>
      )}
      <span>{children}</span>
      {!isLoading && rightIcon && <span className="shrink-0">{rightIcon}</span>}
    </button>
  );
}

export interface ButtonLinkProps extends LinkProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  fullWidth?: boolean;
}

/**
 * Router link styled identically to Button for accessible navigation actions.
 */
export function ButtonLink({
  variant = 'primary',
  size = 'md',
  leftIcon,
  rightIcon,
  fullWidth = false,
  className,
  children,
  ...props
}: ButtonLinkProps) {
  return (
    <Link
      className={cn(
        baseClasses,
        variantStyles[variant],
        sizeStyles[size],
        fullWidth && 'w-full',
        'no-underline',
        className
      )}
      {...props}
    >
      {leftIcon && <span className="shrink-0">{leftIcon}</span>}
      <span>{children}</span>
      {rightIcon && <span className="shrink-0">{rightIcon}</span>}
    </Link>
  );
}
