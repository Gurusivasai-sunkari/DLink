import React from 'react';
import { cn } from '../../utils/cn';

export type BadgeTone = 'mint' | 'sun' | 'rose' | 'sky' | 'lilac' | 'neutral';

const TONE_STYLES: Record<BadgeTone, string> = {
  mint: 'bg-[#DDF8E7] text-[#00564C] border-[#83EBAA]',
  sun: 'bg-[#FFFF9C] text-[#00564C] border-[#E5E56B]',
  rose: 'bg-[#FFD0DF] text-[#7D1D34] border-[#F4A6BE]',
  sky: 'bg-[#AFF9FC] text-[#00564C] border-[#78DCE2]',
  lilac: 'bg-[#F1BBFC] text-[#4C1D6E] border-[#DA92EB]',
  neutral: 'bg-[#F0F3F1] text-[#5B726E] border-[#D3DED8]',
};

interface StatusBadgeProps {
  label: string;
  tone?: BadgeTone;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  label,
  tone = 'neutral',
  className,
}) => (
  <span
    className={cn(
      'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap',
      TONE_STYLES[tone],
      className
    )}
  >
    {label}
  </span>
);
