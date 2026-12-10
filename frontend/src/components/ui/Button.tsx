import React from 'react';
import { cn } from '../../utils/cn';

export type ButtonVariant = 'primary' | 'sage' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[#20211F] text-white hover:bg-[#333532] active:scale-[0.99] shadow-xs',
  sage:
    'bg-[#526457] text-white hover:bg-[#435348] active:scale-[0.99] shadow-xs',
  secondary:
    'border border-[#E7E3DC] bg-white text-[#20211F] hover:bg-[#F5F2EC] active:scale-[0.99]',
  ghost:
    'text-[#77766F] hover:bg-[#F5F2EC] hover:text-[#20211F] active:scale-[0.99]',
  danger:
    'border border-[#E6C7BE] bg-[#FDF5F3] text-[#9E4735] hover:bg-[#FAE9E4] active:scale-[0.99]',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-8 rounded-xl px-3 text-xs font-semibold gap-1.5',
  md: 'h-9 rounded-xl px-4 text-xs font-semibold gap-2',
  lg: 'h-11 rounded-xl px-5 text-sm font-semibold gap-2',
};

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  className,
  children,
  type = 'button',
  ...props
}) => (
  <button
    type={type}
    disabled={disabled || loading}
    className={cn(
      'inline-flex items-center justify-center whitespace-nowrap transition duration-150 disabled:opacity-55 disabled:pointer-events-none cursor-pointer',
      VARIANT_CLASSES[variant],
      SIZE_CLASSES[size],
      className
    )}
    {...props}
  >
    {loading ? (
      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
    ) : null}
    {children}
  </button>
);
