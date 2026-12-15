import React, { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import {
  AVATAR_CATEGORY_TABS,
  CURATED_AVATARS,
  getAvatarLabel,
  type AvatarCategory,
} from '../constants/avatars';
import { UserAvatar } from './UserAvatar';
import { cn } from '../utils/cn';

interface AvatarSelectorProps {
  value: string | null;
  onChange: (avatarId: string | null) => void;
  initials: string;
  avatarColor?: string;
}

export const AvatarSelector: React.FC<AvatarSelectorProps> = ({
  value,
  onChange,
  initials,
  avatarColor,
}) => {
  const [activeCategory, setActiveCategory] = useState<'all' | AvatarCategory>('all');

  const filteredAvatars = useMemo(() => {
    if (activeCategory === 'all') return CURATED_AVATARS;
    return CURATED_AVATARS.filter((a) => a.category === activeCategory);
  }, [activeCategory]);

  return (
    <div className="space-y-3">
      {/* Live Selected Preview + Compact Category Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <UserAvatar
            avatarId={value}
            initials={initials}
            avatarColor={avatarColor}
            size="md"
            className="h-11 w-11 border-2 border-[#3F4E42] bg-[#FAF9F6] shadow-sm"
          />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#18181B] truncate">
              {getAvatarLabel(value)}
            </p>
            <p className="text-[11px] text-[#71717A]">
              {value ? 'Illustrated avatar' : 'Default initials'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {AVATAR_CATEGORY_TABS.map((tab) => {
            const active = activeCategory === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveCategory(tab.id)}
                className={cn(
                  'rounded-full px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer',
                  active
                    ? 'bg-[#3F4E42] text-white'
                    : 'bg-[#F5F2EB] text-[#52525B] hover:bg-[#EAE5DA]'
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Compact, Responsive 7-col Mobile / 9-col Desktop Grid */}
      <div className="grid grid-cols-7 sm:grid-cols-9 gap-1.5 max-h-[144px] overflow-y-auto p-1">
        {/* Optional Initials Tile */}
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label="Initials"
          title="Initials"
          className={cn(
            'relative aspect-square w-full rounded-full overflow-hidden border-2 transition-all duration-150 bg-[#FAF9F6] cursor-pointer flex items-center justify-center',
            value === null
              ? 'border-[#3F4E42] ring-2 ring-[#3F4E42]/25 scale-105'
              : 'border-black/[0.08] hover:scale-105 hover:border-black/25'
          )}
        >
          <UserAvatar
            avatarId={null}
            initials={initials}
            avatarColor={avatarColor}
            className="h-full w-full text-xs"
          />
          {value === null && (
            <span className="absolute bottom-0 right-0 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#3F4E42] text-white ring-1 ring-white">
              <Check className="h-2 w-2 stroke-[3]" />
            </span>
          )}
        </button>

        {filteredAvatars.map((avatar) => {
          const selected = value === avatar.id;
          return (
            <button
              key={avatar.id}
              type="button"
              onClick={() => onChange(avatar.id)}
              aria-label={avatar.label}
              title={avatar.label}
              className={cn(
                'relative aspect-square w-full rounded-full overflow-hidden border-2 transition-all duration-150 bg-[#FAF9F6] cursor-pointer flex items-center justify-center',
                selected
                  ? 'border-[#3F4E42] ring-2 ring-[#3F4E42]/25 scale-105'
                  : 'border-black/[0.08] hover:scale-105 hover:border-black/25'
              )}
            >
              <UserAvatar
                avatarId={avatar.id}
                initials={initials}
                alt={avatar.label}
                className="h-full w-full text-xs"
              />
              {selected && (
                <span className="absolute bottom-0 right-0 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#3F4E42] text-white ring-1 ring-white">
                  <Check className="h-2 w-2 stroke-[3]" />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
