import { useCallback, useEffect, useState } from 'react';
import {
  CAMPUS_MOOD_BASE,
  CURRENT_USER,
  INITIAL_AUDIT_LOGS,
  INITIAL_COMMUNITIES,
  INITIAL_COMMUNITY_MESSAGES,
  INITIAL_DOUBTS,
  INITIAL_EVENTS,
  INITIAL_IDEAS,
  INITIAL_LOST_FOUND,
  INITIAL_MODERATION_KEYWORDS,
  INITIAL_NOTES,
  INITIAL_NOTIFICATIONS,
  INITIAL_OPEN_MIC,
  INITIAL_POSTS,
  INITIAL_REPORTS,
  INITIAL_SENIOR_QUESTIONS,
  INITIAL_STUDY_GROUPS,
  INITIAL_TEAMS,
} from './data/mockData';
import type {
  AppNotification,
  AuditLog,
  CampusEvent,
  CampusIdea,
  CampusMood,
  Community,
  CommunityMessage,
  CommunityPost,
  LostFoundItem,
  ModerationKeyword,
  ModerationReport,
  ModerationStatus,
  NavSection,
  OpenMicEntry,
  PostCategory,
  PostComment,
  PublicAuthor,
  SeniorQuestion,
  StudyDoubt,
  StudyGroup,
  StudyNote,
  TeamListing,
  UserProfile,
  UserRole,
} from './types';
import { useLocalStorage } from './hooks/useLocalStorage';
import {
  isLocalDevHost,
  mockAuthService,
  registerDevAuthBridge,
} from './features/auth/mockAuth';
import {
  canAccessSection,
  getPathForSection,
  isAdminRole,
  parseSectionFromLocation,
} from './features/auth/roleAccess';
import { checkContentModeration } from './utils/moderationEngine';
import { AppLayout } from './layouts/AppLayout';
import { CreatePostModal } from './components/CreatePostModal';
import { ReportModal } from './components/ReportModal';
import { ToastBanner, type ToastMessage } from './components/Toast';
import { HomePage } from './pages/HomePage';
import { CommunitiesPage } from './pages/CommunitiesPage';
import { StudyHubPage } from './features/study-hub/StudyHubPage';
import { DiscoverPage } from './pages/DiscoverPage';
import { CalendarPage } from './pages/CalendarPage';
import { ProfilePage } from './pages/ProfilePage';
import { SearchPage } from './pages/SearchPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SavedPage } from './pages/SavedPage';
import { SettingsPage } from './pages/SettingsPage';
import { AdminPage } from './pages/AdminPage';
import { AccessDeniedPage } from './pages/AccessDeniedPage';
import { DevAdminLoginPage } from './pages/DevAdminLoginPage';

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
      // Role cannot be escalated via profile/settings edits
      return { ...next, role: 'student' };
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
  const [doubts, setDoubts] = useLocalStorage<StudyDoubt[]>('dlink_doubts', INITIAL_DOUBTS);
  const [notes, setNotes] = useLocalStorage<StudyNote[]>('dlink_notes', INITIAL_NOTES);
  const [studyGroups, setStudyGroups] = useLocalStorage<StudyGroup[]>(
    'dlink_groups',
    INITIAL_STUDY_GROUPS
  );
  const [seniorQuestions, setSeniorQuestions] = useLocalStorage<SeniorQuestion[]>(
    'dlink_seniors',
    INITIAL_SENIOR_QUESTIONS
  );
  const [teams, setTeams] = useLocalStorage<TeamListing[]>('dlink_teams', INITIAL_TEAMS);
  const [lostFound, setLostFound] = useLocalStorage<LostFoundItem[]>(
    'dlink_lost_found',
    INITIAL_LOST_FOUND
  );
  const [ideas, setIdeas] = useLocalStorage<CampusIdea[]>('dlink_ideas', INITIAL_IDEAS);
  const [events, setEvents] = useLocalStorage<CampusEvent[]>('dlink_v1_events', INITIAL_EVENTS);
  const [openMic, setOpenMic] = useLocalStorage<OpenMicEntry[]>(
    'dlink_open_mic',
    INITIAL_OPEN_MIC
  );
  const [notifications, setNotifications] = useLocalStorage<AppNotification[]>(
    'dlink_v1_notifications',
    INITIAL_NOTIFICATIONS
  );
  const [reports, setReports] = useLocalStorage<ModerationReport[]>(
    'dlink_reports',
    INITIAL_REPORTS
  );
  const [blockedAuthors, setBlockedAuthors] = useLocalStorage<PublicAuthor[]>(
    'dlink_blocked',
    []
  );
  const [moodCounts, setMoodCounts] = useLocalStorage<Record<CampusMood, number>>(
    'dlink_moods',
    CAMPUS_MOOD_BASE
  );
  const [completedChallenges, setCompletedChallenges] = useLocalStorage<string[]>(
    'dlink_challenges',
    ['ch-4']
  );
  const [bingoChecked, setBingoChecked] = useLocalStorage<number[]>('dlink_bingo', [1, 3, 7]);
  const [pollVotesCount, setPollVotesCount] = useLocalStorage<number>('dlink_poll_votes', 2);
  const [recentSearches, setRecentSearches] = useLocalStorage<string[]>('dlink_searches', [
    'Canteen',
    'DBMS',
  ]);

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

  const appendAuditLog = (action: string, targetId: string, details: string) => {
    if (!isAdminRole(user.role)) return;
    setAuditLogs((prev) => [
      {
        id: `aud-${Date.now()}`,
        adminId: user.id,
        action,
        targetId,
        details,
        timestamp: 'Just now',
      },
      ...prev,
    ]);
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

  useEffect(() => {
    return registerDevAuthBridge(
      () => authSession.role,
      (nextRole) => {
        setSessionRole(nextRole);
        if (nextRole === 'admin') {
          setActiveSection('admin');
          window.history.replaceState(null, '', '/admin');
        } else {
          setActiveSection((prev) => (prev === 'admin' ? 'home' : prev));
          if (window.location.pathname.startsWith('/admin')) {
            window.history.replaceState(null, '', '/home');
          }
        }
      }
    );
  }, [authSession.role]);

  const openComposer = (opts?: {
    category?: PostCategory;
    anonymous?: boolean;
    withPoll?: boolean;
    communityId?: string;
    communityName?: string;
  }) => {
    setComposerPreset(opts ?? {});
    setCreateOpen(true);
  };

  const blockedIds = new Set(blockedAuthors.map((b) => b.id));
  const visiblePosts = posts.filter(
    (p) => p.isAnonymous || !p.author || !blockedIds.has(p.author.id)
  );
  const keywordWords = keywords.map((k) => k.word);

  // Post interactions
  const handleToggleLike = (postId: string) => {
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
              ...p,
              likedByMe: !p.likedByMe,
              likes: p.likedByMe ? p.likes - 1 : p.likes + 1,
            }
          : p
      )
    );
  };

  const handleToggleBookmark = (postId: string) => {
    setPosts((prev) =>
      prev.map((p) => {
        if (p.id !== postId) return p;
        const nextSaved = !p.bookmarked;
        showToast(nextSaved ? 'Saved to your bookmarks' : 'Removed from bookmarks', 'info');
        return { ...p, bookmarked: nextSaved };
      })
    );
  };

  const handleSharePost = (postId: string) => {
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, shares: p.shares + 1 } : p))
    );
    showToast('Campus link copied to clipboard!');
  };

  const handleVotePoll = (postId: string, optionId: string) => {
    setPosts((prev) =>
      prev.map((p) => {
        if (p.id !== postId || !p.poll) return p;
        const prevVote = p.poll.votedOptionId;
        if (prevVote === optionId) return p;
        if (!prevVote) setPollVotesCount((c) => c + 1);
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
    const modCheck = checkContentModeration(content, keywordWords);
    const status: ModerationStatus = modCheck.flagged ? 'pending_review' : 'published';

    const commentId = `c-${Date.now()}`;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
              ...p,
              comments: [
                ...p.comments,
                {
                  id: commentId,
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
                },
              ],
            }
          : p
      )
    );

    if (modCheck.flagged) {
      setReports((prev) => [
        {
          id: `rep-${Date.now()}`,
          targetType: 'Comment',
          targetId: commentId,
          targetSnippet: content.slice(0, 80),
          reason: `Auto-flagged keyword(s): ${modCheck.matchedWords.join(', ')}`,
          reportedAt: 'Just now',
          status: 'Pending',
          isAnonymousTarget: isAnonymous,
        },
        ...prev,
      ]);
      showToast('Submitted for moderator review before appearing publicly.', 'warning');
      return;
    }

    showToast(isAnonymous ? 'Anonymous comment added' : 'Comment posted');
  };

  const insertNestedReply = (
    list: PostComment[],
    parentCommentId: string,
    newReply: PostComment
  ): PostComment[] =>
    list.map((c) => {
      if (c.id === parentCommentId) {
        return { ...c, replies: [...(c.replies ?? []), newReply] };
      }
      if (c.replies && c.replies.length > 0) {
        return {
          ...c,
          replies: insertNestedReply(c.replies, parentCommentId, newReply),
        };
      }
      return c;
    });

  const toggleNestedLike = (list: PostComment[], commentId: string): PostComment[] =>
    list.map((c) => {
      if (c.id === commentId) {
        return {
          ...c,
          likedByMe: !c.likedByMe,
          likes: c.likedByMe ? c.likes - 1 : c.likes + 1,
        };
      }
      if (c.replies && c.replies.length > 0) {
        return { ...c, replies: toggleNestedLike(c.replies, commentId) };
      }
      return c;
    });

  const handleAddReply = (
    postId: string,
    parentCommentId: string,
    content: string,
    isAnonymous: boolean,
    replyToAuthor?: string
  ) => {
    const modCheck = checkContentModeration(content, keywordWords);
    const status: ModerationStatus = modCheck.flagged ? 'pending_review' : 'published';
    const replyId = `r-${Date.now()}`;

    const newReply: PostComment = {
      id: replyId,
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
      ...(replyToAuthor ? { replyToAuthor } : {}),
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
              comments: insertNestedReply(p.comments, parentCommentId, newReply),
            }
          : p
      )
    );

    if (modCheck.flagged) {
      setReports((prev) => [
        {
          id: `rep-${Date.now()}`,
          targetType: 'Comment',
          targetId: replyId,
          targetSnippet: content.slice(0, 80),
          reason: `Auto-flagged keyword(s): ${modCheck.matchedWords.join(', ')}`,
          reportedAt: 'Just now',
          status: 'Pending',
          isAnonymousTarget: isAnonymous,
        },
        ...prev,
      ]);
      showToast('Submitted for moderator review before appearing publicly.', 'warning');
      return;
    }

    showToast(isAnonymous ? 'Anonymous reply added' : 'Reply posted');
  };

  const handleToggleCommentLike = (postId: string, commentId: string) => {
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? { ...p, comments: toggleNestedLike(p.comments, commentId) }
          : p
      )
    );
  };

  const handlePublishPost = (newPost: CommunityPost) => {
    const combined = `${newPost.title ?? ''} ${newPost.content}`;
    const modCheck = checkContentModeration(combined, keywordWords);
    const finalizedPost: CommunityPost = {
      ...newPost,
      moderationStatus: modCheck.flagged ? 'pending_review' : 'published',
    };

    setPosts((prev) => [finalizedPost, ...prev]);

    if (modCheck.flagged) {
      setReports((prev) => [
        {
          id: `rep-${Date.now()}`,
          targetType: 'Post',
          targetId: finalizedPost.id,
          targetSnippet:
            (finalizedPost.title ? `${finalizedPost.title}: ` : '') +
            finalizedPost.content.slice(0, 80),
          reason: `Auto-flagged keyword(s): ${modCheck.matchedWords.join(', ')}`,
          reportedAt: 'Just now',
          status: 'Pending',
          isAnonymousTarget: finalizedPost.isAnonymous,
        },
        ...prev,
      ]);
      showToast('Submitted for moderator review before appearing publicly.', 'warning');
      return;
    }

    showToast(
      finalizedPost.isAnonymous
        ? 'Published anonymously — identity hidden from students'
        : 'Published to DLink!'
    );
  };

  const handleAdminModeratePost = (postId: string, status: ModerationStatus) => {
    if (!isAdminRole(user.role)) return;
    setPosts((prev) =>
      prev.map((p) => (p.id === postId ? { ...p, moderationStatus: status } : p))
    );
    appendAuditLog(
      status === 'removed' ? 'REMOVE_POST' : 'APPROVE_POST',
      postId,
      `Set post moderationStatus to ${status}.`
    );
    showToast(
      status === 'removed' ? 'Post removed by Admin' : 'Post approved and published',
      status === 'removed' ? 'warning' : 'success'
    );
  };

  const handleSubmitReport = (post: CommunityPost, reason: string) => {
    if (post.reportedBy.includes(user.id)) {
      showToast('You have already reported this post.', 'info');
      return;
    }
    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id ? { ...p, reportedBy: [...p.reportedBy, user.id] } : p
      )
    );
    const newRep: ModerationReport = {
      id: `rep-${Date.now()}`,
      targetType: 'Post',
      targetId: post.id,
      targetSnippet: (post.title ? `${post.title}: ` : '') + post.content.slice(0, 80),
      reason,
      reportedAt: 'Just now',
      status: 'Pending',
      isAnonymousTarget: post.isAnonymous,
    };
    setReports((prev) => [newRep, ...prev]);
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
    const modCheck = checkContentModeration(text, keywordWords);
    const status: ModerationStatus = modCheck.flagged ? 'pending_review' : 'published';
    const msgId = `msg-${Date.now()}`;

    setCommunityMessages((prev) => [
      ...prev,
      {
        id: msgId,
        communityId,
        author: {
          id: user.id,
          displayName: user.displayName,
          initials: user.initials,
          avatarColor: user.avatarColor,
        },
        isAnonymous,
        text,
        fileName,
        imageUrl,
        replyTo,
        reactions: {},
        moderationStatus: status,
        reportedBy: [],
        timestamp: 'Just now',
      },
    ]);

    if (modCheck.flagged) {
      setReports((prev) => [
        {
          id: `rep-${Date.now()}`,
          targetType: 'Message',
          targetId: msgId,
          targetSnippet: text.slice(0, 80),
          reason: `Auto-flagged keyword(s): ${modCheck.matchedWords.join(', ')}`,
          reportedAt: 'Just now',
          status: 'Pending',
          isAnonymousTarget: isAnonymous,
        },
        ...prev,
      ]);
      showToast('Submitted for moderator review before appearing publicly.', 'warning');
    }
  };

  const handleReactCommunityMessage = (messageId: string, emoji: string) => {
    setCommunityMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? {
              ...m,
              reactions: {
                ...m.reactions,
                [emoji]: (m.reactions[emoji] ?? 0) + 1,
              },
            }
          : m
      )
    );
  };

  const handleReportCommunityMessage = (message: CommunityMessage) => {
    if (message.reportedBy.includes(user.id)) {
      showToast('You already reported this message.', 'info');
      return;
    }

    const nextReportedBy = [...message.reportedBy, user.id];
    const autoHidden = nextReportedBy.length >= 2;

    setCommunityMessages((prev) =>
      prev.map((m) =>
        m.id === message.id
          ? {
              ...m,
              reportedBy: nextReportedBy,
              moderationStatus: autoHidden ? 'pending_review' : m.moderationStatus,
            }
          : m
      )
    );
    setReports((prev) => [
      {
        id: `rep-${Date.now()}`,
        targetType: 'Message',
        targetId: message.id,
        targetSnippet: message.text.slice(0, 80),
        reason: autoHidden
          ? 'Auto-hidden after reaching report threshold'
          : 'Reported from community group channel',
        reportedAt: 'Just now',
        status: 'Pending',
        isAnonymousTarget: message.isAnonymous,
      },
      ...prev,
    ]);
    showToast(
      autoHidden
        ? 'Message hidden pending moderator review.'
        : 'Message reported to moderation queue.',
      'warning'
    );
  };

  const handleSelectMood = (mood: CampusMood) => {
    const prevMood = user.selectedMood;
    if (prevMood === mood) return;
    setMoodCounts((prev) => ({
      ...prev,
      ...(prevMood ? { [prevMood]: Math.max(0, prev[prevMood] - 1) } : {}),
      [mood]: prev[mood] + 1,
    }));
    setUser((prev) => ({ ...prev, selectedMood: mood }));
    if (!completedChallenges.includes('ch-4')) {
      setCompletedChallenges((prev) => [...prev, 'ch-4']);
    }
    showToast(`Campus mood updated: ${mood}`);
  };

  const handleCompleteChallenge = (id: string, title: string) => {
    if (completedChallenges.includes(id)) return;
    setCompletedChallenges((prev) => [...prev, id]);
    showToast(`Challenge completed: ${title}`);
  };

  const handleToggleBingoTile = (index: number) => {
    setBingoChecked((prev) =>
      prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index]
    );
  };

  const handleResetDemo = () => {
    window.localStorage.clear();
    setStoredUser(CURRENT_USER);
    setPosts(INITIAL_POSTS);
    setCommunities(INITIAL_COMMUNITIES);
    setCommunityMessages(INITIAL_COMMUNITY_MESSAGES);
    setKeywords(INITIAL_MODERATION_KEYWORDS);
    setAuditLogs(INITIAL_AUDIT_LOGS);
    setDoubts(INITIAL_DOUBTS);
    setNotes(INITIAL_NOTES);
    setStudyGroups(INITIAL_STUDY_GROUPS);
    setSeniorQuestions(INITIAL_SENIOR_QUESTIONS);
    setTeams(INITIAL_TEAMS);
    setLostFound(INITIAL_LOST_FOUND);
    setIdeas(INITIAL_IDEAS);
    setEvents(INITIAL_EVENTS);
    setOpenMic(INITIAL_OPEN_MIC);
    setNotifications(INITIAL_NOTIFICATIONS);
    setReports(INITIAL_REPORTS);
    setBlockedAuthors([]);
    setMoodCounts(CAMPUS_MOOD_BASE);
    showToast('Prototype demo data reset to defaults!');
  };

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
    >
      {activeSection === 'home' && (
        <HomePage
          user={user}
          posts={visiblePosts}
          onOpenComposer={openComposer}
          onAdminModeratePost={handleAdminModeratePost}
          onToggleLike={handleToggleLike}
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
          onSendCommunityMessage={handleSendCommunityMessage}
          onReactCommunityMessage={handleReactCommunityMessage}
          onReportCommunityMessage={handleReportCommunityMessage}
          onAdminModeratePost={handleAdminModeratePost}
          onOpenComposer={openComposer}
          onToggleLike={handleToggleLike}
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
          studyGroups={studyGroups}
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
            handleCompleteChallenge('ch-3', 'Upvote or answer 1 Study Hub doubt');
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
            handleCompleteChallenge('ch-3', 'Upvote or answer 1 Study Hub doubt');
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
          onDownloadNote={(noteId) => {
            setNotes((prev) =>
              prev.map((n) =>
                n.id === noteId ? { ...n, downloads: n.downloads + 1 } : n
              )
            );
            showToast('Note download started (demo UI)');
          }}
          onAddNote={(note) => {
            setNotes((prev) => [note, ...prev]);
            showToast('Note shared with Study Hub!');
          }}
          onToggleJoinGroup={(groupId) => {
            setStudyGroups((prev) =>
              prev.map((g) => {
                if (g.id !== groupId) return g;
                const nextJoined = !g.joined;
                showToast(
                  nextJoined ? `Joined ${g.name}!` : `Left ${g.name}`,
                  'info'
                );
                return {
                  ...g,
                  joined: nextJoined,
                  memberCount: nextJoined ? g.memberCount + 1 : g.memberCount - 1,
                };
              })
            );
          }}
          onAddStudyGroup={(grp) => {
            setStudyGroups((prev) => [grp, ...prev]);
            showToast(`Study group "${grp.name}" created!`);
          }}
          onNotify={(m) => showToast(m)}
        />
      )}

      {activeSection === 'discover' && (
        <DiscoverPage
          user={user}
          initialMode={subTabHint}
          posts={visiblePosts}
          doubts={doubts}
          events={events}
          seniorQuestions={seniorQuestions}
          teams={teams}
          lostFound={lostFound}
          ideas={ideas}
          openMic={openMic}
          moodCounts={moodCounts}
          completedChallenges={completedChallenges}
          pollVotesCount={pollVotesCount}
          bingoChecked={bingoChecked}
          onSelectMood={handleSelectMood}
          onCompleteChallenge={handleCompleteChallenge}
          onToggleBingoTile={handleToggleBingoTile}
          onAddSeniorQuestion={(q) => {
            setSeniorQuestions((prev) => [q, ...prev]);
            showToast(q.isAnonymous ? 'Question sent anonymously!' : 'Question posted!');
          }}
          onMarkHelpfulSenior={(qId, rId) => {
            setSeniorQuestions((prev) =>
              prev.map((sq) =>
                sq.id === qId
                  ? {
                      ...sq,
                      replies: sq.replies.map((r) =>
                        r.id === rId
                          ? {
                              ...r,
                              markedHelpful: !r.markedHelpful,
                              helpfulCount: r.markedHelpful
                                ? r.helpfulCount - 1
                                : r.helpfulCount + 1,
                            }
                          : r
                      ),
                    }
                  : sq
              )
            );
          }}
          onAddTeam={(t) => {
            setTeams((prev) => [t, ...prev]);
            showToast('Team listing published!');
          }}
          onToggleTeamInterest={(teamId) => {
            setTeams((prev) =>
              prev.map((t) =>
                t.id === teamId ? { ...t, interested: !t.interested } : t
              )
            );
            showToast('Team interest updated!');
          }}
          onAddLostFound={(item) => {
            setLostFound((prev) => [item, ...prev]);
            showToast(`${item.type} item listing added!`);
          }}
          onToggleLostResolved={(itemId) => {
            setLostFound((prev) =>
              prev.map((i) => (i.id === itemId ? { ...i, resolved: !i.resolved } : i))
            );
          }}
          onAddIdea={(idea) => {
            setIdeas((prev) => [idea, ...prev]);
            showToast('Campus idea submitted!');
          }}
          onVoteIdea={(ideaId) => {
            setIdeas((prev) =>
              prev.map((idea) =>
                idea.id === ideaId
                  ? {
                      ...idea,
                      votedByMe: !idea.votedByMe,
                      votes: idea.votedByMe ? idea.votes - 1 : idea.votes + 1,
                    }
                  : idea
              )
            );
          }}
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
          onAddOpenMic={(entry) => {
            setOpenMic((prev) => [entry, ...prev]);
            showToast('Creative piece shared to Open Mic!');
          }}
          onToggleOpenMicLike={(entryId) => {
            setOpenMic((prev) =>
              prev.map((e) =>
                e.id === entryId
                  ? {
                      ...e,
                      likedByMe: !e.likedByMe,
                      likes: e.likedByMe ? e.likes - 1 : e.likes + 1,
                    }
                  : e
              )
            );
          }}
          onNotify={(m) => showToast(m)}
        />
      )}

      {activeSection === 'calendar' && (
        <CalendarPage
          user={user}
          events={events}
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
          onAddEvent={(ev) => {
            setEvents((prev) => [ev, ...prev]);
            appendAuditLog('CREATE_EVENT', ev.id, `Published calendar event "${ev.title}".`);
            showToast('Campus event published!');
          }}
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
          onDownloadNote={(noteId) => {
            setNotes((prev) =>
              prev.map((n) =>
                n.id === noteId ? { ...n, downloads: n.downloads + 1 } : n
              )
            );
            showToast('Note download started (demo UI)');
          }}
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
            showToast('Profile settings saved');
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
          studyGroups={studyGroups}
          events={events}
          teams={teams}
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

      {activeSection === 'dev-admin' &&
        (isLocalDevHost() ? (
          <DevAdminLoginPage
            onActivateDevAdmin={() => {
              const nextRole = mockAuthService.setDevRole('admin');
              setSessionRole(nextRole);
              if (nextRole === 'admin') {
                setActiveSection('admin');
                window.history.replaceState(null, '', '/admin');
                showToast('Signed in to mock Admin session (dev only)', 'info');
              }
            }}
            onBackHome={() => navigate('home', undefined, true)}
          />
        ) : (
          <AccessDeniedPage
            onRedirectHome={() => navigate('home', undefined, true)}
          />
        ))}

      {activeSection === 'admin' && isAdminRole(user.role) && (
        <AdminPage
          posts={posts}
          reports={reports}
          events={events}
          keywords={keywords}
          auditLogs={auditLogs}
          onUpdateReportStatus={(id, status) => {
            setReports((prev) =>
              prev.map((r) => (r.id === id ? { ...r, status } : r))
            );
            appendAuditLog('UPDATE_REPORT', id, `Updated report status to ${status}.`);
            showToast(`Report marked as ${status}`, 'info');
          }}
          onModeratePost={handleAdminModeratePost}
          onAddKeyword={(word, severity) => {
            const kw: ModerationKeyword = {
              id: `kw-${Date.now()}`,
              word: word.toLowerCase(),
              severity,
              addedAt: 'Just now',
            };
            setKeywords((prev) => [kw, ...prev]);
            appendAuditLog('ADD_KEYWORD', kw.id, `Added keyword "${kw.word}" (${severity}).`);
            showToast(`Blocked keyword "${kw.word}" added`);
          }}
          onRemoveKeyword={(id) => {
            const target = keywords.find((k) => k.id === id);
            setKeywords((prev) => prev.filter((k) => k.id !== id));
            appendAuditLog('REMOVE_KEYWORD', id, `Removed keyword "${target?.word ?? id}".`);
            showToast('Keyword removed', 'info');
          }}
          onAddEvent={(ev) => {
            setEvents((prev) => [ev, ...prev]);
            appendAuditLog('CREATE_EVENT', ev.id, `Published event "${ev.title}".`);
            showToast('Campus event published!');
          }}
          onBroadcastAnnouncement={(title, content) => {
            const ann: CommunityPost = {
              id: `post-ann-${Date.now()}`,
              category: 'campus_voice',
              isAnonymous: false,
              realAuthorId: user.id,
              author: {
                id: 'admin-campus',
                name: 'Campus Announcements',
                handle: '@dlink.official',
                avatarColor: 'bg-[#0F172A] text-white',
                initials: 'DL',
                department: 'Student Affairs',
                year: 'Official',
                verified: true,
              },
              title,
              content,
              tags: ['Official', 'CampusUpdate'],
              timestamp: 'Just now',
              createdAtMs: Date.now(),
              likes: 1,
              shares: 0,
              comments: [],
              moderationStatus: 'published',
              reportedBy: [],
            };
            setPosts((prev) => [ann, ...prev]);
            appendAuditLog('BROADCAST_ANNOUNCEMENT', ann.id, `Broadcasted "${title}".`);
            showToast('Announcement broadcasted to Campus Feed!');
          }}
          onExitAdminMode={() => {
            const nextRole = mockAuthService.setDevRole('student');
            setSessionRole(nextRole);
            navigate('home', undefined, true);
            showToast('Switched back to Student view', 'info');
          }}
        />
      )}

      {/* Modals & Toast */}
      <CreatePostModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        user={user}
        initialCategory={composerPreset.category}
        initialAnonymous={composerPreset.anonymous}
        initialWithPoll={composerPreset.withPoll}
        communityId={composerPreset.communityId}
        communityName={composerPreset.communityName}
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
