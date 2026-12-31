import type {
  AppNotification,
  AuditLog,
  CampusEvent,
  Community,
  CommunityMessage,
  CommunityPost,
  ModerationKeyword,
  ModerationReport,
  ModerationStatus,
  OpenMicEntry,
  PostCategory,
  PostComment,
  PublicAuthor,
  ReactionType,
  StudyCategory,
  StudyDoubt,
  StudyNote,
  UserAppeal,
  UserProfile,
  UserRole,
} from '../types';

function makeInitials(name: string): string {
  const parts = (name || 'SR').trim().split(/\s+/);
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'SR';
}

function formatTimeLabel(iso?: string): string {
  if (!iso) return 'Just now';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return d.toLocaleDateString();
}

function mapAuthor(raw: any): PublicAuthor | undefined {
  if (!raw) return undefined;
  const name = raw.displayName || raw.name || 'SRM AP Student';
  return {
    id: raw.id,
    name,
    handle: raw.handle || `@${name.toLowerCase().replace(/\s+/g, '')}`,
    avatarColor: 'bg-sky-100 text-sky-800',
    avatarId: raw.avatarId ?? null,
    initials: makeInitials(name),
    department: raw.department || 'CSE',
    year: raw.year || 'Student',
    verified: true,
  };
}

function mapComment(raw: any): PostComment {
  return {
    id: raw.id,
    isAnonymous: Boolean(raw.isAnonymous),
    isOwnComment: Boolean(raw.isOwnComment),
    author: raw.isAnonymous ? undefined : mapAuthor(raw.author),
    content: raw.content || '',
    timestamp: formatTimeLabel(raw.createdAt),
    likes: Number(raw.likes ?? 0),
    likedByMe: Boolean(raw.likedByMe),
    moderationStatus: ((raw.moderationStatus || 'PUBLISHED').toLowerCase()) as ModerationStatus,
    reportedBy: [],
    attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
    replies: Array.isArray(raw.replies) ? raw.replies.map(mapComment) : [],
  };
}

export function mapBackendOpenMic(raw: any): OpenMicEntry {
  return {
    id: raw.id,
    isOwn: Boolean(raw.isOwn),
    kind: (raw.kind || 'Poetry') as OpenMicEntry['kind'],
    title: raw.title || '',
    content: raw.content || '',
    imageUrl: raw.imageUrl || undefined,
    attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
    isAnonymous: Boolean(raw.isAnonymous),
    author: raw.isAnonymous ? undefined : mapAuthor(raw.author),
    likes: Number(raw.likes ?? 0),
    likedByMe: Boolean(raw.likedByMe),
    reactions: raw.reactions ?? {
      laugh: Number(raw.likes ?? 0),
      fire: 0,
      skull: 0,
    },
    myReaction: (raw.myReaction ?? (raw.likedByMe ? 'laugh' : '')) as '' | 'laugh' | 'fire' | 'skull',
    timestamp: formatTimeLabel(raw.createdAt),
  };
}

