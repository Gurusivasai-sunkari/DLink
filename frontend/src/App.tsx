import { useCallback, useEffect, useState } from 'react';
import {
  CURRENT_USER,
  INITIAL_AUDIT_LOGS,
  INITIAL_COMMUNITIES,
  INITIAL_COMMUNITY_MESSAGES,
  INITIAL_DOUBTS,
  INITIAL_EVENTS,
  INITIAL_MODERATION_KEYWORDS,
  INITIAL_NOTES,
  INITIAL_NOTIFICATIONS,
  INITIAL_OPEN_MIC,
  INITIAL_POSTS,
  INITIAL_REPORTS,
  STUDENTS,
} from './data/mockData';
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
import { useLocalStorage } from './hooks/useLocalStorage';
import { authStorage, mockAuthService } from './features/auth/mockAuth';
import {
  canAccessSection,
  getPathForSection,
  isAdminRole,
  parseSectionFromLocation,
} from './features/auth/roleAccess';
import { checkContentModeration } from './utils/moderationEngine';
import { apiClient, isBackendConfigured } from './services/api';
import { AppLayout } from './layouts/AppLayout';
import { CreatePostModal } from './components/CreatePostModal';
import { ReportModal } from './components/ReportModal';
import { ToastBanner, type ToastMessage } from './components/Toast';
import { HomePage } from './pages/HomePage';
import { CommunitiesPage } from './pages/CommunitiesPage';
import { StudyHubPage } from './features/study-hub/StudyHubPage';
import { DiscoverPage } from './pages/DiscoverPage';
import { ProfilePage } from './pages/ProfilePage';
import { SearchPage } from './pages/SearchPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SavedPage } from './pages/SavedPage';
import { SettingsPage } from './pages/SettingsPage';
import { AdminPage } from './pages/AdminPage';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { AccessDeniedPage } from './pages/AccessDeniedPage';

function normalizeUserProfile(
  raw: Partial<UserProfile> & { name?: string },
  role: UserRole
): UserProfile {
  return {
    ...CURRENT_USER,
    ...raw,
    displayName: raw.displayName || raw.name || CURRENT_USER.displayName,
    role,
    strikeCount: typeof raw.strikeCount === 'number' ? raw.strikeCount : 0,
    isSuspended: Boolean(raw.isSuspended),
  };
}

const INITIAL_STUDENT_DIRECTORY: UserProfile[] = [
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
];

