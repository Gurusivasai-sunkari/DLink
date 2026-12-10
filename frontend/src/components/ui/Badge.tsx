import React from 'react';
import { cn } from '../../utils/cn';

export type BadgeVariant = 'default' | 'sage' | 'clay' | 'charcoal' | 'danger';

interface BadgeProps {
  variant?: BadgeVariant;
  className?: string;
  children: React.ReactNode;
}

const BADGE_CLASSES: Record<BadgeVariant, string> = {
  default: 'border border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]',
  sage: 'border border-[#D5DFD7] bg-[#EDF1EE] text-[#3F5044]',
  clay: 'border border-[#E9D7CE] bg-[#F7EFEA] text-[#8E593E]',
  charcoal: 'bg-[#20211F] text-white',
  danger: 'border border-[#E6C7BE] bg-[#FDF5F3] text-[#9E4735]',
};

export const Badge: React.FC<BadgeProps> = ({
  variant = 'default',
  className,
  children,
}) => (
  <span
    className={cn(
      'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold leading-tight',
      BADGE_CLASSES[variant],
      className
    )}
  >
    {children}
  </span>
);