export function mapBackendPost(raw: any, currentUserId?: string): CommunityPost {
  const reactions: Partial<Record<ReactionType, number>> = {};
  const recentReactors: NonNullable<CommunityPost['recentReactors']> = [];
  let myReaction: ReactionType | null = (raw.myReaction || null) as ReactionType | null;
  if (Array.isArray(raw.reactions)) {
    for (const r of raw.reactions) {
      const t = r?.type as ReactionType | undefined;
      if (!t) continue;
      reactions[t] = (reactions[t] ?? 0) + 1;
      if (currentUserId && r.userId === currentUserId) {
        myReaction = t;
      }
      if (r.userId && recentReactors.length < 4 && !recentReactors.some((x) => x.userId === r.userId)) {
        const displayName = String(r.displayName || 'Student');
        const initials = displayName
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((part: string) => part[0]?.toUpperCase() || '')
          .join('') || 'ST';
        recentReactors.push({
          userId: String(r.userId),
          type: t,
          displayName,
          department: String(r.department || ''),
          year: String(r.year || ''),
          avatarId: r.avatarId ?? null,
          initials,
        });
      }
    }
  } else if (raw.reactionCounts && typeof raw.reactionCounts === 'object') {
    Object.assign(reactions, raw.reactionCounts);
  } else if (raw.reactions && typeof raw.reactions === 'object') {
    Object.assign(reactions, raw.reactions);
  }
  const countedLikes = Object.values(reactions).reduce((acc, v) => acc + (v || 0), 0);
  const totalLikes = countedLikes > 0 || typeof raw.likes !== 'number' ? countedLikes : Math.max(0, raw.likes);
  const authorObj = raw.isAnonymous ? undefined : mapAuthor(raw.author);
  const imageUrls = Array.isArray(raw.imageUrls) ? raw.imageUrls : [];
  return {
    id: raw.id,
    communityId: raw.communityId || undefined,
    communityName: raw.communityName || undefined,
    category: (raw.category || 'campus_voice') as PostCategory,
    isAnonymous: Boolean(raw.isAnonymous),
    isOwnPost: Boolean(raw.isOwnPost || (currentUserId && raw.author?.id === currentUserId)),
    author: authorObj,
    title: raw.title || undefined,
    content: raw.content || '',
    imageUrl: imageUrls[0],
    imageUrls,
    attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
    tags: Array.isArray(raw.tags) ? raw.tags : [],
    timestamp: formatTimeLabel(raw.createdAt),
    createdAtMs: raw.createdAt ? new Date(raw.createdAt).getTime() : Date.now(),
    likes: totalLikes,
    likedByMe: Boolean(myReaction),
    reactions,
    myReaction,
    recentReactors,
    bookmarked: Boolean(raw.bookmarked),
    bookmarkId: typeof raw.bookmarkId === 'string' ? raw.bookmarkId : undefined,
    bookmarkedAt: typeof raw.bookmarkedAt === 'string' ? raw.bookmarkedAt : undefined,
    commentCount: typeof raw.commentCount === 'number' ? raw.commentCount : undefined,
    replyCount: typeof raw.replyCount === 'number' ? raw.replyCount : undefined,
    shares: 0,
    poll: raw.pollJson || raw.poll || undefined,
    comments: Array.isArray(raw.comments) ? raw.comments.map(mapComment) : [],
    moderationStatus: ((raw.moderationStatus || 'PUBLISHED').toLowerCase()) as ModerationStatus,
    reportedBy: [],
    isArchived: Boolean(raw.isArchived),
    isAnnouncement: Boolean(raw.isAnnouncement),
    isSharedToCampus: Boolean(raw.isSharedToCampus),
    confessionTargetName: raw.confessionTargetName || undefined,
  };
}

export function mapBackendCommunity(raw: any): Community {
  return {
    id: raw.id,
    name: raw.name,
    description: raw.description,
    category: (String(raw.category || 'interest').toLowerCase()) as Community['category'],
    coverGradient: raw.coverUrl || 'from-sky-500 to-indigo-600',
    logoUrl: raw.logoUrl || undefined,
    memberCount: Number(raw.memberCount ?? 0),
    isJoined: Boolean(raw.isJoined),
    isPopular: Number(raw.memberCount ?? 0) >= 1,
    isRecommended: true,
    rules: Array.isArray(raw.rules) ? raw.rules : [],
  };
}

export function mapBackendMessage(raw: any): CommunityMessage {
  const displayName = raw.author?.displayName || 'SRM AP Student';
  return {
    id: raw.id,
    communityId: raw.communityId,
    isAnonymous: Boolean(raw.isAnonymous),
    isOwnMessage: typeof raw.isOwnMessage === 'boolean' ? raw.isOwnMessage : undefined,
    author: raw.isAnonymous || !raw.author
      ? undefined
      : {
          id: raw.author.id,
          displayName,
          initials: makeInitials(displayName),
          avatarColor: 'bg-indigo-100 text-indigo-800',
          avatarId: raw.author.avatarId ?? null,
        },
    text: raw.text || '',
    imageUrl: raw.imageUrl || undefined,
    attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
    fileName: raw.fileName || undefined,
    replyTo: raw.replyTo || undefined,
    reactions: raw.reactions || {},
    reactionRevision:
      typeof raw.reactionRevision === 'number'
        ? raw.reactionRevision
        : Object.values(raw.reactions || {}).reduce<number>((sum, val) => sum + (Number(val) || 0), 0),
    moderationStatus: ((raw.moderationStatus || 'PUBLISHED').toLowerCase()) as ModerationStatus,
    reportedBy: [],
    timestamp: formatTimeLabel(raw.createdAt),
    createdAtMs: raw.createdAt ? Date.parse(raw.createdAt) || Date.now() : Date.now(),
  };
}

