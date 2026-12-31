import { claimChatArrival, isUnreadChatArrival } from './services/communityUnread';
import {
  createReactionBaselineTracker,
  createReactionSequencer,
  createSerializedTargetQueue,
  resolveReactionErrorOutcome,
} from './services/reactionOrdering';
import {
  acceptArchiveEventVersion,
  consumePendingOwnedPost,
  purgePostFromFeedCache,
  recordPendingOwnedPost,
  resolveRecoveryCursor,
} from './services/feedEventGuards';
import {
  classifyFeedError,
  createFeedCursorGuard,
  createFeedRetryCoordinator,
} from './services/feedErrorRecovery';
import {
  resolveExplicitSuspendState,
  shouldSurfaceAnnouncement,
  type AnnouncementEventPayload,
} from './services/adminActions';
import {
  applyBulkNotificationFallback,
  resolveFunZoneScheduleRefresh,
  type FunZoneSchedulePayload,
} from './services/startupSync';
import {
  applyIncomingChatMessage,
  clearDeletedChatMessage,
  mergeChatReactionCounts,
  reconcileSentChatAck,
} from './services/communityChat';
import { useLocalStorage } from './hooks/useLocalStorage';
import { listenFunZoneContent, loadFunZoneContent, publishFunMetadata } from './services/funZoneContent';
import { funZoneUnseen } from './services/funZoneUnseen';
import { useNavigationScroll, useViewState } from './hooks/useNavigationState';
import { navigationState } from './services/navigationState';
import { createSavedPosts, withSavedCommentTotals, type BookmarkConfirmation } from './services/savedPosts';
import { FullscreenImageViewer } from './components/media/FullscreenImageViewer';
import { imageViewer } from './components/media/imageViewerState';
import { normalizeSearchQuery } from './services/remoteSearch';
import { createInFlightReads, createRecoveryCycle, isCancelledRead } from './services/inFlightReads';
import {
  computeReconnectDelayMs,
  planReconnectRecovery,
} from './services/realtimeRecoveryPolicy';
import {
  createKeyedTimerRegistry,
  planArchiveEventAction,
  shouldRefreshModuleOnEvent,
} from './services/realtimeEventPolicy';
import {
  claimFeedPage, emptyFeedBoundary, feedBoundary, feedKey, feedReadArgs, flushPendingFeedPosts,
  matchesFeedScope, mergeChatHistory, mergeRecoveryRecords,
  normalizeFeedTag, ownFeedRequest, queueIncomingFeedPost, reconcileFeedPosts, wireFeedPage,
  type FeedBoundary,
} from './services/feedReconciliation';
import type { ForYouHighlight } from './types';
import { Suspense, lazy, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  CURRENT_USER,
  INITIAL_AUDIT_LOGS as DEMO_AUDIT_LOGS,
  INITIAL_COMMUNITIES as DEMO_COMMUNITIES,
  INITIAL_COMMUNITY_MESSAGES as DEMO_COMMUNITY_MESSAGES,
  INITIAL_DOUBTS as DEMO_DOUBTS,
  INITIAL_MODERATION_KEYWORDS as DEMO_MODERATION_KEYWORDS,
  INITIAL_NOTES as DEMO_NOTES,
  INITIAL_NOTIFICATIONS as DEMO_NOTIFICATIONS,
  INITIAL_OPEN_MIC as DEMO_OPEN_MIC,
  INITIAL_POSTS as DEMO_POSTS,
  INITIAL_REPORTS as DEMO_REPORTS,
  STUDENTS,
} from './data/mockData';
import type {
  AppNotification,
  AuditLog,
  Community,
  CommunityMessage,
  CommunityPost,
  ModerationKeyword,
  ModerationReport,
  ModerationStatus,
  NavSection,
  OpenMicEntry,
  PostCategory,
  PostComment,
  PublicAuthor,
  ReactionType,
  StudyDoubt,
  StudyNote,
  UserAppeal,
  UserProfile,
  UserRole,
} from './types';
import { currentPostAccess, revokeContentMedia, revokePost, markPostDeleted } from './services/contentRevocation';
import { currentRoomAccess, revokeRoom, roomAllowsPost } from './services/resourceAccess';
import { denialStatus, scheduleSessionWork, sessionBoundary, writeBounded } from './services/sessionBoundary';
import { communityDetailPortalCache, ownProfilePortalCache } from './services/portalCache';
import { purgeLegacyUserStorage, readSavedNoteIds, writeSavedNoteIds } from './services/sessionStoragePolicy';
import { authStorage, isDemoModeEnabled, mockAuthService } from './features/auth/mockAuth';
import {
  canAccessSection,
  getPathForSection,
  isAdminRole,
  parseCommunityLocationState,
  parsePostIdFromLocation,
  parseProfileUserIdFromLocation,
  parseSectionFromLocation,
} from './features/auth/roleAccess';
import {
  ApiError,
  apiClient,
  isBackendConfigured,
  invalidateCommunityDetails,
  invalidateFeedReads,
  invalidateSavedReads,
  resolvePrivateMediaUrl,
  setUnauthorizedHandler,
} from './services/api';
import { realtimeClient } from './services/realtime';
import {
  mapBackendAppeal,
  mapBackendAuditLog,
  mapBackendCommunity,
  mapBackendDoubt,
  mapBackendKeyword,
  mapBackendMessage,
  mapBackendNote,
  mapBackendNotification,
  mapBackendOpenMic,
  mapBackendPost,
  mapBackendReport,
  mapBackendUser,
} from './services/mappers';
import {
  createMutationLocks, createToggleIntents, deleteWithReconciliation, findComment,
  createReplyDeletions, settleReplyDeletion, withoutReplies, insertConfirmed, insertConfirmedComment, retainAtPosition, updateComment, withReaction, projectInbox, applyRemoteNotificationRead, applyRemoteNotificationDelete, runOwnedSubmission, validPostReply, visibleMutationPosts,
} from './services/mutationOwnership';
import { AppLayout } from './layouts/AppLayout';
import { ReportModal } from './components/ReportModal';
import { ShareSheetModal } from './components/ShareSheetModal';
import { ToastBanner, type ToastMessage } from './components/Toast';
import { TopLoadingBar } from './components/ui/TopLoadingBar';
import { loadingProgress } from './utils/loadingProgress';
import { type FeedFilter } from './pages/HomePage';
import { sharePost, type SharePayload } from './utils/share';

const HomePage = lazy(() => import('./pages/HomePage').then((m) => ({ default: m.HomePage })));
const CreatePostModal = lazy(() =>
  import('./components/CreatePostModal').then((m) => ({ default: m.CreatePostModal }))
);
const LandingPage = lazy(() => import('./pages/LandingPage').then((m) => ({ default: m.LandingPage })));
const CommunitiesPage = lazy(() =>
  import('./pages/CommunitiesPage').then((m) => ({ default: m.CommunitiesPage }))
);
const StudyHubPage = lazy(() =>
  import('./features/study-hub/StudyHubPage').then((m) => ({ default: m.StudyHubPage }))
);
const FunZonePage = lazy(() =>
  import('./features/fun-zone/FunZonePage').then((m) => ({ default: m.FunZonePage }))
);
const OnboardingPage = lazy(() =>
  import('./pages/OnboardingPage').then((m) => ({ default: m.OnboardingPage }))
);
const ProfilePage = lazy(() =>
  import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage }))
);
const PostDetailPage = lazy(() =>
  import('./pages/PostDetailPage').then((m) => ({ default: m.PostDetailPage }))
);
const SearchPage = lazy(() => import('./pages/SearchPage').then((m) => ({ default: m.SearchPage })));
const NotificationsPage = lazy(() =>
  import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage }))
);
const SavedPage = lazy(() => import('./pages/SavedPage').then((m) => ({ default: m.SavedPage })));
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const AdminPage = lazy(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })));
const SuperAdminConsole = lazy(() =>
  import('./pages/SuperAdminConsole').then((m) => ({ default: m.SuperAdminConsole }))
);
const AdminLoginPage = lazy(() =>
  import('./pages/AdminLoginPage').then((m) => ({ default: m.AdminLoginPage }))
);
const AccessDeniedPage = lazy(() =>
  import('./pages/AccessDeniedPage').then((m) => ({ default: m.AccessDeniedPage }))
);
const TermsPage = lazy(() =>
  import('./pages/TermsPage').then((m) => ({ default: m.TermsPage }))
);
const PrivacyPage = lazy(() =>
  import('./pages/PrivacyPage').then((m) => ({ default: m.PrivacyPage }))
);
const NotFoundPage = lazy(() =>
  import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage }))
);

const PageFallback = () => (
  <div className="p-6 text-center text-xs text-[#77766F]">Loading view...</div>
);

const GUEST_USER: UserProfile = {
  id: 'guest',
  email: '',
  registrationNumber: '',
  displayName: 'DLink Student',
  role: 'student',
  strikeCount: 0,
  isSuspended: false,
  handle: '@dlink',
  initials: 'DL',
  avatarColor: '#20211F',
  department: '',
  semester: '',
  year: '',
  bio: '',
  interests: [],
  skills: [],
  discoverable: true,
  defaultAnonymous: false,
};

// Sample data exists only in development. Production starts empty.
const demoOnly = <T,>(items: T[]): T[] => (import.meta.env.PROD ? [] : items);
const INITIAL_AUDIT_LOGS = demoOnly(DEMO_AUDIT_LOGS);
const INITIAL_COMMUNITIES = demoOnly(DEMO_COMMUNITIES);
const INITIAL_COMMUNITY_MESSAGES = demoOnly(DEMO_COMMUNITY_MESSAGES);
const INITIAL_DOUBTS = demoOnly(DEMO_DOUBTS);
const INITIAL_MODERATION_KEYWORDS = demoOnly(DEMO_MODERATION_KEYWORDS);
const INITIAL_NOTES = demoOnly(DEMO_NOTES);
const INITIAL_NOTIFICATIONS = demoOnly(DEMO_NOTIFICATIONS);
const INITIAL_OPEN_MIC = demoOnly(DEMO_OPEN_MIC);
const INITIAL_POSTS = demoOnly(DEMO_POSTS);
const INITIAL_REPORTS = demoOnly(DEMO_REPORTS);

function normalizeUserProfile(
  raw: Partial<UserProfile> & { name?: string },
  role: UserRole
): UserProfile {
  return {
    ...GUEST_USER,
    ...raw,
    displayName: raw.displayName || raw.name || GUEST_USER.displayName,
    role,
    strikeCount: typeof raw.strikeCount === 'number' ? raw.strikeCount : 0,
    isSuspended: Boolean(raw.isSuspended),
  };
}

const INITIAL_STUDENT_DIRECTORY: UserProfile[] = demoOnly<UserProfile>([
  CURRENT_USER,
  ...STUDENTS.map((s) => ({
    id: s.id,
    email: `${s.handle.replace('@', '')}@srmapu.edu.in`,
    registrationNumber: `AP23110010${s.id.replace(/\D/g, '') || '1'}0`,
    displayName: s.name,
    role: 'student' as UserRole,
    strikeCount: 0,
    isSuspended: false,
    handle: s.handle,
    initials: s.initials,
    avatarColor: s.avatarColor,
    department: s.department,
    semester: 'Sem 5',
    year: s.year,
    bio: '',
    interests: ['Campus Life'],
    skills: [],
    discoverable: true,
    defaultAnonymous: false,
  })),
]);

function canRetainPost(post: CommunityPost) {
  return currentPostAccess().allows(post.id) && roomAllowsPost(post.communityId, post.isSharedToCampus);
}

function mergeSavedNoteFlags(previous: StudyNote[], next: StudyNote[]) {
  const saved = new Set([...readSavedNoteIds(), ...previous.filter((note) => note.saved).map((note) => note.id)]);
  return next.map((note) => ({ ...note, saved: saved.has(note.id) }));
}

export function App() {
  const [view, setView] = useState<{ generation: number; notice: ToastMessage | null }>({
    generation: 0, notice: null,
  });
  return (
    <>
      <SessionApp key={view.generation} initialNotice={view.notice}
        resetView={(notice) => setView((prev) => ({ generation: prev.generation + 1, notice }))} />
      <FullscreenImageViewer />
    </>
  );
}

