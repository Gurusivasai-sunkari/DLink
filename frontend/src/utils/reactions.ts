import type { ReactionType } from '../types';

export interface CampusReactionDef {
  type: ReactionType;
  emoji: string;
  label: string;
  activeClass: string;
}

export const CAMPUS_REACTIONS: CampusReactionDef[] = [
  {
    type: 'love',
    emoji: '❤️',
    label: 'Love',
    activeClass: 'border-rose-300 bg-rose-50 text-rose-700',
  },
  {
    type: 'laugh',
    emoji: '😂',
    label: 'Haha',
    activeClass: 'border-amber-300 bg-amber-50 text-amber-800',
  },
  {
    type: 'fire',
    emoji: '🔥',
    label: 'Fire',
    activeClass: 'border-orange-300 bg-orange-50 text-orange-700',
  },
  {
    type: 'skull',
    emoji: '💀',
    label: 'Dead / Relatable',
    activeClass: 'border-violet-300 bg-violet-50 text-violet-800',
  },
  {
    type: 'cry',
    emoji: '😭',
    label: 'Crying / Pain',
    activeClass: 'border-sky-300 bg-sky-50 text-sky-800',
  },
  {
    type: 'wow',
    emoji: '😮',
    label: 'Whoa',
    activeClass: 'border-indigo-300 bg-indigo-50 text-indigo-800',
  },
  {
    type: 'clap',
    emoji: '👏',
    label: 'Respect',
    activeClass: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  },
  {
    type: 'hundred',
    emoji: '💯',
    label: 'Facts / 100%',
    activeClass: 'border-red-300 bg-red-50 text-red-700',
  },
  {
    type: 'win',
    emoji: '🙌',
    label: 'Big Win',
    activeClass: 'border-teal-300 bg-teal-50 text-teal-800',
  },
  {
    type: 'think',
    emoji: '🤔',
    label: 'Hmm / Thinking',
    activeClass: 'border-stone-300 bg-stone-100 text-stone-800',
  },
];

const LEGACY_REACTION_MAP: Record<string, CampusReactionDef> = {
  like: {
    type: 'like',
    emoji: '👍',
    label: 'Like',
    activeClass: 'border-[#526457]/40 bg-[#EDF1EE] text-[#526457]',
  },
  interesting: {
    type: 'interesting',
    emoji: '💡',
    label: 'Interesting',
    activeClass: 'border-amber-300 bg-amber-50 text-amber-800',
  },
  support: {
    type: 'support',
    emoji: '🤝',
    label: 'Support',
    activeClass: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  },
};

export function getReactionDef(type: string | null | undefined): CampusReactionDef | undefined {
  if (!type) return undefined;
  return (
    CAMPUS_REACTIONS.find((r) => r.type === type) ??
    LEGACY_REACTION_MAP[type]
  );
}