export function mapBackendDoubt(raw: any): StudyDoubt {
  return {
    id: raw.id,
    subject: raw.subject,
    department: raw.department,
    semester: raw.semester,
    category: (raw.category || 'Programming') as StudyCategory,
    title: raw.title,
    details: raw.details,
    isAnonymous: Boolean(raw.isAnonymous),
    isOwnDoubt: typeof raw.isOwnDoubt === 'boolean' ? raw.isOwnDoubt : undefined,
    isArchived: Boolean(raw.isArchived),
    authorId: raw.authorId || raw.author?.id || undefined,
    author: raw.isAnonymous ? undefined : mapAuthor(raw.author),
    timestamp: formatTimeLabel(raw.createdAt),
    createdAt: raw.createdAt,
    solved: Boolean(raw.solved),
    attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
    answers: Array.isArray(raw.answers)
      ? raw.answers.map((a: any) => ({
          id: a.id,
          isAnonymous: Boolean(a.isAnonymous),
          isOwnAnswer: typeof a.isOwnAnswer === 'boolean' ? a.isOwnAnswer : undefined,
          author: a.isAnonymous ? undefined : mapAuthor(a.author),
          content: a.content,
          timestamp: formatTimeLabel(a.createdAt),
          createdAt: a.createdAt,
          upvotes: Number(a.upvotes ?? 0),
          isAccepted: Boolean(a.isAccepted),
          attachments: Array.isArray(a.attachments) ? a.attachments : [],
        }))
      : [],
  };
}

export function mapBackendNote(raw: any): StudyNote {
  return {
    id: raw.id,
    title: raw.title,
    subject: raw.subject,
    department: raw.department,
    semester: raw.semester,
    description: raw.description,
    authorName: raw.authorName || raw.uploader?.displayName || 'SRM AP Student',
    fileType: (raw.fileType || 'PDF') as StudyNote['fileType'],
    fileUrl: raw.fileUrl || undefined,
    pages: 1,
    downloads: Number(raw.downloads ?? 0),
    timestamp: formatTimeLabel(raw.createdAt),
    previewText: raw.previewText || '',
  };
}

export function mapBackendEvent(raw: any): CampusEvent {
  return {
    id: raw.id,
    title: raw.title,
    description: raw.description,
    date: raw.date,
    time: raw.time,
    venue: raw.venue,
    category: (raw.category || 'Workshop') as CampusEvent['category'],
    organizer: raw.organizer || 'SRM AP',
    interestedCount: Number(raw.interestedCount ?? 0),
    interested: Boolean(raw.interested),
    reminderSet: Boolean(raw.reminderSet),
  };
}

export function mapBackendNotification(raw: any): AppNotification {
  return {
    id: raw.id,
    category: (raw.category || 'Comments') as AppNotification['category'],
    title: raw.title,
    body: raw.body,
    timestamp: formatTimeLabel(raw.createdAt),
    read: Boolean(raw.read),
    targetSection: raw.targetSection || undefined,
    publicActor: raw.isAnonymous === false && raw.publicActor?.id ? mapAuthor(raw.publicActor) : undefined,
    createdAt: raw.createdAt,
  };
}

export function mapBackendKeyword(raw: any): ModerationKeyword {
  return {
    id: raw.id,
    word: raw.word,
    category: (raw.category || 'other') as ModerationKeyword['category'],
    severity: (String(raw.severity || 'medium').toLowerCase()) as ModerationKeyword['severity'],
    isEnabled: Boolean(raw.isEnabled),
    addedAt: formatTimeLabel(raw.addedAt),
  };
}

