import { useCallback, useEffect, useState } from 'react';
import {
  CAMPUS_MOOD_BASE,
  CURRENT_USER,
  INITIAL_EVENTS,
  INITIAL_IDEAS,
  INITIAL_LOST_FOUND,
  INITIAL_NOTIFICATIONS,
  INITIAL_NOTES,
  INITIAL_OPEN_MIC,
  INITIAL_POSTS,
  INITIAL_REPORTS,
  INITIAL_SENIOR_QUESTIONS,
  INITIAL_STUDY_GROUPS,
  INITIAL_TEAMS,
  INITIAL_DOUBTS,
} from './data/mockData';
import type {
  AppNotification,
  CampusEvent,
  CampusIdea,
  CampusMood,
  CommunityPost,
  LostFoundItem,
  ModerationReport,
  NavSection,
  OpenMicEntry,
  PostCategory,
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
import { AppLayout } from './layouts/AppLayout';
import { RightSidebar } from './components/RightSidebar';
import { CreatePostModal } from './components/CreatePostModal';
import { ReportModal } from './components/ReportModal';
import { ToastBanner, type ToastMessage } from './components/Toast';
import { HomePage } from './pages/HomePage';
import { CampusCommunityPage } from './features/campus-community/CampusCommunityPage';
import { FunZonePage } from './features/fun-zone/FunZonePage';
import { StudyHubPage } from './features/study-hub/StudyHubPage';
import { EngagementPage } from './features/engagement/EngagementPage';
import { StudentUtilitiesPage } from './features/student-utilities/StudentUtilitiesPage';
import { ProfilePage } from './pages/ProfilePage';
import { SearchPage } from './pages/SearchPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SavedPage } from './pages/SavedPage';
import { SettingsPage } from './pages/SettingsPage';
import { AdminPage } from './pages/AdminPage';
import { AccessDeniedPage } from './pages/AccessDeniedPage';
import { DevAdminLoginPage } from './pages/DevAdminLoginPage';

export function App() {
  const [sessionRole, setSessionRole] = useState<UserRole>(() =>
    mockAuthService.getInitialRole()
  );

  // Persisted domain states
  const [storedUser, setStoredUser] = useLocalStorage<UserProfile>(
    'dlink_user',
    CURRENT_USER
  );

  const authSession = mockAuthService.getSession(storedUser.id, sessionRole);
  const user: UserProfile = {
    ...storedUser,
    role: authSession.role,
  };

  const setUser = (
    updater: UserProfile | ((prev: UserProfile) => UserProfile)
  ) => {
    setStoredUser((prev) => {
      const currentWithRole: UserProfile = { ...prev, role: authSession.role };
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
  const [posts, setPosts] = useLocalStorage<CommunityPost[]>('dlink_posts', INITIAL_POSTS);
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
  const [events, setEvents] = useLocalStorage<CampusEvent[]>('dlink_events', INITIAL_EVENTS);
  const [openMic, setOpenMic] = useLocalStorage<OpenMicEntry[]>(
    'dlink_open_mic',
    INITIAL_OPEN_MIC
  );
  const [notifications, setNotifications] = useLocalStorage<AppNotification[]>(
    'dlink_notifications',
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
  const [joinedClubs, setJoinedClubs] = useLocalStorage<string[]>('dlink_clubs', [
    'Coding',
    'Photography',
  ]);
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
            window.history.replaceState(null, '', '/');
          }
        }
      }
    );
  }, [authSession.role]);

  const openComposer = (opts?: {
    category?: PostCategory;
    anonymous?: boolean;
    withPoll?: boolean;
  }) => {
    setComposerPreset(opts ?? {});
    setCreateOpen(true);
  };

  // Filter out blocked public authors
  const blockedIds = new Set(blockedAuthors.map((b) => b.id));
  const visiblePosts = posts.filter(
    (p) => p.isAnonymous || !p.author || !blockedIds.has(p.author.id)
  );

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
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
              ...p,
              comments: [
                ...p.comments,
                {
                  id: `c-${Date.now()}`,
                  isAnonymous,
                  ...(isAnonymous
                    ? {}
                    : {
                        author: {
                          id: user.id,
                          name: user.name,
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
                  replies: [],
                },
              ],
            }
          : p
      )
    );
    showToast(isAnonymous ? 'Anonymous comment added' : 'Comment posted');
  };

  const handleAddReply = (
    postId: string,
    commentId: string,
    content: string,
    isAnonymous: boolean
  ) => {
    setPosts((prev) =>
      prev.map((p) =>
        p.id === postId
          ? {
              ...p,
              comments: p.comments.map((c) =>
                c.id === commentId
                  ? {
                      ...c,
                      replies: [
                        ...c.replies,
                        {
                          id: `r-${Date.now()}`,
                          isAnonymous,
                          ...(isAnonymous
                            ? {}
                            : {
                                author: {
                                  id: user.id,
                                  name: user.name,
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
                        },
                      ],
                    }
                  : c
              ),
            }
          : p
      )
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
                      likes: c.likedByMe ? c.likes - 1 : c.likes + 1,
                    }
                  : c
              ),
            }
          : p
      )
    );
  };

  const handlePublishPost = (newPost: CommunityPost) => {
    setPosts((prev) => [newPost, ...prev]);
    showToast(
      newPost.isAnonymous
        ? 'Published anonymously — public identity hidden'
        : 'Published to DLink!'
    );
  };

  const handleSubmitReport = (post: CommunityPost, reason: string) => {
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
    showToast(`Blocked ${author.name}. You can manage blocks in Settings.`, 'info');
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

  const handleToggleClub = (club: string) => {
    const joined = joinedClubs.includes(club);
    setJoinedClubs((prev) =>
      joined ? prev.filter((c) => c !== club) : [...prev, club]
    );
    showToast(joined ? `Left ${club}` : `Joined ${club}!`, 'info');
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
    setUser(CURRENT_USER);
    setPosts(INITIAL_POSTS);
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
      searchQuery={searchQuery}
      onSearchSubmit={(q) => {
        setSearchQuery(q);
        if (q.trim() && !recentSearches.includes(q.trim())) {
          setRecentSearches((prev) => [q.trim(), ...prev].slice(0, 6));
        }
        navigate('search');
      }}
      onToggleDefaultAnonymous={() => {
        const next = !user.defaultAnonymous;
        setUser((prev) => ({ ...prev, defaultAnonymous: next }));
        showToast(
          next
            ? 'Default mode switched to Anonymous Student'
            : 'Default mode switched to Public Profile',
          'info'
        );
      }}
      onOpenCreateModal={() => openComposer()}
      rightSidebar={
        <RightSidebar
          activeSection={activeSection}
          user={user}
          events={events}
          studyGroups={studyGroups}
          moodCounts={moodCounts}
          joinedCommunities={joinedClubs}
          onSelectMood={handleSelectMood}
          onToggleCommunity={handleToggleClub}
          onNavigate={(sec) => navigate(sec)}
          onSearchTag={(tag) => {
            setSearchQuery(tag);
            navigate('search');
          }}
        />
      }
    >
      {activeSection === 'home' && (
        <HomePage
          user={user}
          posts={visiblePosts}
          onOpenComposer={openComposer}
          onNavigate={navigate}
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

      {activeSection === 'community' && (
        <CampusCommunityPage
          user={user}
          posts={visiblePosts}
          joinedClubs={joinedClubs}
          onToggleClub={handleToggleClub}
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

      {activeSection === 'fun-zone' && (
        <FunZonePage
          user={user}
          completedChallenges={completedChallenges}
          onCompleteChallenge={handleCompleteChallenge}
          bingoChecked={bingoChecked}
          onToggleBingoTile={handleToggleBingoTile}
          onNotify={(m) => showToast(m)}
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
                                  name: user.name,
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

      {activeSection === 'engagement' && (
        <EngagementPage
          user={user}
          posts={visiblePosts}
          doubts={doubts}
          events={events}
          moodCounts={moodCounts}
          completedChallenges={completedChallenges}
          pollVotesCount={pollVotesCount}
          onSelectMood={handleSelectMood}
        />
      )}

      {activeSection === 'utilities' && (
        <StudentUtilitiesPage
          user={user}
          initialTab={subTabHint}
          seniorQuestions={seniorQuestions}
          teams={teams}
          lostFound={lostFound}
          ideas={ideas}
          events={events}
          openMic={openMic}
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
                        ? ev.interestedCount - 1
                        : ev.interestedCount + 1,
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
          onUpdateReportStatus={(id, status) => {
            setReports((prev) =>
              prev.map((r) => (r.id === id ? { ...r, status } : r))
            );
            showToast(`Report marked as ${status}`, 'info');
          }}
          onRemovePost={(postId) => {
            setPosts((prev) => prev.filter((p) => p.id !== postId));
            showToast('Post removed by moderator', 'warning');
          }}
          onAddEvent={(ev) => {
            setEvents((prev) => [ev, ...prev]);
            showToast('Campus event published!');
          }}
          onBroadcastAnnouncement={(title, content) => {
            const ann: CommunityPost = {
              id: `post-ann-${Date.now()}`,
              isAnonymous: false,
              author: {
                id: 'admin-campus',
                name: 'Campus Announcements',
                handle: '@dlink.official',
                avatarColor: 'bg-slate-900 text-white',
                initials: 'DL',
                department: 'Student Affairs',
                year: 'Official',
                verified: true,
              },
              category: 'Events',
              title,
              content,
              tags: ['Official', 'CampusUpdate'],
              timestamp: 'Just now',
              createdAtMs: Date.now(),
              likes: 1,
              shares: 0,
              comments: [],
            };
            setPosts((prev) => [ann, ...prev]);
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
