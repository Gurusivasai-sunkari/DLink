export type UserRole =
  | 'student'
  | 'community_moderator'
  | 'moderator'
  | 'admin'
  | 'super_admin';

/**
 * V1 Primary Navigation: ONLY 4 primary tabs (home, communities, study-hub, fun-zone)
 * plus secondary views (saved, profile, notifications, search, settings, admin, admin-login).
 */
export type NavSection =
  | 'home'
  | 'communities'
  | 'study-hub'
  | 'fun-zone'
  | 'saved'
  | 'profile'
  | 'notifications'
  | 'search'
  | 'settings'
  | 'post-detail'
  | 'admin'
  | 'admin-login'
  | 'access-denied';

export type PostCategory =
  | 'campus_voice'
  | 'opinion'
  | 'confession'
  | 'experience'
  | 'question'
  | 'poll';

export type ReactionType =
  | 'love'
  | 'laugh'
  | 'fire'
  | 'skull'
  | 'cry'
  | 'wow'
  | 'clap'
  | 'hundred'
  | 'win'
  | 'think'
  | 'like'
  | 'interesting'
  | 'support';

export type ModerationStatus = 'published' | 'pending_review' | 'removed';

export interface PublicAuthor {
  id: string;
  name: string;
  handle: string;
  avatarColor: string;
  initials: string;
  department: string;
  year: string;
  verified?: boolean;
}

export interface PostComment {
  id: string;
  isAnonymous: boolean;
  /** Only populated for authorized admin moderation; omitted for students on anonymous content */
  realAuthorId?: string;
  author?: PublicAuthor;
  replyToAuthor?: string;
  content: string;
  timestamp: string;
  likes: number;
  likedByMe?: boolean;
  moderationStatus: ModerationStatus;
  reportedBy: string[];
  replies: PostComment[];
}

export type CommentReply = PostComment;

export interface PollOption {
  id: string;
  text: string;
  votes: number;
}

export interface PollData {
  question: string;
  options: PollOption[];
  votedOptionId?: string;
  endsIn: string;
}

export interface CommunityPost {
  id: string;
  communityId?: string;
  communityName?: string;
  category: PostCategory;
  isAnonymous: boolean;
  isArchived?: boolean;
  /** Only populated for authorized admin moderation or author's own edit check */
  realAuthorId?: string;
  isOwnPost?: boolean;
  /** Only populated/rendered when isAnonymous is false */
  author?: PublicAuthor;
  title?: string;
  content: string;
  imageUrl?: string;
  imageUrls?: string[];
  tags: string[];
  timestamp: string;
  createdAtMs: number;
  likes: number;
  likedByMe?: boolean;
  reactions?: Partial<Record<ReactionType, number>>;
  myReaction?: ReactionType | null;
  bookmarked?: boolean;
  shares: number;
  poll?: PollData;
  comments: PostComment[];
  moderationStatus: ModerationStatus;
  reportedBy: string[];
  isAnnouncement?: boolean;
}

export interface ForYouHighlight {
  id: string;
  sourceType: 'study_doubt' | 'study_note' | 'daily_question' | 'campus_battle' | 'campus_meme';
  targetSection: 'study-hub' | 'fun-zone';
  title: string;
  summary: string;
  category: string;
  isAnonymous: boolean;
  author?: PublicAuthor | null;
  createdAt: string;
  slotIndex?: number;
}

export interface CommunityMember {
  id: string;
  name?: string;
  displayName?: string;
  handle: string;
  initials?: string;
  avatarColor?: string;
  department: string;
  year: string;
  role: 'COMMUNITY_OWNER' | 'COMMUNITY_MODERATOR' | 'MEMBER' | 'member' | 'moderator';
  status?: 'JOINED' | 'PENDING';
  joinedAt?: string;
}

export interface Community {
  id: string;
  name: string;
  description: string;
  category: 'department' | 'hostel' | 'club' | 'interest';
  visibility?: 'PUBLIC' | 'PRIVATE';
  purpose?: string;
  department?: string | null;
  hostel?: string | null;
  clubType?: string | null;
  interestTags?: string[];
  logoUrl?: string | null;
  coverUrl?: string | null;
  isActive?: boolean;
  isArchived?: boolean;
  coverGradient?: string;
  memberCount: number;
  isJoined: boolean;
  membershipStatus?: 'JOINED' | 'PENDING' | 'NOT_JOINED';
  myRole?: string | null;
  isPopular?: boolean;
  isRecommended?: boolean;
  rules?: string[];
  members?: CommunityMember[];
  managers?: CommunityMember[];
  announcements?: any[];
  posts?: any[];
}

export interface CommunityMessageAuthor {
  id: string;
  displayName: string;
  initials: string;
  avatarColor: string;
}

export interface CommunityMessage {
  id: string;
  communityId: string;
  author?: CommunityMessageAuthor;
  isAnonymous: boolean;
  text: string;
  imageUrl?: string;
  fileName?: string;
  replyTo?: {
    id: string;
    authorLabel: string;
    text: string;
  };
  reactions: Record<string, number>;
  moderationStatus: ModerationStatus;
  reportedBy: string[];
  timestamp: string;
}

