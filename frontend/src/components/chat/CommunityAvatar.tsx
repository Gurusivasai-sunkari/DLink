import React from 'react';
import { motion } from 'framer-motion';
import type { Community } from '../../types';
import { cn } from '../../utils/cn';

const PALETTES = [
  'from-[#3F4E42] to-[#5C7060]',
  'from-[#2E4057] to-[#4A6B82]',
  'from-[#5B4B3A] to-[#846E57]',
  'from-[#3B4252] to-[#5E6A82]',
  'from-[#4A4056] to-[#6E6080]',
];

function pickGradient(comm: Community): string {
  if (comm.coverGradient) return comm.coverGradient;
  let hash = 0;
  for (let i = 0; i < comm.id.length; i += 1) {
    hash = (hash * 31 + comm.id.charCodeAt(i)) | 0;
  }
  return PALETTES[Math.abs(hash) % PALETTES.length];
}

function getInitials(name: string): string {
  const clean = name.replace(/[—–-]/g, ' ').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase() || 'CM';
}

interface CommunityAvatarProps {
  community: Community;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  layoutId?: string;
  className?: string;
}

const SIZE_CLASSES = {
  xs: 'h-6 w-6 rounded-lg text-[10px]',
  sm: 'h-9 w-9 rounded-xl text-xs',
  md: 'h-11 w-11 rounded-2xl text-sm',
  lg: 'h-12 w-12 rounded-2xl text-base',
};

export const CommunityAvatar: React.FC<CommunityAvatarProps> = ({
  community,
  size = 'md',
  layoutId,
  className = '',
}) => {
  const gradient = pickGradient(community);
  const initials = getInitials(community.name);
  const cls = cn(
    'flex shrink-0 items-center justify-center bg-gradient-to-br font-display font-bold tracking-tight text-white shadow-xs ring-1 ring-black/[0.06] select-none',
    gradient,
    SIZE_CLASSES[size],
    className
  );

  if (layoutId) {
    return (
      <motion.span layoutId={layoutId} className={cls} aria-hidden="true">
        {initials}
      </motion.span>
    );
  }

  return (
    <span className={cls} aria-hidden="true">
      {initials}
    </span>
  );
};
