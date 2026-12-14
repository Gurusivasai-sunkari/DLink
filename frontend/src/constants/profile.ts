export const SUPPORTED_BRANCHES = [
  'CSE',
  'AI & ML',
  'ECE',
  'EEE',
  'Mechanical',
  'Civil',
  'IT',
  'BBA',
  'MBA',
  'B.Sc',
  'M.Tech',
  'PhD',
] as const;

export const SUPPORTED_YEARS = [
  '1st Year',
  '2nd Year',
  '3rd Year',
  '4th Year',
  'PG / PhD',
] as const;

export const SUPPORTED_INTERESTS = [
  'Tech & Coding',
  'Campus Life',
  'Startups',
  'Photography',
  'Design',
  'Music & Arts',
  'Sports',
  'Academics',
  'Gaming',
] as const;

export const SUPPORTED_AVATAR_IDS = [
  'avatar_01',
  'avatar_02',
  'avatar_03',
  'avatar_04',
  'avatar_05',
  'avatar_06',
  'avatar_07',
  'avatar_08',
  'avatar_09',
  'avatar_10',
] as const;

export type PresetAvatarId = (typeof SUPPORTED_AVATAR_IDS)[number];
