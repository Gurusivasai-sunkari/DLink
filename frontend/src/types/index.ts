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
  | 'access-denied'
  | 'terms'
  | 'privacy'
  | 'not-found';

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
  avatarId?: string | null;
  initials: string;
  department: string;
  year: string;
  verified?: boolean;
}

export interface MediaAttachmentItem {
  id: string;
  mediaId: string;
  kind: 'image' | 'video' | 'document';
  mimeType: string;
  sizeBytes: number;
  url: string | null;
  originalUrl: string | null;
  thumbnailUrl?: string | null;
  width?: number | null;
  height?: number | null;
  durationSeconds?: number | null;
}

export interface PostComment {
  id: string;
  isAnonymous: boolean;
  isOwnComment?: boolean;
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
  attachments?: MediaAttachmentItem[];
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

export interface PostReactor {
  userId: string;
  type: ReactionType;
  displayName: string;
  department?: string;
  year?: string;
  avatarId?: string | null;
  initials: string;
  avatarColor?: string;
}

export interface CommunityPost {
  id: string;
  communityId?: string;
  communityName?: string;
  category: PostCategory;
  isAnonymous: boolean;
  isOwnDoubt?: boolean;
  recentReactors?: PostReactor[];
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
  mediaIds?: string[];
  clientSubmissionId?: string;
  attachments?: MediaAttachmentItem[];
  tags: string[];
  timestamp: string;
  createdAtMs: number;
  likes: number;
  likedByMe?: boolean;
  reactions?: Partial<Record<ReactionType, number>>;
  myReaction?: ReactionType | null;
  bookmarked?: boolean;
  /** Saved ordering belongs to the bookmark relationship, never publication age. */
  bookmarkId?: string;
  bookmarkedAt?: string;
  commentCount?: number;
  replyCount?: number;
  shares: number;
  poll?: PollData;
  comments: PostComment[];
  moderationStatus: ModerationStatus;
  reportedBy: string[];
  isAnnouncement?: boolean;
  isSharedToCampus?: boolean;
  confessionTargetName?: string;
}

export interface OfficialHashtag {
  id: string;
  slug: string;
  displayName: string;
  isOfficial: boolean;
  status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
  usageCount?: number;
  createdAt?: string;
  updatedAt?: string;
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
  responseCount?: number;
  leftLabel?: string;
  rightLabel?: string;
  leftVotes?: number;
  rightVotes?: number;
  totalVotes?: number;
  voted?: '' | 'left' | 'right';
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
  avatarId?: string | null;
}

export interface CommunityMessage {
  id: string;
  communityId: string;
  author?: CommunityMessageAuthor;
  isAnonymous: boolean;
  isOwnMessage?: boolean;
  text: string;
  imageUrl?: string;
  mediaIds?: string[];
  clientSubmissionId?: string;
  attachments?: MediaAttachmentItem[];
  fileName?: string;
  replyTo?: {
    id: string;
    authorLabel: string;
    text: string;
  };
  reactions: Record<string, number>;
  reactionRevision?: number;
  moderationStatus: ModerationStatus;
  reportedBy: string[];
  timestamp: string;
  createdAtMs?: number;
}

export interface ModerationKeyword {
  id: string;
  word: string;
  language?: 'en' | 'te' | 'hi';
  source?: 'BUILT_IN' | 'CUSTOM';
  classification?: 'SEVERE_ABUSE' | 'TARGETED_HARASSMENT' | 'MILD_PROFANITY';
  category: 'harassment' | 'hate_speech' | 'profanity' | 'doxxing' | 'spam' | 'other';
  severity: 'low' | 'medium' | 'high';
  isEnabled: boolean;
  addedAt: string;
}

export interface AuditLog {
  id: string;
  adminId: string;
  adminName?: string;
  targetOwnerName?: string;
  reporterName?: string;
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
  isOwnAnswer?: boolean;
  author?: PublicAuthor;
  content: string;
  timestamp: string;
  createdAt?: string;
  upvotes: number;
  upvotedByMe?: boolean;
  isAccepted?: boolean;
  attachments?: MediaAttachmentItem[];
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

export interface StudyExperienceReply {
  id: string;
  experienceId: string;
  content: string;
  isAnonymous: boolean;
  isOwn?: boolean;
  createdAt: string;
  author?: PublicAuthor;
}

export interface StudyExperience {
  id: string;
  category: StudyExperienceCategory;
  title: string;
  content: string;
  courseOrTopic?: string;
  isAnonymous: boolean;
  isOwn?: boolean;
  authorId?: string;
  author?: PublicAuthor;
  timestamp: string;
  createdAt?: string;
  likes: number;
  likedByMe?: boolean;
  replyCount?: number;
  moderationStatus?: string;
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
  isOwnDoubt?: boolean;
  isArchived?: boolean;
  authorId?: string;
  author?: PublicAuthor;
  timestamp: string;
  createdAt?: string;
  solved: boolean;
  attachments?: MediaAttachmentItem[];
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
  attachments?: MediaAttachmentItem[];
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
  isOwn?: boolean;
  kind: 'Poetry' | 'Story' | 'Photography' | 'Artwork' | 'Creative Writing';
  title: string;
  content: string;
  imageUrl?: string;
  mediaIds?: string[];
  clientSubmissionId?: string;
  attachments?: MediaAttachmentItem[];
  isAnonymous: boolean;
  authorId?: string;
  authorName?: string;
  author?: PublicAuthor;
  likes: number;
  likedByMe?: boolean;
  reactions?: { laugh: number; fire: number; skull: number };
  myReaction?: '' | 'laugh' | 'fire' | 'skull';
  timestamp: string;
}

export interface AppNotification {
  id: string;
  category: 'Comments' | 'Replies' | 'Likes' | 'Polls' | 'Study' | 'Events' | 'Moderation' | 'Community';
  title: string;
  body: string;
  timestamp: string;
  read: boolean;
  targetSection?: NavSection;
  createdAt?: string;
  publicActor?: PublicAuthor;
}

export interface ModerationReport {
  id: string;
  targetType: 'Post' | 'Comment' | 'Message' | 'CommunityMessage' | 'Resource' | 'User' | 'StudyExperience' | 'StudyExperienceReply' | 'StudyDoubt' | 'DoubtAnswer' | 'DailyQuestionResponse' | 'DailyQuestionReply';
  targetId: string;
  targetSnippet: string;
  reason: string;
  reportedAt: string;
  status: 'Pending' | 'Reviewed' | 'Resolved' | 'Escalated' | 'Dismissed';
  isAnonymousTarget: boolean;
  severity?: 'LOW' | 'MEDIUM' | 'HIGH';
  communityId?: string | null;
  communityName?: string | null;
  reportedUserId?: string | null;
  reportedUser?: {
    id: string;
    displayName: string;
    registrationNumber?: string | null;
    handle?: string | null;
    activePinkSlipCount: number;
    isSuspended: boolean;
    pinkSlips: Array<{
      id: string;
      slipNumber: number;
      reason: string;
      status: string;
      reportId?: string | null;
      createdAt: string;
    }>;
  } | null;
  assignedAdminId?: string | null;
  resolvedById?: string | null;
  resolvedByName?: string | null;
  reporterName?: string | null;
  resolutionAction?: string | null;
  resolutionReason?: string | null;
  resolvedAt?: string | null;
}

export interface DisplayNameRequest {
  id: string;
  userId: string;
  userHandle?: string | null;
  registrationNumber?: string | null;
  previousName: string;
  requestedName: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  decisionReason?: string | null;
  createdAt: string;
  reviewedAt?: string | null;
}

export interface PinkSlip {
  id: string;
  userId: string;
  userName?: string;
  userRegNo?: string | null;
  userSuspended?: boolean;
  issuedById: string;
  issuedByName?: string;
  slipNumber: 1 | 2 | 3;
  reason: string;
  status: 'ACTIVE' | 'EXPIRED' | 'REVERSED';
  reportId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  reversedReason?: string | null;
  reversedAt?: string | null;
  createdAt: string;
}

export interface EnforcementStudent {
  id: string;
  displayName: string;
  registrationNumber?: string | null;
  handle: string;
  department: string;
  role: UserRole;
  strikeCount: number;
  isSuspended: boolean;
  requiresSuperAdminReview: boolean;
  pinkSlips: PinkSlip[];
  appeals: Array<{
    id: string;
    targetType?: string | null;
    targetId?: string | null;
    reason: string;
    status: string;
    decisionReason?: string | null;
    createdAt: string;
  }>;
}

export interface PlatformAnnouncement {
  id: string;
  title: string;
  content: string;
  communityId?: string | null;
  authorName?: string;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  publishedAt?: string | null;
  createdAt: string;
}

export interface GovernanceOverview {
  pendingReports: number;
  escalatedReports: number;
  resolvedReports: number;
  activeAdmins: number;
  activeModerators: number;
  pendingDisplayNameRequests: number;
  activePinkSlips: number;
  pendingAppeals: number;
  dictionaryCount: number;
  recentActions: {
    id: string;
    adminName: string;
    action: string;
    details: string;
    createdAt: string;
  }[];
}

export interface StaffAccount {
  id: string;
  displayName: string;
  registrationNumber?: string | null;
  department: string;
  role: string;
  isSuspended: boolean;
  hasPortalPassword: boolean;
  createdAt: string;
  updatedAt: string;
  assignedCommunities: {
    communityId: string;
    communityName: string;
    role: string;
  }[];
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
  avatarId?: string | null;
  profileSetupState?: 'completed' | 'skipped' | null;
  department: string;
  semester?: string;
  year: string;
  bio: string;
  interests: string[];
  skills: string[];
  discoverable: boolean;
  defaultAnonymous: boolean;
  displayNameChangeCount?: number;
}

export interface ProfileStats {
  myPostsCount: number;
  archivedCount: number;
  savedCount: number;
}

export type AppealTargetType =
  | 'POST_REMOVAL'
  | 'COMMENT_REMOVAL'
  | 'PINK_SLIP'
  | 'ACCOUNT_SUSPENSION';

export interface EligibleModerationAction {
  targetType: AppealTargetType;
  targetId: string;
  title: string;
  detail: string;
  createdAt: string;
  hasPendingAppeal: boolean;
}

export interface UserAppealRecord {
  id: string;
  targetType?: AppealTargetType | null;
  targetId?: string | null;
  reason: string;
  status: string;
  decisionReason?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
}
