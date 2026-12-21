import React from 'react';
import type { LucideIcon } from 'lucide-react';

export type MetricTone = 'sun' | 'rose' | 'sky' | 'mint';

const TONE_BG: Record<MetricTone, string> = {
  sun: '#FFFF9C',
  rose: '#FFD0DF',
  sky: '#AFF9FC',
  mint: '#83EBAA',
};

interface MetricCardProps {
  label: string;
  value: number | string;
  tone: MetricTone;
  icon: LucideIcon;
  onClick?: () => void;
}

export const MetricCard: React.FC<MetricCardProps> = ({
  label,
  value,
  tone,
  icon: Icon,
  onClick,
}) => {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{ backgroundColor: TONE_BG[tone] }}
      className="sa-stat-card flex w-full flex-col justify-between gap-2 p-4 md:p-5 text-left cursor-pointer"
    >
      <div className="flex w-full items-center justify-between gap-2">
        <span className="text-[14px] md:text-[15px] font-bold tracking-[-0.01em] text-[#00564C]">
          {label}
        </span>
        <Icon className="h-5 w-5 shrink-0 text-[#00564C]" aria-hidden="true" />
      </div>
      <strong className="text-[34px] md:text-[42px] font-extrabold leading-[1.08] tracking-[-0.04em] text-[#00564C]">
        {value}
      </strong>
    </button>
  );
};
