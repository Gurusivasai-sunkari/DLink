export type UserRole = 'student' | 'admin';

export type NavSection =
  | 'home'
  | 'community'
  | 'fun-zone'
  | 'study-hub'
  | 'engagement'
  | 'utilities'
  | 'saved'
  | 'profile'
  | 'notifications'
  | 'search'
  | 'settings'
  | 'admin'
  | 'access-denied'
  | 'dev-admin';

export type PostCategory =
  | 'General'
  | 'Campus Life'
  | 'Opinions'
  | 'Confessions'
  | 'Questions'
  | 'Events'
  | 'Achievements'
  | 'Random Talks'
  | 'Campus Stories';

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

export interface CommentReply {
  id: string;
  isAnonymous: boolean;
  author?: PublicAuthor;
  content: string;
  timestamp: string;
  likes: number;
  likedByMe?: boolean;
}

export interface PostComment {
  id: string;
  isAnonymous: boolean;
  author?: PublicAuthor;
  content: string;
  timestamp: string;
  likes: number;
  likedByMe?: boolean;
  replies: CommentReply[];
}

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
  isAnonymous: boolean;
  /** Only populated when isAnonymous is false; omitted/ignored for anonymous posts in public UI */
  author?: PublicAuthor;
  category: PostCategory;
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
  isHotTake?: boolean;
  isFunZone?: boolean;
  moderationStatus?: 'approved' | 'under_review' | 'flagged';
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

export interface CampusEvent {
  id: string;
  title: string;
  category: 'Workshop' | 'Competition' | 'Cultural' | 'Club Event' | 'Talk';
  dateLabel: string;
  countdown: string;
  location: string;
  organizer: string;
  description: string;
  interestedCount: number;
  interested?: boolean;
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
  targetType: 'Post' | 'Comment' | 'User';
  targetId: string;
  targetSnippet: string;
  reason: string;
  reportedAt: string;
  status: 'Pending' | 'Reviewed' | 'Resolved' | 'Dismissed';
  isAnonymousTarget: boolean;
}

export interface UserProfile {
  id: string;
  role: UserRole;
  name: string;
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
