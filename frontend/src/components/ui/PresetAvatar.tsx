import React from 'react';
import { cn } from '../../utils/cn';

interface AvatarPresetSpec {
  bg: string;
  accent: string;
  detail: string;
  label: string;
}

const AVATAR_SPECS: Record<string, AvatarPresetSpec> = {
  avatar_01: { bg: '#E7EFE9', accent: '#3F4E42', detail: '#A7C4AE', label: 'Forest Horizon' },
  avatar_02: { bg: '#EEF2FF', accent: '#4F46E5', detail: '#A5B4FC', label: 'Indigo Orbit' },
  avatar_03: { bg: '#FEF3C7', accent: '#B45309', detail: '#FCD34D', label: 'Amber Sun' },
  avatar_04: { bg: '#FCE7F3', accent: '#BE185D', detail: '#F9A8D4', label: 'Rose Prism' },
  avatar_05: { bg: '#E0F2FE', accent: '#0369A1', detail: '#7DD3FC', label: 'Sky Wave' },
  avatar_06: { bg: '#F3E8FF', accent: '#7E22CE', detail: '#D8B4FE', label: 'Violet Peak' },
  avatar_07: { bg: '#ECFDF5', accent: '#047857', detail: '#6EE7B7', label: 'Mint Leaf' },
  avatar_08: { bg: '#FFF1F2', accent: '#E11D48', detail: '#FDA4AF', label: 'Coral Arc' },
  avatar_09: { bg: '#F4F4F5', accent: '#27272A', detail: '#A1A1AA', label: 'Monochrome Grid' },
  avatar_10: { bg: '#FFF7ED', accent: '#C2410C', detail: '#FDBA74', label: 'Terracotta Dunes' },
};

interface PresetAvatarProps {
  avatarId?: string | null;
  initials: string;
  avatarColor?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md' | 'lg', string> = {
  xs: 'h-7 w-7 text-[11px] rounded-full',
  sm: 'h-9 w-9 text-xs rounded-full',
  md: 'h-12 w-12 text-sm rounded-2xl',
  lg: 'h-16 w-16 text-lg rounded-2xl',
};

function AvatarIllustration({ id, spec }: { id: string; spec: AvatarPresetSpec }) {
  const num = Number(id.replace('avatar_', '')) || 1;
  return (
    <svg viewBox="0 0 64 64" className="h-full w-full block" aria-hidden="true">
      <rect width="64" height="64" fill={spec.bg} />
      {num % 5 === 1 && (
        <>
          <circle cx="32" cy="24" r="11" fill={spec.accent} />
          <path d="M12 58c3-12 12-18 20-18s17 6 20 18" fill={spec.detail} />
          <circle cx="46" cy="16" r="4" fill={spec.detail} />
        </>
      )}
      {num % 5 === 2 && (
        <>
          <circle cx="32" cy="32" r="18" fill={spec.detail} opacity="0.6" />
          <circle cx="32" cy="26" r="9" fill={spec.accent} />
          <path d="M18 52c4-8 24-8 28 0" stroke={spec.accent} strokeWidth="5" strokeLinecap="round" fill="none" />
        </>
      )}
      {num % 5 === 3 && (
        <>
          <path d="M0 44 L24 22 L42 38 L54 26 L64 38 L64 64 L0 64 Z" fill={spec.accent} />
          <circle cx="46" cy="18" r="7" fill={spec.detail} />
        </>
      )}
      {num % 5 === 4 && (
        <>
          <rect x="14" y="14" width="36" height="36" rx="12" fill={spec.detail} opacity="0.7" />
          <circle cx="32" cy="28" r="8" fill={spec.accent} />
          <rect x="20" y="40" width="24" height="6" rx="3" fill={spec.accent} />
        </>
      )}
      {num % 5 === 0 && (
        <>
          <path d="M8 46 Q22 26 36 38 T60 30 L64 64 L0 64 Z" fill={spec.detail} />
          <circle cx="24" cy="24" r="9" fill={spec.accent} />
          <circle cx="44" cy="20" r="4" fill={spec.accent} opacity="0.6" />
        </>
      )}
    </svg>
  );
}

export const PresetAvatar: React.FC<PresetAvatarProps> = ({
  avatarId,
  initials,
  avatarColor = 'bg-[#3F4E42] text-white',
  size = 'md',
  className,
}) => {
  const spec = avatarId ? AVATAR_SPECS[avatarId] : undefined;

  if (spec) {
    return (
      <div
        title={spec.label}
        className={cn(
          'shrink-0 overflow-hidden border border-black/[0.08] select-none',
          SIZE_CLASSES[size],
          className
        )}
      >
        <AvatarIllustration id={avatarId!} spec={spec} />
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-center font-display font-bold select-none',
        SIZE_CLASSES[size],
        avatarColor,
        className
      )}
    >
      {initials}
    </div>
  );
};
