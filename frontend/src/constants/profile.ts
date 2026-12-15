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
  'avatar_11',
  'avatar_12',
  'avatar_13',
  'avatar_14',
  'avatar_15',
  'avatar_16',
  'avatar_17',
  'avatar_18',
  'avatar_19',
  'avatar_20',
  'avatar_21',
  'avatar_22',
  'avatar_23',
  'avatar_24',
  'avatar_25',
  'avatar_26',
] as const;

export type PresetAvatarId = (typeof SUPPORTED_AVATAR_IDS)[number];