function SessionApp({ initialNotice, resetView }: {
  initialNotice: ToastMessage | null;
  resetView: (notice: ToastMessage | null) => void;
}) {
  const demoEnabled = isDemoModeEnabled();
  const [demoActive, setDemoActive] = useState(false);
  const [shareSheetPayload, setShareSheetPayload] = useState<SharePayload | null>(null);
  const [activePostId, setActivePostId] = useState<string | null>(() =>
    parsePostIdFromLocation()
  );
  const previousFeedSectionRef = useRef<NavSection>('home');
  const activeSectionRef = useRef<NavSection>('home');
  const [sessionRole, setSessionRole] = useState<UserRole>(() =>
    mockAuthService.getInitialRole()
  );

  const [storedUser, setStoredUser] = useState<UserProfile>(GUEST_USER);

  // Read by navigate() so it sees a new role before React re-renders.
  const roleRef = useRef<UserRole>(sessionRole);
  const applyRole = (role: UserRole) => {
    roleRef.current = role;
    setSessionRole(role);
  };
  // Bumped on logout so late responses can't restore the old session's data.
  const openMicReactionSeqRef = useRef(createReactionSequencer());
  const openMicReactionQueueRef = useRef(createSerializedTargetQueue());
  const openMicReactionBaselineRef = useRef(
    createReactionBaselineTracker<{
      likes: number;
      likedByMe: boolean;
      reactions: { laugh: number; fire: number; skull: number };
      myReaction: '' | 'laugh' | 'fire' | 'skull';
    }>(),
  );
  const sessionEpoch = useRef(0);
  const invalidated = useRef(false);
  const ownedToken = useRef(authStorage.getToken());
  const authAttempt = useRef(0);
  const toastTimer = useRef<number | undefined>(undefined);
  const passwordChangePending = useRef(false);
  const [checkingSession, setCheckingSession] = useState(
    () => isBackendConfigured() && Boolean(authStorage.getToken())
  );

  const authSession = mockAuthService.getSession(storedUser.id, sessionRole);
  const user: UserProfile = normalizeUserProfile(storedUser, authSession.role);

  const setUser = (
    updater: UserProfile | ((prev: UserProfile) => UserProfile)
  ) => {
    setStoredUser((prev) => {
      const currentWithRole = normalizeUserProfile(prev, authSession.role);
      const next =
        typeof updater === 'function' ? updater(currentWithRole) : updater;
      return { ...next, role: authSession.role };
    });
  };

  const [activeSection, setActiveSection] = useState<NavSection>(() => {
    const requested = parseSectionFromLocation();
    return canAccessSection(requested, authSession.role)
      ? requested
      : 'access-denied';
  });
  const [subTabHint, setSubTabHint] = useState<string | undefined>(undefined);
  const [viewingStudent, setViewingStudent] = useState<PublicAuthor | null>(() => {
    const uid = parseProfileUserIdFromLocation();
    return uid
      ? {
          id: uid,
          name: 'Student',
          handle: '',
          avatarColor: 'bg-[#3F4E42] text-white',
          initials: 'ST',
          department: '',
          year: '',
        }
      : null;
  });
  const profileOriginRef = useRef<{
    section: NavSection;
    postId: string | null;
    searchQuery: string;
  } | null>(null);

  // Viewer-specific collections are owned by this session view, not browser storage.
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [communities, setCommunities] = useState<Community[]>([]);
  const [communityMessages, setCommunityMessages] = useState<CommunityMessage[]>([]);
  const [unreadByCommunity, setUnreadByCommunity] = useState<Record<string, number>>({});
  const initialCommunityState = parseCommunityLocationState();
  const [communitiesSegment, setCommunitiesSegment] = useState<'communities' | 'chats'>(() => {
    if (initialCommunityState.chatId) return 'chats';
    if (initialCommunityState.segment) return initialCommunityState.segment;
    return 'communities';
  });
  const [activeCommunityDetailId, setActiveCommunityDetailId] = useState<string | null>(
    () => initialCommunityState.detailId
  );
  const activeDetailIdRef = useRef<string | null>(initialCommunityState.detailId);
  const [activeCommunityChatId, setActiveCommunityChatId] = useState<string | null>(
    () => initialCommunityState.chatId
  );
  const activeChatIdRef = useRef<string | null>(initialCommunityState.chatId);

  const buildCommunitiesUrl = useCallback(
    (opts: { chatId?: string | null; detailId?: string | null; segment?: 'communities' | 'chats' }) => {
      const params = new URLSearchParams();
      if (opts.chatId) {
        params.set('chat', opts.chatId);
      } else if (opts.detailId) {
        params.set('community', opts.detailId);
      } else if (opts.segment === 'chats') {
        params.set('tab', 'chats');
      }
      const qs = params.toString();
      return qs ? `/communities?${qs}` : '/communities';
    },
    []
  );

  const handleCommunitiesSegmentChange = useCallback(
    (nextSegment: 'communities' | 'chats') => {
      setCommunitiesSegment(nextSegment);
      try {
        window.sessionStorage.setItem('dlink_communities_segment', nextSegment);
      } catch {
        // ignore storage errors
      }
      if (!activeChatIdRef.current && !activeDetailIdRef.current && activeSectionRef.current === 'communities') {
        const nextUrl = buildCommunitiesUrl({ segment: nextSegment });
        window.history.replaceState({ section: 'communities', segment: nextSegment }, '', nextUrl);
      }
    },
    [buildCommunitiesUrl]
  );

  const handleCommunityDetailChange = useCallback(
    (communityId: string | null) => {
      const prevId = activeDetailIdRef.current;
      if (communityId) {
        activeDetailIdRef.current = communityId;
        setActiveCommunityDetailId(communityId);
        const nextUrl = buildCommunitiesUrl({ detailId: communityId });
        const nextState = { section: 'communities', detailId: communityId };
        if (!prevId) {
          window.history.pushState(nextState, '', nextUrl);
        } else if (prevId !== communityId) {
          window.history.replaceState(nextState, '', nextUrl);
        }
        return;
      }
      if (!prevId) return;
      activeDetailIdRef.current = null;
      setActiveCommunityDetailId(null);
      const currentState = window.history.state as { detailId?: string | null } | null;
      if (currentState?.detailId) {
        window.history.back();
      } else {
        window.history.replaceState(
          { section: 'communities', segment: communitiesSegment },
          '',
          buildCommunitiesUrl({ segment: communitiesSegment })
        );
      }
    },
    [buildCommunitiesUrl, communitiesSegment]
  );

  const handleCommunityChatChange = useCallback(
    (communityId: string | null) => {
      const prevId = activeChatIdRef.current;
      if (communityId) {
        activeChatIdRef.current = communityId;
        setActiveCommunityChatId(communityId);
        setCommunitiesSegment('chats');
        try {
          window.sessionStorage.setItem('dlink_communities_segment', 'chats');
        } catch {
          // ignore storage errors
        }
        const nextUrl = buildCommunitiesUrl({ chatId: communityId });
        const nextState = { section: 'communities', chatId: communityId, segment: 'chats' };
        if (!prevId) {
          window.history.pushState(nextState, '', nextUrl);
        } else if (prevId !== communityId) {
          window.history.replaceState(nextState, '', nextUrl);
        }
        return;
      }

      if (!prevId) return;
      activeChatIdRef.current = null;
      setActiveCommunityChatId(null);
      const currentState = window.history.state as { chatId?: string | null } | null;
      if (currentState?.chatId) {
        window.history.back();
      } else {
        window.history.replaceState(
          { section: 'communities', segment: 'chats' },
          '',
          buildCommunitiesUrl({ segment: 'chats' })
        );
      }
    },
    [buildCommunitiesUrl]
  );
  const seenRealtimeIdsRef = useRef<Set<string>>(new Set());
  const [keywords, setKeywords] = useState<ModerationKeyword[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [studentDirectory, setStudentDirectory] = useState<UserProfile[]>([]);
  const [appeals, setAppeals] = useState<UserAppeal[]>([]);
  const [doubts, setDoubts] = useState<StudyDoubt[]>([]);
  useLayoutEffect(() => imageViewer.checkStudyAccess(doubts), [doubts]);
  const [notes, setNotes] = useState<StudyNote[]>([]);
  const [openMic, setOpenMic] = useLocalStorage<OpenMicEntry[]>('dlink_v1_open_mic', []);
  useEffect(() => { if (!invalidated.current) publishFunMetadata('creative', openMic); }, [openMic]);
  useEffect(() => listenFunZoneContent(), [user.id]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const pendingNotificationReadsRef = useRef(new Map<string, number>());
  const [pendingNotificationReads, setPendingNotificationReads] = useState<ReadonlySet<string>>(() => new Set());
  const confirmedNotificationReads = useRef(new Map<string, true>());
  const clearedNotifications = useRef(new Map<string, true>());
  const [reports, setReports] = useState<ModerationReport[]>([]);
  const [blockedAuthors, setBlockedAuthors] = useState<PublicAuthor[]>([]);
  const [recentSearches, setRecentSearches] = useState<string[]>(['Canteen', 'DBMS', 'SRM AP']);

  // Ephemeral UI states
  const [adminMode, setAdminMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [remoteSearchOpen, setRemoteSearchOpen] = useState(true);
  const [searchSubmission, setSearchSubmission] = useState<{ query: string } | null>(null);
  const submitSearch = useCallback((value: string) => {
    setRemoteSearchOpen(true);
    setSearchSubmission({ query: normalizeSearchQuery(value) });
  }, []);
  const [createOpen, setCreateOpen] = useState(false);
  const [composerPreset, setComposerPreset] = useState<{
    category?: PostCategory;
    anonymous?: boolean;
    withPoll?: boolean;
    communityId?: string;
    communityName?: string;
  }>({});
  const [reportTarget, setReportTarget] = useState<CommunityPost | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(initialNotice);
  const [savedNotesStatus, setSavedNotesStatus] = useState<'loading' | 'error' | 'ready'>('loading');
  const [backendLoading, setBackendLoading] = useState(false);
  const [communitiesLoading, setCommunitiesLoading] = useState(false);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [funZoneStatus, setFunZoneStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [studyStatus, setStudyStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [notificationsStatus, setNotificationsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const optimisticSeqRef = useRef(0);
  const [chatHistoryReads] = useState(() => createInFlightReads<void>());
  const sectionLoadStateRef = useRef<{
    communities: 'idle' | 'loading' | 'loaded';
    study: 'idle' | 'loading' | 'loaded';
    notes: 'idle' | 'loading' | 'loaded';
    funZone: 'idle' | 'loading' | 'loaded';
    admin: 'idle' | 'loading' | 'loaded';
  }>({ communities: 'idle', study: 'idle', notes: 'idle', funZone: 'idle', admin: 'idle' });
  const [realtimeError, setRealtimeError] = useState<string | null>(null);
  const isMountedRef = useRef(true);
  const currentUserIdRef = useRef(user.id);
  currentUserIdRef.current = user.id;
  const [locks] = useState(createMutationLocks);
  const [replyDeletes] = useState(createReplyDeletions);
  const [reactionIntents] = useState(createToggleIntents<string, ReactionType | null>);
  const [bookmarkIntents] = useState(createToggleIntents<string, boolean>);
  const [commentLikeIntents] = useState(createToggleIntents<string, boolean>);
  const bookmarkedPosts = useRef(new Map<string, boolean>());
  const deletingPosts = useRef(new Set<string>());
  const unverifiedDeletes = useRef(new Set<string>());
  const [hiddenPostIds, setHiddenPostIds] = useState<ReadonlySet<string>>(() => new Set());
  const [removingPostIds, setRemovingPostIds] = useState<ReadonlySet<string>>(() => new Set());
  const postFromProfile = useRef(new Map<string, CommunityPost>());
  const [postInteractionVersion, updatePostInteractionVersion] = useState(0);
  const [savedCollection] = useState<ReturnType<typeof createSavedPosts>>(() => createSavedPosts({
    page: async (cursor, signal) => {
      const page = await apiClient.listSavedPosts({ cursor }, { signal });
      return { ...page, items: page.items.map(raw => mapBackendPost(raw, currentUserIdRef.current)) };
    },
    resolve: async (ids, signal) => {
      const value = await apiClient.resolveSavedPosts(ids, signal);
      return { ...value, items: value.items.map(raw => mapBackendPost(raw, currentUserIdRef.current)) };
    },
    states: async (ids, signal) => (await apiClient.getBookmarkStates(ids, signal)).items,
    allowed: canRetainPost,
    unavailable: (id, post) => invalidatePost(id, post),
    invalidateReads: invalidateSavedReads,
    hasExternalPost: id => Boolean(collectionsRef.current.posts.some(post => post.id === id) || postFromProfile.current.has(id)),
    bookmarkChanged: value => {
      writeBounded(bookmarkedPosts.current, value.postId, value.bookmarked, 512);
      updatePostInteraction(value.postId, post => post.bookmarked === value.bookmarked ? post : { ...post, bookmarked: value.bookmarked });
    },
  }));
  const savedSnapshot = useSyncExternalStore(savedCollection.subscribe, savedCollection.snapshot, savedCollection.snapshot);
  const ensureSavedPosts = useCallback(() => { if (hasBackendAuth()) void savedCollection.ensure(); }, [savedCollection]);
  const pauseSavedPosts = useCallback(() => savedCollection.pause(), [savedCollection]);
  const refreshSavedPosts = useCallback(() => { if (hasBackendAuth()) void savedCollection.refresh(); }, [savedCollection]);
  const loadMoreSavedPosts = useCallback(() => savedCollection.loadMore(), [savedCollection]);

  const updatePostInteraction = (id: string, patch: (post: CommunityPost) => CommunityPost) => {
    const change = (post: CommunityPost) => withSavedCommentTotals(post, patch(post));
    const apply = (list: CommunityPost[]) => {
      const index = list.findIndex((post) => post.id === id);
      if (index === -1) return list;
      const updated = change(list[index]);
      if (updated === list[index]) return list;
      const next = list.slice();
      next[index] = updated;
      return next;
    };
    for (const entry of feedCacheRef.current.values()) entry.posts = apply(entry.posts);
    setPendingFeedPosts(apply);
    setPosts(apply);
    const profilePost = postFromProfile.current.get(id);
    savedCollection.update(id, change, collectionsRef.current.posts.find(post => post.id === id) ?? profilePost);
    if (profilePost) {
      postFromProfile.current.set(id, change(profilePost));
      updatePostInteractionVersion((version) => version + 1);
    }
  };
  const getMutationPost = (id: string) =>
    collectionsRef.current.posts.find((post) => post.id === id) ?? postFromProfile.current.get(id) ?? savedCollection.get(id);
  const capturePostMutation = (post: CommunityPost) => {
    const ownsPost = currentPostAccess().capture(post.id);
    const ownsRoom = post.communityId ? currentRoomAccess().captureVersion(post.communityId) : () => true;
    return () => !invalidated.current && ownsPost() && ownsRoom() && canRetainPost(post);
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      disposeRecoveryRef.current?.();
      realtimeClient.disconnect();
    };
  }, []);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('for_you');
  const feedSelectionRef = useRef<{ filter: FeedFilter; tag: string | null }>({ filter: 'for_you', tag: null });
  const [pendingFeedPosts, setPendingFeedPosts] = useState<CommunityPost[]>([]);
  const pendingFeedPostsRef = useRef<CommunityPost[]>([]);
  pendingFeedPostsRef.current = pendingFeedPosts;
  const [feedLoading, setFeedLoading] = useState(false);
  const feedRequestSeqRef = useRef(0);
  const [renderedFeedGeneration, setRenderedFeedGeneration] = useState(0);
  const [homeHighlights, setHomeHighlights] = useState<ForYouHighlight[]>([]);
  const feedBoundaryRef = useRef<FeedBoundary>(emptyFeedBoundary);
  const feedCursorRef = useRef<string | null>(null);
  const [renderedBoundary, setRenderedBoundary] = useState<FeedBoundary>(emptyFeedBoundary);
  const feedCacheRef = useRef(new Map<string, {
    posts: CommunityPost[];
    boundary: FeedBoundary;
    highlights: ForYouHighlight[];
    cursor: string | null;
  }>());
  const headReadRef = useRef<{ generation: number; permission: number; promise: Promise<void> } | null>(null);
  const pageReadRef = useRef<{ generation: number } | null>(null);
  const feedCursorGuardRef = useRef(createFeedCursorGuard());
  const feedRetryCoordinatorRef = useRef(createFeedRetryCoordinator());
  const feedRetryAbortRef = useRef<AbortController | null>(null);
  const feedCooldownTimerRef = useRef<number | null>(null);
  const [feedNotice, setFeedNotice] = useState<{
    kind: 'session_expired' | 'cursor_invalid' | 'capacity_busy';
    message: string;
    actionLabel: string;
  } | null>(null);
  const [loadMoreCooldownActive, setLoadMoreCooldownActive] = useState(false);
  const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [loadingMorePosts, setLoadingMorePosts] = useState(false);
  const renderedFeedRef = useRef({ generation: renderedFeedGeneration, posts, homeHighlights, boundary: renderedBoundary });
  renderedFeedRef.current = { generation: renderedFeedGeneration, posts, homeHighlights, boundary: renderedBoundary };

  const cancelFeedRetryTimers = useCallback(() => {
    feedRetryAbortRef.current?.abort();
    feedRetryAbortRef.current = null;
    if (feedCooldownTimerRef.current !== null) {
      window.clearTimeout(feedCooldownTimerRef.current);
      feedCooldownTimerRef.current = null;
    }
    setLoadMoreCooldownActive(false);
  }, []);

  const scheduleLoadMoreCooldown = useCallback((ms: number) => {
    if (feedCooldownTimerRef.current !== null) {
      window.clearTimeout(feedCooldownTimerRef.current);
      feedCooldownTimerRef.current = null;
    }
    setLoadMoreCooldownActive(true);
    feedCooldownTimerRef.current = window.setTimeout(() => {
      feedCooldownTimerRef.current = null;
      if (isMountedRef.current && !invalidated.current) {
        setLoadMoreCooldownActive(false);
      }
    }, Math.max(0, ms));
  }, []);

  useEffect(() => {
    return () => {
      cancelFeedRetryTimers();
      feedCursorGuardRef.current.clear();
      feedRetryCoordinatorRef.current.clearAll();
    };
  }, [cancelFeedRetryTimers]);

  const hasBackendAuth = () => isBackendConfigured() && Boolean(authStorage.getToken());

  const ensureSectionData = useCallback(
    async (section: NavSection, activeRole?: UserRole) => {
      if (!isBackendConfigured() || !authStorage.getToken()) return;
      const epoch = sessionEpoch.current;
      const state = sectionLoadStateRef.current;

      if (section === 'communities' || section === 'search') {
        if (state.communities === 'idle') {
          state.communities = 'loading';
          setCommunitiesLoading(true);
          try {
            const res = await apiClient.listCommunities();
            if (epoch !== sessionEpoch.current) return;
            const mappedComms = res.communities.map(mapBackendCommunity);
            reconcileCommunities(mappedComms);
            const joined = mappedComms.filter((c) => c.isJoined && roomAccess.current.allows(c.id));
            if (joined.length > 0) {
              realtimeClient.joinCommunities(joined.map((c) => c.id));
            }
            const activeCid = activeChatIdRef.current;
            if (activeCid) {
              void loadCommunityMessages(activeCid).catch(() => undefined);
            }
            state.communities = 'loaded';
          } catch {
            if (epoch === sessionEpoch.current) state.communities = 'idle';
          } finally {
            if (epoch === sessionEpoch.current) setCommunitiesLoading(false);
          }
        }
      }

      const loadNotes = async () => {
        if (state.notes !== 'idle') return;
        state.notes = 'loading';
        setSavedNotesStatus((status) => status === 'ready' ? status : 'loading');
        try {
          const res = await apiClient.listNotes();
          if (epoch !== sessionEpoch.current) return;
          const next = res.notes.map(mapBackendNote);
          setNotes((prev) => mergeSavedNoteFlags(prev, next));
          state.notes = 'loaded';
          setSavedNotesStatus('ready');
        } catch {
          if (epoch !== sessionEpoch.current) return;
          state.notes = 'idle';
          setSavedNotesStatus('error');
        }
      };

      if (section === 'saved') await loadNotes();
      if (section === 'study-hub' || section === 'search') {
        const notesRequest = loadNotes();
        if (state.study === 'idle') {
          state.study = 'loading';
          setStudyStatus('loading');
          try {
            const res = await apiClient.listDoubts();
            if (epoch !== sessionEpoch.current) return;
            setDoubts(res.doubts.map(mapBackendDoubt));
            state.study = 'loaded';
            setStudyStatus('ready');
          } catch {
            if (epoch === sessionEpoch.current) { state.study = 'idle'; setStudyStatus('error'); }
          }
        }
        await notesRequest;
      }

      if (section === 'fun-zone') {
        if (state.funZone === 'idle') {
          state.funZone = 'loading';
          setFunZoneStatus('loading');
          try {
            await loadFunZoneContent();
            if (epoch !== sessionEpoch.current) return;
            state.funZone = 'loaded';
            setFunZoneStatus('ready');
          } catch {
            if (epoch === sessionEpoch.current) { state.funZone = 'idle'; setFunZoneStatus('error'); }
          }
        }
      }

      if (section === 'admin') {
        const effectiveRole = activeRole ?? roleRef.current;
        if (isAdminRole(effectiveRole) && state.admin === 'idle') {
          state.admin = 'loading';
          const isSuper = effectiveRole === 'super_admin';
          const [studentsRes, reportsRes, dictRes, appealsRes, logsRes, queueRes] =
            await Promise.allSettled([
              apiClient.listStudents(),
              apiClient.listReports(),
              isSuper ? apiClient.listDictionary() : Promise.resolve({ keywords: [] }),
              apiClient.listAppeals(),
              isSuper ? apiClient.listAuditLogs() : Promise.resolve({ logs: [] }),
              apiClient.getModerationQueue(),
            ]);
          if (epoch !== sessionEpoch.current) return;
          if (studentsRes.status === 'fulfilled') {
            setStudentDirectory(studentsRes.value.students.map(mapBackendUser));
          }
          if (reportsRes.status === 'fulfilled') {
            setReports(reportsRes.value.reports.map(mapBackendReport));
          }
          if (dictRes.status === 'fulfilled') {
            setKeywords(dictRes.value.keywords.map(mapBackendKeyword));
          }
          if (appealsRes.status === 'fulfilled') {
            setAppeals(appealsRes.value.appeals.map(mapBackendAppeal));
          }
          if (logsRes.status === 'fulfilled') {
            setAuditLogs(logsRes.value.logs.map(mapBackendAuditLog));
          }
          if (queueRes.status === 'fulfilled' && Array.isArray(queueRes.value.flaggedPosts)) {
            const flaggedMapped: CommunityPost[] = queueRes.value.flaggedPosts.map((fp: any) => ({
              id: fp.id,
              category: 'campus_voice',
              isAnonymous: Boolean(fp.isAnonymous),
              realAuthorId: fp.authorId ?? undefined,
              title: fp.title ?? undefined,
              content: fp.content ?? '',
              tags: [],
              timestamp: fp.createdAt ? new Date(fp.createdAt).toLocaleString() : 'Just now',
              createdAtMs: fp.createdAt ? Date.parse(fp.createdAt) : Date.now(),
              likes: 0,
              reactions: {},
              shares: 0,
              comments: [],
              moderationStatus: 'pending_review',
              moderationFlagReason: fp.moderationEvidence?.matchedWords?.join(', ') || 'Flagged for review',
              reportedBy: [],
            }));
            setPosts((prev) => {
              const existingIds = new Set(prev.map((p) => p.id));
              const additions = flaggedMapped.filter((p) => !existingIds.has(p.id));
              return additions.length > 0 ? [...additions, ...prev] : prev;
            });
          }
          state.admin = 'loaded';
        }
      }
    },
    []
  );

  const roomAccess = useRef(currentRoomAccess());
  const collectionsRef = useRef({ posts, communityMessages, communities, notifications, doubts, openMic, reports });
  collectionsRef.current = { posts, communityMessages, communities, notifications, doubts, openMic, reports };

  const invalidatePost = useCallback((id: string, detail?: CommunityPost, deleted = false) => {
    if (deleted) markPostDeleted(id);
    else revokePost(id);
    unverifiedDeletes.current.delete(id);
    postFromProfile.current.delete(id);
    const savedPost = savedCollection.get(id);
    if (savedPost) revokeContentMedia(savedPost);
    savedCollection.deny(id);
    bookmarkedPosts.current.delete(id);
    if (deletingPosts.current.delete(id)) setHiddenPostIds(new Set(deletingPosts.current));
    if (detail) revokeContentMedia(detail);
    collectionsRef.current.posts.filter((post) => post.id === id).forEach(revokeContentMedia);
    for (const entry of feedCacheRef.current.values()) {
      if (!entry) continue;
      entry.posts.filter((post) => post.id === id).forEach(revokeContentMedia);
      entry.posts = entry.posts.filter((post) => post.id !== id);
    }
    setPosts((prev) => prev.filter((post) => post.id !== id));
    setPendingFeedPosts((prev) => prev.filter((post) => post.id !== id));
    ownProfilePortalCache.invalidate();
  }, []);

  const invalidateCommunity = useCallback((id: string, keepCampusPosts = false) => {
    revokeRoom(id, keepCampusPosts);
    communityDetailPortalCache.invalidate((entry) => entry.community?.id === id);
    realtimeClient.leaveCommunity(id);
    chatHistoryReads.invalidate(id);
    collectionsRef.current.communityMessages.filter((message) => message.communityId === id).forEach(revokeContentMedia);
    setCommunityMessages((prev) => prev.filter((message) => message.communityId !== id));
    setUnreadByCommunity((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    const group = collectionsRef.current.communities.find((item) => item.id === id);
    {
      const restrictedPosts = new Map<string, CommunityPost>();
      for (const item of collectionsRef.current.posts) {
        if (item.communityId === id && (!keepCampusPosts || !item.isSharedToCampus)) restrictedPosts.set(item.id, item);
      }
      for (const item of savedCollection.snapshot().posts) {
        if (item.communityId === id && (!keepCampusPosts || !item.isSharedToCampus)) restrictedPosts.set(item.id, item);
      }
      for (const entry of feedCacheRef.current.values()) {
        entry?.posts.forEach((item) => {
          if (item.communityId === id && (!keepCampusPosts || !item.isSharedToCampus)) restrictedPosts.set(item.id, item);
        });
      }
      restrictedPosts.forEach((item) => invalidatePost(item.id, item));
    }
    setCommunities((prev) => prev.map((item) => item.id === id
      ? { ...item, isJoined: false, membershipStatus: 'NOT_JOINED' }
      : item));
    const activeChat = activeChatIdRef.current === id;
    const privateDetail = activeDetailIdRef.current === id && (!group || group.visibility === 'PRIVATE');
    if (activeChat) {
      activeChatIdRef.current = null;
      setActiveCommunityChatId(null);
    }
    if (privateDetail) {
      activeDetailIdRef.current = null;
      setActiveCommunityDetailId(null);
    }
    if ((activeChat || privateDetail) && activeSectionRef.current === 'communities') {
      window.history.replaceState(null, '', getPathForSection('communities'));
    }
  }, [chatHistoryReads, invalidatePost]);

  const reconcileCommunities = useCallback((next: Community[]) => {
    const indexed = new Map(next.map((item) => [item.id, item]));
    collectionsRef.current.communities.forEach((item) => {
      const latest = indexed.get(item.id);
      if (item.isJoined && !latest?.isJoined && roomAccess.current.allows(item.id)) {
        invalidateCommunity(item.id, latest?.visibility === 'PUBLIC');
      }
    });
    // A pre-revocation roster response cannot grant access again. A confirmed
    // join or a new authenticated session establishes a new room entitlement.
    setCommunities(next.map((item) => roomAccess.current.allows(item.id) ? item
      : { ...item, isJoined: false, membershipStatus: 'NOT_JOINED' }));
  }, [invalidateCommunity]);

  const loadCommunityMessages = useCallback(
    (communityId: string, after?: number): Promise<void> => {
      if (!isBackendConfigured() || !authStorage.getToken()) return Promise.resolve();
      const access = roomAccess.current;
      if (!access.allows(communityId)) return Promise.reject(new ApiError('Community access unavailable.', 403));
      const canCommit = access.capture(communityId);
      const key = JSON.stringify([communityId, access.version(communityId), 100, roleRef.current]);

      return chatHistoryReads.read(key, async (signal) => {
        if (!canCommit()) return;
        const before = new Set(collectionsRef.current.communityMessages
          .filter((message) => message.communityId === communityId).map((message) => message.id));
        try {
          const res = await apiClient.listCommunityMessages(communityId, signal);
          if (!isMountedRef.current || !canCommit() || signal.aborted) return;
          const mapped = res.messages.map(mapBackendMessage);
          setCommunityMessages((prev) => !canCommit() || signal.aborted ? prev
            : mergeChatHistory(prev, communityId, mapped, before));
        } catch (error) {
          if (canCommit() && !signal.aborted && error instanceof ApiError && denialStatus(error.status)) {
            invalidateCommunity(communityId);
          }
          throw error;
        }
      }, { group: communityId, after });
    },
    [chatHistoryReads, invalidateCommunity]
  );

  const handleMarkChatRead = useCallback((communityId: string) => {
    setUnreadByCommunity((prev) => {
      if (!prev[communityId]) return prev;
      const next = { ...prev };
      delete next[communityId];
      return next;
    });
  }, []);

  const discardDeniedFeed = useCallback((feed: { filter: FeedFilter; tag: string | null }) => {
    feedCacheRef.current.delete(feedKey(feed));
    feedBoundaryRef.current = emptyFeedBoundary;
    feedCursorRef.current = null;
    feedCursorGuardRef.current.resetScope(feedKey(feed));
    setFeedNotice(null);
    setRenderedBoundary(emptyFeedBoundary);
    setPosts([]);
    setPendingFeedPosts([]);
    setHomeHighlights([]);
    setHasMorePosts(false);
  }, []);

  const readFeedHead = useCallback((
    feed: { filter: FeedFilter; tag: string | null },
    generation: number,
    uid: string | undefined,
    options: {
      cachedPosts?: CommunityPost[];
      preloaded?: ReturnType<typeof apiClient.listPosts>;
      recoveryAfter?: number;
    } = {},
  ): Promise<void> => {
    const ownsFeed = ownFeedRequest(feedRequestSeqRef, generation);
    const permission = roomAccess.current.revision();
    const ownsResult = () => ownsFeed() && roomAccess.current.revision() === permission;
    const previous = headReadRef.current;
    if (previous?.generation === generation && previous.permission === permission) {
      if (options.recoveryAfter === undefined) return previous.promise;
      // A visible refresh already underway may predate the reconnect.
      return previous.promise.catch(() => {}).then(() => {
        if (ownsResult()) return readFeedHead(feed, generation, uid, options);
      });
    }
    const baseline = new Map((options.cachedPosts ?? renderedFeedRef.current.posts)
      .map((post) => [post.id, post]));
    const pendingAtStart = new Set(reactionIntents.keys());
    const pendingCommentLikesAtStart = new Set(commentLikeIntents.keys());
    const recovery = options.recoveryAfter !== undefined;
    const scopeKey = feedKey(feed);
    const retryKey = `head:${generation}:${scopeKey}`;
    const abortCtrl = new AbortController();
    feedRetryAbortRef.current?.abort();
    feedRetryAbortRef.current = abortCtrl;
    const sessionSig = sessionBoundary.capture().signal;
    const retrySignal = AbortSignal.any([sessionSig, abortCtrl.signal]);
    const promise = (async () => {
      const response = await feedRetryCoordinatorRef.current.run(
        retryKey,
        () => (options.preloaded ?? apiClient.listPosts(feedReadArgs(feed, 1), {
          scope: String(generation), after: options.recoveryAfter, signal: retrySignal,
        })),
        {
          signal: retrySignal,
          allowAutoRetry: !options.preloaded && !recovery,
          onBusyCooldown: (retryAfterMs, willAutoRetry) => {
            if (!ownsResult()) return;
            scheduleLoadMoreCooldown(retryAfterMs);
            if (!willAutoRetry && renderedFeedRef.current.posts.length > 0) {
              setFeedNotice({
                kind: 'capacity_busy',
                message: 'Campus feed is temporarily busy. Please try again in a moment.',
                actionLabel: 'Retry',
              });
            }
          },
        },
      );
      if (!ownsResult()) return;
      const highlights = response.highlights ?? [];
      const wire = wireFeedPage(response.posts, highlights);
      const incoming = response.posts.map((post) => mapBackendPost(post, uid)).filter(canRetainPost);
      if (feed.filter === 'for_you') setHomeHighlights(highlights);
      const deferNewPosts = recovery && renderedFeedRef.current.posts.length > 0;
      if (!deferNewPosts) {
        feedCursorGuardRef.current.resetScope(scopeKey);
        setFeedNotice(null);
      }
      feedCursorRef.current = resolveRecoveryCursor(
        feedCursorRef.current,
        response.cursor,
        deferNewPosts
      );
      const serverHasMore = typeof response.hasMore === 'boolean' ? response.hasMore : wire.full;
      const next = feedBoundary(
        feedBoundaryRef.current,
        1,
        wire.ids,
        serverHasMore,
        wire.slots,
        { preserveContinuation: deferNewPosts && Boolean(feedCursorRef.current) },
      );
      feedBoundaryRef.current = next;
      setRenderedBoundary(next);
      setHasMorePosts(next.hasMore);
      if (deferNewPosts) {
        const known = new Set(renderedFeedRef.current.posts.map((post) => post.id));
        const unseen = incoming.filter((post) => !known.has(post.id) && matchesFeedScope(post, feed));
        if (unseen.length) setPendingFeedPosts((prev) => {
          if (!ownsResult()) return prev;
          const queued = new Set(prev.map((post) => post.id));
          return [...unseen.filter((post) => canRetainPost(post) && !queued.has(post.id)), ...prev];
        });
      }
      const pendingReactions = new Set([...pendingAtStart, ...reactionIntents.keys()]);
      setPosts((prev) => {
        if (!ownsResult()) return prev;
        const current = new Set(prev.map((post) => post.id));
        const updates = deferNewPosts ? incoming.filter((post) => current.has(post.id)) : incoming;
        // Keep the current For You order during silent recovery.
        return reconcileFeedPosts(prev, updates, baseline, wire.ids, canRetainPost, {
          keepOrder: deferNewPosts, chronological: feed.filter !== 'for_you', pendingReactions,
          pendingCommentLikes: new Set([...pendingCommentLikesAtStart, ...commentLikeIntents.keys()]),
        });
      });
    })().catch((error: unknown) => {
      if (!ownsResult() || isCancelledRead(error)) throw error;
      if (error instanceof ApiError && denialStatus(error.status)) {
        discardDeniedFeed(feed);
        throw error;
      }
      const classified = classifyFeedError(error);
      if (classified.kind === 'cursor_invalid' || classified.kind === 'session_expired') {
        feedCursorRef.current = null;
        setHasMorePosts(false);
        feedBoundaryRef.current = { ...feedBoundaryRef.current, hasMore: false };
        if (renderedFeedRef.current.posts.length > 0) {
          setFeedNotice({
            kind: classified.kind,
            message: classified.kind === 'session_expired'
              ? 'Your feed session expired. Refresh to load newer posts.'
              : 'Could not refresh from this feed position. Refresh to reload.',
            actionLabel: 'Refresh feed',
          });
          return;
        }
      }
      if (classified.kind === 'capacity_busy') {
        scheduleLoadMoreCooldown(classified.retryAfterMs);
        if (renderedFeedRef.current.posts.length > 0) {
          setFeedNotice({
            kind: 'capacity_busy',
            message: 'Campus feed is temporarily busy. Please try again in a moment.',
            actionLabel: 'Retry',
          });
          return;
        }
      }
      throw error;
    }).finally(() => {
      if (feedRetryAbortRef.current === abortCtrl) feedRetryAbortRef.current = null;
      if (headReadRef.current?.promise === promise) headReadRef.current = null;
    });
    headReadRef.current = { generation, permission, promise };
    return promise;
  }, [discardDeniedFeed, scheduleLoadMoreCooldown]);

  const hydrateFromBackend = useCallback(
    async (
      activeRole: UserRole,
      currentUid?: string,
      preloadedPostsPromise?: ReturnType<typeof apiClient.listPosts>
    ) => {
      if (!isBackendConfigured() || !authStorage.getToken()) return;
      const epoch = sessionEpoch.current;
      setSavedNotesStatus('loading');
      cancelFeedRetryTimers();
      invalidateFeedReads(feedRequestSeqRef.current);
      const generation = ++feedRequestSeqRef.current;
      const ownsFeed = ownFeedRequest(feedRequestSeqRef, generation);
      const feed = feedSelectionRef.current;
      setFeedNotice(null);
      setRenderedFeedGeneration(generation);
      setLoadingMorePosts(false);
      setFeedLoading(false);
      sectionLoadStateRef.current = {
        communities: 'idle',
        study: 'idle',
        notes: 'idle',
        funZone: 'idle',
        admin: 'idle',
      };
      setBackendLoading(true);
      setBackendError(null);
      try {
        const inboxAtStart = new Map(collectionsRef.current.notifications.map((item) => [item.id, item]));
        // Fetch notifications in parallel without blocking Home feed readiness.
        setNotificationsStatus('loading');
        void apiClient
          .getNotifications()
          .then((notifRes) => {
            if (epoch !== sessionEpoch.current) return;
            setNotifications((prev) => epoch !== sessionEpoch.current ? prev :
              mergeRecoveryRecords(prev, notifRes.notifications.map(mapBackendNotification), inboxAtStart));
            setNotificationsStatus('ready');
          })
          .catch(() => { if (epoch === sessionEpoch.current) setNotificationsStatus('error'); });

        // U01: Launch route-critical community & active-section hydration in parallel
        // without blocking them behind Home feed readiness or failures.
        if (activeSectionRef.current === 'saved') void ensureSectionData('saved', activeRole);
        void ensureSectionData('communities', activeRole);
        if (
          activeSectionRef.current !== 'home' &&
          activeSectionRef.current !== 'communities' &&
          activeSectionRef.current !== 'saved'
        ) {
          void ensureSectionData(activeSectionRef.current, activeRole);
        }

        // F02 (REVIEW-11B): Super Admin never renders the student Home feed.
        // Ordinary Admin may access Home, so skip Home feed only when viewing the Admin portal.
        if (
          activeRole === 'super_admin' ||
          (activeRole === 'admin' && activeSectionRef.current === 'admin')
        ) {
          if (preloadedPostsPromise) void preloadedPostsPromise.catch(() => undefined);
          return;
        }
        await readFeedHead(feed, generation, currentUid, { preloaded: preloadedPostsPromise });
        if (epoch !== sessionEpoch.current) return;
      } catch (err) {
        if (epoch !== sessionEpoch.current) return;
        if (ownsFeed() && !isCancelledRead(err)) {
          setBackendError(err instanceof Error ? err.message : 'Unable to load campus feed.');
        }
      } finally {
        if (ownsFeed()) setBackendLoading(false);
      }
    },
    [ensureSectionData, readFeedHead]
  );

  const hasSocketConnectedRef = useRef(false);
  const disposeRecoveryRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let studyRead = 0;
    let studyDebounceTimer: number | null = null;
    const reactionVersions = new Map<string, number>();
    const archiveVersions = new Map<string, number>();
    const pendingOwnedPostIds = new Set<string>();
    const seenAnnouncementKeys = new Set<string>();
    const restoreTimers = createKeyedTimerRegistry();
    const { signal: effectSessionSignal } = sessionBoundary.capture();
    const refreshStudyFallback = () => {
      if (!isMountedRef.current || !hasBackendAuth()) return;
      // Never trigger campus-wide Study Hub refetches for users not using Study Hub.
      if (sectionLoadStateRef.current.study !== 'loaded') {
        sectionLoadStateRef.current.study = 'idle';
        return;
      }
      if (studyDebounceTimer !== null) return;
      studyDebounceTimer = window.setTimeout(() => {
        studyDebounceTimer = null;
        if (!isMountedRef.current || !hasBackendAuth()) return;
        const read = ++studyRead;
        const { signal } = sessionBoundary.capture();
        const baseline = new Map(collectionsRef.current.doubts.map((doubt) => [doubt.id, doubt]));
        void apiClient.listDoubts().then((response) => {
          if (signal.aborted || !isMountedRef.current || read !== studyRead) return;
          setDoubts((current) => mergeRecoveryRecords(current, response.doubts.map(mapBackendDoubt), baseline));
        }).catch(() => undefined);
      }, 250);
    };
    const unsubs = [
      realtimeClient.subscribe<{ postId: string; bookmarked: boolean; eventId?: string }>('bookmark:updated', ev => {
        if (!isMountedRef.current || invalidated.current) return;
        void savedCollection.remote(ev);
      }),
      realtimeClient.subscribe<{ post: any }>('post:created', (ev) => {
        if (!isMountedRef.current || !ev?.post?.id) return;
        const mapped = mapBackendPost(ev.post, currentUserIdRef.current);
        if (consumePendingOwnedPost(pendingOwnedPostIds, mapped.id)) {
          mapped.isOwnPost = true;
        }
        if (!canRetainPost(mapped)) return;
        const activeFeed = feedSelectionRef.current;
        if (!matchesFeedScope(mapped, activeFeed)) return;
        // Keep the user's reading position and personalized For You ranking stable:
        // route incoming realtime posts into the pending queue instead of prepending directly.
        if (renderedFeedRef.current.posts.some((p) => p.id === mapped.id)) return;
        setPendingFeedPosts((prev) =>
          queueIncomingFeedPost(renderedFeedRef.current.posts, prev, mapped, activeFeed, canRetainPost)
        );
      }),
      realtimeClient.subscribe<{ id: string }>('post:deleted', (ev) => {
        if (!isMountedRef.current || !ev?.id) return;
        invalidatePost(ev.id, undefined, true);
      }),
      realtimeClient.subscribe<{ id: string; isArchived: boolean; version?: number }>('post:archived', (ev) => {
        if (!isMountedRef.current || !ev?.id || typeof ev.isArchived !== 'boolean') return;
        if (!acceptArchiveEventVersion(archiveVersions, ev.id, ev.version).accept) return;
        const alreadyPresent = renderedFeedRef.current.posts.some((p) => p.id === ev.id);
        const alreadyPending = pendingFeedPostsRef.current.some((p) => p.id === ev.id);
        const isHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
        const decision = planArchiveEventAction({
          isArchived: ev.isArchived,
          alreadyPresent,
          alreadyPending,
          hasBackendAuth: hasBackendAuth(),
          activeSection: activeSectionRef.current,
          isHidden,
        });
        if (decision.action === 'remove') {
          restoreTimers.cancel(ev.id);
          setPosts((prev) => prev.filter((p) => p.id !== ev.id));
          setPendingFeedPosts((prev) => prev.filter((p) => p.id !== ev.id));
          purgePostFromFeedCache(feedCacheRef.current, ev.id);
          return;
        }
        updatePostInteraction(ev.id, (post) => ({ ...post, isArchived: false }));
        if (decision.action === 'fetch_post_no_view') {
          const activeFeed = feedSelectionRef.current;
          const jitterMs = Math.floor(Math.random() * 1500);
          restoreTimers.schedule(ev.id, jitterMs, () => {
            if (effectSessionSignal.aborted || !isMountedRef.current || activeSectionRef.current !== 'home') return;
            if (renderedFeedRef.current.posts.some((p) => p.id === ev.id)) return;
            if (pendingFeedPostsRef.current.some((p) => p.id === ev.id)) return;
            void apiClient
              .getPost(ev.id, effectSessionSignal, { recordView: false })
              .then((res) => {
                if (effectSessionSignal.aborted || !isMountedRef.current || !res?.post) return;
                const mapped = mapBackendPost(res.post, currentUserIdRef.current);
                if (!canRetainPost(mapped) || !matchesFeedScope(mapped, activeFeed)) return;
                if (renderedFeedRef.current.posts.some((p) => p.id === mapped.id)) return;
                setPendingFeedPosts((prev) =>
                  queueIncomingFeedPost(
                    renderedFeedRef.current.posts,
                    prev,
                    mapped,
                    activeFeed,
                    canRetainPost
                  )
                );
              })
              .catch(() => {});
          });
        }
      }),
      realtimeClient.subscribe<{ postId: string; isOwnPost: boolean }>('post:owned', (ev) => {
        if (!isMountedRef.current || !ev?.postId || ev.isOwnPost !== true) return;
        // Private owner-only signal for approved anonymous posts: grant ownership
        // controls immediately without disclosing identity to unrelated viewers.
        const present = renderedFeedRef.current.posts.some((p) => p.id === ev.postId);
        if (!present) {
          recordPendingOwnedPost(pendingOwnedPostIds, ev.postId);
        }
        updatePostInteraction(ev.postId, (post) => ({ ...post, isOwnPost: true }));
        setPendingFeedPosts((prev) =>
          prev.map((p) => (p.id === ev.postId ? { ...p, isOwnPost: true } : p))
        );
      }),
      realtimeClient.subscribe<{
        user: { id: string; displayName?: string; avatarId?: string | null; department?: string; year?: string };
      }>('user:profile_updated', (ev) => {
        if (!isMountedRef.current || !ev?.user?.id) return;
        const u = ev.user;
        const name = u.displayName || 'Student';
        const initials = name
          .split(' ')
          .map((w) => w[0])
          .join('')
          .slice(0, 2)
          .toUpperCase();
        syncAuthorProfileAcrossState({
          ...CURRENT_USER,
          id: u.id,
          displayName: name,
          initials,
          avatarId: u.avatarId ?? null,
          department: u.department ?? '',
          year: u.year ?? '',
        });
      }),
      realtimeClient.subscribe<{
        id: string;
        title?: string | null;
        content?: string;
        isSharedToCampus?: boolean;
      }>('post:updated', (ev) => {
        if (!isMountedRef.current || !ev?.id) return;
        updatePostInteraction(ev.id, p => ({
                  ...p,
                  ...(ev.title !== undefined ? { title: ev.title ?? undefined } : {}),
                  ...(ev.content !== undefined ? { content: ev.content } : {}),
                  ...(ev.isSharedToCampus !== undefined ? { isSharedToCampus: ev.isSharedToCampus } : {}),
        }));
        void savedCollection.rehydrate(ev.id);
      }),
      realtimeClient.subscribe<{ postId: string; commentId: string }>('comment:deleted', (ev) => {
        if (!isMountedRef.current || !ev?.postId || !ev?.commentId) return;
        imageViewer.revokedItem('commentId', ev.commentId);
        locks.invalidate('delete-reply:' + JSON.stringify([ev.postId, ev.commentId]));
        replyDeletes.hide(ev.postId, ev.commentId);
        updatePostInteraction(ev.postId, (item) => withoutReplies(item, new Set([ev.commentId])));
        updatePostInteractionVersion((v) => v + 1);
        void savedCollection.rehydrate(ev.postId, 'comment-deleted:' + ev.commentId);
      }),
      realtimeClient.subscribe<{ postId: string; parentId?: string | null; comment: any }>(
        'comment:created',
        (ev) => {
          if (!isMountedRef.current || !ev?.postId || !ev?.comment?.id) return;
          const rawC = ev.comment;
          const mappedComment: PostComment = {
            id: rawC.id,
            isAnonymous: Boolean(rawC.isAnonymous),
            author: rawC.isAnonymous || !rawC.author
              ? undefined
              : {
                  id: rawC.author.id,
                  name: rawC.author.displayName || 'SRM AP Student',
                  handle: rawC.author.handle || '@student',
                  avatarColor: 'bg-sky-100 text-sky-800',
                  avatarId: rawC.author.avatarId ?? null,
                  initials: (rawC.author.displayName || 'SR')
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((w: string) => w[0]?.toUpperCase() || '')
                    .join(''),
                  department: rawC.author.department || 'CSE',
                  year: rawC.author.year || 'Student',
                  verified: true,
                },
            content: rawC.content || '',
            timestamp: 'Just now',
            likes: Number(rawC.likes ?? 0),
            moderationStatus: 'published',
            reportedBy: [],
            attachments: Array.isArray(rawC.attachments) ? rawC.attachments : [],
            replies: [],
          };
          updatePostInteraction(ev.postId, (post) => ({
            ...post, comments: insertConfirmedComment(post.comments, mappedComment, ev.parentId ?? undefined),
          }));
          void savedCollection.rehydrate(ev.postId, 'comment-created:' + rawC.id);
        }
      ),
      realtimeClient.subscribe<{
        postId: string;
        reactions: Partial<Record<ReactionType, number>>;
        likes: number;
        version?: number;
      }>('reaction:updated', (ev) => {
        if (!isMountedRef.current || !ev?.postId) return;
        const hasVersion = typeof ev.version === 'number' && Number.isFinite(ev.version);
        if (hasVersion) {
          const prevVersion = reactionVersions.get(ev.postId) ?? 0;
          if (ev.version! < prevVersion) return;
          reactionVersions.delete(ev.postId);
          reactionVersions.set(ev.postId, ev.version!);
          if (reactionVersions.size > 500) {
            reactionVersions.delete(reactionVersions.keys().next().value!);
          }
        } else if (reactionIntents.has(ev.postId)) {
          return;
        }
        if (reactionIntents.has(ev.postId) && !hasVersion) return;
        updatePostInteraction(ev.postId, (post) => ({
          ...post, reactions: ev.reactions || {}, likes: Math.max(0, Number(ev.likes ?? 0)),
        }));
      }),
      realtimeClient.subscribe<{
        postId: string;
        poll: {
          question?: string;
          options: Array<{ id: string; text: string; votes: number; percentage: number }>;
          totalVotes: number;
        };
      }>('poll:updated', (ev) => {
        if (!isMountedRef.current || !ev?.postId || !ev?.poll) return;
        updatePostInteraction(ev.postId, (post) => {
          if (!post.poll) return post;
          const totalVotes = Math.max(0, Number(ev.poll.totalVotes ?? 0));
          const byId = new Map(ev.poll.options.map((opt) => [opt.id, opt]));
          return {
            ...post,
            poll: {
              ...post.poll,
              totalVotes,
              options: post.poll.options.map((opt) => {
                const updated = byId.get(opt.id);
                if (!updated) return opt;
                return {
                  ...opt,
                  votes: Math.max(0, Number(updated.votes ?? opt.votes)),
                };
              }),
            },
          };
        });
      }),
      realtimeClient.subscribe<{ report: any }>('moderation:report_updated', (ev) => {
        if (!isMountedRef.current || !ev?.report?.id) return;
        setReports((prev) =>
          prev.map((r) => (r.id === ev.report.id ? { ...r, ...mapBackendReport(ev.report) } : r))
        );
      }),
      realtimeClient.subscribe<{ announcement: AnnouncementEventPayload }>(
        'admin:announcement_updated',
        (ev) => {
          if (!isMountedRef.current || !ev?.announcement) return;
          const decision = shouldSurfaceAnnouncement(
            ev.announcement,
            isAdminRole(roleRef.current),
            seenAnnouncementKeys
          );
          if (!decision.show) return;
          if (decision.reason === 'published' && ev.announcement.title) {
            showToast(`Announcement: ${ev.announcement.title}`, 'info');
          }
        }
      ),
      realtimeClient.subscribe<{ postId: string; commentId: string; likes: number }>(
        'comment:liked',
        (ev) => {
          if (!isMountedRef.current || !ev?.postId || !ev?.commentId) return;
          if (commentLikeIntents.has(JSON.stringify([ev.postId, ev.commentId]))) return;
          updatePostInteraction(ev.postId, (post) => ({
            ...post, comments: updateComment(post.comments, ev.commentId, (comment) => ({
              ...comment, likes: Math.max(0, Number(ev.likes ?? comment.likes)),
            })),
          }));
        }
      ),
      realtimeClient.subscribe<{ notification: any }>('notification:created', (ev) => {
        if (!isMountedRef.current || invalidated.current || !ev?.notification?.id) return;
        const mapped = mapBackendNotification(ev.notification);
        if (clearedNotifications.current.has(mapped.id)) return;
        setNotifications((prev) =>
          prev.some((n) => n.id === mapped.id) ? prev : [mapped, ...prev]
        );
      }),
      realtimeClient.subscribe<{ notificationIds?: string[]; bulk?: boolean }>('notification:read', (ev) => {
        if (!isMountedRef.current || invalidated.current) return;
        if (Array.isArray(ev?.notificationIds) && ev.notificationIds.length > 0) {
          const ids = ev.notificationIds;
          setNotifications((prev) => applyRemoteNotificationRead(prev, ids, confirmedNotificationReads.current));
        } else if (ev?.bulk && hasBackendAuth()) {
          const baselineIds = new Set(collectionsRef.current.notifications.map((item) => item.id));
          apiClient.getNotifications().then((res) => {
            if (!isMountedRef.current || invalidated.current) return;
            setNotifications((prev) =>
              applyBulkNotificationFallback(
                prev,
                res.notifications.map(mapBackendNotification),
                baselineIds,
                'read'
              )
            );
          }).catch(() => {});
        }
      }),
      realtimeClient.subscribe<{ notificationIds?: string[]; bulk?: boolean }>('notification:deleted', (ev) => {
        if (!isMountedRef.current || invalidated.current) return;
        if (Array.isArray(ev?.notificationIds) && ev.notificationIds.length > 0) {
          const ids = ev.notificationIds;
          setNotifications((prev) => applyRemoteNotificationDelete(prev, ids, clearedNotifications.current));
        } else if (ev?.bulk && hasBackendAuth()) {
          const baselineIds = new Set(collectionsRef.current.notifications.map((item) => item.id));
          apiClient.getNotifications().then((res) => {
            if (!isMountedRef.current || invalidated.current) return;
            setNotifications((prev) =>
              applyBulkNotificationFallback(
                prev,
                res.notifications.map(mapBackendNotification),
                baselineIds,
                'deleted'
              )
            );
          }).catch(() => {});
        }
      }),
      realtimeClient.subscribe<{ id?: string; doubt?: any }>('study:doubt_created', (ev) => {
        if (!isMountedRef.current || !hasBackendAuth()) return;
        if (ev?.doubt?.id) {
          if (sectionLoadStateRef.current.study !== 'loaded') return;
          const mapped = mapBackendDoubt(ev.doubt);
          setDoubts((prev) => (prev.some((d) => d.id === mapped.id) ? prev : [mapped, ...prev]));
          return;
        }
        refreshStudyFallback();
      }),
      realtimeClient.subscribe<{
        action?: string;
        doubtId?: string;
        answerId?: string;
        upvotes?: number;
        isAccepted?: boolean;
        solved?: boolean;
        answer?: any;
      }>('study:doubt_updated', (ev) => {
        if (!isMountedRef.current || !hasBackendAuth()) return;
        if (sectionLoadStateRef.current.study !== 'loaded') return;
        if (!ev?.doubtId) {
          refreshStudyFallback();
          return;
        }
        if (ev.action === 'doubt_deleted') {
          setDoubts((prev) => prev.filter((d) => d.id !== ev.doubtId));
          return;
        }
        if (ev.action === 'answer_deleted' && ev.answerId) {
          setDoubts((prev) =>
            prev.map((d) =>
              d.id === ev.doubtId
                ? { ...d, answers: d.answers.filter((a) => a.id !== ev.answerId) }
                : d
            )
          );
          return;
        }
        if (ev.action === 'answer_upvoted' && ev.answerId && typeof ev.upvotes === 'number') {
          setDoubts((prev) =>
            prev.map((d) =>
              d.id === ev.doubtId
                ? {
                    ...d,
                    answers: d.answers.map((a) =>
                      a.id === ev.answerId ? { ...a, upvotes: Math.max(0, ev.upvotes!) } : a
                    ),
                  }
                : d
            )
          );
          return;
        }
        if (ev.action === 'answer_accepted' && ev.answerId) {
          setDoubts((prev) =>
            prev.map((d) =>
              d.id === ev.doubtId
                ? {
                    ...d,
                    solved: true,
                    answers: d.answers.map((a) =>
                      a.id === ev.answerId ? { ...a, isAccepted: true } : a
                    ),
                  }
                : d
            )
          );
          return;
        }
        if (ev.action === 'solved_toggled' && typeof ev.solved === 'boolean') {
          setDoubts((prev) =>
            prev.map((d) => (d.id === ev.doubtId ? { ...d, solved: Boolean(ev.solved) } : d))
          );
          return;
        }
        if (ev.action === 'answer_created' && ev.answer?.id) {
          setDoubts((prev) =>
            prev.map((d) => {
              if (d.id !== ev.doubtId) return d;
              if (d.answers.some((a) => a.id === ev.answer.id)) return d;
              const raw = ev.answer;
              return {
                ...d,
                answers: [
                  ...d.answers,
                  {
                    id: raw.id,
                    author: raw.isAnonymous ? 'Anonymous' : raw.author?.displayName || 'Student',
                    isAnonymous: Boolean(raw.isAnonymous),
                    isOwnAnswer: false,
                    authorId: raw.isAnonymous ? undefined : raw.author?.id,
                    authorAvatarId: raw.isAnonymous ? undefined : raw.author?.avatarId ?? undefined,
                    authorDept: raw.isAnonymous ? undefined : raw.author?.department ?? undefined,
                    authorYear: raw.isAnonymous ? undefined : raw.author?.year ?? undefined,
                    content: raw.content ?? '',
                    upvotes: Number(raw.upvotes ?? 0),
                    isAccepted: Boolean(raw.isAccepted),
                    attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
                    timestamp: 'Just now',
                    createdAt: raw.createdAt || new Date().toISOString(),
                  },
                ],
              };
            })
          );
          return;
        }
        refreshStudyFallback();
      }),
      realtimeClient.subscribe<{ community: any }>('community:created', (ev) => {
        if (!isMountedRef.current || !ev?.community?.id) return;
        const mapped = mapBackendCommunity(ev.community);
        setCommunities((prev) =>
          prev.some((c) => c.id === mapped.id)
            ? prev.map((c) => (c.id === mapped.id ? { ...c, ...mapped, isJoined: c.isJoined } : c))
            : [mapped, ...prev]
        );
      }),
      realtimeClient.subscribe<{ communityId?: string }>('community:membership_revoked', (ev) => {
        if (!isMountedRef.current || invalidated.current || !ev?.communityId) return;
        const comm = collectionsRef.current.communities.find((c) => c.id === ev.communityId);
        invalidateCommunity(ev.communityId, comm?.visibility === 'PUBLIC');
      }),
      realtimeClient.subscribe<{ community: any }>('community:updated', (ev) => {
        if (!isMountedRef.current || !ev?.community?.id) return;
        const raw = ev.community;
        communityDetailPortalCache.invalidate((entry) => entry.community?.id === raw.id);
        if (raw.isActive === false || raw.isArchived === true) {
          invalidateCommunity(raw.id, false);
          setCommunities((prev) => prev.filter((c) => c.id !== raw.id));
          return;
        }
        const mapped = mapBackendCommunity(raw);
        const previous = collectionsRef.current.communities.find((item) => item.id === raw.id);
        if (mapped.visibility === 'PRIVATE' && previous?.visibility === 'PUBLIC' && !previous.isJoined) {
          invalidateCommunity(raw.id);
        }
        setCommunities((prev) =>
          prev.some((c) => c.id === mapped.id)
            ? prev.map((c) => (c.id === mapped.id ? { ...c, ...mapped, isJoined: c.isJoined } : c))
            : [mapped, ...prev]
        );
      }),
      realtimeClient.subscribe<{ communityId: string; messageId: string }>(
        'community:message:deleted',
        (ev) => {
          if (!isMountedRef.current || !ev?.messageId) return;
          imageViewer.revokedItem('messageId', ev.messageId);
          setCommunityMessages((prev) => clearDeletedChatMessage(prev, ev.messageId));
        }
      ),
      realtimeClient.subscribe<{
        communityId: string;
        messageId: string;
        reactions: Record<string, number>;
        reactionRevision?: number;
      }>(
        'community:message:reacted',
        (ev) => {
          if (!isMountedRef.current || !ev?.messageId || !ev?.reactions) return;
          setCommunityMessages((prev) =>
            prev.map((m) => {
              if (m.id !== ev.messageId) return m;
              const merged = mergeChatReactionCounts(
                m.reactions,
                ev.reactions,
                m.reactionRevision,
                ev.reactionRevision
              );
              return merged ? { ...m, ...merged } : m;
            })
          );
        }
      ),
      realtimeClient.subscribe<FunZoneSchedulePayload>('fun_zone:schedule_updated', (ev) => {
        if (!isMountedRef.current || !hasBackendAuth()) return;
        const isVisible =
          typeof document === 'undefined' || document.visibilityState === 'visible';
        const isViewingFunZone = shouldRefreshModuleOnEvent({
          isLoaded: sectionLoadStateRef.current.funZone === 'loaded',
          isVisible,
          activeSection: activeSectionRef.current,
          relevantSections: ['fun-zone'],
        });
        const plan = resolveFunZoneScheduleRefresh(
          ev,
          isViewingFunZone,
          isVisible
        );
        if (plan.markIdle) {
          sectionLoadStateRef.current.funZone = 'idle';
          return;
        }
        // U02 / REVIEW-13 F02: Apply refreshed QOTD/battle responses to active Fun Zone state
        // via shared schedule event so newly activated or closed items update immediately.
        if (plan.refreshQotd) {
          const qotdRequestedAt = Date.now();
          void apiClient
            .getQotd()
            .then((res) => {
              if (!isMountedRef.current || !hasBackendAuth()) return;
              window.dispatchEvent(
                new CustomEvent('dlink:funzone-qotd', { detail: { ...res, __requestedAt: qotdRequestedAt } }),
              );
            })
            .catch(() => {
              sectionLoadStateRef.current.funZone = 'idle';
            });
        }
        if (plan.refreshBattles) {
          const battlesRequestedAt = Date.now();
          void apiClient
            .listBattles()
            .then((res) => {
              if (!isMountedRef.current || !hasBackendAuth()) return;
              window.dispatchEvent(
                new CustomEvent('dlink:funzone-battles', { detail: { ...res, __requestedAt: battlesRequestedAt } }),
              );
            })
            .catch(() => {
              sectionLoadStateRef.current.funZone = 'idle';
            });
        }
      }),
      realtimeClient.subscribe<{ id?: string; note?: any }>('study:note_created', (ev) => {
        if (!isMountedRef.current || !hasBackendAuth()) return;
        if (ev?.note?.id) {
          if (sectionLoadStateRef.current.notes !== 'loaded') return;
          const mapped = mapBackendNote(ev.note);
          setNotes((prev) => mergeSavedNoteFlags(prev, prev.some((n) => n.id === mapped.id) ? prev : [mapped, ...prev]));
          return;
        }
        const isVisible =
          typeof document === 'undefined' || document.visibilityState === 'visible';
        if (!shouldRefreshModuleOnEvent({
          isLoaded: sectionLoadStateRef.current.notes === 'loaded',
          isVisible,
          activeSection: activeSectionRef.current,
          relevantSections: ['study-hub', 'saved'],
        })) {
          sectionLoadStateRef.current.notes = 'idle';
          return;
        }
        void apiClient
          .listNotes()
          .then((res) => setNotes((prev) => mergeSavedNoteFlags(prev, res.notes.map(mapBackendNote))))
          .catch(() => {});
      }),
      realtimeClient.subscribe<{ id?: string }>('study:note_deleted', (ev) => {
        if (!isMountedRef.current || !ev?.id) return;
        setNotes((prev) => prev.filter((n) => n.id !== ev.id));
      }),
      realtimeClient.subscribe<{ id?: string }>('study:doubt_deleted', (ev) => {
        if (!isMountedRef.current || !ev?.id) return;
        setDoubts((prev) => prev.filter((d) => d.id !== ev.id));
      }),
      realtimeClient.subscribe<{ doubtId?: string; answerId?: string }>('study:doubt_answer_deleted', (ev) => {
        if (!isMountedRef.current || !ev?.answerId) return;
        setDoubts((prev) =>
          prev.map((d) =>
            !ev.doubtId || d.id === ev.doubtId
              ? { ...d, answers: d.answers.filter((a) => a.id !== ev.answerId) }
              : d
          )
        );
      }),
    ];
    return () => {
      restoreTimers.dispose();
      if (studyDebounceTimer !== null) {
        window.clearTimeout(studyDebounceTimer);
        studyDebounceTimer = null;
      }
      unsubs.forEach((fn) => fn());
    };
  }, [user.id]);

  const connectRealtime = (token: string) => {
    const epoch = sessionEpoch.current;
    let connectionLive = true;
    const ownsSocket = () => connectionLive && epoch === sessionEpoch.current && !invalidated.current;
    let checkingSocketAuth = false;
    const verifySocketAuth = () => {
      if (!ownsSocket() || checkingSocketAuth) return;
      checkingSocketAuth = true;
      void apiClient.getMe().then(({ user: liveUser }) => {
        if (!ownsSocket()) return;
        if (liveUser.isSuspended || liveUser.role !== roleRef.current) endSession('home', 'Your access changed. Sign in again.', 'warning');
      }).catch((err: unknown) => {
        if (ownsSocket() && err instanceof ApiError && err.status === 403) {
          endSession('home', 'Your access changed. Sign in again.', 'warning');
        }
      }).finally(() => {
        // REVIEW-11B (RT03): Always reset the in-flight auth verification latch
        // so future reconnects and revalidations are never permanently suppressed.
        checkingSocketAuth = false;
      });
    };
    disposeRecoveryRef.current?.();
    let connectedLast = false;
    let deferredRecovery = false;
    const recovery = createRecoveryCycle(async (boundary) => {
      if (!ownsSocket() || !hasBackendAuth()) return;
      const plan = planReconnectRecovery({
        role: roleRef.current,
        activeSection: activeSectionRef.current,
        activeChatId: activeChatIdRef.current,
        isHidden: typeof document !== 'undefined' && document.hidden,
        funZoneLoaded: sectionLoadStateRef.current.funZone === 'loaded',
        studyHubLoaded: sectionLoadStateRef.current.study === 'loaded',
        notesLoaded: sectionLoadStateRef.current.notes === 'loaded',
        savedSubTab: navigationState.get('saved:tab', undefined as string | undefined),
        studySubTab: navigationState.get('study-hub:tab', undefined as string | undefined),
      });
      if (plan.deferred) {
        deferredRecovery = true;
        return;
      }
      deferredRecovery = false;
      const generation = feedRequestSeqRef.current;
      const feed = feedSelectionRef.current;
      const activeCid = activeChatIdRef.current;
      const inboxAtStart = new Map(collectionsRef.current.notifications.map((item) => [item.id, item]));
      const rosterAtStart = new Map(collectionsRef.current.communities.map((item) => [item.id, item]));
      const reads: Promise<unknown>[] = [];
      if (plan.notifications) {
        reads.push(
          apiClient.getNotifications({ after: boundary }).then((res) => {
            if (ownsSocket() && isMountedRef.current) {
              setNotifications((prev) => !ownsSocket() ? prev
                : mergeRecoveryRecords(prev, res.notifications.map(mapBackendNotification), inboxAtStart));
              setNotificationsStatus('ready');
            }
          }),
        );
      }
      if (plan.communities) {
        reads.push(
          apiClient.listCommunities(undefined, { after: boundary }).then((res) => {
            if (ownsSocket() && isMountedRef.current) {
              const live = new Map(collectionsRef.current.communities.map((item) => [item.id, item]));
              const roster = res.communities.map(mapBackendCommunity).map((item) => {
                const before = rosterAtStart.get(item.id);
                const current = live.get(item.id);
                // Preserve a server-confirmed join that finished after this read started.
                return current?.isJoined && !before?.isJoined ? { ...item, isJoined: true, membershipStatus: current.membershipStatus } : item;
              });
              reconcileCommunities(roster);
            }
          }),
        );
      }
      if (plan.feedHead) {
        reads.push(readFeedHead(feed, generation, currentUserIdRef.current, { recoveryAfter: boundary }));
      }
      if (plan.activeChat && activeCid) {
        reads.push(loadCommunityMessages(activeCid, boundary));
      }
      if (plan.funZone) {
        reads.push(loadFunZoneContent(boundary));
        const qotdRequestStartedAt = Date.now();
        reads.push(
          apiClient.getQotd().then((res) => {
            if (ownsSocket() && isMountedRef.current) {
              window.dispatchEvent(new CustomEvent('dlink:funzone-qotd', { detail: { ...res, __requestedAt: qotdRequestStartedAt } }));
            }
          }),
        );
        const battlesRequestStartedAt = Date.now();
        reads.push(
          apiClient.listBattles().then((res) => {
            if (ownsSocket() && isMountedRef.current) {
              window.dispatchEvent(new CustomEvent('dlink:funzone-battles', { detail: { ...res, __requestedAt: battlesRequestStartedAt } }));
            }
          }),
        );
      }
      if (plan.studyHub) {
        const doubtsAtStart = new Map(collectionsRef.current.doubts.map((doubt) => [doubt.id, doubt]));
        reads.push(
          apiClient.listDoubts().then((res) => {
            if (ownsSocket() && isMountedRef.current) {
              setDoubts((current) => !ownsSocket() ? current
                : mergeRecoveryRecords(current, res.doubts.map(mapBackendDoubt), doubtsAtStart));
              setStudyStatus('ready');
            }
          }),
        );
      }
      if (plan.studyExperiences) {
        // S01: Stamp request dispatch timestamp & session epoch BEFORE the async GET starts.
        const requestedAt = Date.now();
        const dispatchEpoch = sessionEpoch.current;
        reads.push(
          apiClient.listExperiences({ limit: 30 }).then((res) => {
            if (ownsSocket() && isMountedRef.current && dispatchEpoch === sessionEpoch.current) {
              window.dispatchEvent(
                new CustomEvent('dlink:study-experiences-refresh', {
                  detail: { ...res, __requestedAt: requestedAt, __dispatchEpoch: dispatchEpoch },
                }),
              );
            }
          }),
        );
      }
      if (plan.savedNotes) {
        reads.push(
          apiClient.listNotes().then((res) => {
            if (ownsSocket() && isMountedRef.current) {
              const next = res.notes.map(mapBackendNote);
              setNotes((prev) => !ownsSocket() ? prev : mergeSavedNoteFlags(prev, next));
              setSavedNotesStatus('ready');
            }
          }),
        );
      }
      if (plan.saved) {
        const savedRead = savedCollection.reconnect();
        if (savedRead) reads.push(savedRead);
      }
      if (plan.adminReports && isAdminRole(roleRef.current)) {
        // A11: Capture baseline BEFORE the async GET starts (no side-effects inside setReports).
        const reportsAtStart = collectionsRef.current.reports;
        const baselineReportIds = new Set(reportsAtStart.map((r) => r.id));
        const resolvedAtStart = new Map<string, ModerationReport>();
        for (const r of reportsAtStart) {
          if (r.status !== 'Pending') resolvedAtStart.set(r.id, r);
        }
        reads.push(
          apiClient.listReports().then((res) => {
            if (ownsSocket() && isMountedRef.current) {
              const incoming = res.reports.map(mapBackendReport);
              setReports((current) => {
                if (!ownsSocket()) return current;
                const currentById = new Map(current.map((r) => [r.id, r]));
                const merged = incoming.map((r) => {
                  const cur = currentById.get(r.id);
                  // Never allow a stale Pending response to overwrite any report that is already
                  // resolved/dismissed/reviewed either before OR during this recovery GET.
                  if (cur && cur.status !== 'Pending' && r.status === 'Pending') {
                    return cur;
                  }
                  const priorResolved = resolvedAtStart.get(r.id);
                  if (priorResolved && r.status === 'Pending') {
                    return priorResolved;
                  }
                  return r;
                });
                const seenIds = new Set(merged.map((r) => r.id));
                for (const cur of current) {
                  if (!seenIds.has(cur.id) && !baselineReportIds.has(cur.id)) {
                    merged.unshift(cur);
                  }
                }
                return merged;
              });
            }
          }),
        );
      }
      await Promise.allSettled(reads);
    }, (work) => {
      const delay = computeReconnectDelayMs(Boolean(activeChatIdRef.current));
      const timer = window.setTimeout(work, delay);
      return () => window.clearTimeout(timer);
    });
    const handleVisibilityRecovery = () => {
      if (typeof document !== 'undefined' && !document.hidden && deferredRecovery && ownsSocket()) {
        deferredRecovery = false;
        recovery.reconnect();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityRecovery);
    }
    disposeRecoveryRef.current = () => {
      connectionLive = false;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityRecovery);
      }
      recovery.dispose();
    };
    hasSocketConnectedRef.current = false;
    realtimeClient.connect(token, {
      onMessage: (payload) => {
        if (!isMountedRef.current || !ownsSocket() || !roomAccess.current.allows(payload.communityId)) return;
        if (!claimChatArrival(payload.id, collectionsRef.current.communityMessages, seenRealtimeIdsRef.current)) return;
        setCommunityMessages((prev) => {
          const mapped = {
            ...mapBackendMessage(payload),
            isOwnMessage: payload.author?.id === currentUserIdRef.current,
          };
          return applyIncomingChatMessage(prev, mapped);
        });
        if (isUnreadChatArrival(activeSectionRef.current, activeChatIdRef.current,
          payload.communityId, payload.author?.id === currentUserIdRef.current)) {
          setUnreadByCommunity((prev) => ({
            ...prev,
            [payload.communityId]: (prev[payload.communityId] ?? 0) + 1,
          }));
        }
      },
      onConnectChange: (connected) => {
        if (!isMountedRef.current || connected === connectedLast) return;
        connectedLast = connected;
        if (!connected) return;
        setRealtimeError(null);
        if (hasSocketConnectedRef.current) { recovery.reconnect(); }
        hasSocketConnectedRef.current = true;
      },
      onRoomDenied: invalidateCommunity,
      onServerDisconnect: verifySocketAuth,
      onError: (msg, meta) => {
        if (meta?.isAuthError) verifySocketAuth();
        if (!isMountedRef.current) return;
        setRealtimeError(msg);
      },
    });
  };

  // The role comes only from a server response, never from browser storage.
  const startSession = (
    token: string,
    profile: UserProfile,
    preloadedPostsPromise?: ReturnType<typeof apiClient.listPosts>
  ) => {
    if (invalidated.current) return;
    if (profile.isSuspended) {
      endSession('home', 'Your account is currently restricted.', 'warning');
      return;
    }
    sessionBoundary.identify(profile.id);
    ownedToken.current = token;
    applyRole(profile.role);
    setStoredUser(profile);
    // F02: Non-authoritative UI hint only — avoids speculative GET /api/posts on returning staff loads.
    // Authorization always comes strictly from the backend getMe() response.
    try {
      if (profile.role === 'super_admin' || profile.role === 'admin') {
        window.sessionStorage.setItem('dlink_skip_feed_preload', '1');
      } else {
        window.sessionStorage.removeItem('dlink_skip_feed_preload');
      }
    } catch {
      // Storage unavailable; fall back cleanly.
    }
    if (profile.role === 'student' && !profile.onboardingCompleted) {
      preloadedPostsPromise?.catch(() => undefined);
      return;
    }
    connectRealtime(token);
    hydrateFromBackend(profile.role, profile.id, preloadedPostsPromise);
  };

  const invalidateSession = useCallback((destination?: NavSection, notice: ToastMessage | null = null, keepCredentials = false) => {
    if (invalidated.current) return;
    invalidated.current = true;
    sessionEpoch.current += 1;
    feedRequestSeqRef.current += 1;
    cancelFeedRetryTimers();
    feedCursorGuardRef.current.clear();
    feedRetryCoordinatorRef.current.clearAll();
    openMicReactionSeqRef.current.advanceSession(sessionEpoch.current);
    openMicReactionQueueRef.current.clearAll();
    openMicReactionBaselineRef.current.clear();
    sessionBoundary.invalidate();
    if (!keepCredentials) authStorage.clearSession();
    realtimeClient.disconnect();
    try {
      purgeLegacyUserStorage(window.localStorage);
      window.sessionStorage.removeItem('dlink_demo_active');
      window.sessionStorage.removeItem('dlink_communities_segment');
      window.sessionStorage.removeItem('dlink_skip_feed_preload');
    } catch {
      // Session isolation does not depend on storage being available.
    }
    if (destination) window.history.replaceState(null, '', getPathForSection(destination));
    resetView(notice);
  }, [resetView]);

  const endSession = (destination?: NavSection, text?: string, tone: ToastMessage['tone'] = 'info') =>
    invalidateSession(destination, text ? { id: String(Date.now()), text, tone } : null);

  useEffect(() => {
    if (initialNotice) {
      toastTimer.current = window.setTimeout(() => setToast(null), 3200);
    }
    return () => window.clearTimeout(toastTimer.current);
  }, [initialNotice]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea === window.localStorage && ownedToken.current &&
          authStorage.reconcileStorageChange(event.key, ownedToken.current)) {
        // Another tab changed credentials. Keep its replacement token for getMe.
        invalidateSession(undefined, null, true);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [invalidateSession]);

  // Re-registered each render so the handler never holds stale state.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      const wasStaff = isAdminRole(roleRef.current) || passwordChangePending.current;
      endSession(wasStaff ? 'admin-login' : 'home', 'Your session expired. Please sign in again.', 'warning');
    });
    return () => setUnauthorizedHandler(null);
  });

  const loadMorePosts = useCallback(async () => {
    if (!hasBackendAuth()) return;
    const generation = feedRequestSeqRef.current;
    const ownsResult = ownFeedRequest(feedRequestSeqRef, generation);
    if (!feedBoundaryRef.current.hasMore) return;
    const feed = feedSelectionRef.current;
    const scopeKey = feedKey(feed);
    const activeCursor = feedCursorRef.current;
    if (feedCursorGuardRef.current.isBlocked(scopeKey, activeCursor)) {
      feedCursorRef.current = null;
      setHasMorePosts(false);
      feedBoundaryRef.current = { ...feedBoundaryRef.current, hasMore: false };
      return;
    }
    const retryKey = `page:${generation}:${scopeKey}`;
    if (feedRetryCoordinatorRef.current.remainingCooldownMs(retryKey) > 0) {
      return;
    }
    const request = claimFeedPage(pageReadRef, generation);
    if (!request) return;
    setLoadingMorePosts(true);
    const done = loadingProgress.start();
    let permission = roomAccess.current.revision();
    const abortCtrl = new AbortController();
    feedRetryAbortRef.current?.abort();
    feedRetryAbortRef.current = abortCtrl;
    const sessionSig = sessionBoundary.capture().signal;
    const retrySignal = AbortSignal.any([sessionSig, abortCtrl.signal]);
    let attemptedCursor: string | null = null;
    try {
      const head = headReadRef.current;
      if (head?.generation === generation) await head.promise.catch(() => {});
      if (!ownsResult() || !request.isCurrent() || !feedBoundaryRef.current.hasMore) return;
      const boundary = feedBoundaryRef.current;
      permission = roomAccess.current.revision();
      const nextPage = boundary.page + 1;
      attemptedCursor = feedCursorRef.current;
      if (feedCursorGuardRef.current.isBlocked(scopeKey, attemptedCursor)) {
        feedCursorRef.current = null;
        setHasMorePosts(false);
        feedBoundaryRef.current = { ...boundary, hasMore: false };
        return;
      }
      const baseline = new Map(renderedFeedRef.current.posts.map((post) => [post.id, post]));
      const pendingAtStart = new Set(reactionIntents.keys());
      const pendingCommentLikesAtStart = new Set(commentLikeIntents.keys());
      const res = await feedRetryCoordinatorRef.current.run(
        retryKey,
        () => apiClient.listPosts(
          feedReadArgs(feed, nextPage, attemptedCursor),
          { scope: String(generation), signal: retrySignal },
        ),
        {
          signal: retrySignal,
          onBusyCooldown: (retryAfterMs, willAutoRetry) => {
            if (!ownsResult() || !request.isCurrent()) return;
            scheduleLoadMoreCooldown(retryAfterMs);
            if (!willAutoRetry) {
              setFeedNotice({
                kind: 'capacity_busy',
                message: 'Campus feed is temporarily busy. Please try again in a moment.',
                actionLabel: 'Retry',
              });
            }
          },
        },
      );
      if (!ownsResult() || !request.isCurrent() || feedBoundaryRef.current !== boundary ||
          roomAccess.current.revision() !== permission) return;
      const wire = wireFeedPage(res.posts, res.highlights);
      feedCursorRef.current = typeof res.cursor === 'string' && res.cursor ? res.cursor : null;
      const serverHasMore = typeof res.hasMore === 'boolean' ? res.hasMore : wire.full;
      const next = feedBoundary(boundary, nextPage, wire.ids, serverHasMore);
      const mapped = res.posts.map((post) => mapBackendPost(post, currentUserIdRef.current));
      feedBoundaryRef.current = next;
      setRenderedBoundary(next);
      setHasMorePosts(next.hasMore);
      setFeedNotice(null);
      const pendingReactions = new Set([...pendingAtStart, ...reactionIntents.keys()]);
      setPosts((prev) => ownsResult()
        ? reconcileFeedPosts(prev, mapped, baseline, next.confirmed, canRetainPost, {
            chronological: feed.filter !== 'for_you', pendingReactions,
            pendingCommentLikes: new Set([...pendingCommentLikesAtStart, ...commentLikeIntents.keys()]),
          }) : prev);
    } catch (err) {
      if (roomAccess.current.revision() !== permission) return;
      if (!ownsResult() || isCancelledRead(err)) return;
      if (err instanceof ApiError && denialStatus(err.status)) {
        discardDeniedFeed(feed);
        showToast(err.message, 'warning');
        return;
      }
      const classified = classifyFeedError(err);
      if (classified.kind === 'session_expired') {
        feedCursorGuardRef.current.block(scopeKey, attemptedCursor);
        feedCursorRef.current = null;
        feedBoundaryRef.current = { ...feedBoundaryRef.current, hasMore: false };
        setHasMorePosts(false);
        setFeedNotice({
          kind: 'session_expired',
          message: 'Your feed session expired. Refresh to load newer posts.',
          actionLabel: 'Refresh feed',
        });
        return;
      }
      if (classified.kind === 'cursor_invalid') {
        feedCursorGuardRef.current.block(scopeKey, attemptedCursor);
        feedCursorRef.current = null;
        feedBoundaryRef.current = { ...feedBoundaryRef.current, hasMore: false };
        setHasMorePosts(false);
        setFeedNotice({
          kind: 'cursor_invalid',
          message: 'Could not continue from this feed position. Refresh to reload.',
          actionLabel: 'Refresh feed',
        });
        return;
      }
      if (classified.kind === 'capacity_busy') {
        scheduleLoadMoreCooldown(classified.retryAfterMs);
        setFeedNotice({
          kind: 'capacity_busy',
          message: 'Campus feed is temporarily busy. Please try again in a moment.',
          actionLabel: 'Retry',
        });
        return;
      }
      showToast(err instanceof Error ? err.message : 'Failed to load more posts', 'warning');
    } finally {
      if (feedRetryAbortRef.current === abortCtrl) feedRetryAbortRef.current = null;
      done();
      if (request.release() && ownsResult()) setLoadingMorePosts(false);
    }
  }, [discardDeniedFeed, scheduleLoadMoreCooldown]);

  const selectFeed = useCallback(async (filter: FeedFilter, tag: string | null) => {
    const feed = { filter, tag };
    const key = feedKey(feed);
    const previousKey = feedKey(feedSelectionRef.current);
    const generation = feedRequestSeqRef.current;
    const displayed = renderedFeedRef.current;
    if (key === previousKey && headReadRef.current?.generation === generation &&
        headReadRef.current.permission === roomAccess.current.revision()) return;
    if (displayed.generation === generation && displayed.boundary.page) {
      writeBounded(feedCacheRef.current, previousKey, {
        posts: displayed.posts,
        boundary: displayed.boundary,
        highlights: displayed.homeHighlights,
        cursor: feedCursorRef.current,
      }, 12);
    }
    feedSelectionRef.current = feed;
    if (!hasBackendAuth()) {
      startTransition(() => {
        setFeedFilter(filter);
        setActiveTagFilter(tag);
        setPendingFeedPosts([]);
      });
      return;
    }

    const nextGeneration = ++feedRequestSeqRef.current;
    cancelFeedRetryTimers();
    invalidateFeedReads(generation);
    const ownsResult = ownFeedRequest(feedRequestSeqRef, nextGeneration);
    const cached = feedCacheRef.current.get(key);
    const cachedPosts = cached?.posts.filter(canRetainPost) ?? [];
    const seededPosts = cachedPosts.length > 0
      ? cachedPosts
      : renderedFeedRef.current.posts.filter((post) => {
          if (!canRetainPost(post) || post.category === 'question') return false;
          if (filter === 'opinions' && post.category !== 'opinion') return false;
          if (filter === 'confessions' && post.category !== 'confession') return false;
          if (tag) {
            const target = tag.replace(/^#/, '').toLowerCase();
            if (!post.tags.some((t) => t.replace(/^#/, '').toLowerCase() === target)) return false;
          }
          return true;
        });
    feedBoundaryRef.current = cached?.boundary ?? emptyFeedBoundary;
    feedCursorRef.current = cached?.cursor ?? null;
    pageReadRef.current = null;
    startTransition(() => {
      setFeedFilter(filter);
      setActiveTagFilter(tag);
      setFeedNotice(null);
      setPendingFeedPosts([]);
      setRenderedBoundary(feedBoundaryRef.current);
      setRenderedFeedGeneration(nextGeneration);
      setLoadingMorePosts(false);
      setBackendLoading(false);
      setBackendError(null);
      setPosts(seededPosts);
      setHomeHighlights(cached?.highlights ?? []);
      setHasMorePosts(feedBoundaryRef.current.hasMore);
      setFeedLoading(!cached && seededPosts.length === 0);
    });
    const done = loadingProgress.start();
    try {
      await readFeedHead(feed, nextGeneration, currentUserIdRef.current, { cachedPosts });
    } catch (err) {
      if (ownsResult() && !isCancelledRead(err)) {
        showToast(err instanceof Error ? err.message : 'Failed to refresh feed', 'warning');
      }
    } finally {
      if (ownsResult()) setFeedLoading(false);
      done();
    }
  }, [cancelFeedRetryTimers, readFeedHead]);

  const handleFeedNoticeAction = useCallback(() => {
    const notice = feedNotice;
    if (!notice) return;
    if (notice.kind === 'capacity_busy') {
      if (loadMoreCooldownActive) return;
      setFeedNotice(null);
      if (feedBoundaryRef.current.hasMore) {
        void loadMorePosts();
      } else {
        void hydrateFromBackend(user.role, user.id);
      }
      return;
    }
    // FEED_SESSION_EXPIRED or FEED_CURSOR_INVALID: establish a clean page-1 boundary
    // while keeping existing posts visible until the fresh response arrives.
    const feed = feedSelectionRef.current;
    const scopeKey = feedKey(feed);
    cancelFeedRetryTimers();
    feedCursorGuardRef.current.resetScope(scopeKey);
    feedCursorRef.current = null;
    feedBoundaryRef.current = emptyFeedBoundary;
    pageReadRef.current = null;
    setFeedNotice(null);
    const generation = ++feedRequestSeqRef.current;
    invalidateFeedReads(generation - 1);
    const ownsResult = ownFeedRequest(feedRequestSeqRef, generation);
    setRenderedFeedGeneration(generation);
    setLoadingMorePosts(false);
    const done = loadingProgress.start();
    void readFeedHead(feed, generation, currentUserIdRef.current, {
      cachedPosts: renderedFeedRef.current.posts,
    }).catch((err) => {
      if (ownsResult() && !isCancelledRead(err)) {
        showToast(err instanceof Error ? err.message : 'Failed to refresh feed', 'warning');
      }
    }).finally(() => {
      done();
    });
  }, [cancelFeedRetryTimers, feedNotice, hydrateFromBackend, loadMoreCooldownActive, loadMorePosts, readFeedHead, user.id, user.role]);

  const handleFeedFilterChange = useCallback((filter: FeedFilter) =>
    selectFeed(filter, feedSelectionRef.current.tag), [selectFeed]);

  const handleFlushPendingPosts = useCallback(() => {
    const activeFeed = feedSelectionRef.current;
    const snapshot = pendingFeedPostsRef.current;
    if (snapshot.length === 0) return;
    const { nextPosts, remainingPending } = flushPendingFeedPosts(
      renderedFeedRef.current.posts,
      snapshot,
      activeFeed,
      canRetainPost,
    );
    setPendingFeedPosts(remainingPending);
    if (nextPosts !== renderedFeedRef.current.posts) {
      setPosts((prev) => flushPendingFeedPosts(prev, snapshot, activeFeed, canRetainPost).nextPosts);
    }
  }, []);

  const handleTagFilterChange = useCallback((tag: string | null) =>
    selectFeed(feedSelectionRef.current.filter, normalizeFeedTag(tag)), [selectFeed]);

  useEffect(() => {
    try { purgeLegacyUserStorage(window.localStorage); } catch { /* storage unavailable */ }
    const token = authStorage.getToken();
    if (!isBackendConfigured() || !token) {
      return;
    }

    let cancelled = false;
    let retryTimer: number | null = null;
    const epoch = sessionEpoch.current;
    const applyRestoredRoute = () => {
      const requested = parseSectionFromLocation();
      const locCommunity = parseCommunityLocationState();
      const stateChatId =
        window.history.state && typeof window.history.state === 'object'
          ? (window.history.state as { chatId?: string | null }).chatId ?? null
          : null;
      const stateDetailId =
        window.history.state && typeof window.history.state === 'object'
          ? (window.history.state as { detailId?: string | null }).detailId ?? null
          : null;
      const nextChatId =
        requested === 'communities' ? locCommunity.chatId ?? stateChatId : null;
      const nextDetailId =
        requested === 'communities' && !nextChatId
          ? locCommunity.detailId ?? stateDetailId
          : null;

      activeChatIdRef.current = nextChatId;
      setActiveCommunityChatId(nextChatId);
      activeDetailIdRef.current = nextDetailId;
      setActiveCommunityDetailId(nextDetailId);
      if (requested === 'communities') {
        if (nextChatId || locCommunity.segment === 'chats') {
          setCommunitiesSegment('chats');
        } else if (locCommunity.segment === 'communities') {
          setCommunitiesSegment('communities');
        }
      }
      if (requested === 'post-detail') {
        const pid = parsePostIdFromLocation();
        if (pid) setActivePostId(pid);
      }
      if (requested === 'profile') {
        const uid = parseProfileUserIdFromLocation();
        if (uid) {
          setViewingStudent((prev) =>
            prev?.id === uid
              ? prev
              : {
                  id: uid,
                  name: 'Student',
                  handle: '',
                  avatarColor: 'bg-[#3F4E42] text-white',
                  initials: 'ST',
                  department: '',
                  year: '',
                }
          );
        }
      }
      const nextSection = canAccessSection(requested, roleRef.current)
        ? requested
        : 'access-denied';
      activeSectionRef.current = nextSection;
      setActiveSection(nextSection);
      if (nextSection === 'saved') void ensureSectionData('saved');
      setCheckingSession(false);
    };

    const validateSession = (attempt: number) => {
      let skipPreloadHint = false;
      try {
        skipPreloadHint = window.sessionStorage.getItem('dlink_skip_feed_preload') === '1';
      } catch {
        skipPreloadHint = false;
      }
      const canSpeculateHomePosts =
        attempt === 0 &&
        !skipPreloadHint &&
        parseSectionFromLocation() === 'home';
      const speculativePostsPromise = canSpeculateHomePosts
        ? apiClient.listPosts(feedReadArgs({ filter: 'for_you', tag: null }, 1), { scope: 'startup' })
        : undefined;
      speculativePostsPromise?.catch(() => undefined);

      apiClient
        .getMe()
        .then((res) => {
          if (cancelled || epoch !== sessionEpoch.current) return;
          startSession(token, mapBackendUser(res.user), speculativePostsPromise);
          if (!invalidated.current) applyRestoredRoute();
        })
        .catch((err) => {
          if (cancelled || epoch !== sessionEpoch.current) return;
          const status = err instanceof ApiError ? err.status : 0;
          if (status === 401) {
            endSession('home');
            return;
          }
          if (status === 403) {
            const requested = parseSectionFromLocation();
            const fallbackSection =
              requested === 'terms' || requested === 'privacy'
                ? requested
                : 'access-denied';
            activeSectionRef.current = fallbackSection;
            setActiveSection(fallbackSection);
            setCheckingSession(false);
            return;
          }
          if (attempt === 0) {
            retryTimer = window.setTimeout(() => validateSession(1), 1200);
            return;
          }
          // Transient 5xx / network failure: preserve the session token instead of logging out.
          setBackendError(
            err instanceof Error
              ? err.message
              : 'Temporarily unable to reach DLink backend.'
          );
          setCheckingSession(false);
          showToast('Could not restore your session. Please try again.', 'warning');
        });
    };

    validateSession(0);

    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      realtimeClient.disconnect();
    };
  }, [hydrateFromBackend]);

  const showToast = (text: string, tone: ToastMessage['tone'] = 'success') => {
    if (invalidated.current || !isMountedRef.current) return;
    window.clearTimeout(toastTimer.current);
    const id = String(Date.now());
    setToast({ id, text, tone });
    toastTimer.current = window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3200);
  };

  const navigate = useCallback(
    (section: NavSection, subTab?: string, replaceHistory = false) => {
      if (invalidated.current || !isMountedRef.current) return;
      const targetSection = canAccessSection(section, roleRef.current)
        ? section
        : 'access-denied';

      const prevSection = activeSectionRef.current;
      if (targetSection !== prevSection) {
        loadingProgress.pulse(200);
      }
      activeSectionRef.current = targetSection;
      const targetPath =
        targetSection === 'access-denied'
          ? '/access-denied'
          : targetSection === 'post-detail' && activePostId
            ? `/posts/${encodeURIComponent(activePostId)}`
            : getPathForSection(targetSection);
      if (window.location.pathname !== targetPath) {
        if (replaceHistory) {
          window.history.replaceState(null, '', targetPath);
        } else {
          window.history.pushState(null, '', targetPath);
        }
      }
      if (targetSection === 'fun-zone' && subTab === 'qotd') navigationState.set('fun-zone:tab', 'qotd');
      if (targetSection === 'study-hub' && (subTab === 'doubts' || subTab === 'experiences')) navigationState.set('study-hub:tab', subTab);
      startTransition(() => {
        setActiveSection(targetSection);
      });
      void ensureSectionData(targetSection);
      if (!hasBackendAuth() && !demoActive) window.scrollTo({ top: 0, behavior: 'smooth' });
      setSubTabHint(targetSection === 'access-denied' ? undefined : subTab);
      if (targetSection !== 'profile') {
        setViewingStudent(null);
      }
    },
    [activePostId, demoActive]
  );

  const openPostDetail = useCallback(
    (postId: string) => {
      if (invalidated.current) return;
      setSubTabHint(undefined);
      if (activeSectionRef.current !== 'post-detail') {
        previousFeedSectionRef.current = activeSectionRef.current;
      }
      activeSectionRef.current = 'post-detail';
      setActivePostId(postId);
      setActiveSection('post-detail');
      const targetPath = `/posts/${encodeURIComponent(postId)}`;
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ fromSection: previousFeedSectionRef.current }, '', targetPath);
      }
    },
    []
  );

  const handleBackFromPostDetail = useCallback(() => {
    const state = window.history.state as { fromSection?: string } | null;
    if (state?.fromSection) {
      window.history.back();
      return;
    }
    const targetSection = previousFeedSectionRef.current || 'home';

    activeSectionRef.current = targetSection;
    setActiveSection(targetSection);
    const targetPath = getPathForSection(targetSection);
    if (window.location.pathname !== targetPath) {
      window.history.replaceState(null, '', targetPath);
    }
  }, []);

  const openStudentProfile = useCallback(
    (student: PublicAuthor) => {
      if (invalidated.current) return;
      setSubTabHint(undefined);
      if (activeSectionRef.current !== 'profile') {
        profileOriginRef.current = {
          section: activeSectionRef.current,
          postId: activePostId,
          searchQuery,
        };
      }
      setViewingStudent(student);
      activeSectionRef.current = 'profile';
      setActiveSection('profile');
      const targetPath = `/users/${encodeURIComponent(student.id)}`;
      if (window.location.pathname !== targetPath) {
        window.history.pushState(
          {
            fromSection: profileOriginRef.current?.section ?? 'home',
            viewingStudentId: student.id,
          },
          '',
          targetPath
        );
      }
    },
    [activePostId, searchQuery]
  );

  const handleBackFromStudentProfile = useCallback(() => {
    if (window.history.state?.viewingStudentId && window.history.state?.fromSection) {
      window.history.back();
      return;
    }
    const origin = profileOriginRef.current;
    profileOriginRef.current = null;
    setViewingStudent(null);

    const targetSection: NavSection =
      origin?.section && origin.section !== 'profile' ? origin.section : 'home';


    if (targetSection === 'post-detail' && origin?.postId) {
      setActivePostId(origin.postId);
    }
    if (targetSection === 'search' && origin?.searchQuery !== undefined) {
      setSearchQuery(origin.searchQuery);
    }

    activeSectionRef.current = targetSection;
    setActiveSection(targetSection);

    const targetPath =
      targetSection === 'post-detail' && origin?.postId
        ? `/posts/${encodeURIComponent(origin.postId)}`
        : getPathForSection(targetSection);
    if (window.location.pathname !== targetPath) {
      window.history.replaceState(null, '', targetPath);
    }

  }, []);

  useEffect(() => {
    activeSectionRef.current = activeSection;
    imageViewer.routeChanged();
  }, [activeSection]);

  useEffect(() => {
    const preloadPrimaryRoutes = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const nav = navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      };
      if (nav.connection?.saveData) return;
      if (nav.connection?.effectiveType === '2g' || nav.connection?.effectiveType === 'slow-2g') return;
      if (!currentUserIdRef.current) return;
      void import('./pages/CommunitiesPage');
      void import('./features/study-hub/StudyHubPage');
      void import('./features/fun-zone/FunZonePage');
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const idleId = w.requestIdleCallback(preloadPrimaryRoutes, { timeout: 1500 });
      return () => w.cancelIdleCallback?.(idleId);
    }
    const timer = window.setTimeout(preloadPrimaryRoutes, 600);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const syncFromUrl = () => {
      imageViewer.routeChanged();
      const wasViewingPublicProfile =
        activeSectionRef.current === 'profile' && Boolean(profileOriginRef.current);
      const requested = parseSectionFromLocation();
      const locCommunity = parseCommunityLocationState();
      const stateChatId =
        window.history.state && typeof window.history.state === 'object'
          ? (window.history.state as { chatId?: string | null }).chatId ?? null
          : null;
      const stateDetailId =
        window.history.state && typeof window.history.state === 'object'
          ? (window.history.state as { detailId?: string | null }).detailId ?? null
          : null;
      const nextChatId =
        requested === 'communities' ? locCommunity.chatId ?? stateChatId : null;
      const nextDetailId =
        requested === 'communities' && !nextChatId
          ? locCommunity.detailId ?? stateDetailId
          : null;
      activeChatIdRef.current = nextChatId;
      setActiveCommunityChatId(nextChatId);
      activeDetailIdRef.current = nextDetailId;
      setActiveCommunityDetailId(nextDetailId);
      if (requested === 'communities') {
        if (nextChatId || locCommunity.segment === 'chats') {
          setCommunitiesSegment('chats');
        } else if (locCommunity.segment === 'communities') {
          setCommunitiesSegment('communities');
        }
      }
      if (requested === 'post-detail') {
        const pid = parsePostIdFromLocation();
        if (pid) setActivePostId(pid);
      }
      if (requested === 'profile') {
        const uid = parseProfileUserIdFromLocation();
        if (uid) {
          setViewingStudent((prev) =>
            prev?.id === uid
              ? prev
              : {
                  id: uid,
                  name: 'Student',
                  handle: '',
                  avatarColor: 'bg-[#3F4E42] text-white',
                  initials: 'ST',
                  department: '',
                  year: '',
                }
          );
        } else {
          setViewingStudent(null);
        }
      } else {
        setViewingStudent(null);
      }
      if (canAccessSection(requested, authSession.role)) {
        activeSectionRef.current = requested;
        setActiveSection(requested);
        if (requested === 'saved') void ensureSectionData('saved');
        if (wasViewingPublicProfile && requested !== 'profile') {
          const origin = profileOriginRef.current;
          profileOriginRef.current = null;
          if (origin?.section === 'search' && origin.searchQuery !== undefined) {
            setSearchQuery(origin.searchQuery);
          }

        }
      } else {
        activeSectionRef.current = 'access-denied';
        setActiveSection('access-denied');
      }
    };
    const onPopState = () => {
      if (!imageViewer.pop()) syncFromUrl();
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', syncFromUrl);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('hashchange', syncFromUrl);
    };
  }, [authSession.role, ensureSectionData]);

  const appendAuditLog = (action: string, targetId: string, details: string) => {
    setAuditLogs((prev) => [
      {
        id: `aud-${Date.now()}`,
        adminId: user.id,
        adminName: user.displayName,
        action,
        targetId,
        details,
        timestamp: 'Just now',
      },
      ...prev,
    ]);
  };

  const openComposer = (opts?: {
    category?: PostCategory;
    anonymous?: boolean;
    withPoll?: boolean;
    communityId?: string;
    communityName?: string;
  }) => {
    if (user.isSuspended) {
      showToast('Your account is currently restricted from creating posts.', 'warning');
      return;
    }
    setComposerPreset(opts ?? {});
    setCreateOpen(true);
  };

  const blockedIds = useMemo(() => new Set(blockedAuthors.map((b) => b.id)), [blockedAuthors]);
  const projectBookmark = useCallback((post: CommunityPost) => {
    post = withSavedCommentTotals(post, replyDeletes.project(post));
    const bookmarked = bookmarkedPosts.current.get(post.id);
    return bookmarked === undefined || bookmarked === post.bookmarked ? post : { ...post, bookmarked };
  }, [replyDeletes, postInteractionVersion, posts]);
  const permissionRevision = currentRoomAccess().revision();
  const postPermissionRevision = currentPostAccess().revision();
  const canShowPost = useCallback((post: CommunityPost) => canRetainPost(post) &&
    (post.isAnonymous || !post.author || !blockedIds.has(post.author.id)), [blockedIds, permissionRevision, postPermissionRevision]);
  const visiblePosts = useMemo(() => visibleMutationPosts(posts, hiddenPostIds, canShowPost).map(projectBookmark),
    [posts, hiddenPostIds, canShowPost, projectBookmark]);
  const savedCandidates = useMemo(() => activeSection === 'saved' || activeSection === 'profile'
    ? [...new Map([
      ...visibleMutationPosts([...postFromProfile.current.values()], hiddenPostIds, canShowPost)
        .map(projectBookmark).filter((post) => post.bookmarked),
      ...visiblePosts,
    ].map((post) => [post.id, post])).values()]
    : visiblePosts, [activeSection, hiddenPostIds, canShowPost, projectBookmark, visiblePosts, postInteractionVersion]);

  const handleToggleLike = (postId: string) => handleReactPost(postId, 'like');

  const handleReactPost = (postId: string, reaction: ReactionType) => {
    const post = getMutationPost(postId);
    if (!post || deletingPosts.current.has(postId) || !canRetainPost(post)) return;
    if (!hasBackendAuth()) {
      updatePostInteraction(postId, (item) => withReaction(item, item.myReaction === reaction ? null : reaction));
      return;
    }
    const owns = capturePostMutation(post);
    void reactionIntents.change(postId, (value) => value === reaction ? null : reaction, {
      current: post.myReaction ?? null,
      owns,
      paint: (value) => updatePostInteraction(postId, (item) => withReaction(item, value)),
      send: async (confirmed, desired) => {
        const type = desired ?? confirmed;
        if (!type) return null;
        const result = await apiClient.reactPost(postId, type);
        if (!owns()) return confirmed;
        const reacted = result.reacted;
        updatePostInteraction(postId, (item) => withReaction({
          ...item, reactions: result.reactions, likes: result.likes,
          myReaction: reacted, likedByMe: Boolean(reacted),
        }, reactionIntents.desired(postId) ?? null));
        return reacted;
      },
      reconcile: async () => {
        const { post: raw } = await apiClient.getPost(postId, AbortSignal.timeout(3000), { recordView: false });
        const fresh = mapBackendPost(raw, user.id);
        if (owns()) updatePostInteraction(postId, (item) => ({
          ...item, likes: fresh.likes, reactions: fresh.reactions,
          myReaction: fresh.myReaction, likedByMe: fresh.likedByMe,
        }));
        return fresh.myReaction ?? null;
      },
      failed: (error) => showToast(error instanceof Error ? error.message : 'Reaction failed', 'warning'),
    });
  };

  const handleEditPost = (postId: string, nextTitle: string | undefined, nextContent: string) => {
    if (hasBackendAuth()) {
      apiClient
        .editPost(postId, { title: nextTitle, content: nextContent })
        .then((res) => {
          setPosts((prev) =>
            prev.map((p) =>
              p.id === postId
                ? {
                    ...p,
                    title: nextTitle,
                    content: nextContent,
                    moderationStatus: (res.post.moderationStatus.toLowerCase()) as ModerationStatus,
                  }
                : p
            )
          );
          ownProfilePortalCache.invalidate();
          showToast('Post updated!', 'success');
        })
        .catch((err) => showToast(err instanceof Error ? err.message : 'Failed to edit post', 'warning'));
      return;
    }
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
              ...p,
              title: nextTitle,
              content: nextContent,
              moderationStatus: 'published',
            }
          : p
      )
    );
    showToast('Post updated!', 'success');
  };

  const handleDeletePost = async (postId: string, supplied?: CommunityPost) => {
    const post = getMutationPost(postId) ?? supplied;
    if (!post || !canRetainPost(post) || deletingPosts.current.has(postId) ||
        deletingPosts.current.size >= 64 || !window.confirm('Delete this post?')) return;
    setRemovingPostIds((prev) => new Set(prev).add(postId));
    scheduleSessionWork(() => setRemovingPostIds((prev) => new Set([...prev].filter((id) => id !== postId))), 220);
    if (!hasBackendAuth()) {
      invalidatePost(postId, post, true);
      return;
    }

    const op = locks.begin('delete:' + postId, capturePostMutation(post));
    if (!op) return;
    const feed = feedKey(feedSelectionRef.current);
    const list = collectionsRef.current.posts;
    const index = list.findIndex(({ id }) => id === postId);
    const before = list[index - 1]?.id;
    const after = list[index + 1]?.id;
    deletingPosts.current.add(postId);
    imageViewer.postDeletionPending(postId);
    setHiddenPostIds(new Set(deletingPosts.current));

    try {
      const result = await deleteWithReconciliation(op.owns, () => apiClient.deletePost(postId), async () => {
        const { post: raw } = await apiClient.getPost(postId, AbortSignal.timeout(3000), { recordView: false });
        return mapBackendPost(raw, user.id);
      });
      if (!op.owns()) return;
      if (result.kind === 'deleted' || result.kind === 'unavailable') {
        invalidatePost(postId, post, result.kind === 'deleted');
      }
      if (result.kind === 'restore') {
        const restored = result.post ?? post;
        if (!canRetainPost(restored)) {
          invalidatePost(postId, restored);
        } else {
          if (index >= 0 && feed === feedKey(feedSelectionRef.current)) {
            setPosts((prev) => retainAtPosition(prev, restored, index, before, after));
          }
          deletingPosts.current.delete(postId);
          setHiddenPostIds(new Set(deletingPosts.current));
        }
      }
      if (result.kind === 'unknown') {
        unverifiedDeletes.current.add(postId);
        setHiddenPostIds(new Set(deletingPosts.current));
      }
      if (result.kind === 'restore' || result.kind === 'unavailable' || result.kind === 'unknown') {
        showToast(result.kind === 'unknown' ? 'Could not verify whether the post was deleted.' :
          result.kind === 'unavailable' ? 'This post is no longer available.' : 'Could not delete the post.', 'warning');
      }
    } finally {
      op.release();
    }
  };

  const handleToggleArchivePost = (postId: string) => {
    const target = getMutationPost(postId);
    if (!target) return;
    const owns = capturePostMutation(target);
    const prevArchived = Boolean(target.isArchived);
    const nextArchived = !prevArchived;
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, isArchived: nextArchived } : p))
    );
    if (hasBackendAuth()) {
      apiClient
        .toggleArchivePost(postId)
        .then((res) => {
          if (!owns()) return;
          savedCollection.stale();
          void savedCollection.rehydrate(postId);
          setPosts((prev) =>
            prev.map((p) => (p.id === postId ? { ...p, isArchived: res.isArchived } : p))
          );
            showToast(
            res.isArchived
              ? 'Post archived — hidden from public feeds'
              : 'Post restored to feed',
            'info'
          );
          ownProfilePortalCache.invalidate();
        })
        .catch((err) => {
          if (!owns()) return;
          setPosts((prev) =>
            prev.map((p) => (p.id === postId ? { ...p, isArchived: prevArchived } : p))
          );
          showToast(
            err instanceof Error ? err.message : 'Unable to update archive status',
            'warning'
          );
        });
      return;
    }
    showToast(
      nextArchived ? 'Post archived — hidden from public feeds' : 'Post restored',
      'info'
    );
  };

  const syncAuthorProfileAcrossState = useCallback((updated: UserProfile) => {
    const patchAuthor = (author?: PublicAuthor): PublicAuthor | undefined => {
      if (!author || author.id !== updated.id) return author;
      return {
        ...author,
        name: updated.displayName,
        initials: updated.initials,
        avatarId: updated.avatarId ?? null,
        department: updated.department,
        year: updated.year,
      };
    };

    const patchComments = (comments: PostComment[]): PostComment[] =>
      comments.map((c) => ({
        ...c,
        author: c.isAnonymous ? undefined : patchAuthor(c.author),
        replies: c.replies?.length ? patchComments(c.replies) : [],
      }));

    const patchPostsList = (list: CommunityPost[]) =>
      list.map((p) => ({
        ...p,
        author: p.isAnonymous ? undefined : patchAuthor(p.author),
        comments: p.comments?.length ? patchComments(p.comments) : [],
      }));

    setPosts(patchPostsList);
    savedCollection.updateAll(post => patchPostsList([post])[0]);
    setPendingFeedPosts(patchPostsList);
    feedCacheRef.current.forEach((entry) => {
      if (entry) entry.posts = patchPostsList(entry.posts);
    });

    setCommunityMessages((prev) =>
      prev.map((m) =>
        m.isAnonymous || !m.author || m.author.id !== updated.id
          ? m
          : {
              ...m,
              author: {
                ...m.author,
                displayName: updated.displayName,
                initials: updated.initials,
                avatarId: updated.avatarId ?? null,
              },
            }
      )
    );

    setDoubts((prev) =>
      prev.map((d) => ({
        ...d,
        author: d.isAnonymous ? undefined : patchAuthor(d.author),
        answers: d.answers.map((answer) => ({
          ...answer,
          author: answer.isAnonymous ? undefined : patchAuthor(answer.author),
        })),
      }))
    );

    setOpenMic((prev) =>
      prev.map((e) => ({
        ...e,
        author: e.isAnonymous ? undefined : patchAuthor(e.author),
      }))
    );

    setViewingStudent((prev) => (prev && prev.id === updated.id ? patchAuthor(prev) ?? prev : prev));
  }, []);

  const persistProfileUpdate = async (
    next: UserProfile,
    successMessage: string
  ): Promise<boolean> => {
    const prevUser = user;
    setUser(next);
    syncAuthorProfileAcrossState(next);
    if (hasBackendAuth()) {
      try {
        const res = await apiClient.updateProfile({
          displayName: next.displayName,
          department: next.department,
          semester: next.semester,
          year: next.year,
          avatarId: next.avatarId ?? 'none',
          profileSetupState: next.profileSetupState ?? undefined,
          interests: next.interests,
          defaultAnonymous: next.defaultAnonymous,
          discoverable: next.discoverable,
        });
        if (res?.user) {
          const mapped = mapBackendUser(res.user);
          setUser(mapped);
          syncAuthorProfileAcrossState(mapped);
        }
        ownProfilePortalCache.invalidate();
        showToast(successMessage);
        return true;
      } catch (err) {
        setUser(prevUser);
        syncAuthorProfileAcrossState(prevUser);
        showToast(err instanceof Error ? err.message : 'Profile save failed', 'warning');
        return false;
      }
    }
    showToast(successMessage);
    return true;
  };

  const handleToggleBookmark = (postId: string) => {
    const post = getMutationPost(postId);
    if (!post || deletingPosts.current.has(postId) || !canRetainPost(post)) return;
    const owns = capturePostMutation(post);
    let metadata: BookmarkConfirmation | undefined;
    let lastPaint = Boolean(projectBookmark(post).bookmarked);
    const paint = (bookmarked: boolean) => {
      lastPaint = bookmarked;
      savedCollection.intent(postId, bookmarked, post);
      writeBounded(bookmarkedPosts.current, postId, bookmarked, 512);
      updatePostInteraction(postId, (item) => ({ ...item, bookmarked }));
    };
    const current = Boolean(projectBookmark(post).bookmarked);
    if (!hasBackendAuth()) {
      paint(!current);
      return;
    }
    void bookmarkIntents.change(postId, (value) => !value, {
      current,
      owns,
      paint,
      send: async () => {
        metadata = await apiClient.toggleBookmark(postId);
        if (owns()) savedCollection.acknowledge(metadata.eventId);
        return metadata.bookmarked;
      },
      reconcile: async () => {
        const value = await apiClient.getBookmarkState(postId, { signal: AbortSignal.timeout(3000) });
        if (owns() && !value.available) invalidatePost(postId, post);
        metadata = value;
        return value.bookmarked;
      },
      confirmed: value => savedCollection.settle(postId, value, metadata),
      failed: (error) => {
        savedCollection.settle(postId, lastPaint, metadata); savedCollection.stale();
        showToast(error instanceof Error ? error.message : 'Bookmark update failed', 'warning');
      },
    });
  };

  const handleSharePost = async (postId: string) => {
    const target = getMutationPost(postId);
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, shares: p.shares + 1 } : p))
    );
    const payload: SharePayload = {
      title: target?.title || 'DLink Campus Post',
      text: (target?.content || '').slice(0, 140),
      url: `${window.location.origin}/posts/${encodeURIComponent(postId)}`,
    };
    const outcome = await sharePost(payload);
    if (!invalidated.current && outcome === 'fallback') {
      setShareSheetPayload(payload);
    }
  };

  const handleVotePoll = (postId: string, optionId: string) => {
    if (hasBackendAuth()) {
      apiClient
        .votePoll(postId, optionId)
        .then((res) => {
          setPosts((prev) =>
            prev.map((p) => (p.id === postId ? { ...p, poll: res.poll } : p))
          );
          showToast('Voted');
        })
        .catch((err) => showToast(err instanceof Error ? err.message : 'Poll vote failed', 'warning'));
      return;
    }
    setPosts((prev) =>
      prev.map((p) => {
        if (p.id !== postId || !p.poll) return p;
        const prevVote = p.poll.votedOptionId;
        if (prevVote === optionId) return p;
        return {
          ...p,
          poll: {
            ...p.poll,
            votedOptionId: optionId,
            options: p.poll.options.map((opt) => {
              if (opt.id === optionId) return { ...opt, votes: opt.votes + 1 };
              if (opt.id === prevVote) return { ...opt, votes: Math.max(0, opt.votes - 1) };
              return opt;
            }),
          },
        };
      })
    );
    showToast('Voted');
  };

  const submitComment = async (
    postId: string, content: string, isAnonymous: boolean,
    mediaIds?: string[], attachments?: import('./types').MediaAttachmentItem[],
    parentId?: string, replyToAuthor?: string,
  ): Promise<boolean> => {
    const post = getMutationPost(postId);
    if (!post || user.isSuspended || deletingPosts.current.has(postId) ||
        !validPostReply(parentId, mediaIds, attachments)) return false;
    const op = locks.begin(JSON.stringify(['comment', postId, parentId]), capturePostMutation(post));
    if (!op) return false;
    try {
      const response = hasBackendAuth() ? await apiClient.addComment(postId, {
        content, isAnonymous, parentId, mediaIds: mediaIds?.length ? mediaIds : undefined,
      }) : undefined;
      if (!op.owns()) return false;
      const raw = response?.comment;
      const rootParent = parentId
        ? post.comments.find((comment) => comment.id === parentId || findComment(comment.replies ?? [], parentId))?.id ?? parentId
        : undefined;
      const comment: PostComment = {
        id: raw?.id ?? crypto.randomUUID(), isAnonymous, isOwnComment: true,
        author: isAnonymous ? undefined : {
          id: user.id, name: user.displayName, handle: user.handle, avatarColor: user.avatarColor,
          avatarId: user.avatarId ?? null, initials: user.initials,
          department: user.department, year: user.year, verified: true,
        },
        content: raw?.content ?? content, timestamp: 'Just now', likes: Number(raw?.likes ?? 0),
        replyToAuthor, moderationStatus: 'published', reportedBy: [],
        attachments: raw?.attachments ?? attachments, replies: [],
      };
      updatePostInteraction(postId, (item) => ({
        ...item, comments: insertConfirmedComment(item.comments, comment, raw?.parentId ?? rootParent),
      }));
      void savedCollection.rehydrate(postId, 'comment-created:' + comment.id);
      showToast(parentId ? 'Reply posted' : 'Comment posted', 'success');
      return true;
    } catch (error) {
      if (op.owns()) showToast(error instanceof Error ? error.message : 'Could not post reply', 'warning');
      return false;
    } finally {
      op.release();
    }
  };

  const handleAddComment = (postId: string, content: string, isAnonymous: boolean,
    mediaIds?: string[], attachments?: import('./types').MediaAttachmentItem[]) =>
    submitComment(postId, content, isAnonymous, mediaIds, attachments);

  const handleAddReply = (postId: string, parentId: string, content: string, isAnonymous: boolean,
    replyToAuthor?: string, mediaIds?: string[], attachments?: import('./types').MediaAttachmentItem[]) =>
    submitComment(postId, content, isAnonymous, mediaIds, attachments, parentId, replyToAuthor);

  const handleDeleteComment = async (postId: string, commentId: string) => {
    const post = getMutationPost(postId);
    if (!post || deletingPosts.current.has(postId) || replyDeletes.has(postId, commentId) ||
        !findComment(post.comments, commentId)) return;
    const key = JSON.stringify([postId, commentId]);
    const op = locks.begin('delete-reply:' + key, capturePostMutation(post));
    if (!op) return;
    replyDeletes.hide(postId, commentId);
    imageViewer.revokedItem('commentId', commentId);
    updatePostInteractionVersion((v) => v + 1);
    try {
      const result = await settleReplyDeletion(commentId, op.owns,
        async () => { if (hasBackendAuth()) await apiClient.deleteComment(postId, commentId); },
        async () => {
          try {
            const { post: fresh } = await apiClient.getPost(postId, AbortSignal.timeout(3000), { recordView: false });
            return mapBackendPost(fresh, user.id);
          } catch (error) {
            if (op.owns() && error instanceof ApiError && denialStatus(error.status)) invalidatePost(postId, post);
            throw error;
          }
        },
        () => replyDeletes.reveal(postId, commentId),
        () => updatePostInteraction(postId, (item) => withoutReplies(item, new Set([commentId]))));
      if (!result) return;
      if (result.kind === 'deleted') void savedCollection.rehydrate(postId, 'comment-deleted:' + commentId);
      updatePostInteractionVersion((v) => v + 1);
      if (result.kind === 'deleted') showToast('Reply deleted', 'info');
      else if ('error' in result) showToast(result.error instanceof Error ? result.error.message : 'Could not delete reply', 'warning');
    } finally {
      op.release();
    }
  };

  const handleToggleCommentLike = (postId: string, commentId: string) => {
    const post = getMutationPost(postId);
    const comment = post && findComment(post.comments, commentId);
    if (!post || !comment || deletingPosts.current.has(postId) || !canRetainPost(post)) return;
    const key = JSON.stringify([postId, commentId]);
    const owns = capturePostMutation(post);
    const paint = (liked: boolean, count?: number) => updatePostInteraction(postId, (item) => ({
      ...item, comments: updateComment(item.comments, commentId, (current) => ({
        ...current, likedByMe: liked,
        likes: Math.max(0, count ?? current.likes + Number(liked) - Number(Boolean(current.likedByMe))),
      })),
    }));
    if (!hasBackendAuth()) {
      paint(!comment.likedByMe);
      return;
    }
    void commentLikeIntents.change(key, (value) => !value, {
      current: Boolean(comment.likedByMe), owns, paint,
      send: async () => {
        const result = await apiClient.toggleCommentLike(postId, commentId);
        const desired = commentLikeIntents.desired(key);
        if (owns() && desired !== undefined) {
          paint(desired, result.likes + Number(desired) - Number(result.liked));
        }
        return result.liked;
      },
      reconcile: async () => {
        const { post: raw } = await apiClient.getPost(postId, AbortSignal.timeout(3000), { recordView: false });
        const fresh = findComment(mapBackendPost(raw, user.id).comments, commentId);
        if (fresh && owns()) paint(Boolean(fresh.likedByMe), fresh.likes);
        return Boolean(fresh?.likedByMe);
      },
      failed: (error) => showToast(error instanceof Error ? error.message : 'Comment like failed', 'warning'),
    });
  };

  const handlePublishPost = async (newPost: CommunityPost): Promise<void> => {
    if (hasBackendAuth()) {
      try {
        const res = await apiClient.createPost({
          communityId: newPost.communityId,
          category: newPost.category,
          isAnonymous: newPost.isAnonymous,
          isSharedToCampus: newPost.isSharedToCampus,
          confessionTargetName: newPost.confessionTargetName,
          title: newPost.title,
          content: newPost.content,
          imageUrls: newPost.imageUrls ?? (newPost.imageUrl ? [newPost.imageUrl] : []),
          mediaIds: newPost.mediaIds,
          tags: newPost.tags,
          pollJson: newPost.poll ? (newPost.poll as unknown as Record<string, unknown>) : null,
          clientSubmissionId: newPost.clientSubmissionId,
        });
        const createdPost: CommunityPost = {
          ...newPost,
          id: res.post.id,
          isOwnPost: true,
          isSharedToCampus: res.post.isSharedToCampus ?? newPost.isSharedToCampus,
          confessionTargetName: res.post.confessionTargetName ?? newPost.confessionTargetName,
          tags: res.post.tags ?? newPost.tags,
          moderationStatus: (res.post.moderationStatus.toLowerCase()) as ModerationStatus,
        };
        // Only add to global Home feed state if it is a global post or explicitly shared to Campus Feed
        if (!createdPost.communityId || createdPost.isSharedToCampus) {
          setPendingFeedPosts((prev) =>
            prev.some((p) => p.id === createdPost.id)
              ? prev.filter((p) => p.id !== createdPost.id)
              : prev
          );
          setPosts((prev) => {
            if (prev.some((p) => p.id === createdPost.id)) {
              return prev.map((p) =>
                p.id === createdPost.id ? { ...p, isOwnPost: true } : p
              );
            }
            return [createdPost, ...prev];
          });
        }
        ownProfilePortalCache.invalidate();
        showToast('Published', 'success');
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to publish post';
        showToast(msg, 'warning');
        throw err;
      }
      return;
    }

    const postWithMod: CommunityPost = {
      ...newPost,
      moderationStatus: 'published',
    };

    setPosts((prev) => [postWithMod, ...prev]);
    showToast('Published');
  };

  const reportSubmitInFlightRef = useRef<Set<string>>(new Set());

  const handleSubmitReport = (post: CommunityPost, reason: string) => {
    if (post.reportedBy.includes(user.id)) {
      showToast('You already reported this post.', 'info');
      return;
    }
    const flightKey = `Post:${post.id}`;
    if (reportSubmitInFlightRef.current.has(flightKey)) {
      return;
    }

    if (hasBackendAuth()) {
      reportSubmitInFlightRef.current.add(flightKey);
      apiClient
        .reportPost(post.id, reason)
        .then((res) => {
          setPosts((prev) =>
            prev.map((p) =>
              p.id === post.id && !p.reportedBy.includes(user.id)
                ? { ...p, reportedBy: [...p.reportedBy, user.id] }
                : p
            )
          );
          const mapped = mapBackendReport(res.report);
          setReports((prev) => (prev.some((r) => r.id === mapped.id) ? prev : [mapped, ...prev]));
          showToast('Reported', 'warning');
        })
        .catch((err) => {
          if (err instanceof ApiError && err.status === 409) {
            setPosts((prev) =>
              prev.map((p) =>
                p.id === post.id && !p.reportedBy.includes(user.id)
                  ? { ...p, reportedBy: [...p.reportedBy, user.id] }
                  : p
              )
            );
            showToast('You already reported this post.', 'info');
            return;
          }
          showToast(err instanceof Error ? err.message : 'Report failed', 'warning');
        })
        .finally(() => {
          reportSubmitInFlightRef.current.delete(flightKey);
        });
      return;
    }

    const updatedReportedBy = [...post.reportedBy, user.id];
    setPosts((prev) =>
      prev.map((p) => (p.id === post.id ? { ...p, reportedBy: updatedReportedBy } : p))
    );
    setReports((prev) => [
      {
        id: `rep-${Date.now()}`,
        targetType: 'Post',
        targetId: post.id,
        targetSnippet: (post.title ? `${post.title}: ` : '') + post.content.slice(0, 90),
        reason,
        reportedAt: 'Just now',
        status: 'Pending',
        isAnonymousTarget: post.isAnonymous,
      },
      ...prev,
    ]);
    showToast('Reported', 'warning');
  };

  const handleBlockAuthor = (author: PublicAuthor) => {
    if (blockedIds.has(author.id)) return;
    setBlockedAuthors((prev) => [...prev, author]);
    showToast(`Blocked ${author.name}. Manage blocks in Settings.`, 'info');
  };

  const handleJoinCommunity = (communityId: string) => {
    const epoch = sessionEpoch.current;
    const ownsJoin = roomAccess.current.captureVersion(communityId);
    const prevCommunities = communities;
    const targetComm = communities.find((c) => c.id === communityId);
    if (!targetComm || targetComm.isJoined || targetComm.membershipStatus === 'PENDING') return;
    const nextStatus = hasBackendAuth() || targetComm.visibility === 'PRIVATE' ? 'PENDING' : 'JOINED';
    setCommunities((prev) =>
      prev.map((c) =>
        c.id === communityId
          ? {
              ...c,
              isJoined: nextStatus === 'JOINED',
              membershipStatus: nextStatus,
              memberCount: nextStatus === 'JOINED' ? c.memberCount + 1 : c.memberCount,
            }
          : c
      )
    );
    if (nextStatus === 'JOINED' && !hasBackendAuth()) {
      realtimeClient.joinCommunity(communityId);
    }
    if (hasBackendAuth()) {
      apiClient
        .joinCommunity(communityId)
        .then((res) => {
          if (epoch !== sessionEpoch.current || !ownsJoin()) return;
          setCommunities((prev) =>
            prev.map((c) =>
              c.id === communityId
                ? {
                    ...c,
                    isJoined: res.joined,
                    membershipStatus: res.membershipStatus,
                    memberCount: res.joined && !c.isJoined ? c.memberCount + 1 : c.memberCount,
                  }
                : c
            )
          );
          showToast(
            res.membershipStatus === 'PENDING'
              ? 'Request sent'
              : 'Joined',
            'info'
          );
          if (res.joined) {
            roomAccess.current.allow(communityId, true);
            communityDetailPortalCache.invalidate((entry) => entry.community?.id === communityId);
            invalidateCommunityDetails(communityId);
            realtimeClient.joinCommunity(communityId);
            void loadCommunityMessages(communityId).catch(() => {});
          }
        })
        .catch((err) => {
          if (epoch !== sessionEpoch.current || !ownsJoin()) return;
          setCommunities(prevCommunities);
          realtimeClient.leaveCommunity(communityId);
          showToast(err instanceof Error ? err.message : 'Unable to join community', 'warning');
        });
    } else {
      showToast('Joined', 'info');
    }
  };

  const handleLeaveCommunity = async (communityId: string): Promise<void> => {
    const epoch = sessionEpoch.current;
    const targetComm = communities.find((c) => c.id === communityId);
    if (!targetComm) return;
    if (hasBackendAuth()) {
      try {
        await apiClient.leaveCommunity(communityId);
      } catch (err) {
        if (epoch !== sessionEpoch.current) return;
        if (err instanceof ApiError && denialStatus(err.status)) invalidateCommunity(communityId);
        throw err;
      }
      if (epoch !== sessionEpoch.current) return;
      invalidateCommunity(communityId, targetComm.visibility === 'PUBLIC');
    }
    setCommunities((prev) =>
      prev.map((c) =>
        c.id === communityId
          ? {
              ...c,
              isJoined: false,
              membershipStatus: 'NOT_JOINED',
              memberCount: c.isJoined ? Math.max(0, c.memberCount - 1) : c.memberCount,
            }
          : c
      )
    );
    realtimeClient.leaveCommunity(communityId);
    showToast('Left', 'info');
  };

  const handleToggleJoinCommunity = (communityId: string) => {
    const targetComm = communities.find((c) => c.id === communityId);
    if (targetComm?.isJoined) {
      handleLeaveCommunity(communityId);
    } else {
      handleJoinCommunity(communityId);
    }
  };

  const handleSendCommunityMessage = (
    communityId: string,
    text: string,
    isAnonymous: boolean,
    replyTo?: CommunityMessage['replyTo'],
    fileName?: string,
    imageUrl?: string,
    mediaIds?: string[],
    attachments?: import('./types').MediaAttachmentItem[]
  ) => {
    if (hasBackendAuth()) {
      const epoch = sessionEpoch.current;
      if (!roomAccess.current.allows(communityId)) return;
      const canCommit = roomAccess.current.capture(communityId);
      const rand =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : Math.random().toString(36).slice(2, 10);
      const tempId = `msg-tmp-${++optimisticSeqRef.current}-${rand}`;
      const optimisticMsg: CommunityMessage = {
        id: tempId,
        communityId,
        author: isAnonymous
          ? undefined
          : {
              id: user.id,
              displayName: user.displayName,
              initials: user.initials,
              avatarColor: user.avatarColor,
              avatarId: user.avatarId ?? null,
            },
        isAnonymous,
        isOwnMessage: true,
        text,
        imageUrl,
        attachments: attachments && attachments.length > 0 ? attachments : undefined,
        fileName,
        replyTo,
        reactions: {},
        moderationStatus: 'published',
        reportedBy: [],
        timestamp: 'Sending...',
      };
      setCommunityMessages((prev) => [...prev, optimisticMsg]);
      const clientMessageId = tempId;
      const sendPayload = {
        text,
        isAnonymous,
        imageUrl,
        mediaIds,
        fileName,
        replyToId: replyTo?.id,
        clientMessageId,
      };
      const attemptSend = async (attempt: number): Promise<void> => {
        try {
          const res = await apiClient.sendCommunityMessage(communityId, sendPayload);
          if (epoch !== sessionEpoch.current || !canCommit()) return;
          setCommunityMessages((prev) => reconcileSentChatAck(prev, tempId, res));
          if (res.heldForReview) {
            showToast('Message held for moderation review.', 'warning');
          }
        } catch (err) {
          if (epoch !== sessionEpoch.current || !canCommit()) return;
          if (err instanceof ApiError && denialStatus(err.status)) {
            invalidateCommunity(communityId);
            return;
          }
          const isRetryable =
            !(err instanceof ApiError) || err.status === 0 || err.status >= 500;
          if (isRetryable && attempt < 2) {
            const backoffMs = 600 * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
            await new Promise((resolve) => setTimeout(resolve, backoffMs));
            if (epoch !== sessionEpoch.current || !canCommit()) return;
            return attemptSend(attempt + 1);
          }
          setCommunityMessages((prev) => prev.filter((m) => m.id !== tempId));
          showToast(err instanceof Error ? err.message : 'Message failed', 'warning');
        }
      };
      void attemptSend(0);
      return;
    }

    const msg: CommunityMessage = {
      id: `msg-${Date.now()}`,
      communityId,
      author: isAnonymous
        ? undefined
        : {
            id: user.id,
            displayName: user.displayName,
            initials: user.initials,
            avatarColor: user.avatarColor,
          },
      isAnonymous,
      text,
      imageUrl,
      attachments: attachments && attachments.length > 0 ? attachments : undefined,
      fileName,
      replyTo,
      reactions: {},
      moderationStatus: 'published',
      reportedBy: [],
      timestamp: 'Just now',
    };

    setCommunityMessages((prev) => [...prev, msg]);
  };

  const handleReactCommunityMessage = (messageId: string, emoji: string) => {
    const prevMessages = communityMessages;
    const target = communityMessages.find((m) => m.id === messageId);
    if (!target || !roomAccess.current.allows(target.communityId)) return;
    const canCommit = roomAccess.current.capture(target.communityId);
    setCommunityMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? { ...m, reactions: { ...m.reactions, [emoji]: (m.reactions[emoji] ?? 0) + 1 } }
          : m
      )
    );
    if (hasBackendAuth() && target) {
      apiClient.reactCommunityMessage(target.communityId, messageId, emoji).then((res) => {
        if (!isMountedRef.current || !canCommit() || !res?.reactions) return;
        setCommunityMessages((prev) =>
          prev.map((m) => {
            if (m.id !== messageId) return m;
            const merged = mergeChatReactionCounts(
              m.reactions,
              res.reactions,
              m.reactionRevision,
              res.reactionRevision
            );
            return merged ? { ...m, ...merged } : m;
          })
        );
      }).catch((err) => {
        if (!canCommit()) return;
        if (err instanceof ApiError && denialStatus(err.status)) {
          invalidateCommunity(target.communityId);
          return;
        }
        setCommunityMessages(prevMessages.filter((item) => roomAccess.current.allows(item.communityId)));
        showToast(err instanceof Error ? err.message : 'Message reaction failed', 'warning');
      });
    }
  };

  const handleReportCommunityMessage = (message: CommunityMessage) => {
    if (message.reportedBy.includes(user.id)) {
      showToast('You already reported this message.', 'info');
      return;
    }
    const flightKey = `CommunityMessage:${message.id}`;
    if (reportSubmitInFlightRef.current.has(flightKey)) {
      return;
    }

    if (hasBackendAuth()) {
      reportSubmitInFlightRef.current.add(flightKey);
      apiClient
        .createReport('CommunityMessage', message.id, 'Reported from Community Group Chat')
        .then((res) => {
          setCommunityMessages((prev) =>
            prev.map((m) =>
              m.id === message.id && !m.reportedBy.includes(user.id)
                ? { ...m, reportedBy: [...m.reportedBy, user.id] }
                : m
            )
          );
          const mapped = mapBackendReport({
            ...res.report,
            isAnonymousTarget: message.isAnonymous,
          });
          setReports((prev) => (prev.some((r) => r.id === mapped.id) ? prev : [mapped, ...prev]));
          showToast('Message reported to moderators', 'warning');
        })
        .catch((err) => {
          if (err instanceof ApiError && err.status === 409) {
            setCommunityMessages((prev) =>
              prev.map((m) =>
                m.id === message.id && !m.reportedBy.includes(user.id)
                  ? { ...m, reportedBy: [...m.reportedBy, user.id] }
                  : m
              )
            );
            showToast('You already reported this message.', 'info');
            return;
          }
          showToast(err instanceof Error ? err.message : 'Report failed', 'warning');
        })
        .finally(() => {
          reportSubmitInFlightRef.current.delete(flightKey);
        });
      return;
    }

    const nextReportedBy = [...message.reportedBy, user.id];
    setCommunityMessages((prev) =>
      prev.map((m) => (m.id === message.id ? { ...m, reportedBy: nextReportedBy } : m))
    );
    setReports((prev) => [
      {
        id: `rep-msg-${Date.now()}`,
        targetType: 'Message',
        targetId: message.id,
        targetSnippet: message.text.slice(0, 90),
        reason: 'Reported from Community Group Chat',
        reportedAt: 'Just now',
        status: 'Pending',
        isAnonymousTarget: message.isAnonymous,
      },
      ...prev,
    ]);
    showToast('Message reported to moderators', 'warning');
  };

  const handleAdminModeratePost = (postId: string, status: ModerationStatus) => {
    const prevPosts = posts;
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, moderationStatus: status } : p))
    );
    if (hasBackendAuth()) {
      apiClient
        .moderatePost(postId, status)
        .then(() => {
          appendAuditLog(
            status === 'published' ? 'POST_APPROVED' : 'POST_REMOVED',
            postId,
            `Set post moderationStatus=${status}`
          );
          showToast(`Post marked as ${status}`, 'info');
        })
        .catch((err) => {
          if (invalidated.current) return;
          setPosts(prevPosts.filter(canRetainPost));
          showToast(err instanceof Error ? err.message : 'Moderation failed', 'warning');
        });
      return;
    }
    appendAuditLog(
      status === 'published' ? 'POST_APPROVED' : 'POST_REMOVED',
      postId,
      `Set post moderationStatus=${status}`
    );
    showToast(`Post marked as ${status}`, 'info');
  };

  const toggleSavedNote = (id: string) => {
    if (invalidated.current) return;
    const note = notes.find((item) => item.id === id);
    if (!note) return;
    const ids = new Set(readSavedNoteIds());
    if (note.saved) ids.delete(id);
    else ids.add(id);
    writeSavedNoteIds(ids);
    setNotes((prev) => prev.map((item) => item.id === id ? { ...item, saved: !note.saved } : item));
  };

  const handleDownloadNote = async (noteId: string) => {
    const { signal } = sessionBoundary.capture();
    const target = notes.find((n) => n.id === noteId);
    setNotes((prev) =>
      prev.map((n) => (n.id === noteId ? { ...n, downloads: n.downloads + 1 } : n))
    );
    if (hasBackendAuth()) {
      try {
        const res = await apiClient.downloadNote(noteId);
        if (res.fileUrl) {
          const resolvedUrl = await resolvePrivateMediaUrl(res.fileUrl, 'original');
          if (signal.aborted) return;
          if (resolvedUrl) {
            window.open(resolvedUrl, '_blank', 'noopener,noreferrer');
            showToast('Note downloaded!');
            return;
          }
        }
      } catch {
        showToast('Could not access study file.', 'warning');
        return;
      }
    }
    if (signal.aborted) return;
    if (target) {
      const blob = new Blob(
        [`${target.title}\nSubject: ${target.subject} (${target.semester})\n\n${target.previewText}`],
        { type: 'text/plain;charset=utf-8' }
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${target.title.replace(/[^a-z0-9]+/gi, '_')}.txt`;
      a.click();
      URL.revokeObjectURL(url);
    }
    showToast('Note downloaded!');
  };

  const handleResetDemo = () => {
    endSession('home', import.meta.env.PROD ? 'Local data cleared. Signed out.' : 'Demo data reset to SRM AP defaults!');
  };

  const [savedTab] = useViewState<'posts' | 'notes'>('saved:tab', 'posts');
  const scrollEnabled = !checkingSession && (hasBackendAuth() || demoActive) &&
    !['terms', 'privacy', 'admin-login', 'not-found', 'access-denied'].includes(activeSection) &&
    !(activeSection === 'communities' && activeCommunityChatId);
  useNavigationScroll(scrollEnabled ? JSON.stringify([
    activeSection,
    activeSection === 'home' ? activeTagFilter : null,
    activeSection === 'post-detail' ? activePostId : null,
    activeSection === 'profile' ? viewingStudent?.id ?? user.id : null,
    activeSection === 'communities' ? [communitiesSegment, activeCommunityDetailId] : null,
    activeSection === 'search' ? normalizeSearchQuery(searchQuery) : null,
  ]) : null, activeSection === 'profile' ? 'profile:' + (viewingStudent?.id ?? user.id) + ':'
    : activeSection === 'communities' ? 'communities:' + (activeCommunityDetailId ?? 'directory') + ':'
    : activeSection + ':', activeSection === 'saved' ? savedTab === 'notes' ? savedNotesStatus !== 'loading' : !['idle', 'loading'].includes(savedSnapshot.status)
    : !backendLoading && !feedLoading && !communitiesLoading);

  if (checkingSession) {
    return (
      <div className="min-h-screen bg-[#F5F2EC]">
        <TopLoadingBar isLoading />
      </div>
    );
  }

  if (activeSection === 'terms') {
    return (
      <Suspense fallback={<PageFallback />}>
        <TermsPage
          onBack={() => navigate('home')}
          onNavigatePrivacy={() => navigate('privacy')}
        />
      </Suspense>
    );
  }

  if (activeSection === 'privacy') {
    return (
      <Suspense fallback={<PageFallback />}>
        <PrivacyPage
          onBack={() => navigate('home')}
          onNavigateTerms={() => navigate('terms')}
        />
      </Suspense>
    );
  }

  if (activeSection === 'not-found') {
    return (
      <Suspense fallback={<PageFallback />}>
        <NotFoundPage onBackHome={() => navigate('home', undefined, true)} />
      </Suspense>
    );
  }

  // Dedicated full-screen /admin/login route
  if (activeSection === 'admin-login') {
    return (
      <Suspense fallback={<PageFallback />}>
        <AdminLoginPage
          onLogin={async (regNo, password) => {
            if (!isBackendConfigured()) {
              return { ok: false, error: 'Backend API is not configured (set VITE_API_URL).' };
            }
            try {
              const attempt = ++authAttempt.current;
              const res = await apiClient.adminLogin(regNo, password);
              if (invalidated.current || attempt !== authAttempt.current) return { ok: false };
              if (demoActive || (sessionBoundary.capture().viewer && sessionBoundary.capture().viewer !== res.user.id)) {
                if (res.mustChangePassword) {
                  endSession('admin-login');
                  return { ok: false, error: 'Previous session ended. Sign in again.' };
                }
                endSession('admin');
                authStorage.setSession(res.token);
                return { ok: true };
              }
              authStorage.setSession(res.token);
              ownedToken.current = res.token;
              if (res.mustChangePassword) {
                // No role, data or realtime until the password is changed.
                passwordChangePending.current = true;
              } else {
                startSession(res.token, mapBackendUser(res.user));
                navigate('admin', undefined, true);
              }
              return { ok: true, mustChangePassword: res.mustChangePassword };
            } catch (err) {
              return {
                ok: false,
                error: err instanceof Error ? err.message : 'Login failed',
              };
            }
          }}
          onChangeInitialPassword={async ({ currentPassword, newPassword }) => {
            try {
              await apiClient.changeAdminPassword({ currentPassword, newPassword });
            } catch (err) {
              return {
                ok: false,
                error: err instanceof Error ? err.message : 'Password update failed',
              };
            }
            passwordChangePending.current = false;
            try {
              const token = authStorage.getToken();
              if (!token) throw new Error('No session');
              const me = await apiClient.getMe();
              if (invalidated.current) return { ok: false };
              startSession(token, mapBackendUser(me.user));
              navigate('admin', undefined, true);
              showToast('Super Admin password updated!');
            } catch {
              // The backend may revoke the old token after a password change.
              endSession('admin-login', 'Password updated. Sign in with your new password.');
            }
            return { ok: true };
          }}
          onBackHome={() => {
            if (passwordChangePending.current) endSession('home');
            else navigate('home', undefined, true);
          }}
        />
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      </Suspense>
    );
  }

  const inbox = projectInbox(notifications, pendingNotificationReads,
    confirmedNotificationReads.current, clearedNotifications.current);
  const unreadNotifications = inbox.filter((n) => !n.read).length;

  const readNotifications = async (ids: string[], bulk: boolean) => {
    if (!ids.length || locks.has('inbox:clear')) return;
    const op = locks.begin(bulk ? 'inbox:bulk' : 'inbox:read:' + ids[0], () => !invalidated.current);
    if (!op) return;
    const pending = pendingNotificationReadsRef.current;
    for (const id of ids) pending.set(id, (pending.get(id) ?? 0) + 1);
    setPendingNotificationReads(new Set(pending.keys()));
    try {
      let committedIds = ids;
      if (hasBackendAuth()) {
        const res = bulk
          ? await apiClient.markAllNotificationsRead()
          : await apiClient.markNotificationRead(ids[0]);
        if (Array.isArray(res?.notificationIds)) committedIds = res.notificationIds;
      }
      if (!op.owns()) return;
      setNotifications((prev) => applyRemoteNotificationRead(prev, committedIds, confirmedNotificationReads.current));
    } catch {
      if (op.owns()) showToast(bulk ? 'Could not mark all notifications as read' : 'Could not mark notification as read', 'warning');
    } finally {
      if (op.owns()) {
        for (const id of ids) {
          const count = pending.get(id) ?? 0;
          if (count > 1) pending.set(id, count - 1);
          else pending.delete(id);
        }
        setPendingNotificationReads(new Set(pending.keys()));
      }
      op.release();
    }
  };
  const savedCount =
    posts.filter((p) => p.bookmarked).length + notes.filter((n) => n.saved).length;

  const handleGoogleSignIn = async (idToken: string) => {
    if (invalidated.current) return;
    if (!isBackendConfigured()) {
      showToast('Backend API URL is not configured (set VITE_API_URL).', 'warning');
      return;
    }
    try {
      const attempt = ++authAttempt.current;
      const res = await apiClient.googleSignIn(idToken);
      if (invalidated.current || attempt !== authAttempt.current) return;
      if (demoActive || (sessionBoundary.capture().viewer && sessionBoundary.capture().viewer !== res.user.id)) {
        endSession('home');
        authStorage.setSession(res.token);
        return;
      }
      authStorage.setSession(res.token);
      const mapped = mapBackendUser(res.user);
      startSession(res.token, mapped);
      showToast('Logged in');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Google Sign-In failed', 'warning');
    }
  };

  if (activeSection === 'access-denied' && storedUser.id === 'guest' && !demoActive) {
    return <Suspense fallback={<PageFallback />}>
      <AccessDeniedPage onRedirectHome={() => endSession('home')} />
    </Suspense>;
  }

  if ((!hasBackendAuth() || storedUser.id === 'guest') && !demoActive) {
    return (
      <Suspense fallback={<PageFallback />}>
        <LandingPage
          onGoogleSignIn={handleGoogleSignIn}
          onAdminLoginNavigate={() => navigate('admin-login')}
          onNavigateTerms={() => navigate('terms')}
          onNavigatePrivacy={() => navigate('privacy')}
          demoEnabled={demoEnabled}
          onEnterDemo={() => {
            setDemoActive(true);
            setSessionRole('student');
            setStoredUser({ ...CURRENT_USER, role: 'student', onboardingCompleted: true });
            setPosts(INITIAL_POSTS);
            setCommunities(INITIAL_COMMUNITIES);
            setCommunityMessages(INITIAL_COMMUNITY_MESSAGES);
            setKeywords(INITIAL_MODERATION_KEYWORDS);
            setAuditLogs(INITIAL_AUDIT_LOGS);
            setStudentDirectory(INITIAL_STUDENT_DIRECTORY);
            setDoubts(INITIAL_DOUBTS);
            setNotes(INITIAL_NOTES);
            setOpenMic(INITIAL_OPEN_MIC);
            setNotifications(INITIAL_NOTIFICATIONS);
            setReports(INITIAL_REPORTS);
            setHomeHighlights([
              {
                id: 'demo-battle-1',
                sourceType: 'campus_battle',
                targetSection: 'fun-zone',
                title: 'Which is better?',
                summary: 'Morning Labs (8:30 AM) vs Afternoon Labs (2:00 PM)',
                leftLabel: 'Morning Labs (8:30 AM)',
                rightLabel: 'Afternoon Labs (2:00 PM)',
                category: 'Campus Battle',
                isAnonymous: false,
                author: null,
                createdAt: new Date().toISOString(),
              },
              {
                id: 'demo-qotd-1',
                sourceType: 'daily_question',
                targetSection: 'fun-zone',
                title: 'Question of the Day',
                summary: 'If you could add one hidden feature to SRM AP overnight, what would it be?',
                category: 'Fun Zone',
                responseCount: 14,
                isAnonymous: false,
                author: null,
                createdAt: new Date().toISOString(),
              },
            ]);
            navigate('home', undefined, true);
            showToast('DEV PREVIEW — local only', 'info');
          }}
        />
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      </Suspense>
    );
  }

  if (hasBackendAuth() && user.role === 'student' && !user.onboardingCompleted) {
    return (
      <Suspense fallback={<PageFallback />}>
        <OnboardingPage
          user={user}
          onCompleted={(updated) => {
            if (invalidated.current) return;
            const mapped = mapBackendUser(updated);
            setStoredUser(mapped);
            const activeToken = authStorage.getToken();
            if (activeToken) {
              connectRealtime(activeToken);
            }
            hydrateFromBackend(mapped.role, mapped.id);
            showToast('Welcome to DLink! Registration complete.');
          }}
          onSignOut={() => {
            endSession('home');
          }}
        />
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      </Suspense>
    );
  }

  if (user.role === 'super_admin') {
    return (
      <Suspense fallback={<PageFallback />}>
        <SuperAdminConsole
          currentUser={user}
          students={studentDirectory}
          reports={reports}
          communities={communities}
          keywords={keywords}
          auditLogs={auditLogs}
          appeals={appeals}
          onUpdateReportStatus={(id, status, reason) => {
            if (hasBackendAuth()) {
              const apiStatus = status.toUpperCase() as 'REVIEWED' | 'RESOLVED' | 'ESCALATED' | 'DISMISSED';
              apiClient
                .updateReportStatus(id, apiStatus, reason)
                .then(() => {
                  setReports((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
                  showToast(`Report marked as ${status}`, 'info');
                })
                .catch((err) => showToast(err instanceof Error ? err.message : 'Report update failed', 'warning'));
              return;
            }
            setReports((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));
            showToast(`Report marked as ${status}`, 'info');
          }}
          onAddKeyword={(word, severity, category, language, classification) => {
            const normalized = word.trim().toLowerCase();
            if (!normalized || keywords.some((k) => k.word.toLowerCase() === normalized)) {
              showToast('Keyword already exists', 'info');
              return;
            }
            if (hasBackendAuth()) {
              apiClient
                .addKeyword({
                  word: normalized,
                  category,
                  severity: severity.toUpperCase() as 'LOW' | 'MEDIUM' | 'HIGH',
                  language,
                  classification,
                })
                .then((res) => {
                  setKeywords((prev) => [mapBackendKeyword(res.keyword), ...prev]);
                  showToast(`Added "${normalized}" to dictionary`);
                })
                .catch((err) => showToast(err instanceof Error ? err.message : 'Add keyword failed', 'warning'));
              return;
            }
          }}
          onToggleKeyword={(id) => {
            const target = keywords.find((k) => k.id === id);
            setKeywords((prev) => prev.map((k) => (k.id === id ? { ...k, isEnabled: !k.isEnabled } : k)));
            if (hasBackendAuth() && target) {
              apiClient.toggleKeyword(id, !target.isEnabled).catch(() => {});
            }
          }}
          onRemoveKeyword={(id) => {
            setKeywords((prev) => prev.filter((k) => k.id !== id));
            if (hasBackendAuth()) {
              apiClient.deleteKeyword(id).catch(() => {});
            }
          }}
          onImportKeywordsCsv={(csvText) => {
            const existingSet = new Set(keywords.map((k) => k.word.toLowerCase()));
            const parsedWords = Array.from(
              new Set(
                csvText
                  .split(/[\r\n,]+/)
                  .map((w) => w.trim().toLowerCase())
                  .filter((w) => w.length >= 2 && !existingSet.has(w))
              )
            ).slice(0, 6000);
            if (hasBackendAuth() && parsedWords.length > 0) {
              apiClient
                .bulkImportKeywords(parsedWords)
                .then(() => {
                  apiClient.listDictionary().then((d) => setKeywords(d.keywords.map(mapBackendKeyword))).catch(() => {});
                  showToast('Keywords imported!');
                })
                .catch((err) => showToast(err instanceof Error ? err.message : 'Bulk import failed', 'warning'));
            }
          }}
          onChangeStudentRole={(studentId, nextRole, reason, temporaryPassword) => {
            if (hasBackendAuth()) {
              apiClient
                .changeStudentRole(studentId, nextRole, reason, temporaryPassword)
                .then(() => {
                  setStudentDirectory((prev) =>
                    prev.map((s) => (s.id === studentId ? { ...s, role: nextRole } : s))
                  );
                  showToast(`Role updated to ${nextRole}`);
                })
                .catch((err) => showToast(err instanceof Error ? err.message : 'Role update failed', 'warning'));
            }
          }}
          onToggleSuspendStudent={(studentId, reason, explicitSuspend) => {
            const target = studentDirectory.find((s) => s.id === studentId);
            let nextSuspend: boolean;
            try {
              nextSuspend = resolveExplicitSuspendState(explicitSuspend, target);
            } catch (err) {
              showToast(err instanceof Error ? err.message : 'Unable to determine suspension action', 'warning');
              return;
            }
            if (hasBackendAuth()) {
              return apiClient
                .toggleSuspendStudent(studentId, nextSuspend, reason)
                .then(() => {
                  setStudentDirectory((prev) =>
                    prev.map((s) => (s.id === studentId ? { ...s, isSuspended: nextSuspend } : s))
                  );
                  showToast(nextSuspend ? 'Account suspended' : 'Account suspension lifted', 'warning');
                })
                .catch((err) => {
                  showToast(err instanceof Error ? err.message : 'Suspend failed', 'warning');
                  throw err;
                });
            }
          }}
          onResolveAppeal={(appealId, status) => {
            if (hasBackendAuth()) {
              apiClient
                .resolveAppeal(appealId, status)
                .then(() => {
                  setAppeals((prev) => prev.map((a) => (a.id === appealId ? { ...a, status } : a)));
                  showToast(`Appeal ${status.toLowerCase()}`, 'info');
                })
                .catch((err) => showToast(err instanceof Error ? err.message : 'Resolve appeal failed', 'warning'));
            }
          }}
          onCommunitiesChanged={() => {
            if (hasBackendAuth()) {
              apiClient
                .listCommunities()
                .then((res) => reconcileCommunities(res.communities.map(mapBackendCommunity)))
                .catch(() => {});
            }
          }}
          onSignOut={() => {
            setAdminMode(false);
            endSession('home', 'Signed out');
          }}
        />
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      </Suspense>
    );
  }

  return (
    <>
      <TopLoadingBar isLoading={checkingSession || backendLoading} />
      <AppLayout
      activeSection={activeSection}
      onNavigate={(sec) => {
        if (sec !== 'communities') {
          activeChatIdRef.current = null;
          setActiveCommunityChatId(null);
        }
        navigate(sec);
      }}
      user={user}
      unreadNotifications={unreadNotifications}
      savedCount={savedCount}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      onSearchSubmit={submitSearch}
      onSearchOpenChange={setRemoteSearchOpen}
      isAuthenticated={hasBackendAuth()}
      isDemoMode={demoActive && !hasBackendAuth()}
      adminMode={adminMode}
      onToggleAdminMode={() => setAdminMode((v) => !v)}
      hideChrome={
        (activeSection === 'communities' && Boolean(activeCommunityChatId)) ||
        activeSection === 'post-detail'
      }
      onGoogleSignIn={handleGoogleSignIn}
      onSignOut={() => {
        if (hasBackendAuth()) {
          apiClient.logout().catch(() => {});
        }
        setAdminMode(false);
        endSession('home', 'Logged out');
      }}
    >
      {realtimeError && activeSection === 'communities' && (
        <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          Live chat notice: {realtimeError}
        </div>
      )}
      <Suspense fallback={<PageFallback />}>
      {activeSection === 'home' && (
        <HomePage
          user={user}
          posts={visiblePosts}
          isLoading={backendLoading || feedLoading}
          loadError={backendError}
          onRetry={() => hydrateFromBackend(user.role, user.id)}
          hasMore={hasMorePosts}
          isLoadingMore={loadingMorePosts}
          onLoadMore={loadMorePosts}
          feedNotice={feedNotice}
          onFeedNoticeAction={handleFeedNoticeAction}
          loadMoreCooldownActive={loadMoreCooldownActive}
          activeFilter={feedFilter}
          onFilterChange={handleFeedFilterChange}
          pendingNewPostsCount={pendingFeedPosts.filter(({ id }) => !hiddenPostIds.has(id)).length}
          removingPostIds={removingPostIds}
          onShowNewPosts={handleFlushPendingPosts}
          activeTag={activeTagFilter}
          onTagClick={(tag) => {
            navigate('home');
            handleTagFilterChange(tag);
          }}
          onClearTag={() => handleTagFilterChange(null)}
          onOpenComposer={openComposer}
          onAdminModeratePost={handleAdminModeratePost}
          onToggleLike={handleToggleLike}
          onReactPost={handleReactPost}
          onEditPost={handleEditPost}
          onDeletePost={handleDeletePost}
          onToggleBookmark={handleToggleBookmark}
          onShare={handleSharePost}
          onVotePoll={handleVotePoll}
          onAddComment={handleAddComment}
          onAddReply={handleAddReply}
          onDeleteComment={handleDeleteComment}
          onToggleCommentLike={handleToggleCommentLike}
          onReportPost={setReportTarget}
          onBlockAuthor={handleBlockAuthor}
          onAuthorClick={openStudentProfile}
          onOpenPostDetail={openPostDetail}
          highlights={homeHighlights}
          onNavigateFunZone={(focus) => navigate('fun-zone', focus)}
        />
      )}

        {activeSection === 'communities' && (
          <CommunitiesPage
            user={user}
            searchQuery={searchQuery}
            posts={visiblePosts}
            communities={communities}
            messages={communityMessages}
            isLoading={backendLoading || feedLoading || communitiesLoading}
            loadError={backendError}
            unreadByCommunity={unreadByCommunity}
            activeChatId={activeCommunityChatId}
            activeDetailId={activeCommunityDetailId}
            activeSegment={communitiesSegment}
            onMarkChatRead={handleMarkChatRead}
            onActiveChatChange={handleCommunityChatChange}
            onActiveDetailChange={handleCommunityDetailChange}
            onActiveSegmentChange={handleCommunitiesSegmentChange}
            onLoadCommunityMessages={loadCommunityMessages}
            onCommunityDenied={invalidateCommunity}
            onToggleJoinCommunity={handleToggleJoinCommunity}
            onJoinCommunity={handleJoinCommunity}
            onLeaveCommunity={handleLeaveCommunity}
            onCreateCommunity={(comm) => {
              if (hasBackendAuth()) {
                apiClient
                  .createCommunity({
                    name: comm.name,
                    description: comm.description,
                    category: comm.category,
                    visibility: comm.visibility || 'PUBLIC',
                    purpose: comm.purpose || comm.description,
                    rules: comm.rules?.length ? comm.rules : ['Be respectful to all SRM AP students.'],
                  })
                  .then((res) => {
                    const mapped = mapBackendCommunity(res.community);
                    setCommunities((prev) => [mapped, ...prev]);
                    realtimeClient.joinCommunity(mapped.id);
                    showToast(`Community "${mapped.name}" created!`);
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : 'Create community failed', 'warning'));
                return;
              }
              setCommunities((prev) => [comm, ...prev]);
              showToast(`Community "${comm.name}" created!`);
            }}
            onSendCommunityMessage={handleSendCommunityMessage}
            onReactCommunityMessage={handleReactCommunityMessage}
            onReportCommunityMessage={handleReportCommunityMessage}
            onDeleteCommunityMessage={(msgId) => {
              const target = communityMessages.find((m) => m.id === msgId);
              if (!target) return;
              if (!target || !roomAccess.current.allows(target.communityId)) return;
              const canCommit = roomAccess.current.capture(target.communityId);
              const prevMessages = communityMessages;
              const isOwn = Boolean(
                target.isOwnMessage || (!target.isAnonymous && target.author?.id === user.id)
              );
              setCommunityMessages((prev) =>
                prev.map((m) => (m.id === msgId ? { ...m, moderationStatus: 'removed' } : m))
              );
              if (hasBackendAuth()) {
                apiClient
                  .deleteCommunityMessage(target.communityId, msgId)
                  .then(() => {
                    if (!isOwn) {
                      appendAuditLog('MESSAGE_REMOVED', msgId, 'Removed community chat message');
                    }
                    showToast(isOwn ? 'Message deleted' : 'Message removed by moderator', isOwn ? 'info' : 'warning');
                  })
                  .catch((err) => {
                    if (!canCommit()) return;
                    if (err instanceof ApiError && denialStatus(err.status)) {
                      invalidateCommunity(target.communityId);
                      return;
                    }
                    setCommunityMessages(prevMessages.filter((item) => roomAccess.current.allows(item.communityId)));
                    showToast(err instanceof Error ? err.message : 'Unable to delete message', 'warning');
                  });
                return;
              }
              showToast(isOwn ? 'Message deleted' : 'Message removed by moderator', isOwn ? 'info' : 'warning');
            }}
            onAdminModeratePost={handleAdminModeratePost}
            onOpenComposer={openComposer}
            onToggleLike={handleToggleLike}
            onReactPost={handleReactPost}
            onEditPost={handleEditPost}
            onDeletePost={handleDeletePost}
            removingPostIds={removingPostIds}
            onToggleBookmark={handleToggleBookmark}
            onShare={handleSharePost}
            onVotePoll={handleVotePoll}
            onAddComment={handleAddComment}
            onAddReply={handleAddReply}
            onDeleteComment={handleDeleteComment}
            onToggleCommentLike={handleToggleCommentLike}
            onReportPost={setReportTarget}
            onBlockAuthor={handleBlockAuthor}
            onAuthorClick={openStudentProfile}
          />
        )}

        {activeSection === 'study-hub' && (
          <StudyHubPage
            user={user}
            searchQuery={searchQuery}
            initialTab={subTabHint}
            loadStatus={hasBackendAuth() ? studyStatus : 'ready'}
            doubts={doubts}
            notes={notes}
            onAddDoubt={async (draft) => {
              const outcome = await runOwnedSubmission(locks, 'doubt:create', async () =>
                hasBackendAuth() ? apiClient.createDoubt({
                  subject: draft.subject, department: draft.department, semester: draft.semester,
                  category: draft.category, title: draft.title, details: draft.details,
                  isAnonymous: draft.isAnonymous,
                }) : undefined,
              (error) => showToast(error instanceof Error ? error.message : 'Failed to post doubt', 'warning'),
              () => !invalidated.current);
              if (!outcome || invalidated.current) return;
              const mapped = outcome.value ? mapBackendDoubt(outcome.value.doubt) : draft;
              const confirmed = {
                ...mapped, isOwnDoubt: true, isAnonymous: draft.isAnonymous,
                author: draft.isAnonymous ? undefined : mapped.author ?? draft.author,
                authorId: draft.isAnonymous ? undefined : mapped.authorId ?? draft.authorId,
              };
              setDoubts((prev) => insertConfirmed(prev, confirmed, true));
              showToast(draft.isAnonymous ? 'Doubt posted anonymously!' : 'Doubt posted!');
              return confirmed.id;
            }}
            onAddDoubtAnswer={async (doubtId, content, isAnonymous) => {
              const op = locks.begin('doubt:answer:' + doubtId, () => !invalidated.current);
              if (!op) return false;
              try {
                const response = hasBackendAuth() ? await apiClient.addDoubtAnswer(doubtId, { content, isAnonymous }) : undefined;
                if (!op.owns()) return false;
                const answer = {
                  id: response?.answer.id ?? crypto.randomUUID(),
                  isAnonymous, isOwnAnswer: true,
                  author: isAnonymous ? undefined : {
                    id: user.id, name: user.displayName, handle: user.handle,
                    avatarColor: user.avatarColor, avatarId: user.avatarId ?? null,
                    initials: user.initials, department: user.department, year: user.year, verified: true,
                  },
                  content: response?.answer.content ?? content,
                  timestamp: 'Just now', upvotes: response?.answer.upvotes ?? 0,
                };
                setDoubts((prev) => prev.map((doubt) => doubt.id === doubtId
                  ? { ...doubt, answers: insertConfirmed(doubt.answers, answer) } : doubt));
                return true;
              } catch (error) {
                if (op.owns()) showToast(error instanceof Error ? error.message : 'Answer failed', 'warning');
                return false;
              } finally {
                op.release();
              }
            }}
            onUpvoteAnswer={async (doubtId, answerId) => {
              const key = 'doubt:upvote:' + answerId;
              const op = locks.begin(key, () => !invalidated.current);
              if (!op) return;
              try {
                const response = hasBackendAuth() ? await apiClient.upvoteDoubtAnswer(doubtId, answerId) : undefined;
                if (!op.owns()) return;
                setDoubts((prev) => prev.map((doubt) => doubt.id !== doubtId ? doubt : {
                  ...doubt, answers: doubt.answers.map((answer) => answer.id !== answerId ? answer : {
                    ...answer, upvotedByMe: response ? true : !answer.upvotedByMe,
                    upvotes: response?.answer.upvotes ?? Math.max(0, answer.upvotes + (answer.upvotedByMe ? -1 : 1)),
                  }),
                }));
              } catch (error) {
                if (op.owns()) showToast(error instanceof Error ? error.message : 'Failed to upvote answer', 'warning');
              } finally {
                op.release();
              }
            }}
            onMarkUsefulAnswer={async (doubtId, answerId) => {
              if (doubts.find((doubt) => doubt.id === doubtId)?.answers.some((answer) => answer.id === answerId && answer.isAccepted)) return;
              const op = locks.begin('doubt:accept:' + doubtId, () => !invalidated.current);
              if (!op) return;
              try {
                if (hasBackendAuth()) await apiClient.acceptDoubtAnswer(doubtId, answerId);
                if (!op.owns()) return;
                setDoubts((prev) => prev.map((doubt) => doubt.id !== doubtId ? doubt : {
                  ...doubt, solved: true,
                  answers: doubt.answers.map((answer) => answer.id === answerId ? { ...answer, isAccepted: true } : answer),
                }));
                showToast('Marked as useful answer!');
              } catch (error) {
                if (op.owns()) showToast(error instanceof Error ? error.message : 'Failed to mark answer as useful', 'warning');
              } finally {
                op.release();
              }
            }}
          onToggleDoubtSolved={(doubtId) => {
            if (hasBackendAuth()) {
              apiClient
                .toggleDoubtSolved(doubtId)
                .then((res) => {
                  setDoubts((prev) =>
                    prev.map((d) => (d.id === doubtId ? { ...d, solved: res.solved } : d))
                  );
                  showToast(res.solved ? 'Doubt marked as solved!' : 'Doubt reopened', 'info');
                })
                .catch((err) => showToast(err instanceof Error ? err.message : 'Failed to update doubt status', 'warning'));
              return;
            }
            setDoubts((prev) =>
              prev.map((d) => (d.id === doubtId ? { ...d, solved: !d.solved } : d))
            );
          }}
          onDeleteDoubt={(doubtId) => {
            const prevDoubts = doubts;
            setDoubts((prev) => prev.filter((d) => d.id !== doubtId));
            if (hasBackendAuth()) {
              apiClient
                .deleteDoubt(doubtId)
                .then(() => showToast('Doubt deleted'))
                .catch((err) => {
                  setDoubts(prevDoubts);
                  showToast(err instanceof Error ? err.message : 'Failed to delete doubt', 'warning');
                });
              return;
            }
            showToast('Doubt deleted');
          }}
          onDeleteDoubtAnswer={(doubtId, answerId) => {
            const prevDoubts = doubts;
            setDoubts((prev) =>
              prev.map((d) =>
                d.id === doubtId
                  ? { ...d, answers: d.answers.filter((a) => a.id !== answerId) }
                  : d
              )
            );
            if (hasBackendAuth()) {
              apiClient
                .deleteDoubtAnswer(doubtId, answerId)
                .then(() => showToast('Answer deleted'))
                .catch((err) => {
                  setDoubts(prevDoubts);
                  showToast(err instanceof Error ? err.message : 'Failed to delete answer', 'warning');
                });
              return;
            }
            showToast('Answer deleted');
          }}
          onToggleSaveNote={toggleSavedNote}
          onDownloadNote={handleDownloadNote}
          onReportNote={(note) => {
            if (hasBackendAuth()) {
              apiClient
                .reportNote(note.id, 'Reported Study Hub resource')
                .then((res) => {
                  setReports((prev) => [mapBackendReport(res.report), ...prev]);
                  showToast('Resource reported to moderation queue', 'warning');
                })
                .catch((err) => {
                  const status = err && typeof err === 'object' ? (err as { status?: number }).status : undefined;
                  if (status === 409) {
                    showToast('You have already reported this resource.', 'warning');
                  } else if (status === 403) {
                    showToast('You cannot report your own resource.', 'warning');
                  } else {
                    showToast(
                      err instanceof Error ? err.message : 'Unable to report resource right now.',
                      'warning',
                    );
                  }
                });
              return;
            }
            setReports((prev) => [
              {
                id: `rep-note-${Date.now()}`,
                targetType: 'Resource',
                targetId: note.id,
                targetSnippet: `${note.title} (${note.subject})`,
                reason: 'Reported Study Hub resource',
                reportedAt: 'Just now',
                status: 'Pending',
                isAnonymousTarget: false,
              },
              ...prev,
            ]);
            showToast('Resource reported to moderation queue', 'warning');
          }}
          onReportContent={(payload) => {
            if (hasBackendAuth()) {
              apiClient
                .createReport(
                  payload.targetType,
                  payload.targetId,
                  `Reported Study Hub content: ${payload.targetSnippet.slice(0, 140)}`,
                  'MEDIUM',
                )
                .then(() => {
                  showToast('Content reported to moderation queue', 'warning');
                })
                .catch((err) => {
                  const status = err && typeof err === 'object' ? (err as { status?: number }).status : undefined;
                  if (status === 409) {
                    showToast('You have already reported this item.', 'warning');
                  } else if (status === 403) {
                    showToast('You cannot report your own content.', 'warning');
                  } else {
                    showToast(err instanceof Error ? err.message : 'Unable to submit report right now.', 'warning');
                  }
                });
              return;
            }
            setReports((prev) => [
              {
                id: `rep-study-${Date.now()}`,
                targetType: payload.targetType as ModerationReport['targetType'],
                targetId: payload.targetId,
                targetSnippet: payload.targetSnippet,
                reason: 'Reported Study Hub content',
                reportedAt: 'Just now',
                status: 'Pending',
                isAnonymousTarget: payload.isAnonymousTarget,
              },
              ...prev,
            ]);
            showToast('Content reported to moderation queue', 'warning');
          }}
          onAddNote={(note) => {
            if (hasBackendAuth()) {
              apiClient
                .createNote({
                  title: note.title,
                  subject: note.subject,
                  department: note.department,
                  semester: note.semester,
                  description: note.description,
                  fileType: note.fileType,
                  fileUrl: note.fileUrl,
                  previewText: note.previewText,
                })
                .then((res) => {
                  setNotes((prev) => [mapBackendNote(res.note), ...prev]);
                  showToast('Note uploaded to Study Hub!');
                })
                .catch((err) => showToast(err instanceof Error ? err.message : 'Note upload failed', 'warning'));
              return;
            }
            setNotes((prev) => [note, ...prev]);
            showToast('Note uploaded to Study Hub!');
          }}
        />
      )}

      {activeSection === 'fun-zone' && (
        <FunZonePage
          user={user}
          isDemoMode={demoActive && !hasBackendAuth()}
          initialFocus={subTabHint}
          loadStatus={hasBackendAuth() ? funZoneStatus : 'ready'}
          openMic={openMic}
          onAddOpenMic={async (entry) => {
            const outcome = await runOwnedSubmission(locks, 'creative:' + entry.kind, async () =>
              hasBackendAuth() ? apiClient.createCreativeEntry({
                kind: entry.kind, title: entry.title, content: entry.content, imageUrl: entry.imageUrl,
                mediaIds: entry.mediaIds, isAnonymous: entry.isAnonymous,
              }) : undefined,
            (error) => showToast(error instanceof Error ? error.message : 'Creative submit failed', 'warning'),
            () => !invalidated.current);
            if (!outcome || invalidated.current) throw new Error('Creative submission was not confirmed.');
            const result = outcome.value;
            const confirmed = result ? mapBackendOpenMic(result.entry) : entry;
            funZoneUnseen.own('creative:' + confirmed.id);
            if (!result?.heldForReview) setOpenMic((prev) => insertConfirmed(prev, { ...confirmed, isOwn: true }, true));
            showToast(result?.heldForReview ? 'Submission held for moderation review.' : 'Shared to Creative Corner!');
          }}
          onToggleOpenMicLike={(entryId) => {
            const target = openMic.find((e) => e.id === entryId);
            if (!target) return;
            const targetKey = `om:${entryId}`;
            const fallbackBaseline = {
              likes: target.likes,
              likedByMe: Boolean(target.likedByMe),
              reactions: { ...(target.reactions ?? { laugh: target.likes ?? 0, fire: 0, skull: 0 }) },
              myReaction: (target.myReaction ?? (target.likedByMe ? 'laugh' : '')) as '' | 'laugh' | 'fire' | 'skull',
            };
            openMicReactionBaselineRef.current.ensure(targetKey, fallbackBaseline);
            setOpenMic((prev) =>
              prev.map((e) =>
                e.id === entryId
                  ? {
                      ...e,
                      likedByMe: !e.likedByMe,
                      likes: e.likedByMe ? Math.max(0, e.likes - 1) : e.likes + 1,
                    }
                  : e
              )
            );
            if (hasBackendAuth()) {
              const ownerEpoch = sessionEpoch.current;
              const ownerToken = authStorage.getToken();
              const op = openMicReactionSeqRef.current.next(targetKey, ownerEpoch);
              void openMicReactionQueueRef.current
                .enqueue(targetKey, () => {
                  if (sessionEpoch.current !== ownerEpoch || !ownerToken || authStorage.getToken() !== ownerToken) {
                    return Promise.resolve(null);
                  }
                  return apiClient.toggleCreativeLike(entryId);
                })
                .then((res) => {
                  if (res === null) return;
                  if (sessionEpoch.current !== ownerEpoch) return;
                  const currentBase = openMicReactionBaselineRef.current.get(targetKey) ?? fallbackBaseline;
                  openMicReactionBaselineRef.current.confirm(targetKey, {
                    likes: res.likes,
                    likedByMe: res.liked,
                    reactions: res.reactions ? { ...res.reactions } : currentBase.reactions,
                    myReaction: res.myReaction !== undefined
                      ? (res.myReaction as '' | 'laugh' | 'fire' | 'skull')
                      : currentBase.myReaction,
                  });
                  if (!openMicReactionSeqRef.current.isCurrent(targetKey, op, sessionEpoch.current)) return;
                  openMicReactionSeqRef.current.settle(targetKey, op);
                  openMicReactionBaselineRef.current.delete(targetKey);
                  setOpenMic((prev) =>
                    prev.map((e) =>
                      e.id === entryId
                        ? {
                            ...e,
                            likedByMe: res.liked,
                            likes: res.likes,
                            ...(res.reactions ? { reactions: res.reactions } : {}),
                            ...(res.myReaction !== undefined
                              ? { myReaction: res.myReaction as '' | 'laugh' | 'fire' | 'skull' }
                              : {}),
                          }
                        : e
                    )
                  );
                })
                .catch(async (err) => {
                  if (!openMicReactionSeqRef.current.isCurrent(targetKey, op, sessionEpoch.current)) return;
                  const fallback = openMicReactionBaselineRef.current.get(targetKey) ?? fallbackBaseline;
                  const outcome = await resolveReactionErrorOutcome(
                    err,
                    () => apiClient.getCreativeReactionState(entryId),
                    fallback,
                  );
                  if (!openMicReactionSeqRef.current.isCurrent(targetKey, op, sessionEpoch.current)) return;
                  if (sessionEpoch.current !== ownerEpoch) return;
                  if (outcome.status === 'reconciled') {
                    openMicReactionBaselineRef.current.confirm(targetKey, outcome.state);
                    openMicReactionSeqRef.current.settle(targetKey, op);
                    openMicReactionBaselineRef.current.delete(targetKey);
                    setOpenMic((prev) =>
                      prev.map((e) =>
                        e.id === entryId
                          ? {
                              ...e,
                              likes: outcome.state.likes,
                              likedByMe: outcome.state.likedByMe,
                              reactions: outcome.state.reactions,
                              myReaction: outcome.state.myReaction,
                            }
                          : e
                      )
                    );
                  } else if (outcome.status === 'rolled_back') {
                    openMicReactionSeqRef.current.settle(targetKey, op);
                    openMicReactionBaselineRef.current.delete(targetKey);
                    setOpenMic((prev) =>
                      prev.map((e) =>
                        e.id === entryId
                          ? {
                              ...e,
                              likes: outcome.state.likes,
                              likedByMe: outcome.state.likedByMe,
                              reactions: outcome.state.reactions,
                              myReaction: outcome.state.myReaction,
                            }
                          : e
                      )
                    );
                    showToast(err instanceof Error ? err.message : 'Like failed', 'warning');
                  } else {
                    openMicReactionSeqRef.current.settle(targetKey, op);
                    showToast('Connection lost while updating like. Please refresh to confirm.', 'warning');
                  }
                });
            }
          }}
          onCreativeReacted={(entryId, reactions) => {
            openMicReactionBaselineRef.current.update(`om:${entryId}`, (cur) => ({
              ...cur,
              reactions: { ...reactions },
              likes: reactions.laugh,
            }));
            // S05: Update authoritative openMic aggregates without overwriting viewer myReaction/likedByMe.
            setOpenMic((prev) =>
              prev.map((e) =>
                e.id === entryId
                  ? { ...e, reactions, likes: reactions.laugh }
                  : e
              )
            );
          }}
          onReactOpenMic={(entryId, key) => {
            const target = openMic.find((e) => e.id === entryId);
            const targetKey = `om:${entryId}`;
            const fallbackBaseline = {
              reactions: { ...(target?.reactions ?? { laugh: target?.likes ?? 0, fire: 0, skull: 0 }) },
              myReaction: (target?.myReaction ?? (target?.likedByMe ? 'laugh' : '')) as '' | 'laugh' | 'fire' | 'skull',
              likes: target?.likes ?? 0,
              likedByMe: Boolean(target?.likedByMe),
            };
            openMicReactionBaselineRef.current.ensure(targetKey, fallbackBaseline);
            if (hasBackendAuth()) {
              const ownerEpoch = sessionEpoch.current;
              const ownerToken = authStorage.getToken();
              const op = openMicReactionSeqRef.current.next(targetKey, ownerEpoch);
              void openMicReactionQueueRef.current
                .enqueue(targetKey, () => {
                  if (sessionEpoch.current !== ownerEpoch || !ownerToken || authStorage.getToken() !== ownerToken) {
                    return Promise.resolve(null);
                  }
                  return apiClient.reactCreativeEntry(entryId, key);
                })
                .then((res) => {
                  if (res === null) return;
                  if (sessionEpoch.current !== ownerEpoch) return;
                  openMicReactionBaselineRef.current.confirm(targetKey, {
                    reactions: { ...res.reactions },
                    myReaction: res.myReaction,
                    likes: res.reactions.laugh,
                    likedByMe: res.myReaction === 'laugh',
                  });
                  if (!openMicReactionSeqRef.current.isCurrent(targetKey, op, sessionEpoch.current)) return;
                  openMicReactionSeqRef.current.settle(targetKey, op);
                  openMicReactionBaselineRef.current.delete(targetKey);
                  setOpenMic((prev) =>
                    prev.map((e) =>
                      e.id === entryId
                        ? {
                            ...e,
                            reactions: res.reactions,
                            myReaction: res.myReaction,
                            likes: res.reactions.laugh,
                            likedByMe: res.myReaction === 'laugh',
                          }
                        : e
                    )
                  );
                })
                .catch(async (err) => {
                  if (!openMicReactionSeqRef.current.isCurrent(targetKey, op, sessionEpoch.current)) return;
                  const fallback = openMicReactionBaselineRef.current.get(targetKey) ?? fallbackBaseline;
                  const outcome = await resolveReactionErrorOutcome(
                    err,
                    () => apiClient.getCreativeReactionState(entryId),
                    fallback,
                  );
                  if (!openMicReactionSeqRef.current.isCurrent(targetKey, op, sessionEpoch.current)) return;
                  if (sessionEpoch.current !== ownerEpoch) return;
                  if (outcome.status === 'reconciled') {
                    openMicReactionBaselineRef.current.confirm(targetKey, outcome.state);
                    openMicReactionSeqRef.current.settle(targetKey, op);
                    openMicReactionBaselineRef.current.delete(targetKey);
                    setOpenMic((prev) =>
                      prev.map((e) =>
                        e.id === entryId
                          ? {
                              ...e,
                              reactions: outcome.state.reactions,
                              myReaction: outcome.state.myReaction,
                              likes: outcome.state.likes,
                              likedByMe: outcome.state.likedByMe,
                            }
                          : e
                      )
                    );
                  } else if (outcome.status === 'rolled_back') {
                    openMicReactionSeqRef.current.settle(targetKey, op);
                    openMicReactionBaselineRef.current.delete(targetKey);
                    setOpenMic((prev) =>
                      prev.map((e) =>
                        e.id === entryId
                          ? {
                              ...e,
                              reactions: outcome.state.reactions,
                              myReaction: outcome.state.myReaction,
                              likes: outcome.state.likes,
                              likedByMe: outcome.state.likedByMe,
                            }
                          : e
                      )
                    );
                    showToast(err instanceof Error ? err.message : 'Reaction failed', 'warning');
                  } else {
                    openMicReactionSeqRef.current.settle(targetKey, op);
                    showToast('Connection lost while updating reaction. Please refresh to confirm.', 'warning');
                  }
                });
            }
          }}
          onNotify={(m) => showToast(m)}
          onAuthorClick={openStudentProfile}
          onReportQotdContent={(payload) => {
            const targetType =
              payload.targetType === 'DailyQuestionReply'
                ? 'DailyQuestionReply'
                : 'DailyQuestionResponse';
            const flightKey = `${targetType}:${payload.targetId}`;
            if (hasBackendAuth()) {
              if (reportSubmitInFlightRef.current.has(flightKey)) return;
              reportSubmitInFlightRef.current.add(flightKey);
              apiClient
                .createReport(targetType, payload.targetId, 'Reported Question of the Day response')
                .then((res) => {
                  const mapped = mapBackendReport({
                    ...res.report,
                    isAnonymousTarget: payload.isAnonymousTarget,
                  });
                  setReports((prev) =>
                    prev.some((r) => r.id === mapped.id) ? prev : [mapped, ...prev]
                  );
                  showToast('Response reported to moderation queue', 'warning');
                })
                .catch((err) => {
                  if (err instanceof ApiError && err.status === 409) {
                    showToast('You already reported this response.', 'info');
                    return;
                  }
                  showToast(err instanceof Error ? err.message : 'Report failed', 'warning');
                })
                .finally(() => {
                  reportSubmitInFlightRef.current.delete(flightKey);
                });
              return;
            }
            setReports((prev) => [
              {
                id: `rep-qotd-${Date.now()}`,
                targetType,
                targetId: payload.targetId,
                targetSnippet: payload.targetSnippet,
                reason: 'Reported Question of the Day response',
                reportedAt: 'Just now',
                status: 'Pending',
                isAnonymousTarget: payload.isAnonymousTarget,
              },
              ...prev,
            ]);
            showToast('Response reported to moderation queue', 'warning');
          }}
        />
      )}

      {activeSection === 'post-detail' && (
        <PostDetailPage
          postId={activePostId}
          key={activePostId}
          removingPostIds={removingPostIds}
          deletionPending={Boolean(activePostId && hiddenPostIds.has(activePostId))}
          deletionUnverified={Boolean(activePostId && unverifiedDeletes.current.has(activePostId))}
          cachedPost={visiblePosts.find((p) => p.id === activePostId)}
          onPostDenied={invalidatePost}
          user={user}
          hasBackendAuth={hasBackendAuth()}
          onBack={handleBackFromPostDetail}
          onSyncPost={(synced, baseline) => {
            if (invalidated.current || !canRetainPost(synced)) return;
            if (unverifiedDeletes.current.delete(synced.id)) {
              deletingPosts.current.delete(synced.id);
              setHiddenPostIds(new Set(deletingPosts.current));
            }
            setPosts((prev) => {
              if (!canRetainPost(synced)) return prev;
              return prev.some((p) => p.id === synced.id)
                ? reconcileFeedPosts(prev, [synced], new Map(baseline ? [[synced.id, baseline]] : []), [], canRetainPost, {
                  keepOrder: true, pendingReactions: new Set(reactionIntents.keys()),
                  pendingCommentLikes: new Set(commentLikeIntents.keys()),
                })
                : [synced, ...prev];
            });
          }}
          onToggleLike={handleToggleLike}
          onReactPost={handleReactPost}
          onToggleBookmark={handleToggleBookmark}
          onShare={handleSharePost}
          onVotePoll={handleVotePoll}
          onAddComment={handleAddComment}
          onAddReply={handleAddReply}
          onDeleteComment={handleDeleteComment}
          onToggleCommentLike={handleToggleCommentLike}
          onEditPost={handleEditPost}
          onDeletePost={handleDeletePost}
          onReportPost={setReportTarget}
          onBlockAuthor={handleBlockAuthor}
          onAuthorClick={openStudentProfile}
          isAdminView={isAdminRole(user.role)}
          onAdminModeratePost={handleAdminModeratePost}
        />
      )}

      {activeSection === 'saved' && (
        <SavedPage
          user={user}
          posts={hasBackendAuth() ? savedSnapshot.posts.filter(canShowPost).map(projectBookmark) : savedCandidates}
          notes={notes}
          postsStatus={!hasBackendAuth() ? 'ready' : ['idle', 'loading'].includes(savedSnapshot.status) ? 'loading'
            : ['error', 'denied', 'expired'].includes(savedSnapshot.status) ? 'error' : 'ready'}
          postsError={savedSnapshot.error}
          hasMorePosts={hasBackendAuth() && savedSnapshot.hasMore}
          loadingMorePosts={savedSnapshot.loadingMore}
          morePostsError={savedSnapshot.moreError}
          onLoadMorePosts={loadMoreSavedPosts}
          onEnsurePosts={ensureSavedPosts}
          onPausePosts={pauseSavedPosts}
          hiddenPostIds={hiddenPostIds}
          removingPostIds={removingPostIds}
          onDeletePost={handleDeletePost}
          notesStatus={hasBackendAuth() ? savedNotesStatus : 'ready'}
          onRetryPosts={refreshSavedPosts}
          onRetryNotes={() => void ensureSectionData('saved')}
          onExploreFeed={() => navigate('home')}
          onExploreStudy={() => navigate('study-hub')}
          onToggleLike={handleToggleLike}
          onReactPost={handleReactPost}
          onOpenPostDetail={openPostDetail}
          onToggleBookmark={handleToggleBookmark}
          onShare={handleSharePost}
          onVotePoll={handleVotePoll}
          onAddComment={handleAddComment}
          onAddReply={handleAddReply}
          onDeleteComment={handleDeleteComment}
          onToggleCommentLike={handleToggleCommentLike}
          onReportPost={setReportTarget}
          onAuthorClick={openStudentProfile}
          onToggleSaveNote={toggleSavedNote}
          onDownloadNote={handleDownloadNote}
        />
      )}

      {activeSection === 'profile' && (
        <ProfilePage
          key={viewingStudent?.id ?? user.id}
          user={user}
          viewingStudent={viewingStudent}
          isBlocked={Boolean(viewingStudent && blockedIds.has(viewingStudent.id))}
          onBackFromPublicProfile={handleBackFromStudentProfile}
          onBlockAuthor={handleBlockAuthor}
          onUnblockAuthor={(authorId) => {
            setBlockedAuthors((prev) => prev.filter((b) => b.id !== authorId));
            showToast('Account unblocked', 'info');
          }}
          onClearViewingStudent={() => setViewingStudent(null)}
          posts={visiblePosts}
          savedCandidates={hasBackendAuth() ? savedSnapshot.posts.filter(canShowPost).map(projectBookmark) : savedCandidates}
          onEnsureSaved={ensureSavedPosts}
          onPauseSaved={pauseSavedPosts}
          onRetrySaved={refreshSavedPosts}
          savedStatus={savedSnapshot.status}
          savedError={savedSnapshot.error}
          moreSavedError={savedSnapshot.moreError}
          hasMoreSaved={savedSnapshot.hasMore}
          loadingMoreSaved={savedSnapshot.loadingMore}
          onLoadMoreSaved={loadMoreSavedPosts}
          isBackendAuth={hasBackendAuth()}
          hiddenPostIds={hiddenPostIds}
          removingPostIds={removingPostIds}
          projectPost={projectBookmark}
          onProfilePost={(post) => writeBounded(postFromProfile.current, post.id, post, 256)}
          resolveProfilePost={(post) => {
            const local = postFromProfile.current.get(post.id);
            return local ? {
              ...post, likes: local.likes, myReaction: local.myReaction, reactions: local.reactions,
              likedByMe: local.likedByMe, comments: local.comments,
            } : post;
          }}
          onUpdateProfile={(next) => persistProfileUpdate(next, 'Profile updated')}
          onToggleLike={handleToggleLike}
          onReactPost={handleReactPost}
          onOpenPostDetail={openPostDetail}
          onToggleBookmark={handleToggleBookmark}
          onToggleArchivePost={handleToggleArchivePost}
          onDeletePost={handleDeletePost}
          onShare={handleSharePost}
          onVotePoll={handleVotePoll}
          onAddComment={handleAddComment}
          onAddReply={handleAddReply}
          onDeleteComment={handleDeleteComment}
          onToggleCommentLike={handleToggleCommentLike}
          onReportPost={setReportTarget}
        />
      )}

      {activeSection === 'notifications' && (
        <NotificationsPage
          notifications={inbox}
          loadStatus={hasBackendAuth() ? notificationsStatus : 'ready'}
          onMarkRead={(id) => {
            if (inbox.some((item) => item.id === id && !item.read)) void readNotifications([id], false);
          }}
          onMarkAllRead={() => readNotifications(notifications
            .filter((item) => !item.read && !clearedNotifications.current.has(item.id))
            .map(({ id }) => id), true)}
          onClearAll={async () => {
            const op = locks.begin('inbox:clear', () => !invalidated.current);
            if (!op) return;
            const cleared = new Set(inbox.map((item) => item.id));
            try {
              let committedIds = Array.from(cleared);
              if (hasBackendAuth()) {
                const res = await apiClient.clearNotifications();
                if (Array.isArray(res?.notificationIds)) committedIds = res.notificationIds;
              }
              if (!op.owns()) return;
              setNotifications((prev) => applyRemoteNotificationDelete(prev, committedIds, clearedNotifications.current));
              showToast('Notifications cleared', 'info');
            } catch {
              if (op.owns()) showToast('Could not clear notifications', 'warning');
            } finally {
              op.release();
            }
          }}
          onNavigate={(sec) => navigate(sec)}
        />
      )}

      {activeSection === 'search' && (
        <SearchPage
          query={searchQuery}
          submission={searchSubmission}
          remoteSearchOpen={remoteSearchOpen}
          onQueryChange={(value) => {
            setRemoteSearchOpen(true);
            setSearchQuery(value);
          }}
          recentSearches={recentSearches}
          onAddRecentSearch={(term) =>
            setRecentSearches((prev) =>
              [term, ...prev.filter((t) => t !== term)].slice(0, 6)
            )
          }
          user={user}
          posts={visiblePosts}
          doubts={doubts}
          studyGroups={[]}
          teams={[]}
          onNavigate={navigate}
          onViewStudent={openStudentProfile}
        />
      )}

      {activeSection === 'settings' && (
        <SettingsPage
          user={user}
          blockedAuthors={blockedAuthors}
          onUpdateProfile={(next) => persistProfileUpdate(next, 'Preferences saved')}
          onUnblockAuthor={(authorId) => {
            setBlockedAuthors((prev) => prev.filter((b) => b.id !== authorId));
            showToast('Account unblocked', 'info');
          }}
          onSubmitAppeal={async (reason) => {
            if (hasBackendAuth()) {
              const res = await apiClient.submitAppeal(reason);
              setAppeals((prev) => [mapBackendAppeal(res.appeal), ...prev]);
              showToast('Appeal submitted to Campus Moderation', 'info');
              return;
            }
            setAppeals((prev) => [
              {
                id: `app-${Date.now()}`,
                userId: user.id,
                userName: user.displayName,
                reason,
                createdAt: 'Just now',
                status: 'Pending',
              },
              ...prev,
            ]);
            showToast('Appeal submitted (demo mode)', 'info');
          }}
          onResetDemo={handleResetDemo}
          isDemoMode={demoActive && !hasBackendAuth()}
        />
      )}

      {activeSection === 'access-denied' && (
        <AccessDeniedPage
          onRedirectHome={() => navigate('home', undefined, true)}
        />
      )}

        {activeSection === 'admin' && isAdminRole(user.role) && (
          <AdminPage
            currentUser={user}
            students={studentDirectory}
            posts={posts}
            reports={reports}
            communities={communities}
            keywords={keywords}
            auditLogs={auditLogs}
            appeals={appeals}
            onUpdateReportStatus={(id, status) => {
              const prevReports = reports;
              const prevPosts = posts;
              const targetReport = reports.find((r) => r.id === id);
              setReports((prev) =>
                prev.map((r) => (r.id === id ? { ...r, status } : r))
              );
              if (status === 'Resolved' && targetReport?.targetType === 'Post') {
                setPosts((prev) =>
                  prev.map((p) =>
                    p.id === targetReport.targetId ? { ...p, moderationStatus: 'removed' } : p
                  )
                );
              }
              if (hasBackendAuth()) {
                const apiStatus = status.toUpperCase() as 'REVIEWED' | 'RESOLVED' | 'DISMISSED';
                apiClient
                  .updateReportStatus(id, apiStatus)
                  .then(() => {
                    appendAuditLog(
                      status === 'Resolved' ? 'REPORT_RESOLVED' : 'REPORT_DISMISSED',
                      targetReport?.targetId || id,
                      `Report ${id} marked as ${status}`
                    );
                    showToast(`Report marked as ${status}`, 'info');
                  })
                  .catch((err) => {
                    setReports(prevReports);
                    setPosts(prevPosts.filter(canRetainPost));
                    showToast(err instanceof Error ? err.message : 'Report update failed', 'warning');
                  });
                return;
              }
              appendAuditLog(
                status === 'Resolved' ? 'REPORT_RESOLVED' : 'REPORT_DISMISSED',
                targetReport?.targetId || id,
                `Report ${id} marked as ${status}`
              );
              showToast(`Report marked as ${status}`, 'info');
            }}
            onModeratePost={handleAdminModeratePost}
            onAddKeyword={(word, severity, category) => {
              const normalized = word.trim().toLowerCase();
              if (!normalized || keywords.some((k) => k.word.toLowerCase() === normalized)) {
                showToast('Keyword already exists', 'info');
                return;
              }
              if (hasBackendAuth()) {
                apiClient
                  .addKeyword({
                    word: normalized,
                    category,
                    severity: severity.toUpperCase() as 'LOW' | 'MEDIUM' | 'HIGH',
                  })
                  .then((res) => {
                    setKeywords((prev) => [mapBackendKeyword(res.keyword), ...prev]);
                    appendAuditLog('KEYWORD_ADDED', res.keyword.id, `Added "${normalized}" (${severity})`);
                    showToast(`Added "${normalized}" to dictionary`);
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : 'Add keyword failed', 'warning'));
                return;
              }
              const entry: ModerationKeyword = {
                id: `kw-${Date.now()}`,
                word: normalized,
                category,
                severity,
                isEnabled: true,
                addedAt: 'Just now',
              };
              setKeywords((prev) => [entry, ...prev]);
              appendAuditLog('KEYWORD_ADDED', entry.id, `Added "${normalized}" (${severity})`);
              showToast(`Added "${normalized}" to dictionary`);
            }}
            onToggleKeyword={(id) => {
              const prevKeywords = keywords;
              const target = keywords.find((k) => k.id === id);
              setKeywords((prev) =>
                prev.map((k) => (k.id === id ? { ...k, isEnabled: !k.isEnabled } : k))
              );
              if (hasBackendAuth() && target) {
                apiClient.toggleKeyword(id, !target.isEnabled).catch((err) => {
                  setKeywords(prevKeywords);
                  showToast(err instanceof Error ? err.message : 'Keyword toggle failed', 'warning');
                });
              }
            }}
            onRemoveKeyword={(id) => {
              const prevKeywords = keywords;
              setKeywords((prev) => prev.filter((k) => k.id !== id));
              if (hasBackendAuth()) {
                apiClient
                  .deleteKeyword(id)
                  .then(() => {
                    appendAuditLog('KEYWORD_REMOVED', id, 'Removed dictionary entry');
                    showToast('Keyword removed', 'info');
                  })
                  .catch((err) => {
                    setKeywords(prevKeywords);
                    showToast(err instanceof Error ? err.message : 'Remove keyword failed', 'warning');
                  });
                return;
              }
              appendAuditLog('KEYWORD_REMOVED', id, 'Removed dictionary entry');
              showToast('Keyword removed', 'info');
            }}
            onImportKeywordsCsv={(csvText) => {
              const existingSet = new Set(keywords.map((k) => k.word.toLowerCase()));
              const parsedWords = Array.from(
                new Set(
                  csvText
                    .split(/[\r\n,]+/)
                    .map((w) => w.trim().toLowerCase())
                    .filter((w) => w.length >= 2 && !existingSet.has(w))
                )
              ).slice(0, 6000);

              if (hasBackendAuth() && parsedWords.length > 0) {
                apiClient
                  .bulkImportKeywords(parsedWords)
                  .then((res) => {
                    apiClient.listDictionary().then((d) => setKeywords(d.keywords.map(mapBackendKeyword))).catch(() => {});
                    showToast(`Imported ${res.added} keywords!`);
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : 'Bulk import failed', 'warning'));
                return;
              }

              const newEntries: ModerationKeyword[] = parsedWords.map((w, i) => ({
                id: `kw-csv-${Date.now()}-${i}`,
                word: w,
                category: 'other',
                severity: 'medium',
                isEnabled: true,
                addedAt: 'CSV Import',
              }));

              setKeywords((prev) => [...newEntries, ...prev]);
              appendAuditLog('DICTIONARY_CSV_IMPORT', 'dictionary', `Imported ${newEntries.length} keywords`);
              showToast(`Imported ${newEntries.length} keywords!`);
            }}
            onChangeStudentRole={(studentId, nextRole) => {
              if (hasBackendAuth()) {
                apiClient
                  .changeStudentRole(studentId, nextRole)
                  .then(() => {
                    setStudentDirectory((prev) =>
                      prev.map((s) => (s.id === studentId ? { ...s, role: nextRole } : s))
                    );
                    showToast(`Role updated to ${nextRole}`);
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : 'Role update failed', 'warning'));
                return;
              }
              setStudentDirectory((prev) =>
                prev.map((s) => (s.id === studentId ? { ...s, role: nextRole } : s))
              );
              appendAuditLog('ROLE_UPDATED', studentId, `Changed role to ${nextRole}`);
              showToast(`Role updated to ${nextRole}`);
            }}
            onToggleSuspendStudent={(studentId) => {
              const target = studentDirectory.find((s) => s.id === studentId);
              const nextSuspend = !(target?.isSuspended);
              if (hasBackendAuth()) {
                apiClient
                  .toggleSuspendStudent(studentId, nextSuspend)
                  .then(() => {
                    setStudentDirectory((prev) =>
                      prev.map((s) => (s.id === studentId ? { ...s, isSuspended: nextSuspend } : s))
                    );
                    showToast('Account suspension status updated', 'warning');
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : 'Suspend failed', 'warning'));
                return;
              }
              setStudentDirectory((prev) =>
                prev.map((s) =>
                  s.id === studentId ? { ...s, isSuspended: !s.isSuspended } : s
                )
              );
              appendAuditLog('SUSPENSION_TOGGLED', studentId, 'Toggled student suspension');
              showToast('Account suspension status updated', 'warning');
            }}
            onResolveAppeal={(appealId, status) => {
              if (hasBackendAuth()) {
                apiClient
                  .resolveAppeal(appealId, status)
                  .then(() => {
                    setAppeals((prev) =>
                      prev.map((a) => (a.id === appealId ? { ...a, status } : a))
                    );
                    showToast(`Appeal ${status.toLowerCase()}`, 'info');
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : 'Resolve appeal failed', 'warning'));
                return;
              }
              setAppeals((prev) =>
                prev.map((a) => (a.id === appealId ? { ...a, status } : a))
              );
              appendAuditLog('APPEAL_RESOLVED', appealId, `Appeal marked ${status}`);
              showToast(`Appeal ${status.toLowerCase()}`, 'info');
            }}
            onBroadcastAnnouncement={(title, content) => {
              const ann: CommunityPost = {
                id: `post-ann-${Date.now()}`,
                category: 'campus_voice',
                isAnonymous: false,
                realAuthorId: user.id,
                isAnnouncement: true,
                author: {
                  id: 'admin-campus',
                  name: 'SRM AP Official',
                  handle: '@dlink.srmap',
                  avatarColor: 'bg-slate-900 text-white',
                  initials: 'DL',
                  department: 'Student Affairs',
                  year: 'Official',
                  verified: true,
                },
                title,
                content,
                tags: ['Official', 'SRMAP'],
                timestamp: 'Just now',
                createdAtMs: Date.now(),
                likes: 1,
                reactions: { like: 1 },
                shares: 0,
                comments: [],
                moderationStatus: 'published',
                reportedBy: [],
              };
              if (hasBackendAuth()) {
                apiClient
                  .createPost({
                    category: 'campus_voice',
                    isAnonymous: false,
                    title,
                    content,
                    tags: ['Official', 'SRMAP'],
                  })
                  .then((res) => {
                    setPosts((prev) => [{ ...ann, id: res.post.id }, ...prev]);
                    appendAuditLog('ANNOUNCEMENT_BROADCAST', res.post.id, `Broadcasted "${title}"`);
                    showToast('Official campus announcement broadcasted!');
                  })
                  .catch((err) =>
                    showToast(
                      err instanceof Error ? err.message : 'Failed to broadcast announcement',
                      'warning'
                    )
                  );
                return;
              }
              setPosts((prev) => [ann, ...prev]);
              appendAuditLog('ANNOUNCEMENT_BROADCAST', ann.id, `Broadcasted "${title}"`);
              showToast('Announcement broadcasted!');
            }}
            onCommunitiesChanged={() => {
              communityDetailPortalCache.invalidate();
              if (hasBackendAuth()) {
                apiClient
                  .listCommunities()
                  .then((res) => reconcileCommunities(res.communities.map(mapBackendCommunity)))
                  .catch(() => {});
              }
            }}
            onExitAdminMode={() => {
              navigate('home', undefined, true);
            }}
          />
        )}
      </Suspense>

      {createOpen && (
        <Suspense fallback={null}>
          <CreatePostModal
            open
            onClose={() => setCreateOpen(false)}
            user={user}
            communities={communities}
            initialCategory={composerPreset.category}
            initialAnonymous={composerPreset.anonymous}
            initialWithPoll={composerPreset.withPoll}
            initialCommunityId={composerPreset.communityId}
            onPublish={handlePublishPost}
          />
        </Suspense>
      )}

      <ReportModal
        post={reportTarget}
        onClose={() => setReportTarget(null)}
        onSubmitReport={handleSubmitReport}
      />

      <ShareSheetModal
        open={Boolean(shareSheetPayload)}
        payload={shareSheetPayload}
        onClose={() => setShareSheetPayload(null)}
      />

      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </AppLayout>
    </>
  );
}

export default App;
