import { getInspiredAvatarUrl } from './inspiredAvatars';

export type DiceBearStyle =
  | 'croodles'
  | 'open-peeps'
  | 'micah'
  | 'big-smile'
  | 'notionists'
  | 'inspired';

export type AvatarCategory = 'doodles' | 'characters' | 'editorial' | 'inspired';

export interface CuratedAvatar {
  id: string;
  label: string;
  category: AvatarCategory;
  style: DiceBearStyle;
  seed: string;
  bgHex: string;
}

export const AVATAR_CATEGORY_TABS: { id: 'all' | AvatarCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'doodles', label: 'Doodles' },
  { id: 'characters', label: 'Characters' },
  { id: 'editorial', label: 'Editorial' },
  { id: 'inspired', label: 'Inspired' },
];

// 34 curated avatars shown in the selector (10 Doodles, 12 Characters, 12 Editorial)
export const CURATED_AVATARS: CuratedAvatar[] = [
  // 10 Doodles (expressive croodles & open-peeps)
  { id: 'avatar_01', label: 'Campus Sketch', category: 'doodles', style: 'croodles', seed: 'campus-sketch', bgHex: 'f5f2eb' },
  { id: 'avatar_03', label: 'Coffee Architect', category: 'doodles', style: 'open-peeps', seed: 'coffee-architect', bgHex: 'fef3c7' },
  { id: 'avatar_04', label: 'Library Owl', category: 'doodles', style: 'open-peeps', seed: 'library-owl', bgHex: 'e0e7ff' },
  { id: 'avatar_06', label: 'Sketch Specs', category: 'doodles', style: 'open-peeps', seed: 'sketch-specs', bgHex: 'f3e8ff' },
  { id: 'avatar_25', label: 'Doodle Rebel', category: 'doodles', style: 'croodles', seed: 'doodle-rebel-ink', bgHex: 'fde8e8' },
  { id: 'avatar_26', label: 'Studio Shades', category: 'doodles', style: 'open-peeps', seed: 'studio-shades-sun', bgHex: 'e8efea' },
  { id: 'avatar_27', label: 'Indie Sketch', category: 'doodles', style: 'open-peeps', seed: 'indie-sketch-wave', bgHex: 'f5f2eb' },
  { id: 'avatar_28', label: 'Beanie Scribble', category: 'doodles', style: 'croodles', seed: 'beanie-scribble-art', bgHex: 'e0e7ff' },
  { id: 'avatar_29', label: 'Campus Poet', category: 'doodles', style: 'open-peeps', seed: 'campus-poet-calm', bgHex: 'fde8e8' },
  { id: 'avatar_30', label: 'Notebook Ink', category: 'doodles', style: 'croodles', seed: 'notebook-ink-pen', bgHex: 'fef3c7' },

  // 12 Characters (micah & big-smile)
  { id: 'avatar_09', label: 'Aria Vibe', category: 'characters', style: 'micah', seed: 'aria-vibe', bgHex: 'fde8e8' },
  { id: 'avatar_10', label: 'Kabir Beats', category: 'characters', style: 'big-smile', seed: 'kabir-beats', bgHex: 'fef3c7' },
  { id: 'avatar_11', label: 'Diya Spark', category: 'characters', style: 'micah', seed: 'diya-spark', bgHex: 'f3e8ff' },
  { id: 'avatar_12', label: 'Rohan Dash', category: 'characters', style: 'big-smile', seed: 'rohan-dash', bgHex: 'e0e7ff' },
  { id: 'avatar_13', label: 'Nova Art', category: 'characters', style: 'micah', seed: 'nova-art', bgHex: 'e8efea' },
  { id: 'avatar_14', label: 'Leo Chill', category: 'characters', style: 'big-smile', seed: 'leo-chill', bgHex: 'f5f2eb' },
  { id: 'avatar_15', label: 'Maya Sun', category: 'characters', style: 'micah', seed: 'maya-sun', bgHex: 'fef3c7' },
  { id: 'avatar_31', label: 'Zara Glow', category: 'characters', style: 'micah', seed: 'zara-glow-studio', bgHex: 'e0e7ff' },
  { id: 'avatar_32', label: 'Dev Pulse', category: 'characters', style: 'big-smile', seed: 'dev-pulse-beats', bgHex: 'e8efea' },
  { id: 'avatar_33', label: 'Tara Bloom', category: 'characters', style: 'micah', seed: 'tara-bloom-leaf', bgHex: 'f5f2eb' },
  { id: 'avatar_34', label: 'Aarav Vibe', category: 'characters', style: 'big-smile', seed: 'aarav-vibe-fest', bgHex: 'fde8e8' },
  { id: 'avatar_35', label: 'Kira Wave', category: 'characters', style: 'micah', seed: 'kira-wave-sky', bgHex: 'f3e8ff' },

  // 12 Editorial (notionists)
  { id: 'avatar_17', label: 'Studio Mind', category: 'editorial', style: 'notionists', seed: 'studio-mind', bgHex: 'f5f2eb' },
  { id: 'avatar_18', label: 'Draft Zero', category: 'editorial', style: 'notionists', seed: 'draft-zero', bgHex: 'e8efea' },
  { id: 'avatar_19', label: 'Calm Focus', category: 'editorial', style: 'notionists', seed: 'calm-focus', bgHex: 'f5f2eb' },
  { id: 'avatar_20', label: 'Sharp Gaze', category: 'editorial', style: 'notionists', seed: 'sharp-gaze', bgHex: 'e0e7ff' },
  { id: 'avatar_21', label: 'Campus Lead', category: 'editorial', style: 'notionists', seed: 'campus-lead', bgHex: 'fef3c7' },
  { id: 'avatar_22', label: 'Quiet Genius', category: 'editorial', style: 'notionists', seed: 'quiet-genius', bgHex: 'e8efea' },
  { id: 'avatar_23', label: 'Night Reader', category: 'editorial', style: 'notionists', seed: 'night-reader', bgHex: 'f3e8ff' },
  { id: 'avatar_36', label: 'Ink Portrait', category: 'editorial', style: 'notionists', seed: 'ink-portrait-ed', bgHex: 'fde8e8' },
  { id: 'avatar_37', label: 'Thesis Mode', category: 'editorial', style: 'notionists', seed: 'thesis-mode-lab', bgHex: 'e0e7ff' },
  { id: 'avatar_38', label: 'Late Espresso', category: 'editorial', style: 'notionists', seed: 'late-espresso-cup', bgHex: 'fef3c7' },
  { id: 'avatar_39', label: 'Quad Stroll', category: 'editorial', style: 'notionists', seed: 'quad-stroll-walk', bgHex: 'f5f2eb' },
  { id: 'avatar_40', label: 'Design Note', category: 'editorial', style: 'notionists', seed: 'design-note-grid', bgHex: 'e8efea' },

  // 6 Inspired (copyright-safe minimalist inline SVG vectors)
  { id: 'avatar_41', label: 'Crimson Web', category: 'inspired', style: 'inspired', seed: 'crimson-web', bgHex: '1e293b' },
  { id: 'avatar_42', label: 'Gilded Armor', category: 'inspired', style: 'inspired', seed: 'gilded-armor', bgHex: '27272a' },
  { id: 'avatar_43', label: 'Orbit Watch', category: 'inspired', style: 'inspired', seed: 'orbit-watch', bgHex: 'ecfdf5' },
  { id: 'avatar_44', label: 'Aero Bot', category: 'inspired', style: 'inspired', seed: 'aero-bot', bgHex: 'e0f2fe' },
  { id: 'avatar_45', label: 'Petal Bob', category: 'inspired', style: 'inspired', seed: 'petal-bob', bgHex: 'fdf2f8' },
  { id: 'avatar_46', label: 'Mustache Cap', category: 'inspired', style: 'inspired', seed: 'mustache-cap', bgHex: 'fef3c7' },
];

