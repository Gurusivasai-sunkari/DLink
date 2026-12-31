export type RecoveryRole = 'student' | 'admin' | 'super_admin' | string;

export interface ReconnectRecoveryInput {
  role: RecoveryRole;
  activeSection: string;
  activeChatId: string | null;
  isHidden: boolean;
  funZoneLoaded: boolean;
  studyHubLoaded: boolean;
  notesLoaded?: boolean;
  savedSubTab?: string;
  studySubTab?: string;
}

export interface ReconnectRecoveryPlan {
  notifications: boolean;
  communities: boolean;
  feedHead: boolean;
  activeChat: boolean;
  funZone: boolean;
  studyHub: boolean;
  studyExperiences: boolean;
  saved: boolean;
  savedNotes: boolean;
  adminReports: boolean;
  deferred: boolean;
}

/**
 * Prioritizes active-chat recovery ([150ms, 1000ms]) while spreading
 * non-chat reconnect traffic across [200ms, 4200ms] to eliminate 1s bursts.
 */
export function computeReconnectDelayMs(
  hasActiveChat: boolean,
  jitterFn: () => number = Math.random,
): number {
  const raw = jitterFn();
  const safe = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1) : 0;
  return hasActiveChat
    ? 150 + Math.floor(safe * 850)
    : 200 + Math.floor(safe * 4000);
}

/**
 * Role-, route-, and visibility-aware reconnect recovery planner (REVIEW-11B.1 Item 07).
 *
 * Eliminates reconnect HTTP amplification by recovering only what is relevant to
 * the authenticated role, visible route, and active chat — while always deferring
 * nonessential work when the tab is hidden until visibility returns.
 */
export function planReconnectRecovery(input: ReconnectRecoveryInput): ReconnectRecoveryPlan {
  if (input.isHidden) {
    return {
      notifications: false,
      communities: false,
      feedHead: false,
      activeChat: false,
      funZone: false,
      studyHub: false,
      studyExperiences: false,
      saved: false,
      savedNotes: false,
      adminReports: false,
      deferred: true,
    };
  }

  const role = String(input.role || 'student').toLowerCase();
  const section = String(input.activeSection || 'home').toLowerCase();

  // Super Admin never recovers student feed or student community chatter.
  if (role === 'super_admin') {
    return {
      notifications: true,
      communities: false,
      feedHead: false,
      activeChat: false,
      funZone: false,
      studyHub: false,
      studyExperiences: false,
      saved: false,
      savedNotes: false,
      adminReports: true,
      deferred: false,
    };
  }

  // Ordinary Admin viewing the Admin portal recovers notifications/moderation only.
  if (role === 'admin' && section === 'admin') {
    return {
      notifications: true,
      communities: false,
      feedHead: false,
      activeChat: false,
      funZone: false,
      studyHub: false,
      studyExperiences: false,
      saved: false,
      savedNotes: false,
      adminReports: true,
      deferred: false,
    };
  }

  if (section === 'home') {
    return {
      notifications: true,
      communities: true,
      feedHead: true,
      activeChat: false,
      funZone: false,
      studyHub: false,
      studyExperiences: false,
      saved: false,
      savedNotes: false,
      adminReports: false,
      deferred: false,
    };
  }

  if (section === 'communities') {
    return {
      notifications: true,
      communities: true,
      feedHead: false,
      activeChat: Boolean(input.activeChatId),
      funZone: false,
      studyHub: false,
      studyExperiences: false,
      saved: false,
      savedNotes: false,
      adminReports: false,
      deferred: false,
    };
  }

  if (section === 'study-hub') {
    const sub = input.studySubTab?.toLowerCase();
    const isExp = sub === 'experiences';
    const isDoubts = sub === 'doubts';
    return {
      notifications: true,
      communities: false,
      feedHead: false,
      activeChat: false,
      funZone: false,
      studyHub: isExp ? false : input.studyHubLoaded,
      studyExperiences: isDoubts ? false : true,
      saved: false,
      savedNotes: isDoubts || isExp ? false : Boolean(input.notesLoaded),
      adminReports: false,
      deferred: false,
    };
  }

  if (section === 'saved') {
    const sub = input.savedSubTab?.toLowerCase();
    return {
      notifications: true,
      communities: false,
      feedHead: false,
      activeChat: false,
      funZone: false,
      studyHub: false,
      studyExperiences: false,
      saved: sub !== 'notes',
      savedNotes: sub === 'posts' ? false : Boolean(input.notesLoaded),
      adminReports: false,
      deferred: false,
    };
  }

  if (section === 'fun-zone') {
    return {
      notifications: true,
      communities: false,
      feedHead: false,
      activeChat: false,
      funZone: input.funZoneLoaded,
      studyHub: false,
      studyExperiences: false,
      saved: false,
      savedNotes: false,
      adminReports: false,
      deferred: false,
    };
  }

  if (section === 'profile') {
    return {
      notifications: true,
      communities: false,
      feedHead: false,
      activeChat: false,
      funZone: false,
      studyHub: false,
      studyExperiences: false,
      saved: true,
      savedNotes: false,
      adminReports: false,
      deferred: false,
    };
  }

  // Default for other secondary routes (notifications, post-detail, search, etc.):
  // preserve unread inbox + community membership without firing unrelated feed ranking.
  return {
    notifications: true,
    communities: true,
    feedHead: false,
    activeChat: false,
    funZone: false,
    studyHub: false,
    studyExperiences: false,
    saved: false,
    savedNotes: false,
    adminReports: false,
    deferred: false,
  };
}
