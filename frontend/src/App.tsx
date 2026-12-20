import type { ForYouHighlight } from './types';
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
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
import { currentPostAccess, revokeContentMedia, revokePost } from './services/contentRevocation';
import { currentRoomAccess, revokeRoom, roomAllowsPost } from './services/resourceAccess';
import { denialStatus, scheduleSessionWork, sessionBoundary } from './services/sessionBoundary';
import { purgeLegacyUserStorage, readSavedNoteIds, writeSavedNoteIds, writeSessionCollection } from './services/sessionStoragePolicy';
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
import { checkContentModeration } from './utils/moderationEngine';
import {
  ApiError,
  apiClient,
  isBackendConfigured,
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

function insertNestedReply(
  comments: PostComment[],
  parentCommentId: string,
  reply: PostComment
): PostComment[] {
  return comments.map((c) => {
    if (c.id === parentCommentId) {
      return { ...c, replies: [...(c.replies ?? []), reply] };
    }
    if (c.replies && c.replies.length > 0) {
      return {
        ...c,
        replies: insertNestedReply(c.replies, parentCommentId, reply),
      };
    }
    return c;
  });
}

function replaceCommentIdRecursive(
  comments: PostComment[],
  tempId: string,
  realId: string,
  moderationStatus: ModerationStatus,
  attachments?: import('./types').MediaAttachmentItem[]
): PostComment[] {
  return comments.map((c) => {
    const nextReplies =
      c.replies && c.replies.length > 0
        ? replaceCommentIdRecursive(c.replies, tempId, realId, moderationStatus, attachments)
        : c.replies;
    if (c.id === tempId) {
      return {
        ...c,
        id: realId,
        moderationStatus,
        attachments: attachments && attachments.length > 0 ? attachments : c.attachments,
        replies: nextReplies,
      };
    }
    return nextReplies !== c.replies ? { ...c, replies: nextReplies } : c;
  });
}

function toggleCommentLikeRecursive(
  comments: PostComment[],
  commentId: string,
  override?: { liked: boolean; likes: number }
): PostComment[] {
  return comments.map((c) => {
    if (c.id === commentId) {
      return {
        ...c,
        likedByMe: override ? override.liked : !c.likedByMe,
        likes: override
          ? override.likes
          : c.likedByMe
            ? Math.max(0, c.likes - 1)
            : c.likes + 1,
      };
    }
    if (c.replies && c.replies.length > 0) {
      return {
        ...c,
        replies: toggleCommentLikeRecursive(c.replies, commentId, override),
      };
    }
    return c;
  });
}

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
  return <SessionApp key={view.generation} initialNotice={view.notice}
    resetView={(notice) => setView((prev) => ({ generation: prev.generation + 1, notice }))} />;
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
  const feedScrollYRef = useRef<number>(0);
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
    scrollY: number;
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
  const [notes, setNotes] = useState<StudyNote[]>([]);
  const [openMic, setOpenMic] = useState<OpenMicEntry[]>([]);
  useEffect(() => {
    if (!invalidated.current) writeSessionCollection('dlink_v1_open_mic', openMic);
  }, [openMic]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [reports, setReports] = useState<ModerationReport[]>([]);
  const [blockedAuthors, setBlockedAuthors] = useState<PublicAuthor[]>([]);
  const [recentSearches, setRecentSearches] = useState<string[]>(['Canteen', 'DBMS', 'SRM AP']);

  // Ephemeral UI states
  const [adminMode, setAdminMode] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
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
  const optimisticSeqRef = useRef(0);
  const chatHistoryInFlightRef = useRef<Map<string, Promise<void>>>(new Map());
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
  const reactingPostIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      realtimeClient.disconnect();
    };
  }, []);
  const [postsPage, setPostsPage] = useState(1);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('for_you');
  const feedFilterRef = useRef<FeedFilter>('for_you');
  feedFilterRef.current = feedFilter;
  const [pendingFeedPosts, setPendingFeedPosts] = useState<CommunityPost[]>([]);
  const [feedLoading, setFeedLoading] = useState(false);
  const feedRequestSeqRef = useRef(0);
  const [homeHighlights, setHomeHighlights] = useState<ForYouHighlight[]>([]);
  const feedCacheRef = useRef<
    Partial<Record<FeedFilter, { posts: CommunityPost[]; page: number; hasMore: boolean; tag: string | null }>>
  >({});
  const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [loadingMorePosts, setLoadingMorePosts] = useState(false);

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
            setCommunities(mappedComms);
            const joined = mappedComms.filter((c) => c.isJoined);
            joined.forEach((c) => realtimeClient.joinCommunity(c.id));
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
          try {
            const res = await apiClient.listDoubts();
            if (epoch !== sessionEpoch.current) return;
            setDoubts(res.doubts.map(mapBackendDoubt));
            state.study = 'loaded';
          } catch {
            if (epoch === sessionEpoch.current) state.study = 'idle';
          }
        }
        await notesRequest;
      }

      if (section === 'fun-zone') {
        if (state.funZone === 'idle') {
          state.funZone = 'loading';
          try {
            const creativeRes = await apiClient.listCreativeEntries();
            if (epoch !== sessionEpoch.current) return;
            setOpenMic(creativeRes.entries.map(mapBackendOpenMic));
            state.funZone = 'loaded';
          } catch {
            if (epoch === sessionEpoch.current) state.funZone = 'idle';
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
  const collectionsRef = useRef({ posts, communityMessages, communities });
  collectionsRef.current = { posts, communityMessages, communities };

  const invalidatePost = useCallback((id: string, detail?: CommunityPost) => {
    revokePost(id);
    if (detail) revokeContentMedia(detail);
    collectionsRef.current.posts.filter((post) => post.id === id).forEach(revokeContentMedia);
    for (const entry of Object.values(feedCacheRef.current)) {
      if (!entry) continue;
      entry.posts.filter((post) => post.id === id).forEach(revokeContentMedia);
      entry.posts = entry.posts.filter((post) => post.id !== id);
    }
    setPosts((prev) => prev.filter((post) => post.id !== id));
    setPendingFeedPosts((prev) => prev.filter((post) => post.id !== id));
  }, []);

  const invalidateCommunity = useCallback((id: string, keepCampusPosts = false) => {
    revokeRoom(id, keepCampusPosts);
    realtimeClient.leaveCommunity(id);
    chatHistoryInFlightRef.current.delete(id);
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
      for (const entry of Object.values(feedCacheRef.current)) {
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
  }, [invalidatePost]);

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

  const mergeCommunityHistory = useCallback(
    (prev: CommunityMessage[], communityId: string, mapped: CommunityMessage[]): CommunityMessage[] => {
      const others = prev.filter((m) => m.communityId !== communityId);
      const serverIds = new Set(mapped.map((m) => m.id));
      const pending = prev.filter(
        (m) => m.communityId === communityId && m.id.startsWith('msg-tmp-') && !serverIds.has(m.id)
      );
      const newerRealtime = prev.filter(
        (m) =>
          m.communityId === communityId &&
          !m.id.startsWith('msg-tmp-') &&
          !serverIds.has(m.id) &&
          seenRealtimeIdsRef.current.has(m.id)
      );
      return [...others, ...mapped, ...newerRealtime, ...pending];
    },
    []
  );

  const loadCommunityMessages = useCallback(
    (communityId: string): Promise<void> => {
      if (!isBackendConfigured() || !authStorage.getToken()) return Promise.resolve();
      if (!roomAccess.current.allows(communityId)) return Promise.reject(new ApiError('Community access unavailable.', 403));
      const canCommit = roomAccess.current.capture(communityId);
      const existing = chatHistoryInFlightRef.current.get(communityId);
      if (existing) return existing;

      const epoch = sessionEpoch.current;
      const promise = apiClient
        .listCommunityMessages(communityId)
        .then((res) => {
          if (epoch !== sessionEpoch.current || !isMountedRef.current || !canCommit()) return;
          const mapped = res.messages.map(mapBackendMessage);
          setCommunityMessages((prev) => mergeCommunityHistory(prev, communityId, mapped));
        })
        .catch((error: unknown) => {
          if (canCommit() && error instanceof ApiError && denialStatus(error.status)) {
            invalidateCommunity(communityId);
          }
          throw error;
        })
        .finally(() => {
          if (chatHistoryInFlightRef.current.get(communityId) === promise) {
            chatHistoryInFlightRef.current.delete(communityId);
          }
        });
      chatHistoryInFlightRef.current.set(communityId, promise);
      return promise;
    },
    [invalidateCommunity, mergeCommunityHistory]
  );

  const handleMarkChatRead = useCallback((communityId: string) => {
    setUnreadByCommunity((prev) => {
      if (!prev[communityId]) return prev;
      const next = { ...prev };
      delete next[communityId];
      return next;
    });
  }, []);

  const hydrateFromBackend = useCallback(
    async (
      activeRole: UserRole,
      currentUid?: string,
      preloadedPostsPromise?: ReturnType<typeof apiClient.listPosts>
    ) => {
      if (!isBackendConfigured() || !authStorage.getToken()) return;
      const epoch = sessionEpoch.current;
      setSavedNotesStatus('loading');
      feedCacheRef.current = {};
      feedRequestSeqRef.current += 1;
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
        const postsPromise =
          preloadedPostsPromise ?? apiClient.listPosts({ page: 1, limit: 20, filter: 'for_you' });

        // Fetch notifications in parallel without blocking Home feed readiness.
        void apiClient
          .getNotifications()
          .then((notifRes) => {
            if (epoch !== sessionEpoch.current) return;
            setNotifications(notifRes.notifications.map(mapBackendNotification));
          })
          .catch(() => undefined);

        if (activeSectionRef.current === 'saved') void ensureSectionData('saved', activeRole);
        const postsVal = await postsPromise;
        if (epoch !== sessionEpoch.current) return;

        setHomeHighlights(postsVal.highlights ?? []);
        setPosts(postsVal.posts.map((p) => mapBackendPost(p, currentUid)).filter(canRetainPost));
        setPendingFeedPosts([]);
        setPostsPage(1);
        setHasMorePosts(postsVal.posts.length === 20);
        setBackendLoading(false);

        // Non-blocking background room subscription so realtime unread chat badges stay live on Home.
        void ensureSectionData('communities', activeRole);
        if (activeSectionRef.current !== 'home' && activeSectionRef.current !== 'communities') {
          void ensureSectionData(activeSectionRef.current, activeRole);
        }
      } catch (err) {
        if (epoch !== sessionEpoch.current) return;
        setBackendError(err instanceof Error ? err.message : 'Unable to load campus feed.');
        setBackendLoading(false);
      }
    },
    [ensureSectionData]
  );

  const hasSocketConnectedRef = useRef(false);

  useEffect(() => {
    const unsubs = [
      realtimeClient.subscribe<{ post: any }>('post:created', (ev) => {
        if (!isMountedRef.current || !ev?.post?.id) return;
        const mapped = mapBackendPost(ev.post, currentUserIdRef.current);
        if (!canRetainPost(mapped)) return;
        setPosts((prev) => {
          if (prev.some((p) => p.id === mapped.id)) return prev;
          return [mapped, ...prev];
        });
      }),
      realtimeClient.subscribe<{ id: string }>('post:deleted', (ev) => {
        if (!isMountedRef.current || !ev?.id) return;
        invalidatePost(ev.id);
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
        setPosts((prev) =>
          prev.map((p) =>
            p.id === ev.id
              ? {
                  ...p,
                  ...(ev.title !== undefined ? { title: ev.title ?? undefined } : {}),
                  ...(ev.content !== undefined ? { content: ev.content } : {}),
                  ...(ev.isSharedToCampus !== undefined ? { isSharedToCampus: ev.isSharedToCampus } : {}),
                }
              : p
          )
        );
      }),
      realtimeClient.subscribe<{ postId: string; commentId: string }>('comment:deleted', (ev) => {
        if (!isMountedRef.current || !ev?.postId || !ev?.commentId) return;
        const removeComment = (list: PostComment[]): PostComment[] =>
          list
            .filter((c) => c.id !== ev.commentId)
            .map((c) => (c.replies?.length ? { ...c, replies: removeComment(c.replies) } : c));
        setPosts((prev) =>
          prev.map((p) =>
            p.id === ev.postId ? { ...p, comments: removeComment(p.comments || []) } : p
          )
        );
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
          const hasCommentId = (list: PostComment[], targetId: string): boolean =>
            list.some(
              (c) => c.id === targetId || (c.replies?.length ? hasCommentId(c.replies, targetId) : false)
            );
          const reconcileOptimistic = (
            list: PostComment[],
            parentId?: string | null
          ): { updated: PostComment[]; reconciled: boolean } => {
            if (!parentId) {
              let matched = false;
              const next = list.map((c) => {
                if (
                  !matched &&
                  c.id.startsWith('c-') &&
                  c.content === mappedComment.content &&
                  Boolean(c.isAnonymous) === Boolean(mappedComment.isAnonymous)
                ) {
                  matched = true;
                  return {
                    ...c,
                    id: mappedComment.id,
                    author: mappedComment.author ?? c.author,
                    likes: mappedComment.likes,
                    attachments:
                      mappedComment.attachments && mappedComment.attachments.length > 0
                        ? mappedComment.attachments
                        : c.attachments,
                    isOwnComment: c.isOwnComment ?? true,
                  };
                }
                return c;
              });
              return { updated: next, reconciled: matched };
            }
            let matched = false;
            const next = list.map((c) => {
              if (c.id === parentId) {
                const replies = c.replies || [];
                const inner = replies.map((r) => {
                  if (
                    !matched &&
                    r.id.startsWith('r-') &&
                    r.content === mappedComment.content &&
                    Boolean(r.isAnonymous) === Boolean(mappedComment.isAnonymous)
                  ) {
                    matched = true;
                    return {
                      ...r,
                      id: mappedComment.id,
                      author: mappedComment.author ?? r.author,
                      likes: mappedComment.likes,
                      attachments:
                        mappedComment.attachments && mappedComment.attachments.length > 0
                          ? mappedComment.attachments
                          : r.attachments,
                      isOwnComment: r.isOwnComment ?? true,
                    };
                  }
                  return r;
                });
                return matched ? { ...c, replies: inner } : c;
              }
              if (c.replies?.length) {
                const sub = reconcileOptimistic(c.replies, parentId);
                if (sub.reconciled) {
                  matched = true;
                  return { ...c, replies: sub.updated };
                }
              }
              return c;
            });
            return { updated: next, reconciled: matched };
          };
          const insertComment = (list: PostComment[]): PostComment[] => {
            if (!ev.parentId) {
              if (list.some((c) => c.id === mappedComment.id)) return list;
              return [...list, mappedComment];
            }
            return list.map((c) => {
              if (c.id === ev.parentId) {
                const replies = c.replies || [];
                if (replies.some((r) => r.id === mappedComment.id)) return c;
                return { ...c, replies: [...replies, mappedComment] };
              }
              if (c.replies?.length) {
                return { ...c, replies: insertComment(c.replies) };
              }
              return c;
            });
          };
          setPosts((prev) =>
            prev.map((p) => {
              if (p.id !== ev.postId) return p;
              const current = p.comments || [];
              if (hasCommentId(current, mappedComment.id)) return p;
              const rec = reconcileOptimistic(current, ev.parentId);
              if (rec.reconciled) {
                return { ...p, comments: rec.updated };
              }
              return { ...p, comments: insertComment(current) };
            })
          );
        }
      ),
      realtimeClient.subscribe<{
        postId: string;
        reactions: Partial<Record<ReactionType, number>>;
        likes: number;
      }>('reaction:updated', (ev) => {
        if (!isMountedRef.current || !ev?.postId) return;
        setPosts((prev) =>
          prev.map((p) =>
            p.id === ev.postId
              ? { ...p, reactions: ev.reactions || {}, likes: Number(ev.likes ?? 0) }
              : p
          )
        );
      }),
      realtimeClient.subscribe<{ report: any }>('moderation:report_updated', (ev) => {
        if (!isMountedRef.current || !ev?.report?.id) return;
        setReports((prev) =>
          prev.map((r) => (r.id === ev.report.id ? { ...r, ...mapBackendReport(ev.report) } : r))
        );
      }),
      realtimeClient.subscribe<{ postId: string; commentId: string; likes: number }>(
        'comment:liked',
        (ev) => {
          if (!isMountedRef.current || !ev?.postId || !ev?.commentId) return;
          const patchLikes = (list: PostComment[]): PostComment[] =>
            list.map((c) => ({
              ...c,
              likes: c.id === ev.commentId ? Number(ev.likes ?? c.likes) : c.likes,
              replies: c.replies?.length ? patchLikes(c.replies) : [],
            }));
          setPosts((prev) =>
            prev.map((p) =>
              p.id === ev.postId ? { ...p, comments: patchLikes(p.comments || []) } : p
            )
          );
        }
      ),
      realtimeClient.subscribe<{ notification: any }>('notification:created', (ev) => {
        if (!isMountedRef.current || !ev?.notification?.id) return;
        const mapped = mapBackendNotification(ev.notification);
        setNotifications((prev) =>
          prev.some((n) => n.id === mapped.id) ? prev : [mapped, ...prev]
        );
      }),
      realtimeClient.subscribe('study:doubt_created', () => {
        if (!isMountedRef.current || !hasBackendAuth()) return;
        void apiClient
          .listDoubts()
          .then((res) => setDoubts(res.doubts.map(mapBackendDoubt)))
          .catch(() => {});
      }),
      realtimeClient.subscribe('study:doubt_updated', () => {
        if (!isMountedRef.current || !hasBackendAuth()) return;
        void apiClient
          .listDoubts()
          .then((res) => setDoubts(res.doubts.map(mapBackendDoubt)))
          .catch(() => {});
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
      realtimeClient.subscribe<{ community: any }>('community:updated', (ev) => {
        if (!isMountedRef.current || !ev?.community?.id) return;
        const raw = ev.community;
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
          setCommunityMessages((prev) =>
            prev.map((m) =>
              m.id === ev.messageId ? { ...m, moderationStatus: 'removed' } : m
            )
          );
        }
      ),
      realtimeClient.subscribe('study:note_created', () => {
        if (!isMountedRef.current || !hasBackendAuth()) return;
        void apiClient
          .listNotes()
          .then((res) => setNotes((prev) => mergeSavedNoteFlags(prev, res.notes.map(mapBackendNote))))
          .catch(() => {});
      }),
    ];
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [user.id]);

  const connectRealtime = (token: string) => {
    const epoch = sessionEpoch.current;
    const ownsSocket = () => epoch === sessionEpoch.current && !invalidated.current;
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
      });
    };
    hasSocketConnectedRef.current = false;
    realtimeClient.connect(token, {
      onMessage: (payload) => {
        if (!isMountedRef.current || !ownsSocket() || !roomAccess.current.allows(payload.communityId)) return;
        if (seenRealtimeIdsRef.current.has(payload.id)) return;
        if (seenRealtimeIdsRef.current.size >= 1000) {
          const oldest = seenRealtimeIdsRef.current.values().next().value;
          if (oldest !== undefined) seenRealtimeIdsRef.current.delete(oldest);
        }
        seenRealtimeIdsRef.current.add(payload.id);
        setCommunityMessages((prev) => {
          if (prev.some((m) => m.id === payload.id)) return prev;
          const tempIdx = prev.findIndex(
            (m) =>
              m.id.startsWith('msg-tmp-') &&
              m.communityId === payload.communityId &&
              m.text === (payload.text ?? '') &&
              Boolean(m.isAnonymous) === Boolean(payload.isAnonymous)
          );
          const mapped = {
            ...mapBackendMessage(payload),
            isOwnMessage: payload.author?.id === currentUserIdRef.current,
          };
          if (tempIdx !== -1) {
            return prev.map((m, idx) =>
              idx === tempIdx ? { ...mapped, isOwnMessage: m.isOwnMessage || mapped.isOwnMessage } : m
            );
          }
          const next = [...prev, mapped];
          if (next.length <= 300) return next;
          const pendingOptimistic = next.filter((m) => m.id.startsWith('msg-tmp-'));
          const settled = next.filter((m) => !m.id.startsWith('msg-tmp-'));
          const keepCount = Math.max(0, 300 - pendingOptimistic.length);
          return [...settled.slice(-keepCount), ...pendingOptimistic];
        });
        if (
          activeChatIdRef.current !== payload.communityId &&
          payload.author?.id !== currentUserIdRef.current
        ) {
          setUnreadByCommunity((prev) => ({
            ...prev,
            [payload.communityId]: (prev[payload.communityId] ?? 0) + 1,
          }));
        }
      },
      onConnectChange: (connected) => {
        if (!isMountedRef.current) return;
        if (connected) {
          setRealtimeError(null);
          if (hasSocketConnectedRef.current && hasBackendAuth()) {
            const reconnectEpoch = sessionEpoch.current;
            const jitterMs = 200 + Math.floor(Math.random() * 1400);
            scheduleSessionWork(() => {
              if (!isMountedRef.current || reconnectEpoch !== sessionEpoch.current || !hasBackendAuth()) {
                return;
              }
              // Silent state reconciliation after a WebSocket reconnect (jittered to avoid reconnect storms)
              void apiClient
                .getNotifications()
                .then((res) => {
                  if (isMountedRef.current && reconnectEpoch === sessionEpoch.current) {
                    setNotifications(res.notifications.map(mapBackendNotification));
                  }
                })
                .catch(() => undefined);
              void apiClient
                .listCommunities()
                .then((res) => {
                  if (isMountedRef.current && reconnectEpoch === sessionEpoch.current) {
                    reconcileCommunities(res.communities.map(mapBackendCommunity));
                  }
                })
                .catch(() => undefined);
              const activeCid = activeChatIdRef.current;
              if (activeCid) {
                void loadCommunityMessages(activeCid).catch(() => undefined);
              }
              // Reconcile existing feed items (reactions/comments/edits) without reshuffling For You
              const activeFeed = feedFilterRef.current;
              void apiClient
                .listPosts({ page: 1, limit: 20, filter: activeFeed })
                .then((res) => {
                  if (!isMountedRef.current || reconnectEpoch !== sessionEpoch.current) return;
                  if (activeFeed === 'for_you') setHomeHighlights(res.highlights ?? []);
                  const serverPosts = res.posts.map((p) =>
                    mapBackendPost(p, currentUserIdRef.current)
                  ).filter(canRetainPost);
                  const byId = new Map(serverPosts.map((p) => [p.id, p]));
                  const unseen: CommunityPost[] = [];
                  setPosts((prev) => {
                    const prevIds = new Set(prev.map((p) => p.id));
                    serverPosts.forEach((sp) => {
                      if (!prevIds.has(sp.id)) unseen.push(sp);
                    });
                    const updated = prev.map((existing) => {
                      const fresh = byId.get(existing.id);
                      if (!fresh) return existing;
                      return {
                        ...existing,
                        title: fresh.title,
                        content: fresh.content,
                        likes: fresh.likes,
                        reactions: fresh.reactions,
                        myReaction: fresh.myReaction,
                        likedByMe: fresh.likedByMe,
                        comments: fresh.comments,
                      };
                    });
                    if (activeFeed !== 'for_you' && unseen.length > 0) {
                      return [...unseen, ...updated];
                    }
                    return updated;
                  });
                  if (activeFeed === 'for_you' && unseen.length > 0) {
                    setPendingFeedPosts((prev) => {
                      const existingIds = new Set(prev.map((p) => p.id));
                      const fresh = unseen.filter((p) => !existingIds.has(p.id));
                      return fresh.length > 0 ? [...fresh, ...prev] : prev;
                    });
                  }
                })
                .catch(() => undefined);
            }, jitterMs);
          }
          hasSocketConnectedRef.current = true;
        }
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
    sessionBoundary.invalidate();
    if (!keepCredentials) authStorage.clearSession();
    realtimeClient.disconnect();
    try {
      purgeLegacyUserStorage(window.localStorage);
      window.sessionStorage.removeItem('dlink_demo_active');
      window.sessionStorage.removeItem('dlink_communities_segment');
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
    if (!hasBackendAuth() || loadingMorePosts || !hasMorePosts) return;
    const epoch = sessionEpoch.current;
    const sequence = feedRequestSeqRef.current;
    const ownsResult = () => epoch === sessionEpoch.current && sequence === feedRequestSeqRef.current;
    const nextPage = postsPage + 1;
    setLoadingMorePosts(true);
    const done = loadingProgress.start();
    try {
      const res = await apiClient.listPosts({
        page: nextPage,
        limit: 20,
        filter: feedFilter,
        tag: activeTagFilter ?? undefined,
      });
      if (!ownsResult()) return;
      const mapped = res.posts.map((p) => mapBackendPost(p, user.id)).filter(canRetainPost);
      setPosts((prev) => {
        const existing = new Set(prev.map((p) => p.id));
        const additions = mapped.filter((p) => !existing.has(p.id));
        return [...prev, ...additions];
      });
      setPostsPage(nextPage);
      setHasMorePosts(res.posts.length === 20);
    } catch (err) {
      if (ownsResult()) showToast(err instanceof Error ? err.message : 'Failed to load more posts', 'warning');
    } finally {
      done();
      if (epoch === sessionEpoch.current) setLoadingMorePosts(false);
    }
  }, [activeTagFilter, feedFilter, hasMorePosts, loadingMorePosts, postsPage, user.id]);

  const handleFeedFilterChange = useCallback(
    async (nextFilter: FeedFilter) => {
      const prevFilter = feedFilterRef.current;
      if (prevFilter !== nextFilter && !feedLoading) {
        feedCacheRef.current[prevFilter] = {
          posts,
          page: postsPage,
          hasMore: hasMorePosts,
          tag: activeTagFilter,
        };
      }
      setFeedFilter(nextFilter);
      setPendingFeedPosts([]);
      if (!hasBackendAuth()) return;

      const reqSeq = ++feedRequestSeqRef.current;
      const cached = feedCacheRef.current[nextFilter];
      const hasValidCache = Boolean(cached && cached.tag === activeTagFilter);
      if (hasValidCache && cached) {
        setPosts(cached.posts);
        setPostsPage(cached.page);
        setHasMorePosts(cached.hasMore);
        setFeedLoading(false);
      } else {
        setPosts([]);
        setFeedLoading(true);
      }

      const done = loadingProgress.start();
      try {
        const res = await apiClient.listPosts({
          page: 1,
          limit: 20,
          filter: nextFilter,
          tag: activeTagFilter ?? undefined,
        });
        if (reqSeq !== feedRequestSeqRef.current) return;
        if (nextFilter === 'for_you') setHomeHighlights(res.highlights ?? []);
        const mapped = res.posts.map((p) => mapBackendPost(p, user.id)).filter(canRetainPost);
        const nextHasMore = res.posts.length === 20;
        setPosts(mapped);
        setPostsPage(1);
        setHasMorePosts(nextHasMore);
        feedCacheRef.current[nextFilter] = {
          posts: mapped,
          page: 1,
          hasMore: nextHasMore,
          tag: activeTagFilter,
        };
      } catch (err) {
        if (reqSeq !== feedRequestSeqRef.current) return;
        showToast(err instanceof Error ? err.message : 'Failed to refresh feed', 'warning');
      } finally {
        if (reqSeq === feedRequestSeqRef.current) {
          setFeedLoading(false);
        }
        done();
      }
    },
    [activeTagFilter, feedLoading, hasMorePosts, posts, postsPage, user.id]
  );

  const handleFlushPendingPosts = useCallback(() => {
    setPendingFeedPosts((pending) => {
      if (pending.length === 0) return pending;
      setPosts((prev) => {
        const existing = new Set(prev.map((p) => p.id));
        const fresh = pending.filter((p) => !existing.has(p.id));
        return fresh.length > 0 ? [...fresh, ...prev] : prev;
      });
      return [];
    });
  }, []);

  const handleTagFilterChange = useCallback(
    async (nextTag: string | null) => {
      const normalized = nextTag ? nextTag.replace(/^#/, '').trim() : null;
      setActiveTagFilter(normalized);
      feedCacheRef.current = {};
      if (!hasBackendAuth()) return;
      const reqSeq = ++feedRequestSeqRef.current;
      setFeedLoading(true);
      const done = loadingProgress.start();
      try {
        const res = await apiClient.listPosts({
          page: 1,
          limit: 20,
          filter: feedFilter,
          tag: normalized ?? undefined,
        });
        if (reqSeq !== feedRequestSeqRef.current) return;
        if (feedFilter === 'for_you') setHomeHighlights(res.highlights ?? []);
        const mapped = res.posts.map((p) => mapBackendPost(p, user.id)).filter(canRetainPost);
        const nextHasMore = res.posts.length === 20;
        setPosts(mapped);
        setPostsPage(1);
        setHasMorePosts(nextHasMore);
      } catch (err) {
        if (reqSeq !== feedRequestSeqRef.current) return;
        showToast(err instanceof Error ? err.message : 'Failed to filter by hashtag', 'warning');
      } finally {
        if (reqSeq === feedRequestSeqRef.current) {
          setFeedLoading(false);
        }
        done();
      }
    },
    [feedFilter, user.id]
  );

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
      const canSpeculateHomePosts =
        attempt === 0 &&
        parseSectionFromLocation() === 'home';
      const speculativePostsPromise = canSpeculateHomePosts
        ? apiClient.listPosts({ page: 1, limit: 20, filter: 'for_you' })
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
      setActiveSection(targetSection);
      void ensureSectionData(targetSection);
      setSubTabHint(targetSection === 'access-denied' ? undefined : subTab);
      if (targetSection !== prevSection && targetSection !== 'search') {
        setSearchQuery('');
      }
      if (targetSection !== 'profile') {
        setViewingStudent(null);
      }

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
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [activePostId]
  );

  const openPostDetail = useCallback(
    (postId: string) => {
      if (invalidated.current) return;
      if (activeSectionRef.current !== 'post-detail') {
        feedScrollYRef.current = window.scrollY;
        previousFeedSectionRef.current = activeSectionRef.current;
      }
      activeSectionRef.current = 'post-detail';
      setActivePostId(postId);
      setActiveSection('post-detail');
      const targetPath = `/posts/${encodeURIComponent(postId)}`;
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ fromSection: previousFeedSectionRef.current }, '', targetPath);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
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
    const savedY = feedScrollYRef.current;
    activeSectionRef.current = targetSection;
    setActiveSection(targetSection);
    const targetPath = getPathForSection(targetSection);
    if (window.location.pathname !== targetPath) {
      window.history.replaceState(null, '', targetPath);
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (invalidated.current) return;
        window.scrollTo({ top: savedY, behavior: 'auto' });
      });
    });
  }, []);

  const openStudentProfile = useCallback(
    (student: PublicAuthor) => {
      if (invalidated.current) return;
      if (activeSectionRef.current !== 'profile') {
        profileOriginRef.current = {
          section: activeSectionRef.current,
          scrollY: window.scrollY,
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
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [activePostId, searchQuery]
  );

  const handleBackFromStudentProfile = useCallback(() => {
    const origin = profileOriginRef.current;
    profileOriginRef.current = null;
    setViewingStudent(null);

    const targetSection: NavSection =
      origin?.section && origin.section !== 'profile' ? origin.section : 'home';
    const savedY = origin?.scrollY ?? 0;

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
      window.history.pushState(null, '', targetPath);
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (invalidated.current) return;
        window.scrollTo({ top: savedY, behavior: 'auto' });
      });
    });
  }, []);

  useEffect(() => {
    activeSectionRef.current = activeSection;
  }, [activeSection]);

  useEffect(() => {
    const syncFromUrl = () => {
      const wasPostDetail = activeSectionRef.current === 'post-detail';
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
          const savedY = origin?.scrollY ?? 0;
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              if (invalidated.current) return;
              window.scrollTo({ top: savedY, behavior: 'auto' });
            });
          });
        } else if (wasPostDetail && requested !== 'post-detail') {
          const savedY = feedScrollYRef.current;
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              if (invalidated.current) return;
              window.scrollTo({ top: savedY, behavior: 'auto' });
            });
          });
        }
      } else {
        activeSectionRef.current = 'access-denied';
        setActiveSection('access-denied');
      }
    };
    window.addEventListener('popstate', syncFromUrl);
    window.addEventListener('hashchange', syncFromUrl);
    return () => {
      window.removeEventListener('popstate', syncFromUrl);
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

  const blockedIds = new Set(blockedAuthors.map((b) => b.id));
  const visiblePosts = posts.filter(
    (p) => canRetainPost(p) &&
      (p.isAnonymous || !p.author || !blockedIds.has(p.author.id))
  );

  const enabledKeywordWords = keywords.filter((k) => k.isEnabled).map((k) => k.word);

  // Post interactions
  const handleToggleLike = (postId: string) => {
    handleReactPost(postId, 'like');
  };

  const handleReactPost = (postId: string, reaction: ReactionType) => {
    if (hasBackendAuth() && reactingPostIdsRef.current.has(postId)) return;
    const prevPosts = posts;
    setPosts((prev) =>
      prev.map((p) => {
        if (p.id !== postId) return p;
        const prevReaction = p.myReaction;
        const nextReactions = { ...(p.reactions ?? {}) };

        if (prevReaction === reaction) {
          nextReactions[reaction] = Math.max(0, (nextReactions[reaction] ?? 1) - 1);
          return {
            ...p,
            myReaction: null,
            likedByMe: false,
            likes: Math.max(0, p.likes - 1),
            reactions: nextReactions,
          };
        }

        if (prevReaction) {
          nextReactions[prevReaction] = Math.max(0, (nextReactions[prevReaction] ?? 1) - 1);
        }
        nextReactions[reaction] = (nextReactions[reaction] ?? 0) + 1;

        return {
          ...p,
          myReaction: reaction,
          likedByMe: true,
          likes: prevReaction ? p.likes : p.likes + 1,
          reactions: nextReactions,
        };
      })
    );
    if (hasBackendAuth()) {
      reactingPostIdsRef.current.add(postId);
      apiClient
        .reactPost(postId, reaction)
        .catch((err) => {
          if (invalidated.current) return;
          setPosts(prevPosts.filter(canRetainPost));
          showToast(err instanceof Error ? err.message : 'Reaction failed', 'warning');
        })
        .finally(() => {
          reactingPostIdsRef.current.delete(postId);
        });
    }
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
          showToast(
            res.heldForReview ? 'Updated post held for moderation review.' : 'Post updated!',
            res.heldForReview ? 'warning' : 'success'
          );
        })
        .catch((err) => showToast(err instanceof Error ? err.message : 'Failed to edit post', 'warning'));
      return;
    }
    const modCheck = checkContentModeration(`${nextTitle ?? ''} ${nextContent}`, enabledKeywordWords);
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
              ...p,
              title: nextTitle,
              content: nextContent,
              moderationStatus: modCheck.flagged ? 'pending_review' : 'published',
            }
          : p
      )
    );
    showToast(
      modCheck.flagged ? 'Updated post held for moderation review.' : 'Post updated!',
      modCheck.flagged ? 'warning' : 'success'
    );
  };

  const handleDeletePost = (postId: string) => {
    if (hasBackendAuth()) {
      apiClient
        .deletePost(postId)
        .then(() => {
          setPosts((prev) => prev.filter((p) => p.id !== postId));
          showToast('Deleted', 'info');
        })
        .catch((err) => {
          showToast(err instanceof Error ? err.message : 'Failed to delete post', 'warning');
        });
      return;
    }
    setPosts((prev) => prev.filter((p) => p.id !== postId));
    showToast('Deleted', 'info');
  };

  const handleToggleArchivePost = (postId: string) => {
    const target = posts.find((p) => p.id === postId);
    if (!target) return;
    const prevArchived = Boolean(target.isArchived);
    const nextArchived = !prevArchived;
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, isArchived: nextArchived } : p))
    );
    if (hasBackendAuth()) {
      apiClient
        .toggleArchivePost(postId)
        .then((res) => {
          setPosts((prev) =>
            prev.map((p) => (p.id === postId ? { ...p, isArchived: res.isArchived } : p))
          );
          showToast(
            res.isArchived
              ? 'Post archived — hidden from public feeds'
              : 'Post restored to feed',
            'info'
          );
        })
        .catch((err) => {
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
    setPendingFeedPosts(patchPostsList);
    Object.values(feedCacheRef.current).forEach((entry) => {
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
    if (hasBackendAuth()) {
      apiClient
        .toggleBookmark(postId)
        .then((res) => {
          setPosts((prev) =>
            prev.map((p) => (p.id === postId ? { ...p, bookmarked: res.bookmarked } : p))
          );
          showToast(res.bookmarked ? 'Saved' : 'Removed', 'info');
        })
        .catch((err) => {
          showToast(err instanceof Error ? err.message : 'Bookmark update failed', 'warning');
        });
      return;
    }
    setPosts((prev) =>
      prev.map((p) => {
        if (p.id !== postId) return p;
        const nextSaved = !p.bookmarked;
        showToast(nextSaved ? 'Saved' : 'Removed', 'info');
        return { ...p, bookmarked: nextSaved };
      })
    );
  };

  const handleSharePost = async (postId: string) => {
    const target = posts.find((p) => p.id === postId);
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

  const handleAddComment = async (
    postId: string,
    content: string,
    isAnonymous: boolean,
    mediaIds?: string[],
    attachments?: import('./types').MediaAttachmentItem[]
  ): Promise<boolean> => {
    if (user.isSuspended) {
      showToast('Account suspended from commenting.', 'warning');
      return false;
    }
    const modCheck = checkContentModeration(content, enabledKeywordWords);
    const status: ModerationStatus = modCheck.flagged ? 'pending_review' : 'published';

    const prevPosts = posts;
    const tempId = `c-${Date.now()}`;
    const newComment: PostComment = {
      id: tempId,
      isAnonymous,
      isOwnComment: true,
      realAuthorId: user.id,
      ...(isAnonymous
        ? {}
        : {
            author: {
              id: user.id,
              name: user.displayName,
              handle: user.handle,
              avatarColor: user.avatarColor,
              avatarId: user.avatarId ?? null,
              initials: user.initials,
              department: user.department,
              year: user.year,
              verified: true,
            },
          }),
      content,
      timestamp: 'Just now',
      likes: 0,
      moderationStatus: status,
      reportedBy: [],
      attachments: attachments && attachments.length > 0 ? attachments : undefined,
      replies: [],
    };

    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId ? { ...p, comments: [...p.comments, newComment] } : p
      )
    );
    if (hasBackendAuth()) {
      try {
        const res = await apiClient.addComment(postId, {
          content,
          isAnonymous,
          mediaIds: mediaIds && mediaIds.length > 0 ? mediaIds : undefined,
        });
        const serverAttachments = Array.isArray(res.comment?.attachments)
          ? res.comment.attachments
          : undefined;
        setPosts((prev) =>
          prev.map((p) => {
            if (p.id !== postId) return p;
            const alreadySynced = p.comments.some((c) => c.id === res.comment.id);
            const nextComments = alreadySynced
              ? p.comments.filter((c) => c.id !== tempId)
              : p.comments.map((c) =>
                  c.id === tempId
                    ? {
                        ...c,
                        id: res.comment.id,
                        isOwnComment: true,
                        attachments: serverAttachments ?? c.attachments,
                        moderationStatus: (res.heldForReview
                          ? 'pending_review'
                          : 'published') as ModerationStatus,
                      }
                    : c
                );
            return { ...p, comments: nextComments };
          })
        );
        showToast(
          res.heldForReview
            ? 'Comment held for moderation review.'
            : isAnonymous
              ? 'Anonymous comment added'
              : 'Comment posted',
          res.heldForReview ? 'warning' : 'success'
        );
        return true;
      } catch (err) {
        if (invalidated.current) return false;
        setPosts(prevPosts.filter(canRetainPost));
        showToast(err instanceof Error ? err.message : 'Comment failed', 'warning');
        return false;
      }
    }
    showToast(
      modCheck.flagged
        ? 'Comment held for moderation review.'
        : isAnonymous
          ? 'Anonymous comment added'
          : 'Comment posted',
      modCheck.flagged ? 'warning' : 'success'
    );
    return true;
  };

  const handleAddReply = async (
    postId: string,
    parentCommentId: string,
    content: string,
    isAnonymous: boolean,
    replyToAuthor?: string,
    mediaIds?: string[],
    attachments?: import('./types').MediaAttachmentItem[]
  ): Promise<boolean> => {
    if (user.isSuspended) {
      showToast('Account suspended from replying.', 'warning');
      return false;
    }
    const modCheck = checkContentModeration(content, enabledKeywordWords);
    const status: ModerationStatus = modCheck.flagged ? 'pending_review' : 'published';

    const prevPosts = posts;
    const tempReplyId = `r-${Date.now()}`;
    const newReply: PostComment = {
      id: tempReplyId,
      isAnonymous,
      isOwnComment: true,
      realAuthorId: user.id,
      ...(isAnonymous
        ? {}
        : {
            author: {
              id: user.id,
              name: user.displayName,
              handle: user.handle,
              avatarColor: user.avatarColor,
              avatarId: user.avatarId ?? null,
              initials: user.initials,
              department: user.department,
              year: user.year,
              verified: true,
            },
          }),
      replyToAuthor,
      content,
      timestamp: 'Just now',
      likes: 0,
      moderationStatus: status,
      reportedBy: [],
      attachments: attachments && attachments.length > 0 ? attachments : undefined,
      replies: [],
    };

    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
              ...p,
              comments: insertNestedReply(p.comments, parentCommentId, newReply),
            }
          : p
      )
    );
    if (hasBackendAuth()) {
      try {
        const res = await apiClient.addComment(postId, {
          content,
          isAnonymous,
          parentId: parentCommentId,
          mediaIds: mediaIds && mediaIds.length > 0 ? mediaIds : undefined,
        });
        const hasIdRecursive = (list: PostComment[], targetId: string): boolean =>
          list.some(
            (c) => c.id === targetId || (c.replies?.length ? hasIdRecursive(c.replies, targetId) : false)
          );
        const removeIdRecursive = (list: PostComment[], targetId: string): PostComment[] =>
          list
            .filter((c) => c.id !== targetId)
            .map((c) =>
              c.replies?.length ? { ...c, replies: removeIdRecursive(c.replies, targetId) } : c
            );
        const serverAttachments = Array.isArray(res.comment?.attachments)
          ? res.comment.attachments
          : undefined;
        setPosts((prev) =>
          prev.map((p) => {
            if (p.id !== postId) return p;
            const alreadySynced = p.comments.some((c) => c.id === res.comment.id);
            const nextComments = alreadySynced
              ? removeIdRecursive(p.comments, tempReplyId)
              : replaceCommentIdRecursive(
                  p.comments,
                  tempReplyId,
                  res.comment.id,
                  (res.heldForReview
                    ? 'pending_review'
                    : 'published') as ModerationStatus,
                  serverAttachments
                );
            return { ...p, comments: nextComments };
          })
        );
        showToast(
          res.heldForReview ? 'Reply held for moderation review.' : 'Reply posted',
          res.heldForReview ? 'warning' : 'success'
        );
        return true;
      } catch (err) {
        if (invalidated.current) return false;
        setPosts(prevPosts.filter(canRetainPost));
        showToast(err instanceof Error ? err.message : 'Reply failed', 'warning');
        return false;
      }
    }
    showToast(
      modCheck.flagged ? 'Reply held for moderation review.' : 'Reply posted',
      modCheck.flagged ? 'warning' : 'success'
    );
    return true;
  };

  const handleDeleteComment = async (postId: string, commentId: string) => {
    const prevPosts = posts;
    const removeCommentRecursive = (list: PostComment[]): PostComment[] =>
      list
        .filter((c) => c.id !== commentId)
        .map((c) =>
          c.replies?.length ? { ...c, replies: removeCommentRecursive(c.replies) } : c
        );
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId ? { ...p, comments: removeCommentRecursive(p.comments || []) } : p
      )
    );
    if (hasBackendAuth()) {
      try {
        await apiClient.deleteComment(postId, commentId);
        showToast('Reply deleted', 'info');
      } catch (err) {
        if (invalidated.current) return false;
        setPosts(prevPosts.filter(canRetainPost));
        showToast(err instanceof Error ? err.message : 'Could not delete reply', 'warning');
      }
      return;
    }
    showToast('Reply deleted', 'info');
  };

  const handleToggleCommentLike = (postId: string, commentId: string) => {
    const prevPosts = posts;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
              ...p,
              comments: toggleCommentLikeRecursive(p.comments, commentId),
            }
          : p
      )
    );
    if (hasBackendAuth()) {
      apiClient
        .toggleCommentLike(postId, commentId)
        .then((res) => {
          setPosts((prev) =>
            prev.map((p) =>
              p.id === postId
                ? {
                    ...p,
                    comments: toggleCommentLikeRecursive(p.comments, commentId, {
                      liked: res.liked,
                      likes: res.likes,
                    }),
                  }
                : p
            )
          );
        })
        .catch((err) => {
          if (invalidated.current) return;
          setPosts(prevPosts.filter(canRetainPost));
          showToast(err instanceof Error ? err.message : 'Comment like failed', 'warning');
        });
    }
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
          setPosts((prev) => {
            if (prev.some((p) => p.id === createdPost.id)) {
              return prev.map((p) =>
                p.id === createdPost.id ? { ...p, isOwnPost: true } : p
              );
            }
            return [createdPost, ...prev];
          });
        }
        showToast(
          res.heldForReview
            ? 'Content matched restricted terms and was held for Admin Review.'
            : 'Published',
          res.heldForReview ? 'warning' : 'success'
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to publish post';
        showToast(msg, 'warning');
        throw err;
      }
      return;
    }

    const modCheck = checkContentModeration(
      `${newPost.title ?? ''} ${newPost.content}`,
      enabledKeywordWords
    );

    const postWithMod: CommunityPost = {
      ...newPost,
      moderationStatus: modCheck.flagged ? 'pending_review' : 'published',
    };

    setPosts((prev) => [postWithMod, ...prev]);

    if (modCheck.flagged) {
      showToast(
        'Content matched restricted terms and was held for Admin Review.',
        'warning'
      );
    } else {
      showToast('Published');
    }
  };

  const handleSubmitReport = (post: CommunityPost, reason: string) => {
    if (post.reportedBy.includes(user.id)) {
      showToast('You already reported this post.', 'info');
      return;
    }

    const updatedReportedBy = [...post.reportedBy, user.id];
    const shouldHide = updatedReportedBy.length >= 2;

    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id
          ? {
              ...p,
              reportedBy: updatedReportedBy,
              moderationStatus: shouldHide ? 'pending_review' : p.moderationStatus,
            }
          : p
      )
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

    if (hasBackendAuth()) {
      apiClient
        .reportPost(post.id, reason)
        .then((res) => {
          setReports((prev) => [mapBackendReport(res.report), ...prev]);
          showToast('Reported', 'warning');
        })
        .catch((err) => showToast(err instanceof Error ? err.message : 'Report failed', 'warning'));
      return;
    }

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
            roomAccess.current.allow(communityId);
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
          if (res.heldForReview) {
            setCommunityMessages((prev) => prev.filter((m) => m.id !== tempId));
            showToast('Message matched restricted terms and was held for review.', 'warning');
            return;
          }
          setCommunityMessages((prev) => {
            if (prev.some((m) => m.id === res.id)) {
              return prev.filter((m) => m.id !== tempId);
            }
            return prev.map((m) =>
              m.id === tempId
                ? {
                    ...m,
                    id: res.id,
                    attachments: res.attachments ?? m.attachments,
                    timestamp: 'Just now',
                  }
                : m
            );
          });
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

    const modCheck = checkContentModeration(text, enabledKeywordWords);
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
      moderationStatus: modCheck.flagged ? 'pending_review' : 'published',
      reportedBy: [],
      timestamp: 'Just now',
    };

    setCommunityMessages((prev) => [...prev, msg]);
    if (modCheck.flagged) {
      showToast('Message matched restricted terms and was held for review.', 'warning');
    }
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
      apiClient.reactCommunityMessage(target.communityId, messageId, emoji).catch((err) => {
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
    if (message.reportedBy.includes(user.id)) return;
    const nextReportedBy = [...message.reportedBy, user.id];

    setCommunityMessages((prev) =>
      prev.map((m) =>
        m.id === message.id
          ? {
              ...m,
              reportedBy: nextReportedBy,
              moderationStatus: nextReportedBy.length >= 2 ? 'pending_review' : m.moderationStatus,
            }
          : m
      )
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

  const unreadNotifications = notifications.filter((n) => !n.read).length;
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
            navigate('home', undefined, true);
            showToast('Dev preview', 'info');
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
          onToggleSuspendStudent={(studentId, reason) => {
            const target = studentDirectory.find((s) => s.id === studentId);
            const nextSuspend = !(target?.isSuspended);
            if (hasBackendAuth()) {
              apiClient
                .toggleSuspendStudent(studentId, nextSuspend, reason)
                .then(() => {
                  setStudentDirectory((prev) =>
                    prev.map((s) => (s.id === studentId ? { ...s, isSuspended: nextSuspend } : s))
                  );
                  showToast('Account suspension status updated', 'warning');
                })
                .catch((err) => showToast(err instanceof Error ? err.message : 'Suspend failed', 'warning'));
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
          activeFilter={feedFilter}
          onFilterChange={handleFeedFilterChange}
          pendingNewPostsCount={pendingFeedPosts.length}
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
            doubts={doubts}
            notes={notes}
            onAddDoubt={(d) => {
              if (hasBackendAuth()) {
                apiClient
                  .createDoubt({
                    subject: d.subject,
                    department: d.department,
                    semester: d.semester,
                    category: d.category,
                    title: d.title,
                    details: d.details,
                    isAnonymous: d.isAnonymous,
                  })
                  .then((res) => {
                    const mapped = mapBackendDoubt(res.doubt);
                    setDoubts((prev) => [{
                      ...mapped,
                      isAnonymous: d.isAnonymous,
                      author: d.isAnonymous ? undefined : mapped.author ?? d.author,
                      isOwnDoubt: true,
                    }, ...prev]);
                    showToast(d.isAnonymous ? 'Doubt posted anonymously!' : 'Doubt posted!');
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : 'Failed to post doubt', 'warning'));
                return;
              }
              setDoubts((prev) => [d, ...prev]);
              showToast(d.isAnonymous ? 'Doubt posted anonymously!' : 'Doubt posted!');
            }}
            onAddDoubtAnswer={(doubtId, content, isAnonymous) => {
              if (hasBackendAuth()) {
                apiClient
                  .addDoubtAnswer(doubtId, { content, isAnonymous })
                  .then((res) => {
                    const a = res.answer;
                    setDoubts((prev) =>
                      prev.map((d) =>
                        d.id === doubtId
                          ? {
                              ...d,
                              answers: [
                                ...d.answers,
                                {
                                  id: a.id,
                                  isAnonymous,
                                  isOwnAnswer: true,
                                  author: isAnonymous
                                    ? undefined
                                    : {
                                        id: user.id,
                                        name: user.displayName,
                                        handle: user.handle,
                                        avatarColor: user.avatarColor,
                                        avatarId: user.avatarId ?? null,
                                        initials: user.initials,
                                        department: user.department,
                                        year: user.year,
                                        verified: true,
                                      },
                                  content: a.content,
                                  timestamp: 'Just now',
                                  upvotes: a.upvotes ?? 0,
                                },
                              ],
                            }
                          : d
                      )
                    );
                  })
                  .catch((err) => showToast(err instanceof Error ? err.message : 'Answer failed', 'warning'));
                return;
              }
              setDoubts((prev) =>
                prev.map((d) =>
                  d.id === doubtId
                    ? {
                        ...d,
                        answers: [
                          ...d.answers,
                          {
                            id: `da-${Date.now()}`,
                            isAnonymous,
                            ...(isAnonymous
                              ? {}
                              : {
                                  author: {
                                    id: user.id,
                                    name: user.displayName,
                                    handle: user.handle,
                                    avatarColor: user.avatarColor,
                                    initials: user.initials,
                                    department: user.department,
                                    year: user.year,
                                    verified: true,
                                  },
                                }),
                            content,
                            timestamp: 'Just now',
                            upvotes: 1,
                          },
                        ],
                      }
                    : d
                )
              );
            }}
            onUpvoteAnswer={(doubtId, answerId) => {
              const prevDoubts = doubts;
              setDoubts((prev) =>
                prev.map((d) =>
                  d.id === doubtId
                    ? {
                        ...d,
                        answers: d.answers.map((a) =>
                          a.id === answerId
                            ? {
                                ...a,
                                upvotedByMe: !a.upvotedByMe,
                                upvotes: a.upvotedByMe ? a.upvotes - 1 : a.upvotes + 1,
                              }
                            : a
                        ),
                      }
                    : d
                )
              );
              if (hasBackendAuth()) {
                apiClient.upvoteDoubtAnswer(doubtId, answerId).catch((err) => {
                  setDoubts(prevDoubts);
                  showToast(err instanceof Error ? err.message : 'Failed to upvote answer', 'warning');
                });
              }
            }}
          onMarkUsefulAnswer={(doubtId, answerId) => {
            const prevDoubts = doubts;
            setDoubts((prev) =>
              prev.map((d) =>
                d.id === doubtId
                  ? {
                      ...d,
                      solved: true,
                      answers: d.answers.map((a) => ({
                        ...a,
                        isAccepted: a.id === answerId ? !a.isAccepted : a.isAccepted,
                      })),
                    }
                  : d
              )
            );
            if (hasBackendAuth()) {
              apiClient
                .acceptDoubtAnswer(doubtId, answerId)
                .then(() => {
                  showToast('Marked as useful answer!');
                })
                .catch((err) => {
                  setDoubts(prevDoubts);
                  showToast(
                    err instanceof Error ? err.message : 'Failed to mark answer as useful',
                    'warning'
                  );
                });
              return;
            }
            showToast('Marked as useful answer!');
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
                .then((res) => setReports((prev) => [mapBackendReport(res.report), ...prev]))
                .catch(() => {});
            } else {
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
            }
            showToast('Resource reported to moderation queue', 'warning');
          }}
          onReportContent={(payload) => {
            setReports((prev) => [
              {
                id: `rep-study-${Date.now()}`,
                targetType: payload.targetType,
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
          openMic={openMic}
          onAddOpenMic={(entry) => {
            if (hasBackendAuth()) {
              apiClient
                .createCreativeEntry({
                  kind: entry.kind,
                  title: entry.title,
                  content: entry.content,
                  imageUrl: entry.imageUrl,
                  isAnonymous: entry.isAnonymous,
                })
                .then((res) => {
                  setOpenMic((prev) => [mapBackendOpenMic(res.entry), ...prev]);
                  showToast(
                    res.heldForReview
                      ? 'Submission held for moderation review.'
                      : 'Shared to Creative Corner!'
                  );
                })
                .catch((err) => showToast(err instanceof Error ? err.message : 'Creative submit failed', 'warning'));
              return;
            }
            setOpenMic((prev) => [entry, ...prev]);
            showToast('Shared to Creative Corner (demo mode)!');
          }}
          onToggleOpenMicLike={(entryId) => {
            const prevSnapshot = openMic;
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
              apiClient
                .toggleCreativeLike(entryId)
                .then((res) => {
                  setOpenMic((prev) =>
                    prev.map((e) =>
                      e.id === entryId ? { ...e, likedByMe: res.liked, likes: res.likes } : e
                    )
                  );
                })
                .catch((err) => {
                  setOpenMic(prevSnapshot);
                  showToast(err instanceof Error ? err.message : 'Like failed', 'warning');
                });
            }
          }}
          onNotify={(m) => showToast(m)}
          onAuthorClick={openStudentProfile}
          onReportQotdContent={(payload) => {
            setReports((prev) => [
              {
                id: `rep-qotd-${Date.now()}`,
                targetType: payload.targetType,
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
          cachedPost={visiblePosts.find((p) => p.id === activePostId)}
          onPostDenied={invalidatePost}
          user={user}
          hasBackendAuth={hasBackendAuth()}
          onBack={handleBackFromPostDetail}
          onSyncPost={(synced) => {
            if (invalidated.current || !currentPostAccess().allows(synced.id)) return;
            if (!roomAllowsPost(synced.communityId, synced.isSharedToCampus)) return;
            setPosts((prev) => {
              const exists = prev.some((p) => p.id === synced.id);
              return exists
                ? prev.map((p) => (p.id === synced.id ? synced : p))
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
          posts={visiblePosts}
          notes={notes}
          postsStatus={backendLoading || feedLoading ? 'loading' : backendError ? 'error' : 'ready'}
          notesStatus={hasBackendAuth() ? savedNotesStatus : 'ready'}
          onRetryPosts={() => void hydrateFromBackend(user.role, user.id)}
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
          isBackendAuth={hasBackendAuth()}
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
          notifications={notifications}
          onMarkRead={(id) => {
            if (!notifications.some((item) => item.id === id && !item.read)) return;
            const epoch = sessionEpoch.current;
            setNotifications((prev) =>
              prev.map((item) => item.id === id ? { ...item, read: true } : item)
            );
            if (hasBackendAuth()) {
              void apiClient.markNotificationRead(id).catch(() => {
                if (epoch !== sessionEpoch.current) return;
                setNotifications((prev) =>
                  prev.map((item) => item.id === id ? { ...item, read: false } : item)
                );
                showToast('Could not mark notification as read', 'warning');
              });
            }
          }}
          onMarkAllRead={async () => {
            const epoch = sessionEpoch.current;
            const unread = new Set(notifications.filter((item) => !item.read).map((item) => item.id));
            if (!unread.size) return;
            setNotifications((prev) =>
              prev.map((item) => unread.has(item.id) ? { ...item, read: true } : item)
            );
            try {
              if (hasBackendAuth()) await apiClient.markAllNotificationsRead();
              if (epoch === sessionEpoch.current) showToast('All notifications marked as read', 'info');
            } catch {
              if (epoch !== sessionEpoch.current) return;
              setNotifications((prev) =>
                prev.map((item) => unread.has(item.id) ? { ...item, read: false } : item)
              );
              showToast('Could not mark all notifications as read', 'warning');
            }
          }}
          onClearAll={async () => {
            const epoch = sessionEpoch.current;
            const cleared = new Set(notifications.map((item) => item.id));
            try {
              if (hasBackendAuth()) await apiClient.clearNotifications();
              if (epoch !== sessionEpoch.current) return;
              setNotifications((prev) => prev.filter((item) => !cleared.has(item.id)));
              showToast('Notifications cleared', 'info');
            } catch {
              if (epoch === sessionEpoch.current) showToast('Could not clear notifications', 'warning');
            }
          }}
          onNavigate={(sec) => navigate(sec)}
        />
      )}

      {activeSection === 'search' && (
        <SearchPage
          query={searchQuery}
          onQueryChange={setSearchQuery}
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