export function mapBackendReport(raw: any): ModerationReport {
  const statusMap: Record<string, ModerationReport['status']> = {
    PENDING: 'Pending',
    REVIEWED: 'Reviewed',
    RESOLVED: 'Resolved',
    ESCALATED: 'Escalated',
    DISMISSED: 'Dismissed',
  };
  return {
    id: raw.id,
    targetType: (raw.targetType || 'Post') as ModerationReport['targetType'],
    targetId: raw.targetId,
    targetSnippet: raw.snippet || raw.targetSnippet || '',
    reason: raw.reason || '',
    reportedAt: formatTimeLabel(raw.createdAt),
    status: statusMap[String(raw.status || 'PENDING').toUpperCase()] || 'Pending',
    isAnonymousTarget: Boolean(raw.isAnonymousTarget),
    severity: raw.severity || 'MEDIUM',
    communityId: raw.communityId ?? null,
    communityName: raw.communityName ?? null,
    reportedUserId: raw.reportedUserId ?? null,
    reportedUser: raw.reportedUser ?? null,
    assignedAdminId: raw.assignedAdminId ?? null,
    resolvedById: raw.resolvedById ?? null,
    resolvedByName: raw.resolvedByName ?? null,
    reporterName: raw.reporterName ?? null,
    resolutionAction: raw.resolutionAction ?? null,
    resolutionReason: raw.resolutionReason ?? null,
    resolvedAt: raw.resolvedAt ?? null,
  };
}

export function mapBackendAppeal(raw: any): UserAppeal {
  return {
    id: raw.id,
    userId: raw.userId,
    userName: raw.userName || 'Student',
    reason: raw.reason,
    createdAt: formatTimeLabel(raw.createdAt),
    status: (raw.status || 'Pending') as UserAppeal['status'],
  };
}

export function mapBackendAuditLog(raw: any): AuditLog {
  return {
    id: raw.id,
    adminId: raw.adminId,
    adminName: raw.adminName || 'Deleted User',
    targetOwnerName: raw.targetOwnerName || undefined,
    reporterName: raw.reporterName || undefined,
    action: raw.action,
    targetId: raw.targetId,
    details: raw.details,
    timestamp: formatTimeLabel(raw.createdAt),
  };
}

export function mapBackendUser(raw: any): UserProfile {
  return {
    id: raw.id,
    email: raw.email || undefined,
    collegeEmail: raw.collegeEmail || undefined,
    registrationNumber: raw.registrationNumber || undefined,
    officialName: raw.officialName || undefined,
    dateOfBirth: raw.dateOfBirth || undefined,
    displayName: raw.displayName || 'SRM AP Student',
    role: (String(raw.role || 'student').toLowerCase()) as UserRole,
    strikeCount: Number(raw.strikeCount ?? 0),
    isSuspended: Boolean(raw.isSuspended),
    mustChangePassword: Boolean(raw.mustChangePassword),
    onboardingCompleted: Boolean(raw.onboardingCompleted),
    termsAcceptedVersion: raw.termsAcceptedVersion || undefined,
    termsAcceptedAt: raw.termsAcceptedAt || undefined,
    handle: raw.handle || '@student',
    initials: makeInitials(raw.displayName || 'SRM'),
    avatarColor: 'bg-sky-100 text-sky-800',
    avatarId: raw.avatarId ?? null,
    profileSetupState: raw.profileSetupState ?? null,
    department: raw.department || 'CSE',
    semester: raw.semester || 'Sem 1',
    year: raw.year || '1st Year',
    bio: raw.bio || '',
    interests: Array.isArray(raw.interests) ? raw.interests : [],
    skills: Array.isArray(raw.skills) ? raw.skills : [],
    discoverable: raw.discoverable ?? true,
    defaultAnonymous: Boolean(raw.defaultAnonymous),
    displayNameChangeCount: Number(raw.displayNameChangeCount ?? 0),
  };
}