export function App() {
  const [sessionRole, setSessionRole] = useState<UserRole>(() =>
    mockAuthService.getInitialRole()
  );

  const [storedUser, setStoredUser] = useLocalStorage<UserProfile>(
    'dlink_user',
    CURRENT_USER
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
  const [viewingStudent, setViewingStudent] = useState<PublicAuthor | null>(null);

  // Persisted domain states
  const [posts, setPosts] = useLocalStorage<CommunityPost[]>('dlink_v1_posts', INITIAL_POSTS);
  const [communities, setCommunities] = useLocalStorage<Community[]>(
    'dlink_v1_communities',
    INITIAL_COMMUNITIES
  );
  const [communityMessages, setCommunityMessages] = useLocalStorage<CommunityMessage[]>(
    'dlink_v1_messages',
    INITIAL_COMMUNITY_MESSAGES
  );
  const [keywords, setKeywords] = useLocalStorage<ModerationKeyword[]>(
    'dlink_v1_keywords',
    INITIAL_MODERATION_KEYWORDS
  );
  const [auditLogs, setAuditLogs] = useLocalStorage<AuditLog[]>(
    'dlink_v1_audit_logs',
    INITIAL_AUDIT_LOGS
  );
  const [studentDirectory, setStudentDirectory] = useLocalStorage<UserProfile[]>(
    'dlink_v1_students',
    INITIAL_STUDENT_DIRECTORY
  );
  const [appeals, setAppeals] = useLocalStorage<UserAppeal[]>('dlink_v1_appeals', []);
  const [doubts, setDoubts] = useLocalStorage<StudyDoubt[]>('dlink_v1_doubts', INITIAL_DOUBTS);
  const [notes, setNotes] = useLocalStorage<StudyNote[]>('dlink_v1_notes', INITIAL_NOTES);
  const [events, setEvents] = useLocalStorage<CampusEvent[]>('dlink_v1_events', INITIAL_EVENTS);
  const [openMic, setOpenMic] = useLocalStorage<OpenMicEntry[]>(
    'dlink_v1_open_mic',
    INITIAL_OPEN_MIC
  );
  const [notifications, setNotifications] = useLocalStorage<AppNotification[]>(
    'dlink_v1_notifications',
    INITIAL_NOTIFICATIONS
  );
  const [reports, setReports] = useLocalStorage<ModerationReport[]>(
    'dlink_v1_reports',
    INITIAL_REPORTS
  );
  const [blockedAuthors, setBlockedAuthors] = useLocalStorage<PublicAuthor[]>(
    'dlink_v1_blocked',
    []
  );
  const [recentSearches, setRecentSearches] = useLocalStorage<string[]>(
    'dlink_v1_searches',
    ['Canteen', 'DBMS', 'SRM AP']
  );

  // Ephemeral UI states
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
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const showToast = (text: string, tone: ToastMessage['tone'] = 'success') => {
    const id = String(Date.now());
    setToast({ id, text, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3200);
  };

  const navigate = useCallback(
    (section: NavSection, subTab?: string, replaceHistory = false) => {
      const targetSection = canAccessSection(section, authSession.role)
        ? section
        : 'access-denied';

      setActiveSection(targetSection);
      setSubTabHint(targetSection === 'access-denied' ? undefined : subTab);
      if (targetSection !== 'profile') {
        setViewingStudent(null);
      }

      const targetPath =
        targetSection === 'access-denied'
          ? '/access-denied'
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
    [authSession.role]
  );

  useEffect(() => {
    const syncFromUrl = () => {
      const requested = parseSectionFromLocation();
      if (canAccessSection(requested, authSession.role)) {
        setActiveSection(requested);
      } else {
        setActiveSection('access-denied');
      }
    };
    window.addEventListener('popstate', syncFromUrl);
    window.addEventListener('hashchange', syncFromUrl);
    return () => {
      window.removeEventListener('popstate', syncFromUrl);
      window.removeEventListener('hashchange', syncFromUrl);
    };
  }, [authSession.role]);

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
    (p) => p.isAnonymous || !p.author || !blockedIds.has(p.author.id)
  );

  const enabledKeywordWords = keywords.filter((k) => k.isEnabled).map((k) => k.word);

  // Post interactions
  const handleToggleLike = (postId: string) => {
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
              ...p,
              likedByMe: !p.likedByMe,
              likes: p.likedByMe ? Math.max(0, p.likes - 1) : p.likes + 1,
            }
          : p
      )
    );
  };

  const handleReactPost = (postId: string, reaction: ReactionType) => {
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
  };

  const handleEditPost = (postId: string, nextTitle: string | undefined, nextContent: string) => {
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
    setPosts((prev) => prev.filter((p) => p.id !== postId));
    showToast('Post deleted', 'info');
  };

  const handleToggleBookmark = (postId: string) => {
    setPosts((prev) =>
      prev.map((p) => {
        if (p.id !== postId) return p;
        const nextSaved = !p.bookmarked;
        showToast(nextSaved ? 'Saved to bookmarks' : 'Removed from bookmarks', 'info');
        return { ...p, bookmarked: nextSaved };
      })
    );
  };

  const handleSharePost = (postId: string) => {
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, shares: p.shares + 1 } : p))
    );
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(`${window.location.origin}/home?post=${postId}`).catch(() => {});
    }
    showToast('Campus link copied to clipboard!');
  };

  const handleVotePoll = (postId: string, optionId: string) => {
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
    showToast('Vote recorded!');
  };

  const handleAddComment = (postId: string, content: string, isAnonymous: boolean) => {
    if (user.isSuspended) {
      showToast('Account suspended from commenting.', 'warning');
      return;
    }
    const modCheck = checkContentModeration(content, enabledKeywordWords);
    const status: ModerationStatus = modCheck.flagged ? 'pending_review' : 'published';

    const newComment: PostComment = {
      id: `c-${Date.now()}`,
      isAnonymous,
      realAuthorId: user.id,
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
      likes: 0,
      moderationStatus: status,
      reportedBy: [],
      replies: [],
    };

    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId ? { ...p, comments: [...p.comments, newComment] } : p
      )
    );
    showToast(
      modCheck.flagged
        ? 'Comment held for moderation review.'
        : isAnonymous
          ? 'Anonymous comment added'
          : 'Comment posted',
      modCheck.flagged ? 'warning' : 'success'
    );
  };

  const handleAddReply = (
    postId: string,
    parentCommentId: string,
    content: string,
    isAnonymous: boolean,
    replyToAuthor?: string
  ) => {
    if (user.isSuspended) {
      showToast('Account suspended from replying.', 'warning');
      return;
    }
    const modCheck = checkContentModeration(content, enabledKeywordWords);
    const status: ModerationStatus = modCheck.flagged ? 'pending_review' : 'published';

    const newReply: PostComment = {
      id: `r-${Date.now()}`,
      isAnonymous,
      realAuthorId: user.id,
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
      replyToAuthor,
      content,
      timestamp: 'Just now',
      likes: 0,
      moderationStatus: status,
      reportedBy: [],
      replies: [],
    };

    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
              ...p,
              comments: p.comments.map((c) =>
                c.id === parentCommentId ? { ...c, replies: [...c.replies, newReply] } : c
              ),
            }
          : p
      )
    );
    showToast(
      modCheck.flagged ? 'Reply held for moderation review.' : 'Reply posted',
      modCheck.flagged ? 'warning' : 'success'
    );
  };

  const handleToggleCommentLike = (postId: string, commentId: string) => {
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
              ...p,
              comments: p.comments.map((c) =>
                c.id === commentId
                  ? {
                      ...c,
                      likedByMe: !c.likedByMe,
                      likes: c.likedByMe ? Math.max(0, c.likes - 1) : c.likes + 1,
                    }
                  : c
              ),
            }
          : p
      )
    );
  };

  const handlePublishPost = (newPost: CommunityPost) => {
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
      showToast(
        newPost.isAnonymous
          ? 'Published anonymously — identity hidden from students'
          : 'Published to DLink!'
      );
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

    showToast('Report submitted to Campus Moderation Queue', 'warning');
  };

  const handleBlockAuthor = (author: PublicAuthor) => {
    if (blockedIds.has(author.id)) return;
    setBlockedAuthors((prev) => [...prev, author]);
    showToast(`Blocked ${author.name}. Manage blocks in Settings.`, 'info');
  };

  const handleToggleJoinCommunity = (communityId: string) => {
    setCommunities((prev) =>
      prev.map((c) => {
        if (c.id !== communityId) return c;
        const nextJoined = !c.isJoined;
        showToast(nextJoined ? `Joined ${c.name}` : `Left ${c.name}`, 'info');
        return {
          ...c,
          isJoined: nextJoined,
          memberCount: nextJoined ? c.memberCount + 1 : Math.max(0, c.memberCount - 1),
        };
      })
    );
  };

  const handleSendCommunityMessage = (
    communityId: string,
    text: string,
    isAnonymous: boolean,
    replyTo?: CommunityMessage['replyTo'],
    fileName?: string,
    imageUrl?: string
  ) => {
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
    setCommunityMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? { ...m, reactions: { ...m.reactions, [emoji]: (m.reactions[emoji] ?? 0) + 1 } }
          : m
      )
    );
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
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, moderationStatus: status } : p))
    );
    appendAuditLog(
      status === 'published' ? 'POST_APPROVED' : 'POST_REMOVED',
      postId,
      `Set post moderationStatus=${status}`
    );
    showToast(`Post marked as ${status}`, 'info');
  };

  const handleDownloadNote = (noteId: string) => {
    const target = notes.find((n) => n.id === noteId);
    setNotes((prev) =>
      prev.map((n) => (n.id === noteId ? { ...n, downloads: n.downloads + 1 } : n))
    );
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
    window.localStorage.clear();
    authStorage.clearSession();
    setSessionRole('student');
    setStoredUser(CURRENT_USER);
    setPosts(INITIAL_POSTS);
    setCommunities(INITIAL_COMMUNITIES);
    setCommunityMessages(INITIAL_COMMUNITY_MESSAGES);
    setKeywords(INITIAL_MODERATION_KEYWORDS);
    setAuditLogs(INITIAL_AUDIT_LOGS);
    setStudentDirectory(INITIAL_STUDENT_DIRECTORY);
    setAppeals([]);
    setDoubts(INITIAL_DOUBTS);
    setNotes(INITIAL_NOTES);
    setEvents(INITIAL_EVENTS);
    setOpenMic(INITIAL_OPEN_MIC);
    setNotifications(INITIAL_NOTIFICATIONS);
    setReports(INITIAL_REPORTS);
    setBlockedAuthors([]);
    showToast('Demo data reset to SRM AP defaults!');
  };

  // Dedicated full-screen /admin/login route
  if (activeSection === 'admin-login') {
    return (
      <>
        <AdminLoginPage
          onLogin={async (regNo, password) => {
            if (!isBackendConfigured()) {
              return {
                ok: false,
                error:
                  'Backend API is not configured (set VITE_API_URL in frontend/.env and start the backend server with SUPER_ADMIN_REG_NO & SUPER_ADMIN_INITIAL_PASSWORD).',
              };
            }
            try {
              const res = await apiClient.adminLogin(regNo, password);
              authStorage.setSession(res.token, res.user.role);
              setSessionRole(res.user.role);
              setStoredUser((prev) => ({ ...prev, ...res.user }));
              if (!res.mustChangePassword) {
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
          onChangeInitialPassword={async (newPassword) => {
            try {
              await apiClient.changeAdminPassword(newPassword);
              navigate('admin', undefined, true);
              showToast('Super Admin password updated!');
              return { ok: true };
            } catch (err) {
              return {
                ok: false,
                error: err instanceof Error ? err.message : 'Password update failed',
              };
            }
          }}
          onBackHome={() => navigate('home', undefined, true)}
        />
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  const unreadNotifications = notifications.filter((n) => !n.read).length;
  const savedCount =
    posts.filter((p) => p.bookmarked).length + notes.filter((n) => n.saved).length;

  return (
    <AppLayout
      activeSection={activeSection}
      onNavigate={(sec) => navigate(sec)}
      user={user}
      unreadNotifications={unreadNotifications}
      savedCount={savedCount}
      onSignOut={() => {
        authStorage.clearSession();
        setSessionRole('student');
        navigate('home', undefined, true);
        showToast('Signed out', 'info');
      }}
    >
      {activeSection === 'home' && (
        <HomePage
          user={user}
          posts={visiblePosts}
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
          onToggleCommentLike={handleToggleCommentLike}
          onReportPost={setReportTarget}
          onBlockAuthor={handleBlockAuthor}
          onAuthorClick={(author) => {
            setViewingStudent(author);
            navigate('profile');
          }}
        />
      )}

      {activeSection === 'communities' && (
        <CommunitiesPage
          user={user}
          posts={visiblePosts}
          communities={communities}
          messages={communityMessages}
          onToggleJoinCommunity={handleToggleJoinCommunity}
          onCreateCommunity={(comm) => {
            setCommunities((prev) => [comm, ...prev]);
            showToast(`Community "${comm.name}" created!`);
          }}
          onSendCommunityMessage={handleSendCommunityMessage}
          onReactCommunityMessage={handleReactCommunityMessage}
          onReportCommunityMessage={handleReportCommunityMessage}
          onDeleteCommunityMessage={(msgId) => {
            setCommunityMessages((prev) =>
              prev.map((m) => (m.id === msgId ? { ...m, moderationStatus: 'removed' } : m))
            );
            appendAuditLog('MESSAGE_REMOVED', msgId, 'Removed community chat message');
            showToast('Message removed by moderator', 'warning');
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
          onToggleCommentLike={handleToggleCommentLike}
          onReportPost={setReportTarget}
          onBlockAuthor={handleBlockAuthor}
          onAuthorClick={(author) => {
            setViewingStudent(author);
            navigate('profile');
          }}
        />
      )}

      {activeSection === 'study-hub' && (
        <StudyHubPage
          user={user}
          initialTab={subTabHint}
          doubts={doubts}
          notes={notes}
          onAddDoubt={(d) => {
            setDoubts((prev) => [d, ...prev]);
            showToast(d.isAnonymous ? 'Doubt posted anonymously!' : 'Doubt posted!');
          }}
          onAddDoubtAnswer={(doubtId, content, isAnonymous) => {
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
          }}
          onMarkUsefulAnswer={(doubtId, answerId) => {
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
            showToast('Marked as useful answer!');
          }}
          onToggleDoubtSolved={(doubtId) => {
            setDoubts((prev) =>
              prev.map((d) => (d.id === doubtId ? { ...d, solved: !d.solved } : d))
            );
          }}
          onToggleSaveNote={(noteId) => {
            setNotes((prev) =>
              prev.map((n) => (n.id === noteId ? { ...n, saved: !n.saved } : n))
            );
            showToast('Updated saved notes', 'info');
          }}
          onDownloadNote={handleDownloadNote}
          onReportNote={(note) => {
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
          onAddNote={(note) => {
            setNotes((prev) => [note, ...prev]);
            showToast('Note uploaded to Study Hub!');
          }}
        />
      )}

      {activeSection === 'discover' && (
        <DiscoverPage
          user={user}
          initialMode={subTabHint}
          events={events}
          openMic={openMic}
          onToggleEventInterest={(eventId) => {
            setEvents((prev) =>
              prev.map((ev) =>
                ev.id === eventId
                  ? {
                      ...ev,
                      interested: !ev.interested,
                      interestedCount: ev.interested
                        ? Math.max(0, (ev.interestedCount ?? 1) - 1)
                        : (ev.interestedCount ?? 0) + 1,
                    }
                  : ev
              )
            );
          }}
          onToggleEventReminder={(eventId) => {
            setEvents((prev) =>
              prev.map((ev) => {
                if (ev.id !== eventId) return ev;
                const next = !ev.reminderSet;
                showToast(next ? `Reminder set for ${ev.title}` : 'Reminder removed', 'info');
                return { ...ev, reminderSet: next };
              })
            );
          }}
          onAddEvent={(ev) => {
            setEvents((prev) => [ev, ...prev]);
            appendAuditLog('EVENT_CREATED', ev.id, `Published event: ${ev.title}`);
            showToast('Event added to Campus Calendar!');
          }}
          onDeleteEvent={(eventId) => {
            setEvents((prev) => prev.filter((e) => e.id !== eventId));
            appendAuditLog('EVENT_DELETED', eventId, 'Deleted calendar event');
            showToast('Event removed', 'info');
          }}
          onAddOpenMic={(entry) => {
            setOpenMic((prev) => [entry, ...prev]);
            showToast('Shared to Creative Corner!');
          }}
          onToggleOpenMicLike={(entryId) => {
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
          }}
          onNotify={(m) => showToast(m)}
        />
      )}

      {activeSection === 'saved' && (
        <SavedPage
          user={user}
          posts={visiblePosts}
          notes={notes}
          onToggleLike={handleToggleLike}
          onToggleBookmark={handleToggleBookmark}
          onShare={handleSharePost}
          onVotePoll={handleVotePoll}
          onAddComment={handleAddComment}
          onAddReply={handleAddReply}
          onToggleCommentLike={handleToggleCommentLike}
          onReportPost={setReportTarget}
          onAuthorClick={(author) => {
            setViewingStudent(author);
            navigate('profile');
          }}
          onToggleSaveNote={(noteId) =>
            setNotes((prev) =>
              prev.map((n) => (n.id === noteId ? { ...n, saved: !n.saved } : n))
            )
          }
          onDownloadNote={handleDownloadNote}
        />
      )}

      {activeSection === 'profile' && (
        <ProfilePage
          user={user}
          viewingStudent={viewingStudent}
          onClearViewingStudent={() => setViewingStudent(null)}
          posts={visiblePosts}
          onUpdateProfile={(next) => {
            setUser(next);
            showToast('Profile updated');
          }}
          onToggleLike={handleToggleLike}
          onToggleBookmark={handleToggleBookmark}
          onShare={handleSharePost}
          onVotePoll={handleVotePoll}
          onAddComment={handleAddComment}
          onAddReply={handleAddReply}
          onToggleCommentLike={handleToggleCommentLike}
          onReportPost={setReportTarget}
        />
      )}

      {activeSection === 'notifications' && (
        <NotificationsPage
          notifications={notifications}
          onMarkRead={(id) =>
            setNotifications((prev) =>
              prev.map((n) => (n.id === id ? { ...n, read: true } : n))
            )
          }
          onMarkAllRead={() => {
            setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
            showToast('All notifications marked as read', 'info');
          }}
          onClearAll={() => {
            setNotifications([]);
            showToast('Notifications cleared', 'info');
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
          events={events}
          teams={[]}
          onNavigate={navigate}
          onViewStudent={(student) => {
            setViewingStudent(student);
            navigate('profile');
          }}
        />
      )}

      {activeSection === 'settings' && (
        <SettingsPage
          user={user}
          blockedAuthors={blockedAuthors}
          onUpdateProfile={(next) => {
            setUser(next);
            showToast('Preferences saved');
          }}
          onUnblockAuthor={(authorId) => {
            setBlockedAuthors((prev) => prev.filter((b) => b.id !== authorId));
            showToast('Account unblocked', 'info');
          }}
          onResetDemo={handleResetDemo}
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
          events={events}
          communities={communities}
          keywords={keywords}
          auditLogs={auditLogs}
          appeals={appeals}
          onUpdateReportStatus={(id, status) => {
            const targetReport = reports.find((r) => r.id === id);
            setReports((prev) =>
              prev.map((r) => (r.id === id ? { ...r, status } : r))
            );
            if (targetReport?.targetType === 'Post') {
              setPosts((prev) =>
                prev.map((p) =>
                  p.id === targetReport.targetId
                    ? {
                        ...p,
                        moderationStatus: status === 'Resolved' ? 'removed' : 'published',
                      }
                    : p
                )
              );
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
            setKeywords((prev) =>
              prev.map((k) => (k.id === id ? { ...k, isEnabled: !k.isEnabled } : k))
            );
          }}
          onRemoveKeyword={(id) => {
            setKeywords((prev) => prev.filter((k) => k.id !== id));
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
            setStudentDirectory((prev) =>
              prev.map((s) => (s.id === studentId ? { ...s, role: nextRole } : s))
            );
            appendAuditLog('ROLE_UPDATED', studentId, `Changed role to ${nextRole}`);
            showToast(`Role updated to ${nextRole}`);
          }}
          onToggleSuspendStudent={(studentId) => {
            setStudentDirectory((prev) =>
              prev.map((s) =>
                s.id === studentId ? { ...s, isSuspended: !s.isSuspended } : s
              )
            );
            appendAuditLog('SUSPENSION_TOGGLED', studentId, 'Toggled student suspension');
            showToast('Account suspension status updated', 'warning');
          }}
          onResolveAppeal={(appealId, status) => {
            setAppeals((prev) =>
              prev.map((a) => (a.id === appealId ? { ...a, status } : a))
            );
            appendAuditLog('APPEAL_RESOLVED', appealId, `Appeal marked ${status}`);
            showToast(`Appeal ${status.toLowerCase()}`, 'info');
          }}
          onAddEvent={(ev) => {
            setEvents((prev) => [ev, ...prev]);
            appendAuditLog('EVENT_CREATED', ev.id, `Published event: ${ev.title}`);
            showToast('Campus event published!');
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
            setPosts((prev) => [ann, ...prev]);
            appendAuditLog('ANNOUNCEMENT_BROADCAST', ann.id, `Broadcasted "${title}"`);
            showToast('Announcement broadcasted!');
          }}
          onExitAdminMode={() => {
            navigate('home', undefined, true);
          }}
        />
      )}

      <CreatePostModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        user={user}
        communities={communities}
        initialCategory={composerPreset.category}
        initialAnonymous={composerPreset.anonymous}
        initialWithPoll={composerPreset.withPoll}
        initialCommunityId={composerPreset.communityId}
        onPublish={handlePublishPost}
      />

      <ReportModal
        post={reportTarget}
        onClose={() => setReportTarget(null)}
        onSubmitReport={handleSubmitReport}
      />

      <ToastBanner toast={toast} onDismiss={() => setToast(null)} />
    </AppLayout>
  );
}

export default App;
