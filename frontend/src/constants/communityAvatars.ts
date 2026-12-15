import type { Community } from '../types';

export interface CommunityColorTheme {
  id: string;
  label: string;
  bgHex: string;
  gradient: string;
}

export const COMMUNITY_COLOR_THEMES: CommunityColorTheme[] = [
  { id: 'olive', label: 'Forest Olive', bgHex: '3f4e42', gradient: 'from-[#3F4E42] to-[#5C7060]' },
  { id: 'slate', label: 'Campus Slate', bgHex: '2e4057', gradient: 'from-[#2E4057] to-[#4A6B82]' },
  { id: 'umber', label: 'Warm Umber', bgHex: '5b4b3a', gradient: 'from-[#5B4B3A] to-[#846E57]' },
  { id: 'nord', label: 'Deep Nord', bgHex: '3b4252', gradient: 'from-[#3B4252] to-[#5E6A82]' },
  { id: 'plum', label: 'Studio Plum', bgHex: '4a4056', gradient: 'from-[#4A4056] to-[#6E6080]' },
];

export interface CommunityEmblemPreset {
  id: string;
  label: string;
  category: Community['category'];
  seed: string;
}

export const COMMUNITY_EMBLEM_PRESETS: CommunityEmblemPreset[] = [
  // Department
  { id: 'dept-tech', label: 'Technology', category: 'department', seed: 'circuit-board-tech' },
  { id: 'dept-eng', label: 'Engineering', category: 'department', seed: 'engineering-gears' },
  { id: 'dept-books', label: 'Academics', category: 'department', seed: 'library-books-study' },
  { id: 'dept-sci', label: 'Science', category: 'department', seed: 'science-lab-beaker' },

  // Hostel
  { id: 'hostel-block', label: 'Campus Block', category: 'hostel', seed: 'hostel-tower-block' },
  { id: 'hostel-home', label: 'Hostel Life', category: 'hostel', seed: 'student-residence-home' },
  { id: 'hostel-courtyard', label: 'Courtyard', category: 'hostel', seed: 'campus-trees-lawn' },
  { id: 'hostel-night', label: 'Late Hours', category: 'hostel', seed: 'night-lamp-dorm' },

  // Club
  { id: 'club-creative', label: 'Creative', category: 'club', seed: 'creative-studio-art' },
  { id: 'club-cultural', label: 'Cultural', category: 'club', seed: 'cultural-stage-fest' },
  { id: 'club-coding', label: 'Coding', category: 'club', seed: 'terminal-code-hack' },
  { id: 'club-photo', label: 'Media & Photo', category: 'club', seed: 'camera-lens-frame' },

  // Interest
  { id: 'int-gaming', label: 'Gaming', category: 'interest', seed: 'esports-controller' },
  { id: 'int-sports', label: 'Sports', category: 'interest', seed: 'campus-athletics-cup' },
  { id: 'int-music', label: 'Music', category: 'interest', seed: 'acoustic-sound-wave' },
  { id: 'int-reading', label: 'Reading', category: 'interest', seed: 'book-club-journal' },
];

export function buildCommunityEmblemUrl(seed: string, bgHex: string): string {
  return `https://api.dicebear.com/9.x/icons/svg?seed=${encodeURIComponent(seed)}&backgroundColor=${encodeURIComponent(bgHex)}&radius=22`;
}
