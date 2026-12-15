import React from 'react';
import { Check } from 'lucide-react';
import type { Community } from '../types';
import {
  COMMUNITY_COLOR_THEMES,
  COMMUNITY_EMBLEM_PRESETS,
  buildCommunityEmblemUrl,
} from '../constants/communityAvatars';
import { CommunityAvatar } from './chat/CommunityAvatar';
import { cn } from '../utils/cn';

interface CommunityIdentitySelectorProps {
  name: string;
  category: Community['category'];
  logoUrl: string;
  coverGradient: string;
  onChange: (next: { logoUrl: string; coverGradient: string }) => void;
}

export const CommunityIdentitySelector: React.FC<CommunityIdentitySelectorProps> = ({
  name,
  category,
  logoUrl,
  coverGradient,
  onChange,
}) => {
  const activeTheme =
    COMMUNITY_COLOR_THEMES.find((t) => t.gradient === coverGradient) ??
    COMMUNITY_COLOR_THEMES[0];

  const categoryPresets = COMMUNITY_EMBLEM_PRESETS.filter(
    (p) => p.category === category
  );

  const previewCommunity: Community = {
    id: 'preview-comm',
    name: name.trim() || 'Community',
    description: '',
    category,
    coverGradient: activeTheme.gradient,
    logoUrl: logoUrl || undefined,
    memberCount: 0,
    isJoined: true,
    isPopular: false,
    isRecommended: false,
  };

  return (
    <div className="rounded-xl border border-[#E7E3DC] bg-[#FAF9F6] p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <CommunityAvatar community={previewCommunity} size="md" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#18181B] truncate">
              Community Visual Identity
            </p>
            <p className="text-[11px] text-[#71717A]">
              {logoUrl ? 'Illustrated emblem' : 'Gradient + initials'}
            </p>
          </div>
        </div>

        {/* Coordinated Color Swatches */}
        <div className="flex items-center gap-1.5">
          {COMMUNITY_COLOR_THEMES.map((theme) => {
            const active = activeTheme.id === theme.id;
            const matchedPreset = categoryPresets.find((p) =>
              logoUrl.includes(encodeURIComponent(p.seed))
            );
            return (
              <button
                key={theme.id}
                type="button"
                title={theme.label}
                aria-label={theme.label}
                onClick={() => {
                  const nextLogo = matchedPreset
                    ? buildCommunityEmblemUrl(matchedPreset.seed, theme.bgHex)
                    : logoUrl;
                  onChange({ logoUrl: nextLogo, coverGradient: theme.gradient });
                }}
                style={{ backgroundColor: `#${theme.bgHex}` }}
                className={cn(
                  'flex h-6 w-6 items-center justify-center rounded-full border-2 transition cursor-pointer',
                  active ? 'border-[#18181B] scale-110' : 'border-white/80 opacity-80 hover:opacity-100'
                )}
              >
                {active && <Check className="h-3 w-3 text-white stroke-[2.5]" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Category-Inspired Emblem Options */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onChange({ logoUrl: '', coverGradient: activeTheme.gradient })}
          className={cn(
            'rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer',
            !logoUrl
              ? 'border-[#3F4E42] bg-[#3F4E42] text-white'
              : 'border-black/[0.08] bg-white text-[#52525B] hover:bg-[#F5F2EB]'
          )}
        >
          Initials
        </button>

        {categoryPresets.map((preset) => {
          const presetUrl = buildCommunityEmblemUrl(preset.seed, activeTheme.bgHex);
          const selected = logoUrl === presetUrl || logoUrl.includes(encodeURIComponent(preset.seed));
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() =>
                onChange({ logoUrl: presetUrl, coverGradient: activeTheme.gradient })
              }
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl border px-2 py-1 text-[11px] font-medium transition cursor-pointer',
                selected
                  ? 'border-[#3F4E42] bg-[#EDF1EE] text-[#18181B] ring-1 ring-[#3F4E42]/30'
                  : 'border-black/[0.08] bg-white text-[#52525B] hover:bg-[#F5F2EB]'
              )}
            >
              <img
                src={presetUrl}
                alt={preset.label}
                loading="lazy"
                className="h-5 w-5 rounded-md object-cover shrink-0"
              />
              <span>{preset.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
