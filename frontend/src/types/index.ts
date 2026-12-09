export type UserRole = 'student' | 'admin';

export type NavSection =
  | 'home'
  | 'communities'
  | 'study-hub'
  | 'discover'
  | 'calendar'
  | 'admin'
  | 'saved'
  | 'profile'
  | 'notifications'
  | 'search'
  | 'settings'
  | 'access-denied'
  | 'dev-admin';

export type PostCategory =
  | 'campus_voice'
  | 'opinion'
  | 'confession'
  | 'experience'
  | 'poll';

export type ModerationStatus = 'published' | 'pending_review' | 'removed';

export type CampusMood =
  | 'Happy'
  | 'Excited'
  | 'Chill'
  | 'Tired'
  | 'Stressed'
  | 'Motivated';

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
  /** Stored for authorized admin moderation visibility only; never exposed publicly */
  realAuthorId: string;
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
  category: PostCategory;
  isAnonymous: boolean;
  /** Stored for authorized admin moderation visibility only; never exposed in student UI */
  realAuthorId: string;
  /** Only populated/rendered when isAnonymous is false */
  author?: PublicAuthor;
  title?: string;
  content: string;
  imageUrl?: string;
  tags: string[];
  timestamp: string;
  createdAtMs: number;
  likes: number;
  likedByMe?: boolean;
  bookmarked?: boolean;
  shares: number;
  poll?: PollData;
  comments: PostComment[];
  moderationStatus: ModerationStatus;
  reportedBy: string[];
}

export interface Community {
  id: string;
  name: string;
  description: string;
  category: 'department' | 'hostel' | 'club' | 'interest';
  memberCount: number;
  isJoined: boolean;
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
  author: CommunityMessageAuthor;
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
  severity: 'low' | 'medium' | 'high';
  addedAt: string;
}

export interface AuditLog {
  id: string;
  adminId: string;
  action: string;
  targetId: string;
  details: string;
  timestamp: string;
}

export interface CampusEvent {
  id: string;
  title: string;
  description: string;
  date: string;
  time: string;
  venue: string;
  category: 'Workshop' | 'Competition' | 'Cultural' | 'Club Event' | 'Talk' | 'Academic';
  organizer?: string;
  interestedCount?: number;
  interested?: boolean;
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

export interface StudyDoubt {
  id: string;
  subject: string;
  category: StudyCategory;
  title: string;
  details: string;
  isAnonymous: boolean;
  author?: PublicAuthor;
  timestamp: string;
  solved: boolean;
  answers: DoubtAnswer[];
}

export interface StudyNote {
  id: string;
  title: string;
  subject: string;
  description: string;
  authorName: string;
  fileType: 'PDF' | 'MD' | 'Deck';
  pages: number;
  downloads: number;
  saved?: boolean;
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

export interface TeamListing {
  id: string;
  title: string;
  type: 'Hackathon' | 'Project' | 'Competition' | 'Startup Idea' | 'Creative';
  description: string;
  requiredSkills: string[];
  teamSize: number;
  membersNeeded: number;
  postedBy: PublicAuthor;
  timestamp: string;
  interested?: boolean;
}

export interface LostFoundItem {
  id: string;
  type: 'Lost' | 'Found';
  title: string;
  location: string;
  date: string;
  description: string;
  contactHint: string;
  resolved?: boolean;
}

export interface CampusIdea {
  id: string;
  title: string;
  description: string;
  category: 'Campus Life' | 'Academics' | 'Food & Hostels' | 'Tech & Wi-Fi' | 'Sustainability';
  votes: number;
  votedByMe?: boolean;
  status: 'Submitted' | 'Under Review' | 'In Progress' | 'Implemented';
  isAnonymous: boolean;
  author?: PublicAuthor;
  timestamp: string;
}

export interface OpenMicEntry {
  id: string;
  kind: 'Poetry' | 'Story' | 'Photography' | 'Artwork' | 'Creative Writing';
  title: string;
  content: string;
  imageUrl?: string;
  isAnonymous: boolean;
  author?: PublicAuthor;
  likes: number;
  likedByMe?: boolean;
  timestamp: string;
}

export interface AppNotification {
  id: string;
  category: 'Comments' | 'Replies' | 'Likes' | 'Polls' | 'Study Groups' | 'Events' | 'Teams' | 'Helpful Answers' | 'Community';
  title: string;
  body: string;
  timestamp: string;
  read: boolean;
  targetSection: NavSection;
}

export interface ModerationReport {
  id: string;
  targetType: 'Post' | 'Comment' | 'Message' | 'User';
  targetId: string;
  targetSnippet: string;
  reason: string;
  reportedAt: string;
  status: 'Pending' | 'Reviewed' | 'Resolved' | 'Dismissed';
  isAnonymousTarget: boolean;
}

export interface UserProfile {
  id: string;
  displayName: string;
  role: UserRole;
  strikeCount: number;
  isSuspended: boolean;
  handle: string;
  initials: string;
  avatarColor: string;
  department: string;
  year: string;
  bio: string;
  interests: string[];
  skills: string[];
  discoverable: boolean;
  defaultAnonymous: boolean;
  streakDays: number;
  selectedMood?: CampusMood;
}