// Preserved legacy IDs so existing users' saved selections continue rendering identically
const LEGACY_AVATARS: CuratedAvatar[] = [
  { id: 'avatar_02', label: 'Midnight Coder', category: 'doodles', style: 'croodles', seed: 'midnight-coder', bgHex: 'e8efea' },
  { id: 'avatar_05', label: 'Hostel Philosopher', category: 'doodles', style: 'croodles', seed: 'hostel-philosopher', bgHex: 'fde8e8' },
  { id: 'avatar_07', label: 'Curly Ink', category: 'doodles', style: 'croodles', seed: 'curly-ink', bgHex: 'f5f2eb' },
  { id: 'avatar_08', label: 'Minimal Line', category: 'doodles', style: 'open-peeps', seed: 'minimal-line', bgHex: 'e8efea' },
  { id: 'avatar_16', label: 'Zen Runner', category: 'characters', style: 'big-smile', seed: 'zen-runner', bgHex: 'e8efea' },
  { id: 'avatar_24', label: 'Bold Thinker', category: 'editorial', style: 'notionists', seed: 'bold-thinker', bgHex: 'fde8e8' },
];

const AVATAR_BY_ID = new Map<string, CuratedAvatar>(
  [...CURATED_AVATARS, ...LEGACY_AVATARS].map((a) => [a.id, a])
);

const ALLOWED_STYLES = new Set<string>([
  'croodles',
  'open-peeps',
  'micah',
  'big-smile',
  'notionists',
]);

export function buildDiceBearUrl(style: DiceBearStyle, seed: string, bgHex: string): string {
  return `https://api.dicebear.com/9.x/${style}/svg?seed=${encodeURIComponent(seed)}&backgroundColor=${encodeURIComponent(bgHex)}&radius=50`;
}

export function getAvatarUrl(avatarId?: string | null): string | null {
  if (!avatarId) return null;
  const trimmed = avatarId.trim();
  if (!trimmed || trimmed === 'none' || trimmed === 'initials') return null;

  const inspiredUrl = getInspiredAvatarUrl(trimmed);
  if (inspiredUrl) {
    return inspiredUrl;
  }

  const curated = AVATAR_BY_ID.get(trimmed);
  if (curated) {
    return buildDiceBearUrl(curated.style, curated.seed, curated.bgHex);
  }

  if (trimmed.startsWith('dicebear:')) {
    const [, style, seed, bgHex = 'f5f2eb'] = trimmed.split(':');
    if (style && seed && ALLOWED_STYLES.has(style)) {
      return buildDiceBearUrl(style as DiceBearStyle, seed, bgHex);
    }
  }

  if (trimmed.startsWith('https://api.dicebear.com/')) {
    return trimmed;
  }

  return null;
}

export function getAvatarLabel(avatarId?: string | null): string {
  if (!avatarId) return 'Initials';
  return AVATAR_BY_ID.get(avatarId)?.label ?? 'Custom Avatar';
}