export interface ModerationKeyword {
  id: string;
  word: string;
  category: 'harassment' | 'hate_speech' | 'profanity' | 'doxxing' | 'spam' | 'other';
  severity: 'low' | 'medium' | 'high';
  isEnabled: boolean;
  addedAt: string;
}

export interface AuditLog {
  id: string;
  adminId: string;
  adminName?: string;
  action: string;
  targetId: string;
  details: string;
  timestamp: string;
}

export interface CampusEvent {
  id: string;
  title: string;
  description: string;
  date: string; // YYYY-MM-DD
  time: string;
  venue: string;
  category: 'Workshop' | 'Competition' | 'Cultural' | 'Club Event' | 'Talk' | 'Academic';
  organizer?: string;
  interestedCount?: number;
  interested?: boolean;
  reminderSet?: boolean;
}

export interface DoubtAnswer {
  id: string;
  isAnonymous: boolean;
  author?: PublicAuthor;
  content: string;
  timestamp: string;
  upvotes: number;
  upvotedByMe?: boolean;
  isAccepted?: boolean;
}

export type StudyCategory =
  | 'Programming'
  | 'Mathematics'
  | 'Engineering'
  | 'Theory'
  | 'Labs'
  | 'Assignments'
  | 'Exam Preparation';

export type StudyExperienceCategory =
  | 'Exam Prep'
  | 'Lab Viva'
  | 'Placements'
  | 'Certifications';

export interface StudyExperience {
  id: string;
  category: StudyExperienceCategory;
  title: string;
  content: string;
  courseOrTopic?: string;
  isAnonymous: boolean;
  authorId?: string;
  author?: PublicAuthor;
  timestamp: string;
  likes: number;
  likedByMe?: boolean;
}

export interface StudyDoubt {
  id: string;
  subject: string;
  department: string;
  semester: string;
  category: StudyCategory;
  title: string;
  details: string;
  tags?: string[];
  isAnonymous: boolean;
  isArchived?: boolean;
  authorId?: string;
  author?: PublicAuthor;
  timestamp: string;
  solved: boolean;
  answers: DoubtAnswer[];
}

export type NoteResourceType =
  | 'Handwritten Notes'
  | 'PYQs'
  | 'Lab Manual'
  | 'Slides';

export interface StudyNote {
  id: string;
  title: string;
  subject: string;
  department: string;
  semester: string;
  description: string;
  authorName: string;
  fileType: 'PDF' | 'MD' | 'Deck';
  resourceType?: NoteResourceType;
  fileUrl?: string;
  pages: number;
  downloads: number;
  saved?: boolean;
  reported?: boolean;
  timestamp: string;
  previewText: string;
}

export interface StudyGroup {
  id: string;
  name: string;
  subject: string;
  description: string;
  goal: string;
  memberCount: number;
  maxMembers: number;
  schedule: string;
  joined?: boolean;
}

export interface SeniorQuestion {
  id: string;
  topic: 'Academics' | 'Subjects' | 'College Life' | 'Projects' | 'Career Paths' | 'Skills';
  question: string;
  isAnonymous: boolean;
  author?: PublicAuthor;
  timestamp: string;
  replies: {
    id: string;
    seniorName: string;
    seniorRole: string;
    initials: string;
    answer: string;
    helpfulCount: number;
    markedHelpful?: boolean;
  }[];
}

export interface OpenMicEntry {
  id: string;
  kind: 'Poetry' | 'Story' | 'Photography' | 'Artwork' | 'Creative Writing';
  title: string;
  content: string;
  imageUrl?: string;
  isAnonymous: boolean;
  authorId?: string;
  authorName?: string;
  author?: PublicAuthor;
  likes: number;
  likedByMe?: boolean;
  timestamp: string;
}

export interface AppNotification {
  id: string;
  category: 'Comments' | 'Replies' | 'Likes' | 'Polls' | 'Study' | 'Events' | 'Moderation' | 'Community';
  title: string;
  body: string;
  timestamp: string;
  read: boolean;
  targetSection: NavSection;
}

export interface ModerationReport {
  id: string;
  targetType: 'Post' | 'Comment' | 'Message' | 'Resource' | 'User';
  targetId: string;
  targetSnippet: string;
  reason: string;
  reportedAt: string;
  status: 'Pending' | 'Reviewed' | 'Resolved' | 'Dismissed';
  isAnonymousTarget: boolean;
}

export interface UserAppeal {
  id: string;
  userId: string;
  userName: string;
  reason: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  createdAt: string;
}

export interface UserProfile {
  id: string;
  email?: string;
  collegeEmail?: string;
  registrationNumber?: string;
  officialName?: string;
  dateOfBirth?: string;
  displayName: string;
  role: UserRole;
  strikeCount: number;
  isSuspended: boolean;
  mustChangePassword?: boolean;
  onboardingCompleted?: boolean;
  termsAcceptedVersion?: string;
  termsAcceptedAt?: string;
  handle: string;
  initials: string;
  avatarColor: string;
  department: string;
  semester?: string;
  year: string;
  bio: string;
  interests: string[];
  skills: string[];
  discoverable: boolean;
  defaultAnonymous: boolean;
}
