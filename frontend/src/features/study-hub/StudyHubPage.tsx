import { MediaGallery } from '../../components/media/MediaGallery';
import { apiClient } from '../../services/api';
import { realtimeClient } from '../../services/realtime';
import { accountStorageKey } from '../../services/sessionStoragePolicy';
import { sessionBoundary } from '../../services/sessionBoundary';
import { createMutationLocks, clearSubmittedDraft } from '../../services/mutationOwnership';
import { canDispatchQueuedMutation } from '../../services/reactionOrdering';
import {
  applyExperienceReplyDelta,
  captureLikeRollbackTarget,
  createExperienceLikeSequencer,
  currentExperienceEventSeq,
  filterExperiencesAgainstDeletions,
  mergeExperienceReply,
  mergeExperienceReplyList,
  mergeRecoveredExperienceEngagement,
  nextExperienceEventSeq,
  reconcileVisibleExperiencesScoped,
} from '../../services/studyReconciliation';
import React, { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowBigUp,
  Award,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  Flag,
  Heart,
  HelpCircle,
  Loader2,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Send,
  Share2,
  Trash2,
} from 'lucide-react';
import type {
  StudyCategory,
  StudyDoubt,
  StudyExperience,
  StudyExperienceCategory,
  StudyExperienceReply,
  StudyNote,
  UserProfile,
} from '../../types';
import {
  AuthorIdentity,
  IdentitySelectorPill,
} from '../anonymous-system/IdentityBadge';
import { ShareSheetModal } from '../../components/ShareSheetModal';
import BouncingDotTabs from '../../components/ui/BouncingDotTabs';
import { GlassComposerPopover } from '../../components/ui/GlassComposerPopover';
import LabelInput from '../../components/ui/LabelInput';
import { useKeyboardOpen } from '../../hooks/useKeyboardOpen';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { isBackendConfigured } from '../../services/api';
import { authStorage } from '../../features/auth/mockAuth';
import { sharePost, type SharePayload } from '../../utils/share';
import { cn } from '../../utils/cn';
import { useViewState } from '../../hooks/useNavigationState';

type StudyTab = 'experiences' | 'doubts';
type DoubtStatusFilter = 'All' | 'Unanswered' | 'Solved';

const EXPERIENCE_CATEGORIES: StudyExperienceCategory[] = [
  'Exam Prep',
  'Lab Viva',
  'Placements',
];

const INITIAL_EXPERIENCES: StudyExperience[] = [
  {
    id: 'exp-1',
    category: 'Exam Prep',
    title: 'How I scored 9.4 in DBMS & OS Midsems in 4 days',
    courseOrTopic: 'CS301 • DBMS & OS',
    content:
      'Focus 70% on previous year question papers (PYQs) and draw clean B+ tree / deadlock diagrams. Diagrams alone fetch 30% of the partial marks even when time is tight.',
    isAnonymous: false,
    authorId: 'u-2',
    author: {
      id: 'u-2',
      name: 'Diya Krishnan',
      handle: '@diya.k',
      avatarColor: 'bg-emerald-600 text-white',
      initials: 'DK',
      department: 'CSE',
      year: '3rd Year',
      verified: true,
    },
    timestamp: '3h ago',
    likes: 48,
    likedByMe: false,
  },
  {
    id: 'exp-2',
    category: 'Lab Viva',
    title: 'COA & Digital Logic Viva Survival Checklist',
    courseOrTopic: 'EC204 • Lab Viva',
    content:
      'Review pin diagrams, truth tables for flip-flops, and why you chose a specific resistor value. Professors almost always ask "what happens if we swap X with Y?".',
    isAnonymous: true,
    timestamp: '1d ago',
    likes: 34,
    likedByMe: false,
  },
  {
    id: 'exp-3',
    category: 'Placements',
    title: 'Campus SDE Internship OA & Technical Round Breakdown',
    courseOrTopic: 'Placements • DSA & Core CS',
    content:
      'Medium LeetCode trees + sliding window covered 80% of the OA. In interviews, clearly walking through brute-force first and then optimizing mattered more than rushing to code.',
    isAnonymous: false,
    authorId: 'u-1',
    author: {
      id: 'u-1',
      name: 'Aarav Mehta',
      handle: '@aarav.m',
      avatarColor: 'bg-indigo-600 text-white',
      initials: 'AM',
      department: 'CSE',
      year: '4th Year',
      verified: true,
    },
    timestamp: '2d ago',
    likes: 62,
    likedByMe: false,
  },
];

function doubtTime({ createdAt, timestamp }: { createdAt?: string; timestamp: string }) {
  if (!createdAt) return { timestamp };
  const date = new Date(/^\d{4}-\d{2}-\d{2}T[\d:.]+$/.test(createdAt) ? createdAt + 'Z' : createdAt);
  if (!Number.isFinite(date.getTime())) return { timestamp };
  const now = new Date();
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  const days = Math.floor(minutes / 1440);
  const label = minutes < 1 ? 'Just now'
    : minutes < 60 ? minutes + 'm'
    : minutes < 1440 ? Math.floor(minutes / 60) + 'h'
    : days < 7 ? days + 'd'
    : date.toLocaleDateString(undefined, {
        day: 'numeric', month: 'short',
        year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
      });
  return { timestamp: label, timestampTitle: date.toLocaleString() };
}

interface StudyHubPageProps {
  user: UserProfile;
  searchQuery?: string;
  initialTab?: string;
  loadStatus?: 'loading' | 'ready' | 'error';
  doubts: StudyDoubt[];
  notes?: StudyNote[];
  onAddDoubt: (doubt: StudyDoubt) => Promise<string | undefined>;
  onAddDoubtAnswer: (doubtId: string, content: string, isAnonymous: boolean) => Promise<boolean>;
  onUpvoteAnswer: (doubtId: string, answerId: string) => void;
  onMarkUsefulAnswer: (doubtId: string, answerId: string) => void;
  onToggleDoubtSolved: (doubtId: string) => void;
  onDeleteDoubt?: (doubtId: string) => void;
  onDeleteDoubtAnswer?: (doubtId: string, answerId: string) => void;
  onToggleSaveNote?: (noteId: string) => void;
  onDownloadNote?: (noteId: string) => void;
  onReportNote?: (note: StudyNote) => void;
  onReportContent?: (payload: {
    targetType:
      | 'Post'
      | 'Comment'
      | 'Resource'
      | 'StudyExperience'
      | 'StudyExperienceReply'
      | 'StudyDoubt'
      | 'DoubtAnswer';
    targetId: string;
    targetSnippet: string;
    isAnonymousTarget: boolean;
  }) => void;
  onAddNote?: (note: StudyNote) => void;
}

const StudyHubTabBar: React.FC<{
  activeTab: StudyTab;
  onSelectTab: (tab: StudyTab) => void;
  prefersReducedMotion: boolean;
}> = React.memo(({ activeTab, onSelectTab, prefersReducedMotion }) => {
  const [uiTab, setUiTab] = useState<StudyTab>(activeTab);
  const lastActiveRef = useRef<StudyTab>(activeTab);
  const pendingTapRef = useRef<StudyTab | null>(null);

  useEffect(() => {
    if (pendingTapRef.current !== null) {
      if (activeTab === pendingTapRef.current) {
        pendingTapRef.current = null;
        lastActiveRef.current = activeTab;
      }
      return;
    }
    if (activeTab !== lastActiveRef.current) {
      lastActiveRef.current = activeTab;
      setUiTab(activeTab);
    }
  }, [activeTab]);

  return (
    <div className="flex justify-center px-1">
      <LayoutGroup id="studyhub-tabs">
        <div
          role="tablist"
          aria-label="Study Experience and Doubt Hub"
          className="relative grid w-full max-w-[340px] sm:max-w-sm mx-auto grid-cols-2 rounded-full border border-black/[0.08] bg-[#F5F3EE] p-1"
        >
          {[
            {
              id: 'experiences' as const,
              label: 'Study Experience',
              icon: BookOpen,
            },
            {
              id: 'doubts' as const,
              label: 'Doubt Hub',
              icon: HelpCircle,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = uiTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => {
                  if (tab.id !== uiTab) {
                    pendingTapRef.current = tab.id;
                    setUiTab(tab.id);
                    startTransition(() => {
                      onSelectTab(tab.id);
                    });
                  }
                }}
                className={cn(
                  'relative inline-flex items-center justify-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs sm:text-sm font-semibold cursor-pointer',
                  active ? 'text-white' : 'text-[#52525B] hover:text-[#18181B]'
                )}
              >
                {active && (
                  <motion.span
                    layoutId="studyhub-main-segment"
                    transition={
                      prefersReducedMotion
                        ? { duration: 0 }
                        : { type: 'spring', stiffness: 340, damping: 32 }
                    }
                    className="absolute inset-0 z-0 rounded-full bg-[#20211F] shadow-xs will-change-transform"
                  />
                )}
                <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" />
                <span className="relative z-10 truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>
      </LayoutGroup>
    </div>
  );
});

export const StudyHubPage: React.FC<StudyHubPageProps> = ({
  user,
  searchQuery = '',
  initialTab,
  loadStatus = 'ready',
  doubts,
  onAddDoubt,
  onAddDoubtAnswer,
  onUpvoteAnswer,
  onMarkUsefulAnswer,
  onToggleDoubtSolved,
  onDeleteDoubt,
  onDeleteDoubtAnswer,
  onReportContent,
}) => {
  const [activeTab, setActiveTab] = useViewState<StudyTab>('study-hub:tab',
    initialTab === 'doubts' ? 'doubts' : 'experiences'
  );

  // Open three-dots menu state
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  // 1. Study Experience state (empty in authenticated mode; sample items only in local demo)
  const hasRealBackend = isBackendConfigured() && Boolean(authStorage.getToken());
  const [experiences, setExperiences] = useLocalStorage<StudyExperience[]>(
    'dlink_v1_study_experiences',
    []
  );
  const [serverExperiences, setServerExperiences] = useState<StudyExperience[] | null>(null);
  const [expLoading, setExpLoading] = useState(false);
  const [expLoadingMore, setExpLoadingMore] = useState(false);
  const [expHasMore, setExpHasMore] = useState(false);
  const [expNextCursor, setExpNextCursor] = useState<{ beforeCreatedAt: string; beforeId: string } | null>(null);
  const [postingExp, setPostingExp] = useState(false);
  const [expNotice, setExpNotice] = useState<string | null>(null);
  const [expandedExpContent, setExpandedExpContent] = useState<Record<string, boolean>>({});
  const [selectedExp, setSelectedExp] = useState<StudyExperience | null>(null);
  const [expReplies, setExpReplies] = useState<StudyExperienceReply[]>([]);
  const [expRepliesLoading, setExpRepliesLoading] = useState(false);
  const [expRepliesHasMore, setExpRepliesHasMore] = useState(false);
  const [expRepliesCursor, setExpRepliesCursor] = useState<{ afterCreatedAt: string; afterId: string } | null>(null);
  const [expRepliesTotal, setExpRepliesTotal] = useState(0);
  const [expReplyInput, setExpReplyInput] = useState('');
  const [expReplyAnon, setExpReplyAnon] = useState(user.defaultAnonymous);
  // B01: Track posting ownership per Experience ID so switching A->B never locks B's composer.
  const [expReplyPostingById, setExpReplyPostingById] = useState<Record<string, boolean>>({});
  const expReplyPosting = Boolean(selectedExp && expReplyPostingById[selectedExp.id]);
  const [expReplyNotice, setExpReplyNotice] = useState<string | null>(null);
  const [expandedReplyContent, setExpandedReplyContent] = useState<Record<string, boolean>>({});
  const expReqSeqRef = useRef(0);
  const expLoadMoreLockRef = useRef(false);
  // B04: Monotonic non-reusable like sequencer + per-experience serialization chain.
  const expLikeSequencerRef = useRef(createExperienceLikeSequencer());
  const expLikeChainRef = useRef<Map<string, Promise<void>>>(new Map());
  const expSessionEpochRef = useRef(0);
  const expActiveUserIdRef = useRef(user.id);
  useEffect(() => {
    if (expActiveUserIdRef.current !== user.id) {
      expActiveUserIdRef.current = user.id;
      expSessionEpochRef.current += 1;
      expRefreshSeqRef.current += 1;
      expLikeSequencerRef.current.clearAll();
      expLikeChainRef.current.clear();
    }
  }, [user.id]);
  useEffect(() => {
    return () => {
      expSessionEpochRef.current += 1;
      expRefreshSeqRef.current += 1;
    };
  }, []);
  const expOwnedIdsRef = useRef<Set<string>>(new Set());
  const expScrollPosRef = useRef<number>(0);
  const expRefreshSeqRef = useRef(0);
  const expLastAppliedRecoveryIdRef = useRef(0);
  const expDeletedAtRef = useRef<Map<string, number>>(new Map());
  const expDeletedSeqRef = useRef<Map<string, number>>(new Map());
  const expLikeRevRef = useRef<Map<string, number>>(new Map());
  const expLikedByMeRevRef = useRef<Map<string, number>>(new Map());
  const expReplyCountRevRef = useRef<Map<string, number>>(new Map());
  const recordBoundedRev = (map: Map<string, number>, id: string, seq: number) => {
    if (map.has(id)) {
      map.delete(id);
    } else if (map.size >= 500) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    map.set(id, seq);
  };
  const expLastScopeChangeAtRef = useRef<number>(0);
  // F07: Track current filter/search/viewer key in a ref so async reconnect callbacks never read stale closure values.
  const activeFilterKeyRef = useRef<string>('');
  // F03/F07: Track detail selection ownership and seen/deleted reply IDs to avoid
  // double-counting and stale cross-experience updates.
  const selectedExpRef = useRef<StudyExperience | null>(null);
  selectedExpRef.current = selectedExp;
  const serverExperiencesRef = useRef<StudyExperience[] | null>(null);
  serverExperiencesRef.current = serverExperiences;
  const detailReqSeqRef = useRef(0);
  const detailAbortRef = useRef<AbortController | null>(null);
  const seenReplyIdsRef = useRef<Set<string>>(new Set());
  const deletedReplyIdsRef = useRef<Set<string>>(new Set());
  const recordBounded = (set: Set<string>, id: string) => {
    if (set.size >= 1000) {
      const oldest = set.values().next().value;
      if (oldest !== undefined) set.delete(oldest);
    }
    set.add(id);
  };

  const [expFilter, setExpFilter] = useViewState<'All' | StudyExperienceCategory>('study-hub:experience-filter', 'All');
  const [expModalOpen, setExpModalOpen] = useState(false);
  const [expCategory, setExpCategory] = useState<StudyExperienceCategory>('Exam Prep');
  const [experienceError, setExperienceError] = useState<string | null>(null);
  const [expTitle, setExpTitle] = useState('');
  const [expCourse, setExpCourse] = useState('');
  const [expContent, setExpContent] = useState('');
  const [expAnon, setExpAnon] = useState(user.defaultAnonymous);

  const mapServerAuthor = (rawAuthor: any) => {
    if (!rawAuthor) return undefined;
    const name = rawAuthor.displayName || 'Student';
    const initials = name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p: string) => p[0]?.toUpperCase() || '')
      .join('') || 'S';
    return {
      id: rawAuthor.id,
      name,
      handle: rawAuthor.handle || `@${String(rawAuthor.id || 'student').slice(0, 8)}`,
      avatarColor: '#6366f1',
      avatarId: rawAuthor.avatarId ?? null,
      initials,
      department: rawAuthor.department || '',
      year: rawAuthor.year || '',
      verified: Boolean(rawAuthor.verified),
    };
  };

  const mapServerExperience = (raw: any): StudyExperience => {
    const isAnon = Boolean(raw.isAnonymous);
    const isOwn = Boolean(raw.isOwn || expOwnedIdsRef.current.has(raw.id));
    if (isOwn && raw.id) expOwnedIdsRef.current.add(raw.id);
    const author = isAnon || !raw.author ? undefined : mapServerAuthor(raw.author);
    return {
      id: raw.id,
      category: (raw.category || 'Exam Prep') as StudyExperienceCategory,
      title: raw.title,
      courseOrTopic: raw.topic || undefined,
      content: raw.content,
      isAnonymous: isAnon,
      isOwn,
      authorId: isOwn ? user.id : undefined,
      ...(author ? { author } : {}),
      timestamp: raw.createdAt ? new Date(raw.createdAt).toLocaleDateString() : 'Today',
      createdAt: raw.createdAt || undefined,
      likes: Math.max(0, Number(raw.likes || 0)),
      likedByMe: Boolean(raw.liked),
      replyCount: Math.max(0, Number(raw.replyCount || 0)),
      moderationStatus: raw.moderationStatus || 'PUBLISHED',
    };
  };

  const mapServerReply = (raw: any): StudyExperienceReply => {
    const isAnon = Boolean(raw.isAnonymous);
    const isOwn = Boolean(raw.isOwn);
    const author = isAnon || !raw.author ? undefined : mapServerAuthor(raw.author);
    return {
      id: raw.id,
      experienceId: raw.experienceId,
      content: raw.content,
      isAnonymous: isAnon,
      isOwn,
      createdAt: raw.createdAt || new Date().toISOString(),
      ...(author ? { author } : {}),
    };
  };

  // Debounced server-side search & category query for Study Experiences (A07)
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const [debouncedExpSearch, setDebouncedExpSearch] = useState(searchQuery.trim());
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedExpSearch(searchQuery.trim()), 250);
    return () => window.clearTimeout(t);
  }, [searchQuery]);

  // Reset account-scoped state when viewer changes (A01, A06, A09)
  const viewerIdRef = useRef(user.id);
  useEffect(() => {
    if (viewerIdRef.current !== user.id) {
      viewerIdRef.current = user.id;
      expOwnedIdsRef.current.clear();
      expLikeSequencerRef.current.clearAll();
      expLikeChainRef.current.clear();
      setExpReplyPostingById({});
      setServerExperiences(hasRealBackend ? null : []);
      setSelectedExp(null);
      setExpReplies([]);
      setExpHasMore(false);
      setExpNextCursor(null);
      setExperienceError(null);
      setExpNotice(null);
    }
  }, [user.id, hasRealBackend]);

  useEffect(() => {
    if (!hasRealBackend) return;
    const seq = ++expReqSeqRef.current;
    let cancelled = false;
    setExpLoading(true);
    setExperienceError(null);
    apiClient
      .listExperiences({
        category: expFilter !== 'All' ? expFilter : undefined,
        q: debouncedExpSearch || undefined,
        limit: 30,
      })
      .then((res) => {
        if (cancelled || seq !== expReqSeqRef.current) return;
        const incoming = (res.experiences || []).map(mapServerExperience);
        setServerExperiences((prev) => {
          // Preserve any newer realtime creation received while this initial GET was in flight.
          if (!prev || prev.length === 0) return incoming;
          const byId = new Map(incoming.map((x) => [x.id, x]));
          const merged = incoming.map((item) => {
            const cur = prev.find((p) => p.id === item.id);
            if (!cur) return item;
            const pendingLike = expLikeSequencerRef.current.hasPending(item.id);
            return {
              ...item,
              isOwn: Boolean(item.isOwn || cur.isOwn),
              authorId: item.isOwn || cur.isOwn ? user.id : undefined,
              likes: pendingLike ? cur.likes : item.likes,
              likedByMe: pendingLike ? cur.likedByMe : item.likedByMe,
            };
          });
          // Only preserve local items that match current filter/search when initial head fetch.
          if (expFilter === 'All' && !debouncedExpSearch) {
            for (const cur of prev) {
              if (!byId.has(cur.id)) merged.unshift(cur);
            }
          }
          return merged;
        });
        setExpHasMore(Boolean(res.hasMore));
        setExpNextCursor(res.nextCursor ?? null);
      })
      .catch(() => {
        if (!cancelled && seq === expReqSeqRef.current) {
          setExperienceError('Unable to load campus experiences right now.');
        }
      })
      .finally(() => {
        if (!cancelled && seq === expReqSeqRef.current) setExpLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [hasRealBackend, expFilter, debouncedExpSearch, user.id]);

  activeFilterKeyRef.current = `${expFilter}:${debouncedExpSearch}:${user.id}`;
  useEffect(() => {
    // H03 / S01: Invalidate any in-flight reconnect refresh on filter/search/account change (including A -> B -> A).
    expRefreshSeqRef.current += 1;
    expLastScopeChangeAtRef.current = Date.now();
  }, [expFilter, debouncedExpSearch, user.id]);
  // Realtime subscriptions + authoritative reconnect visibility merge (F02, F03, F04, F07)
  useEffect(() => {
    if (!hasRealBackend) return;
    const onRefresh = (ev: Event) => {
      const data = (ev as CustomEvent<any>).detail;
      if (!Array.isArray(data?.experiences)) return;
      const requestedAt = typeof data.__requestedAt === 'number' ? data.__requestedAt : Date.now();
      // S01: Reject stale recovery dispatched BEFORE a filter/search/account change.
      if (requestedAt < expLastScopeChangeAtRef.current) return;
      // FH05 R01: Reject an older recovery request resolving after a newer recovery already applied.
      const recoveryId = typeof data.__recoveryId === 'number' ? data.__recoveryId : undefined;
      if (recoveryId !== undefined && recoveryId < expLastAppliedRecoveryIdRef.current) return;
      const myRefreshSeq = ++expRefreshSeqRef.current;
      const myFilterKey = activeFilterKeyRef.current;
      const refreshStartEventSeq =
        typeof data.__startEventSeq === 'number' ? data.__startEventSeq : currentExperienceEventSeq();
      // S01 / P01: Never resurrect an Experience deleted at or after this recovery request was dispatched.
      const incoming = filterExperiencesAgainstDeletions(
        data.experiences.map(mapServerExperience) as StudyExperience[],
        requestedAt,
        refreshStartEventSeq,
        expDeletedAtRef.current,
        expDeletedSeqRef.current,
      );
      const currentSnap = serverExperiencesRef.current ?? [];
      const headIds = new Set(incoming.map((x: StudyExperience) => x.id));
      const deepIds = currentSnap.filter((x) => !headIds.has(x.id)).map((x) => x.id);
      const openIdAtStart = selectedExpRef.current?.id;
      const idsToCheck =
        openIdAtStart && !headIds.has(openIdAtStart) && !deepIds.includes(openIdAtStart)
          ? [...deepIds, openIdAtStart]
          : deepIds;

      const applyMerge = (
        checkedIds: Set<string>,
        confirmedRemovedIds: Set<string>,
        replyCounts?: Record<string, number>,
      ) => {
        if (myRefreshSeq !== expRefreshSeqRef.current) return;
        if (myFilterKey !== activeFilterKeyRef.current) return;
        if (recoveryId !== undefined && recoveryId < expLastAppliedRecoveryIdRef.current) return;
        if (recoveryId !== undefined) {
          expLastAppliedRecoveryIdRef.current = Math.max(expLastAppliedRecoveryIdRef.current, recoveryId);
        }
        // P01: Re-filter incoming inside applyMerge so deletions arriving during checkExperienceVisibility cannot resurrect items.
        const freshIncoming = filterExperiencesAgainstDeletions(
          incoming,
          requestedAt,
          refreshStartEventSeq,
          expDeletedAtRef.current,
          expDeletedSeqRef.current,
        );
        setServerExperiences((prev) => {
          const base = prev ?? [];
          const byId = new Map(base.map((x) => [x.id, x]));
          const engRevs = {
            likesRev: expLikeRevRef.current,
            likedByMeRev: expLikedByMeRevRef.current,
            replyCountRev: expReplyCountRevRef.current,
          };
          const mergedHead = freshIncoming.map((item: StudyExperience) =>
            mergeRecoveredExperienceEngagement(
              item,
              byId.get(item.id),
              refreshStartEventSeq,
              engRevs,
              replyCounts ? replyCounts[item.id] : undefined,
              user.id,
            ),
          );
          // B02 / F01: Only remove IDs explicitly checked AND confirmed removed, and never
          // overwrite newer realtime reply counts on retained deep-page items.
          const mergedHeadIds = new Set(mergedHead.map((x: StudyExperience) => x.id));
          const safeReplyCounts = replyCounts
            ? Object.fromEntries(
                Object.entries(replyCounts).filter(
                  ([eid]) => (expReplyCountRevRef.current.get(eid) ?? 0) <= refreshStartEventSeq,
                ),
              )
            : undefined;
          const retainedDeep = reconcileVisibleExperiencesScoped(
            base.filter((x) => !mergedHeadIds.has(x.id)),
            checkedIds,
            confirmedRemovedIds,
            safeReplyCounts,
          );
          return [...mergedHead, ...retainedDeep];
        });
        const openId = selectedExpRef.current?.id;
        const openDelSeq = openId ? expDeletedSeqRef.current.get(openId) : undefined;
        if (
          openId &&
          ((checkedIds.has(openId) && confirmedRemovedIds.has(openId)) ||
            (openDelSeq !== undefined && openDelSeq > refreshStartEventSeq))
        ) {
          setSelectedExp(null);
          setExpReplies([]);
          setExpNotice('This experience is no longer available.');
        }
      };

      if (idsToCheck.length === 0) {
        applyMerge(new Set(), new Set(), undefined);
        return;
      }
      // Batched authoritative visibility check for previously loaded deep pages (F02 / B02).
      apiClient
        .checkExperienceVisibility(idsToCheck)
        .then((vis) => {
          applyMerge(
            new Set(vis.checkedIds || []),
            new Set(vis.removedIds || []),
            vis.replyCounts,
          );
        })
        .catch(() => {
          // Failed check must never be treated as deletion.
          applyMerge(new Set(), new Set(), undefined);
        });
    };
    window.addEventListener('dlink:study-experiences-refresh', onRefresh);
    const unsubCreated = realtimeClient.subscribe<{ id?: string; experience?: any }>(
      'study:experience_created',
      (ev) => {
        if (!ev?.experience?.id) return;
        // P01: Newer authoritative create/restore clears any stale deletion tombstone.
        nextExperienceEventSeq();
        expDeletedAtRef.current.delete(ev.experience.id);
        expDeletedSeqRef.current.delete(ev.experience.id);
        const mapped = mapServerExperience(ev.experience);
        setServerExperiences((prev) => {
          const list = prev ?? [];
          const existing = list.find((x) => x.id === mapped.id);
          if (existing) {
            return list.map((x) =>
              x.id === mapped.id
                ? { ...mapped, isOwn: Boolean(x.isOwn || mapped.isOwn), authorId: x.isOwn || mapped.isOwn ? user.id : undefined }
                : x
            );
          }
          return [mapped, ...list];
        });
      }
    );
    const unsubOwned = realtimeClient.subscribe<{ id?: string; isOwn?: boolean }>(
      'study:experience_owned',
      (ev) => {
        if (!ev?.id) return;
        expOwnedIdsRef.current.add(ev.id);
        setServerExperiences((prev) =>
          prev ? prev.map((x) => (x.id === ev.id ? { ...x, isOwn: true, authorId: user.id } : x)) : prev
        );
      }
    );
    const unsubDeleted = realtimeClient.subscribe<{ id?: string }>('study:experience_deleted', (ev) => {
      if (!ev?.id) return;
      // S01 / P01: Record bounded deletion timestamp AND monotonic event seq so in-flight visibility checks cannot resurrect removed items.
      const delSeq = nextExperienceEventSeq();
      if (expDeletedAtRef.current.size >= 500) {
        const oldest = expDeletedAtRef.current.keys().next().value;
        if (oldest !== undefined) expDeletedAtRef.current.delete(oldest);
      }
      if (expDeletedSeqRef.current.size >= 500) {
        const oldest = expDeletedSeqRef.current.keys().next().value;
        if (oldest !== undefined) expDeletedSeqRef.current.delete(oldest);
      }
      expDeletedAtRef.current.set(ev.id, Date.now());
      expDeletedSeqRef.current.set(ev.id, delSeq);
      setServerExperiences((prev) => (prev ? prev.filter((x) => x.id !== ev.id) : prev));
      setSelectedExp((cur) => (cur?.id === ev.id ? null : cur));
    });
    const unsubLike = realtimeClient.subscribe<{ id?: string; likes?: number }>(
      'study:experience_like_updated',
      (ev) => {
        if (!ev?.id || typeof ev.likes !== 'number') return;
        const safeLikes = Math.max(0, ev.likes);
        // F01: Record monotonic field revision so delayed visibility/head recovery cannot revert this like count.
        recordBoundedRev(expLikeRevRef.current, ev.id, nextExperienceEventSeq());
        setServerExperiences((prev) =>
          prev ? prev.map((x) => (x.id === ev.id ? { ...x, likes: safeLikes } : x)) : prev
        );
        setSelectedExp((cur) => (cur && cur.id === ev.id ? { ...cur, likes: safeLikes } : cur));
      }
    );
    const unsubReplyCreated = realtimeClient.subscribe<{ experienceId?: string; reply?: any }>(
      'study:experience_reply_created',
      (ev) => {
        if (!ev?.experienceId || !ev?.reply?.id) return;
        if (deletedReplyIdsRef.current.has(ev.reply.id)) return;
        const mapped = mapServerReply(ev.reply);
        // F03: Increment replyCount exactly once per unique reply ID.
        const isNewReply = !seenReplyIdsRef.current.has(mapped.id);
        if (isNewReply) {
          recordBounded(seenReplyIdsRef.current, mapped.id);
          recordBoundedRev(expReplyCountRevRef.current, ev.experienceId, nextExperienceEventSeq());
          setServerExperiences((prev) => applyExperienceReplyDelta(prev, ev.experienceId!, 1));
          setSelectedExp((cur) =>
            cur && cur.id === ev.experienceId
              ? { ...cur, replyCount: Math.max(0, (cur.replyCount ?? 0) + 1) }
              : cur,
          );
          if (selectedExpRef.current?.id === ev.experienceId) {
            setExpRepliesTotal((t) => t + 1);
          }
        }
        // F04 / B03: Ignore already-deleted replies so delayed creates cannot resurrect them.
        if (deletedReplyIdsRef.current.has(mapped.id)) return;
        if (selectedExpRef.current?.id === ev.experienceId) {
          setExpReplies((prev) => mergeExperienceReply(prev, mapped).replies);
        }
      }
    );
    const unsubReplyDeleted = realtimeClient.subscribe<{ experienceId?: string; replyId?: string }>(
      'study:experience_reply_deleted',
      (ev) => {
        if (!ev?.experienceId || !ev?.replyId) return;
        // F03: Decrement replyCount exactly once per deleted reply ID.
        const alreadyDeleted = deletedReplyIdsRef.current.has(ev.replyId);
        if (!alreadyDeleted) {
          recordBounded(deletedReplyIdsRef.current, ev.replyId);
          seenReplyIdsRef.current.delete(ev.replyId);
          recordBoundedRev(expReplyCountRevRef.current, ev.experienceId, nextExperienceEventSeq());
          setServerExperiences((prev) => applyExperienceReplyDelta(prev, ev.experienceId!, -1));
          setSelectedExp((cur) =>
            cur && cur.id === ev.experienceId
              ? { ...cur, replyCount: Math.max(0, (cur.replyCount ?? 0) - 1) }
              : cur,
          );
          if (selectedExpRef.current?.id === ev.experienceId) {
            setExpRepliesTotal((t) => Math.max(0, t - 1));
          }
        }
        if (selectedExpRef.current?.id === ev.experienceId) {
          setExpReplies((prev) => prev.filter((r) => r.id !== ev.replyId));
        }
      }
    );
    return () => {
      window.removeEventListener('dlink:study-experiences-refresh', onRefresh);
      unsubCreated();
      unsubOwned();
      unsubDeleted();
      unsubLike();
      unsubReplyCreated();
      unsubReplyDeleted();
    };
  }, [hasRealBackend, user.id, selectedExp?.id]);

  // Direct link support: /study-hub?exp=<id> (A08)
  useEffect(() => {
    if (!hasRealBackend) return;
    try {
      const sp = new URLSearchParams(window.location.search);
      const deepExpId = sp.get('exp');
      if (!deepExpId) return;
      apiClient
        .getExperience(deepExpId)
        .then((res) => {
          if (res?.experience) {
            const mapped = mapServerExperience(res.experience);
            setActiveTab('experiences');
            openExperienceDetail(mapped);
          }
        })
        .catch(() => {
          setExperienceError('That study experience is unavailable or has been removed.');
        });
    } catch {
      // Ignore malformed URLs
    }
  }, [hasRealBackend]);

  const handleLoadMoreExperiences = () => {
    if (!hasRealBackend || !expHasMore || !expNextCursor || expLoadMoreLockRef.current) return;
    const seq = expReqSeqRef.current;
    const cursorSnapshot = expNextCursor;
    expLoadMoreLockRef.current = true;
    setExpLoadingMore(true);
    apiClient
      .listExperiences({
        category: expFilter !== 'All' ? expFilter : undefined,
        q: debouncedExpSearch || undefined,
        limit: 30,
        beforeCreatedAt: cursorSnapshot.beforeCreatedAt,
        beforeId: cursorSnapshot.beforeId,
      })
      .then((res) => {
        if (seq !== expReqSeqRef.current) return;
        const incoming = (res.experiences || []).map(mapServerExperience);
        // Guard against cursor loop
        const nextCur = res.nextCursor ?? null;
        const sameCursor =
          nextCur &&
          nextCur.beforeCreatedAt === cursorSnapshot.beforeCreatedAt &&
          nextCur.beforeId === cursorSnapshot.beforeId;
        setServerExperiences((prev) => {
          const list = prev ?? [];
          const seen = new Set(list.map((x) => x.id));
          const appended = incoming.filter((x) => !seen.has(x.id));
          return appended.length > 0 ? [...list, ...appended] : list;
        });
        setExpHasMore(Boolean(res.hasMore && nextCur && !sameCursor && incoming.length > 0));
        setExpNextCursor(sameCursor ? null : nextCur);
      })
      .catch(() => {
        if (seq === expReqSeqRef.current) {
          setExperienceError('Unable to load more experiences right now.');
        }
      })
      .finally(() => {
        expLoadMoreLockRef.current = false;
        setExpLoadingMore(false);
      });
  };

  const openExperienceDetail = (exp: StudyExperience) => {
    detailAbortRef.current?.abort();
    const ac = new AbortController();
    detailAbortRef.current = ac;
    const seq = ++detailReqSeqRef.current;
    const targetId = exp.id;
    expScrollPosRef.current = window.scrollY;
    setSelectedExp(exp);
    setExpReplies([]);
    setExpRepliesHasMore(false);
    setExpRepliesCursor(null);
    setExpRepliesTotal(exp.replyCount ?? 0);
    setExpReplyInput('');
    setExpReplyNotice(null);
    if (!hasRealBackend) return;
    setExpRepliesLoading(true);
    apiClient
      .listExperienceReplies(targetId, { limit: 30 })
      .then((res) => {
        if (ac.signal.aborted || seq !== detailReqSeqRef.current || selectedExpRef.current?.id !== targetId) return;
        const mapped = (res.replies || []).map(mapServerReply);
        for (const r of mapped) recordBounded(seenReplyIdsRef.current, r.id);
        // B05: Merge with any newer realtime replies already received while the GET was in flight.
        setExpReplies((prev) => mergeExperienceReplyList(prev, mapped, deletedReplyIdsRef.current));
        setExpRepliesHasMore(Boolean(res.hasMore));
        setExpRepliesCursor(res.nextCursor ?? null);
        setExpRepliesTotal((prevTotal) => Math.max(Number(res.totalCount ?? mapped.length), prevTotal));
      })
      .catch(() => {
        if (ac.signal.aborted || seq !== detailReqSeqRef.current || selectedExpRef.current?.id !== targetId) return;
        setExpReplyNotice('Unable to load replies right now.');
      })
      .finally(() => {
        if (!ac.signal.aborted && seq === detailReqSeqRef.current) setExpRepliesLoading(false);
      });
  };

  const closeExperienceDetail = () => {
    detailAbortRef.current?.abort();
    detailReqSeqRef.current += 1;
    setSelectedExp(null);
    setExpReplies([]);
    setExpReplyNotice(null);
    setExpRepliesLoading(false);
    window.requestAnimationFrame(() => window.scrollTo(0, expScrollPosRef.current));
  };

  const handleLoadMoreReplies = () => {
    if (!selectedExp || !expRepliesHasMore || !expRepliesCursor || expRepliesLoading) return;
    const seq = detailReqSeqRef.current;
    const targetId = selectedExp.id;
    const cursorSnapshot = expRepliesCursor;
    setExpRepliesLoading(true);
    apiClient
      .listExperienceReplies(targetId, {
        limit: 30,
        afterCreatedAt: cursorSnapshot.afterCreatedAt,
        afterId: cursorSnapshot.afterId,
      })
      .then((res) => {
        if (seq !== detailReqSeqRef.current || selectedExpRef.current?.id !== targetId) return;
        const incoming = (res.replies || []).map(mapServerReply);
        for (const r of incoming) recordBounded(seenReplyIdsRef.current, r.id);
        setExpReplies((prev) => {
          let next = prev;
          for (const item of incoming) next = mergeExperienceReply(next, item).replies;
          return next;
        });
        setExpRepliesHasMore(Boolean(res.hasMore));
        setExpRepliesCursor(res.nextCursor ?? null);
      })
      .finally(() => {
        if (seq === detailReqSeqRef.current) setExpRepliesLoading(false);
      });
  };

  const handleSubmitExpReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedExp || !expReplyInput.trim()) return;
    const targetId = selectedExp.id;
    if (expReplyPostingById[targetId]) return;
    const seq = detailReqSeqRef.current;
    const text = expReplyInput.trim();
    if (!hasRealBackend) {
      const localReply: StudyExperienceReply = {
        id: crypto.randomUUID(),
        experienceId: targetId,
        content: text,
        isAnonymous: expReplyAnon,
        isOwn: true,
        createdAt: new Date().toISOString(),
        ...(expReplyAnon ? {} : { author: { id: user.id, name: user.displayName, handle: user.handle, avatarColor: user.avatarColor, initials: user.initials, department: user.department, year: user.year, verified: false } }),
      };
      setExpReplies((prev) => [...prev, localReply]);
      setExpReplyInput('');
      return;
    }
    setExpReplyPostingById((prev) => ({ ...prev, [targetId]: true }));
    setExpReplyNotice(null);
    try {
      const res = await apiClient.createExperienceReply(targetId, {
        content: text,
        isAnonymous: expReplyAnon,
      });
      const stillSameDetail = seq === detailReqSeqRef.current && selectedExpRef.current?.id === targetId;
      if (res.pendingReview || res.status === 'PENDING_REVIEW') {
        if (stillSameDetail) {
          setExpReplyNotice(res.message || 'Your reply was submitted for moderation review.');
          setExpReplyInput((cur) => (cur.trim() === text ? '' : cur));
        }
        return;
      }
      if (res.reply) {
        const mapped = mapServerReply({ ...res.reply, isOwn: true });
        // B03: Never resurrect a reply that was deleted before the delayed HTTP response arrived.
        if (!deletedReplyIdsRef.current.has(mapped.id)) {
          if (!seenReplyIdsRef.current.has(mapped.id)) {
            recordBounded(seenReplyIdsRef.current, mapped.id);
            recordBoundedRev(expReplyCountRevRef.current, targetId, nextExperienceEventSeq());
            setServerExperiences((prev) => applyExperienceReplyDelta(prev, targetId, 1));
            if (stillSameDetail) setExpRepliesTotal((t) => t + 1);
            setSelectedExp((cur) =>
              cur && cur.id === targetId
                ? { ...cur, replyCount: Math.max(0, (cur.replyCount ?? 0) + 1) }
                : cur,
            );
          }
          if (stillSameDetail) {
            setExpReplies((prev) => mergeExperienceReply(prev, mapped).replies);
          }
        }
      }
      if (stillSameDetail) setExpReplyInput((cur) => (cur.trim() === text ? '' : cur));
    } catch (err: any) {
      if (seq === detailReqSeqRef.current && selectedExpRef.current?.id === targetId) {
        setExpReplyNotice(err?.message || 'Unable to post reply right now.');
      }
    } finally {
      // B01: Always clear posting state ONLY for this specific experience ID.
      setExpReplyPostingById((prev) => {
        if (!prev[targetId]) return prev;
        const next = { ...prev };
        delete next[targetId];
        return next;
      });
    }
  };

  const handleDeleteExpReply = async (replyId: string) => {
    if (!selectedExp) return;
    const seq = detailReqSeqRef.current;
    const targetId = selectedExp.id;
    if (!hasRealBackend) {
      setExpReplies((prev) => prev.filter((r) => r.id !== replyId));
      return;
    }
    try {
      const delRes = await apiClient.deleteExperienceReply(targetId, replyId);
      const wasPublished = delRes?.wasPublished !== false;
      if (!deletedReplyIdsRef.current.has(replyId)) {
        recordBounded(deletedReplyIdsRef.current, replyId);
        seenReplyIdsRef.current.delete(replyId);
        if (wasPublished) {
          recordBoundedRev(expReplyCountRevRef.current, targetId, nextExperienceEventSeq());
          setServerExperiences((prev) => applyExperienceReplyDelta(prev, targetId, -1));
          // B03: Keep selectedExp.replyCount synchronized on HTTP-first deletion.
          setSelectedExp((cur) =>
            cur && cur.id === targetId
              ? { ...cur, replyCount: Math.max(0, (cur.replyCount ?? 0) - 1) }
              : cur,
          );
          if (seq === detailReqSeqRef.current && selectedExpRef.current?.id === targetId) {
            setExpRepliesTotal((t) => Math.max(0, t - 1));
          }
        }
      }
      if (seq === detailReqSeqRef.current && selectedExpRef.current?.id === targetId) {
        setExpReplies((prev) => prev.filter((r) => r.id !== replyId));
      }
    } catch {
      if (seq === detailReqSeqRef.current && selectedExpRef.current?.id === targetId) {
        setExpReplyNotice('Unable to delete reply right now.');
      }
    }
  };

  const visibleExperiences = hasRealBackend
    ? (serverExperiences ?? [])
    : experiences.length > 0
      ? experiences
      : INITIAL_EXPERIENCES;

  // 2. Doubt Hub state (status filter chips: All | Unanswered | Solved)
  const [doubtStatus, setDoubtStatus] = useViewState<DoubtStatusFilter>('study-hub:doubt-filter', 'All');
  const [expandedDoubtId, setExpandedDoubtId] = useViewState<string | null>('study-hub:expanded',
    doubts[0]?.id ?? null
  );
  const [answerInputs, setAnswerInputs] = useState<Record<string, string>>({});
  const [answerAnon, setAnswerAnon] = useState(user.defaultAnonymous);

  // Ask Doubt Modal
  const [askModalOpen, setAskModalOpen] = useState(false);
  const [doubtTitle, setDoubtTitle] = useState('');
  const [doubtDetails, setDoubtDetails] = useState('');
  const [doubtTagsInput, setDoubtTagsInput] = useState('');
  const [doubtAnon, setDoubtAnon] = useState(user.defaultAnonymous);

  const [sharePayload, setSharePayload] = useState<SharePayload | null>(null);
  const [composerAnchorRect, setComposerAnchorRect] = useState<DOMRect | null>(null);

  const handleTriggerShare = async (payload: SharePayload) => {
    const outcome = await sharePost(payload);
    if (outcome === 'fallback') {
      setSharePayload(payload);
    }
  };

  const handleReportItem = (
    targetType:
      | 'Post'
      | 'Comment'
      | 'Resource'
      | 'StudyExperience'
      | 'StudyExperienceReply'
      | 'StudyDoubt'
      | 'DoubtAnswer',
    targetId: string,
    targetSnippet: string,
    isAnonymousTarget: boolean
  ) => {
    setOpenMenuId(null);
    if (onReportContent) {
      onReportContent({ targetType, targetId, targetSnippet, isAnonymousTarget });
    }
  };

  // A01: Memoize against visibleExperiences (authenticated server collection or local demo).
  const filteredExperiences = useMemo(() => {
    return visibleExperiences.filter((e) => {
      if (expFilter !== 'All' && e.category !== expFilter) return false;
      if (normalizedSearch) {
        const hay = `${e.title} ${e.content} ${e.courseOrTopic || ''} ${e.category}`.toLowerCase();
        if (!hay.includes(normalizedSearch)) return false;
      }
      return true;
    });
  }, [visibleExperiences, expFilter, normalizedSearch]);

  const filteredDoubts = useMemo(() => {
    return doubts.filter((d) => {
      if (doubtStatus === 'Unanswered' && (d.answers.length > 0 || d.solved)) {
        return false;
      }
      if (doubtStatus === 'Solved' && !d.solved) {
        return false;
      }
      if (normalizedSearch) {
        const tagsStr = (d.tags ?? []).join(' ');
        const hay = `${d.title} ${d.details} ${d.subject} ${tagsStr}`.toLowerCase();
        if (!hay.includes(normalizedSearch)) return false;
      }
      return true;
    });
  }, [doubts, doubtStatus, normalizedSearch]);

  const handleShareExperienceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expTitle.trim() || !expContent.trim() || postingExp) return;
    if (hasRealBackend) {
      setPostingExp(true);
      setExpNotice(null);
      try {
        const res = await apiClient.createExperience({
          category: expCategory,
          title: expTitle.trim(),
          topic: expCourse.trim(),
          content: expContent.trim(),
          isAnonymous: expAnon,
        });
        // A05: Pending moderation returns 202 — never inject into public feed or crash on undefined.
        if (res.pendingReview || res.status === 'PENDING_REVIEW') {
          setExperienceError(null);
          setExpNotice(
            res.message ||
              'Your experience was submitted for moderation review and will appear publicly once approved.'
          );
          setExpTitle('');
          setExpCourse('');
          setExpContent('');
          setExpModalOpen(false);
          return;
        }
        if (res.experience) {
          if (res.experience.id) expOwnedIdsRef.current.add(res.experience.id);
          const mapped = mapServerExperience({ ...res.experience, isOwn: true });
          setServerExperiences((prev) => {
            const list = prev ?? [];
            const exists = list.some((x) => x.id === mapped.id);
            return exists
              ? list.map((x) => (x.id === mapped.id ? { ...x, ...mapped, isOwn: true, authorId: user.id } : x))
              : [mapped, ...list];
          });
        }
        setExperienceError(null);
        setExpTitle('');
        setExpCourse('');
        setExpContent('');
        setExpModalOpen(false);
      } catch (err: any) {
        setExperienceError(err?.message || 'Could not publish your experience. Your draft is still here.');
      } finally {
        setPostingExp(false);
      }
      return;
    }
    const newExp: StudyExperience = {
      id: crypto.randomUUID(),
      category: expCategory,
      title: expTitle.trim(),
      courseOrTopic: expCourse.trim() || undefined,
      content: expContent.trim(),
      isAnonymous: expAnon,
      authorId: user.id,
      ...(expAnon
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
      timestamp: 'Just now',
      likes: 1,
      likedByMe: true,
    };
    const owner = sessionBoundary.capture();
    const key = accountStorageKey('study-experiences', owner.viewer);
    const next = [newExp, ...experiences];
    try {
      if (key) window.localStorage.setItem(key, JSON.stringify(next));
    } catch {
      setExperienceError('Could not save your experience. Your draft is still here.');
      return;
    }
    setExperienceError(null);
    setExperiences(next);
    setExpTitle('');
    setExpCourse('');
    setExpContent('');
    setExpModalOpen(false);
  };

  const handleToggleExpLike = (expId: string) => {
    if (hasRealBackend) {
      // F08 / B04: Capture prior authoritative state BEFORE optimistic update, assign a monotonic
      // non-reusable token, and serialize per-experience toggles so rapid taps hit the DB in order.
      const prior = captureLikeRollbackTarget(expId, serverExperiencesRef.current, selectedExpRef.current);
      if (!prior) return;
      const prevItemLikes = prior.likes;
      const prevItemLiked = prior.likedByMe;
      const myToken = expLikeSequencerRef.current.next(expId);
      const nextLiked = !prevItemLiked;
      const nextLikes = prevItemLiked ? Math.max(0, prevItemLikes - 1) : prevItemLikes + 1;
      setServerExperiences((prev) =>
        prev ? prev.map((e) => (e.id === expId ? { ...e, likedByMe: nextLiked, likes: nextLikes } : e)) : prev,
      );
      setSelectedExp((cur) => (cur && cur.id === expId ? { ...cur, likedByMe: nextLiked, likes: nextLikes } : cur));

      const ownerUserId = expActiveUserIdRef.current;
      const ownerSessionEpoch = expSessionEpochRef.current;
      const prevChain = expLikeChainRef.current.get(expId) ?? Promise.resolve();
      const nextChain = prevChain
        .then(() => {
          // H05: Never dispatch a queued mutation after logout, unmount, or account switch.
          if (!canDispatchQueuedMutation(ownerUserId, ownerSessionEpoch, expActiveUserIdRef.current, expSessionEpochRef.current)) {
            return null;
          }
          return apiClient.toggleExperienceLike(expId);
        })
        .then((res) => {
          if (res === null) return;
          if (!canDispatchQueuedMutation(ownerUserId, ownerSessionEpoch, expActiveUserIdRef.current, expSessionEpochRef.current)) {
            return;
          }
          const isLatest = expLikeSequencerRef.current.isLatest(expId, myToken);
          expLikeSequencerRef.current.settle(expId, myToken);
          if (!isLatest) return;
          const safeLikes = Math.max(0, Number(res.likes || 0));
          const rev = nextExperienceEventSeq();
          recordBoundedRev(expLikeRevRef.current, expId, rev);
          recordBoundedRev(expLikedByMeRevRef.current, expId, rev);
          setServerExperiences((prev) =>
            prev ? prev.map((e) => (e.id === expId ? { ...e, likedByMe: res.liked, likes: safeLikes } : e)) : prev,
          );
          setSelectedExp((cur) => (cur && cur.id === expId ? { ...cur, likedByMe: res.liked, likes: safeLikes } : cur));
        })
        .catch(() => {
          if (!canDispatchQueuedMutation(ownerUserId, ownerSessionEpoch, expActiveUserIdRef.current, expSessionEpochRef.current)) {
            return;
          }
          const isLatest = expLikeSequencerRef.current.isLatest(expId, myToken);
          expLikeSequencerRef.current.settle(expId, myToken);
          if (!isLatest) return;
          setServerExperiences((prev) =>
            prev ? prev.map((e) => (e.id === expId ? { ...e, likedByMe: prevItemLiked, likes: prevItemLikes } : e)) : prev,
          );
          setSelectedExp((cur) =>
            cur && cur.id === expId ? { ...cur, likedByMe: prevItemLiked, likes: prevItemLikes } : cur,
          );
        });
      const storedChain = nextChain.catch(() => {});
      expLikeChainRef.current.set(expId, storedChain);
      void storedChain.finally(() => {
        // F09: Release settled chain promise only if it is still the active entry for this experience.
        if (expLikeChainRef.current.get(expId) === storedChain) {
          expLikeChainRef.current.delete(expId);
        }
      });
      return;
    }
    setExperiences((prev) =>
      prev.map((e) =>
        e.id === expId
          ? {
              ...e,
              likedByMe: !e.likedByMe,
              likes: e.likedByMe ? Math.max(0, e.likes - 1) : e.likes + 1,
            }
          : e
      )
    );
  };

  const [draftLocks] = useState(createMutationLocks);
  const [postingDoubt, setPostingDoubt] = useState(false);
  const [answerPending, setAnswerPending] = useState<ReadonlySet<string>>(() => new Set());
  const doubtDraft = useRef({ doubtTitle, doubtDetails, doubtTagsInput, doubtAnon });
  doubtDraft.current = { doubtTitle, doubtDetails, doubtTagsInput, doubtAnon };
  const askInstance = useRef(0);

  const submitAnswer = async (event: React.FormEvent, id: string) => {
    event.preventDefault();
    const submitted = answerInputs[id] ?? '';
    if (!submitted.trim()) return;
    const op = draftLocks.begin(id);
    if (!op) return;
    setAnswerPending((prev) => new Set(prev).add(id));
    try {
      const ok = await onAddDoubtAnswer(id, submitted.trim(), answerAnon);
      if (ok && op.owns()) setAnswerInputs((prev) => ({
        ...prev, [id]: clearSubmittedDraft(prev[id], submitted, ''),
      }));
    } finally {
      if (op.owns()) setAnswerPending((prev) => new Set([...prev].filter((key) => key !== id)));
      op.release();
    }
  };

  const handleAskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doubtTitle.trim() || !doubtDetails.trim()) return;
    const parsedTags = doubtTagsInput
      .split(/[,\s]+/)
      .map((t) => t.trim().replace(/^#/, ''))
      .filter(Boolean)
      .slice(0, 5);

    const newDoubt: StudyDoubt = {
      id: `d-${Date.now()}`,
      subject: parsedTags[0] || 'General',
      department: user.department || 'CSE',
      semester: user.semester || 'Sem 3',
      category: 'Programming' as StudyCategory,
      title: doubtTitle.trim(),
      details: doubtDetails.trim(),
      tags: parsedTags,
      isAnonymous: doubtAnon,
      authorId: user.id,
      ...(doubtAnon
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
      timestamp: 'Just now',
      solved: false,
      answers: [],
    };
    const op = draftLocks.begin('ask');
    if (!op) return;
    const instance = askInstance.current;
    setPostingDoubt(true);
    try {
      const id = await onAddDoubt(newDoubt);
      if (!id || !op.owns() || instance !== askInstance.current) return;
      const current = doubtDraft.current;
      if (current.doubtTitle !== doubtTitle || current.doubtDetails !== doubtDetails ||
          current.doubtTagsInput !== doubtTagsInput || current.doubtAnon !== doubtAnon) return;
      setExpandedDoubtId(id);
      setDoubtTitle('');
      setDoubtDetails('');
      setDoubtTagsInput('');
      setAskModalOpen(false);
    } finally {
      if (op.owns()) setPostingDoubt(false);
      op.release();
    }
  };

  const prefersReducedMotion = useReducedMotion();
  const isKeyboardOpen = useKeyboardOpen();

  return (
    <div className="min-h-[65vh] space-y-4 overflow-x-hidden pb-24">
      {/* Compact Dark Sliding Pill/Bubble Toggle: Study Experience | Doubt Hub */}
      <StudyHubTabBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        prefersReducedMotion={Boolean(prefersReducedMotion)}
      />

      <AnimatePresence mode="wait" initial={false}>
      {/* TAB 1: STUDY EXPERIENCE */}
      {activeTab === 'experiences' && (
        <motion.div
          key="experiences"
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="space-y-3.5 will-change-[transform,opacity] motion-reduce:transition-none"
        >
          <div className="w-full px-4 py-1 overflow-x-auto whitespace-nowrap no-scrollbar">
            <BouncingDotTabs
              labels={['All', ...EXPERIENCE_CATEGORIES]}
              activeIndex={Math.max(
                0,
                (['All', ...EXPERIENCE_CATEGORIES] as const).indexOf(expFilter)
              )}
              onChange={(idx) => {
                const cats = ['All', ...EXPERIENCE_CATEGORIES] as const;
                const chosen = cats[idx];
                if (chosen) setExpFilter(chosen);
              }}
              background="transparent"
              activeColor="#18181B"
              inactiveColor="#71717A"
              dotColor="#3F4E42"
              size={8}
              arc={32}
              advanced={{ wordGap: 14 }}
              font={{
                fontFamily: '"Inter", system-ui, sans-serif',
                fontWeight: 600,
                fontSize: 13,
                letterSpacing: '-0.01em',
                lineHeight: '1.2em',
              }}
            />
          </div>

          {expNotice && (
            <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 flex items-center justify-between gap-2">
              <span>{expNotice}</span>
              <button
                type="button"
                onClick={() => setExpNotice(null)}
                className="text-amber-700 hover:text-amber-900 font-semibold shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {experienceError && (
            <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
              {experienceError}
            </div>
          )}

          <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={expFilter}
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="will-change-[transform,opacity] motion-reduce:transition-none"
          >
          {expLoading && filteredExperiences.length === 0 ? (
            <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center space-y-2">
              <Loader2 className="h-5 w-5 animate-spin text-[#526457] mx-auto" />
              <p className="text-xs font-medium text-[#77766F]">Loading campus experiences...</p>
            </div>
          ) : filteredExperiences.length === 0 ? (
            <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center space-y-2">
              <p className="text-sm font-semibold text-[#20211F]">
                {experienceError ? 'Unable to load study experiences.' : 'No study experiences in this category yet.'}
              </p>
              <p className="text-xs text-[#77766F]">
                Share your exam prep strategy, viva tips, or placement notes!
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredExperiences.map((exp) => {
                const menuKey = `exp-${exp.id}`;
                const isOwnExp = Boolean(
                  exp.isOwn ||
                    (exp.authorId && exp.authorId === user.id) ||
                    (!exp.isAnonymous && exp.author?.id === user.id)
                );
                const isLong = exp.content.length > 260 || exp.content.split('\n').length > 4;
                const isExpanded = Boolean(expandedExpContent[exp.id]);
                return (
                  <article
                    key={exp.id}
                    data-scroll-anchor={'experience:' + exp.id}
                    onClick={() => openExperienceDetail(exp)}
                    className="rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 space-y-3 cursor-pointer hover:border-[#D5CFC4] transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <AuthorIdentity
                        isAnonymous={exp.isAnonymous}
                        author={exp.isAnonymous ? undefined : exp.author}
                        timestamp={exp.timestamp}
                        compact
                      />
                      <div className="flex items-center gap-1.5 shrink-0 relative" onClick={(e) => e.stopPropagation()}>
                        <span className="rounded-full bg-[#EDF1EE] px-2.5 py-0.5 text-[10px] font-bold text-[#526457]">
                          {exp.category}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenMenuId((prev) => (prev === menuKey ? null : menuKey));
                          }}
                          className="rounded-lg p-1 text-[#77766F] hover:bg-[#F5F2EC] hover:text-[#20211F]"
                          aria-label="More options"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                        {openMenuId === menuKey && (
                          <div className="absolute right-0 top-full mt-1 w-36 rounded-xl border border-[#E7E3DC] bg-white p-1 shadow-lg z-20">
                            {isOwnExp ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenMenuId(null);
                                  if (hasRealBackend) {
                                    apiClient
                                      .deleteExperience(exp.id)
                                      .then(() => {
                                        setServerExperiences((prev) => (prev ? prev.filter((item) => item.id !== exp.id) : prev));
                                        setSelectedExp((cur) => (cur?.id === exp.id ? null : cur));
                                      })
                                      .catch(() => setExperienceError('Unable to delete experience.'));
                                  } else {
                                    setExperiences((prev) => prev.filter((item) => item.id !== exp.id));
                                  }
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleReportItem(
                                    'StudyExperience',
                                    exp.id,
                                    `${exp.title} (${exp.category})`,
                                    exp.isAnonymous
                                  );
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
                              >
                                <Flag className="h-3.5 w-3.5" />
                                Report
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div>
                      {exp.courseOrTopic && (
                        <p className="text-[11px] font-semibold text-[#526457] mb-0.5">
                          {exp.courseOrTopic}
                        </p>
                      )}
                      <h3 className="font-display text-sm sm:text-base font-bold text-[#20211F]">
                        {exp.title}
                      </h3>
                      <p className={cn(
                        'mt-1 text-xs sm:text-sm text-[#55544E] leading-relaxed whitespace-pre-line',
                        isLong && !isExpanded && 'line-clamp-4'
                      )}>
                        {exp.content}
                      </p>
                      {isLong && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedExpContent((prev) => ({ ...prev, [exp.id]: !isExpanded }));
                          }}
                          className="mt-1 text-xs font-semibold text-[#526457] hover:underline cursor-pointer"
                        >
                          {isExpanded ? 'Show less' : 'Show more'}
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-between border-t border-slate-100 pt-2.5" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleExpLike(exp.id);
                          }}
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition active:scale-95 cursor-pointer',
                            exp.likedByMe
                              ? 'border-rose-200 bg-rose-50 text-rose-600'
                              : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]'
                          )}
                        >
                          <Heart
                            className={cn('h-3.5 w-3.5', exp.likedByMe && 'fill-rose-500')}
                          />
                          <span>{exp.likes}</span>
                        </button>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openExperienceDetail(exp);
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-1 text-xs font-semibold text-[#55544E] hover:text-[#20211F] cursor-pointer"
                          aria-label={`View replies (${exp.replyCount ?? 0})`}
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          <span>{exp.replyCount ?? 0}</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleTriggerShare({
                            title: `${exp.category}: ${exp.title}`,
                            text: exp.content.slice(0, 140),
                            url: `${window.location.origin}/study-hub?exp=${encodeURIComponent(exp.id)}`,
                          });
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#77766F] hover:text-[#20211F] cursor-pointer"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        <span>Share</span>
                      </button>
                    </div>
                  </article>
                );
              })}

              {hasRealBackend && expHasMore && (
                <div className="pt-2 flex justify-center">
                  <button
                    type="button"
                    disabled={expLoadingMore}
                    onClick={handleLoadMoreExperiences}
                    className="inline-flex items-center gap-2 rounded-full border border-[#E7E3DC] bg-white px-5 py-2 text-xs font-semibold text-[#20211F] hover:bg-[#F5F2EC] disabled:opacity-60 cursor-pointer"
                  >
                    {expLoadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {expLoadingMore ? 'Loading more...' : 'Load more experiences'}
                  </button>
                </div>
              )}
            </div>
          )}
          </motion.div>
          </AnimatePresence>
        </motion.div>
      )}

      {/* TAB 2: DOUBT HUB */}
      {activeTab === 'doubts' && (
        <motion.div
          key="doubts"
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="space-y-2.5 will-change-[transform,opacity] motion-reduce:transition-none"
        >
          {/* 3 Simple Status Filter Chips: All | Unanswered | Solved */}
          <div className="w-full px-3 overflow-x-auto whitespace-nowrap no-scrollbar">
            <BouncingDotTabs
              labels={['All', 'Unanswered', 'Solved']}
              activeIndex={Math.max(
                0,
                (['All', 'Unanswered', 'Solved'] as const).indexOf(doubtStatus)
              )}
              onChange={(idx) => {
                const statuses = ['All', 'Unanswered', 'Solved'] as const;
                const chosen = statuses[idx];
                if (chosen) setDoubtStatus(chosen);
              }}
              background="transparent"
              activeColor="#18181B"
              inactiveColor="#71717A"
              dotColor="#3F4E42"
              size={8}
              arc={32}
              advanced={{ wordGap: 14 }}
              font={{
                fontFamily: '"Inter", system-ui, sans-serif',
                fontWeight: 600,
                fontSize: 13,
                letterSpacing: '-0.01em',
                lineHeight: '1.2em',
              }}
            />
          </div>

          <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={doubtStatus}
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="will-change-[transform,opacity] motion-reduce:transition-none"
          >
          {filteredDoubts.length === 0 ? (
            <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center">
              <p className="text-sm font-semibold text-[#20211F]">
                {loadStatus === 'loading' ? 'Loading doubts...' : loadStatus === 'error' ? 'Unable to load doubts. Please try again.' : 'No doubts match this filter.'}
              </p>
              {doubtStatus !== 'All' && (
                <button
                  type="button"
                  onClick={() => setDoubtStatus('All')}
                  className="mt-2 text-xs font-semibold text-[#526457] hover:underline"
                >
                  Show all doubts
                </button>
              )}
            </div>
          ) : (
            filteredDoubts.map((doubt) => {
              const expanded = expandedDoubtId === doubt.id;
              const isDoubtAuthor = Boolean(
                doubt.isOwnDoubt ||
                  (doubt.authorId && doubt.authorId === user.id) ||
                  (!doubt.isAnonymous && doubt.author?.id === user.id)
              );
              const menuKey = `doubt-${doubt.id}`;
              const sortedAnswers = [...doubt.answers].sort((a, b) => {
                if (a.isAccepted === b.isAccepted) return 0;
                return a.isAccepted ? -1 : 1;
              });

              return (
                <article
                  key={doubt.id}
                  data-scroll-anchor={'doubt:' + doubt.id}
                  className="rounded-2xl border border-[#E7E3DC] bg-white p-3.5 sm:p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <AuthorIdentity
                      isAnonymous={doubt.isAnonymous}
                      author={doubt.isAnonymous ? undefined : doubt.author}
                      {...doubtTime(doubt)}
                      compact
                    />
                    <div className="flex flex-wrap items-center gap-1.5 relative">
                      {isDoubtAuthor ? (
                        <button
                          type="button"
                          onClick={() => onToggleDoubtSolved(doubt.id)}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold border transition',
                            doubt.solved
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-emerald-50'
                          )}
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          {doubt.solved ? 'Solved' : 'Mark as Solved'}
                        </button>
                      ) : (
                        doubt.solved && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3 w-3" />
                            Solved
                          </span>
                        )
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          setOpenMenuId((prev) => (prev === menuKey ? null : menuKey))
                        }
                        className="rounded-lg p-1 text-[#77766F] hover:bg-[#F5F2EC] hover:text-[#20211F]"
                        aria-label="Doubt options"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                      {openMenuId === menuKey && (
                        <div className="absolute right-0 top-full mt-1 w-36 rounded-xl border border-[#E7E3DC] bg-white p-1 shadow-lg z-20">
                          {isDoubtAuthor ? (
                            onDeleteDoubt && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  onDeleteDoubt(doubt.id);
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Delete
                              </button>
                            )
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                handleReportItem(
                                  'StudyDoubt',
                                  doubt.id,
                                  doubt.title,
                                  doubt.isAnonymous
                                )
                              }
                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
                            >
                              <Flag className="h-3.5 w-3.5" />
                              Report
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpandedDoubtId(expanded ? null : doubt.id)}
                    className="mt-2.5 w-full text-left [overflow-wrap:anywhere]"
                    aria-expanded={expanded}
                  >
                    <h2 className="font-display text-base sm:text-lg font-bold text-[#20211F] hover:text-[#526457] transition">
                      {doubt.title}
                    </h2>
                    <p className="mt-1 text-sm text-[#55544E] leading-relaxed">
                      {doubt.details}
                    </p>
                  </button>

                  {doubt.attachments?.some((item) => item.kind === 'image') && (
                    <MediaGallery attachments={doubt.attachments.filter((item) => item.kind === 'image')}
                      disableLightbox interactive altPrefix="Study attachment"
                      viewerSource={{ studyId: doubt.id }} />
                  )}

                  {doubt.tags && doubt.tags.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {doubt.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md bg-[#EDE8DF] px-2 py-0.5 text-[11px] font-medium text-[#55544E]"
                        >
                          #{tag.replace(/^#/, '')}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-2 border-t border-[#E7E3DC] text-xs">
                    <span className="text-[#77766F] font-medium">
                      {doubt.answers.length}{' '}
                      {doubt.answers.length === 1 ? 'reply' : 'replies'}
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          handleTriggerShare({
                            title: doubt.title,
                            text: doubt.details.slice(0, 140),
                            url: `${window.location.origin}/study-hub?doubt=${encodeURIComponent(doubt.id)}`,
                          })
                        }
                        className="inline-flex min-h-10 items-center gap-1 text-[#55544E] hover:text-[#20211F] transition"
                        aria-label="Share doubt"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        <span>Share</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpandedDoubtId(expanded ? null : doubt.id)}
                        aria-expanded={expanded}
                        className="min-h-10 font-semibold text-[#526457] hover:underline"
                      >
                        {expanded ? 'Hide replies' : 'Show replies'}
                      </button>
                    </div>
                  </div>

                  {expanded && (
                    <div className="mt-1 space-y-2.5 animate-fade-up">
                      {sortedAnswers.map((ans) => {
                        const ansMenuKey = `ans-${ans.id}`;
                        return (
                          <div
                            key={ans.id}
                            className={cn(
                              'rounded-xl border p-3 transition',
                              ans.isAccepted
                                ? 'border-[#DCEDE4] border-l-2 border-l-[#27845B] bg-[#F3FAF6]'
                                : 'border-[#E7E3DC] bg-white'
                            )}
                          >
                            {ans.isAccepted && (
                              <div className="mb-2 inline-flex items-center gap-1.5 text-sm font-bold text-[#176B45]">
                                <CheckCircle2 className="h-3 w-3" />
                                Accepted answer
                              </div>
                            )}
                            <div className="space-y-2">
                              <AuthorIdentity
                                isAnonymous={ans.isAnonymous}
                                author={ans.isAnonymous ? undefined : ans.author}
                                {...doubtTime(ans)}
                                compact
                              />
                              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-[#20211F]">
                                {ans.content}
                              </p>
                              {ans.attachments?.some((item) => item.kind === 'image') && (
                                <MediaGallery attachments={ans.attachments.filter((item) => item.kind === 'image')}
                                  disableLightbox interactive altPrefix="Study attachment"
                                  viewerSource={{ studyId: doubt.id, answerId: ans.id }} />
                              )}
                              <div className="relative flex w-fit flex-wrap items-center gap-1.5">
                                {isDoubtAuthor && (
                                  <button
                                    type="button"
                                    onClick={() => onMarkUsefulAnswer(doubt.id, ans.id)}
                                    aria-pressed={ans.isAccepted}
                                    aria-label={ans.isAccepted ? 'Toggle accepted answer' : 'Accept answer'}
                                    title={ans.isAccepted ? 'Toggle accepted answer' : 'Accept answer'}
                                    className={cn(
                                      'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition',
                                      ans.isAccepted
                                        ? 'border-emerald-300 bg-emerald-100 text-emerald-800'
                                        : 'border-[#E7E3DC] bg-white text-[#77766F] hover:text-emerald-700'
                                    )}
                                  >
                                    <Award className="h-3 w-3" />
                                    {!ans.isAccepted && 'Accept answer'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => onUpvoteAnswer(doubt.id, ans.id)}
                                  aria-label={'Upvote answer, ' + ans.upvotes + ' votes'}
                                  aria-pressed={Boolean(ans.upvotedByMe)}
                                  className={cn(
                                    'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold transition',
                                    ans.upvotedByMe
                                      ? 'border-[#526457] bg-[#EDF1EE] text-[#526457]'
                                      : 'border-[#E7E3DC] bg-white text-[#55544E]'
                                  )}
                                >
                                  <ArrowBigUp className="h-4 w-4" />
                                  {ans.upvotes}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenMenuId((prev) =>
                                      prev === ansMenuKey ? null : ansMenuKey
                                    )
                                  }
                                  className="rounded-lg p-1 text-[#77766F] hover:bg-white hover:text-[#20211F]"
                                  aria-label="Reply options"
                                >
                                  <MoreHorizontal className="h-3.5 w-3.5" />
                                </button>
                                {openMenuId === ansMenuKey && (
                                  <div className="absolute right-0 top-full mt-1 w-32 rounded-xl border border-[#E7E3DC] bg-white p-1 shadow-lg z-20">
                                    {Boolean(ans.isOwnAnswer || (!ans.isAnonymous && ans.author?.id === user.id)) ? (
                                      onDeleteDoubtAnswer && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenMenuId(null);
                                            onDeleteDoubtAnswer(doubt.id, ans.id);
                                          }}
                                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                          Delete
                                        </button>
                                      )
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleReportItem(
                                            'DoubtAnswer',
                                            ans.id,
                                            ans.content.slice(0, 100),
                                            ans.isAnonymous
                                          )
                                        }
                                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
                                      >
                                        <Flag className="h-3.5 w-3.5" />
                                        Report
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>

                          </div>
                        );
                      })}

                      <form
                        onSubmit={(e) => void submitAnswer(e, doubt.id)}
                        className="space-y-2 pt-1"
                      >
                        <div className="flex items-center gap-2">
                          <LabelInput
                            size="sm"
                            label="Your answer"
                            value={answerInputs[doubt.id] ?? ''}
                            onChange={(val) =>
                              setAnswerInputs((prev) => ({
                                ...prev,
                                [doubt.id]: val,
                              }))
                            }
                            className="min-w-0 flex-1"
                          />
                          <button
                            type="submit"
                            disabled={answerPending.has(doubt.id) || !(answerInputs[doubt.id] ?? '').trim()}
                            className="mt-1.5 min-h-10 rounded-xl bg-[#20211F] px-4 text-sm font-semibold text-white enabled:hover:bg-[#3A3B37] disabled:opacity-50"
                          >
                            Answer
                          </button>
                        </div>
                        <IdentitySelectorPill
                          displayName={user.displayName}
                          isAnonymous={answerAnon}
                          onChange={setAnswerAnon}
                        />
                      </form>
                    </div>
                  )}
                </article>
              );
            })
          )}
          </motion.div>
          </AnimatePresence>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Bottom-Right Floating Action Button matching Home Feed */}
      {!isKeyboardOpen && (
        <button
          type="button"
          aria-label={activeTab === 'experiences' ? 'Share Experience' : 'Ask Doubt'}
          onClick={(e) => {
            setComposerAnchorRect(e.currentTarget.getBoundingClientRect());
            if (activeTab === 'experiences') {
              setExpModalOpen(true);
            } else {
              setAskModalOpen(true);
            }
          }}
          className="group fixed bottom-20 right-4 z-30 md:bottom-8 md:right-8 w-12 h-12 md:w-auto md:min-w-12 md:px-0 [@media(hover:hover)]:group-hover:px-4 hover:px-4 rounded-full bg-[#18181B] hover:bg-[#27272A] text-white shadow-[0_8px_24px_rgba(24,24,27,0.22)] flex items-center justify-center transition-transform active:scale-95 cursor-pointer"
        >
          <Plus className="h-5 w-5 shrink-0 text-white" />
          <span className="hidden md:inline-block overflow-hidden whitespace-nowrap max-w-0 opacity-0 ml-0 text-xs font-semibold transition-all duration-200 ease-out [@media(hover:hover)]:group-hover:max-w-[150px] [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-hover:ml-2">
            {activeTab === 'experiences' ? 'Share Experience' : 'Ask Doubt'}
          </span>
        </button>
      )}

      {/* Share Experience Liquid-Glass Composer */}
      <GlassComposerPopover
        open={expModalOpen}
        onClose={() => setExpModalOpen(false)}
        title="Share Study Experience"
        subtitle="Help fellow students with exam prep, viva tips, or placement insights."
        anchorRect={composerAnchorRect}
      >
        <form onSubmit={handleShareExperienceSubmit} className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {EXPERIENCE_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setExpCategory(cat)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-semibold transition',
                  expCategory === cat
                    ? 'border-[#20211F] bg-[#20211F] text-white'
                    : 'border-[#E7E3DC] bg-white text-[#55544E]'
                )}
              >
                {cat}
              </button>
            ))}
          </div>
          <LabelInput
            label="Headline"
            value={expTitle}
            onChange={setExpTitle}
            required
          />
          <LabelInput
            label="Course Code"
            value={expCourse}
            onChange={setExpCourse}
          />
          <textarea
            rows={4}
            value={expContent}
            onChange={(e) => setExpContent(e.target.value)}
            placeholder="Share your tips, strategy, or key takeaways..."
            className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs resize-none"
            required
          />
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <IdentitySelectorPill
              displayName={user.displayName}
              isAnonymous={expAnon}
              onChange={setExpAnon}
            />
            <button
              type="submit"
              className="rounded-xl bg-[#4F46E5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4338CA]"
            >
              Publish
            </button>
          </div>
          {experienceError && <p role="alert" className="text-xs text-rose-600">{experienceError}</p>}
        </form>
      </GlassComposerPopover>

      {/* Ask Doubt Liquid-Glass Composer */}
      <GlassComposerPopover
        open={askModalOpen}
        onClose={() => { askInstance.current += 1; setAskModalOpen(false); }}
        title="Ask a Study Doubt"
        subtitle="Get clear explanations from SRM AP peers and seniors."
        anchorRect={composerAnchorRect}
      >
        <form onSubmit={handleAskSubmit} className="space-y-3" aria-busy={postingDoubt}>
          <LabelInput
            label="Doubt Title"
            value={doubtTitle}
            onChange={setDoubtTitle}
            required
          />
          <textarea
            rows={4}
            value={doubtDetails}
            onChange={(e) => setDoubtDetails(e.target.value)}
            placeholder="Share what you've tried so far..."
            className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs resize-none"
            required
          />
          <LabelInput
            label="Tags"
            value={doubtTagsInput}
            onChange={setDoubtTagsInput}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <IdentitySelectorPill
              displayName={user.displayName}
              isAnonymous={doubtAnon}
              onChange={setDoubtAnon}
            />
            <button
              type="submit"
              disabled={postingDoubt}
              className="rounded-xl bg-[#4F46E5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#4338CA]"
            >
              Post Doubt
            </button>
          </div>
        </form>
      </GlassComposerPopover>

      {/* Study Experience Detail Overlay with Text-Only Replies (A08) */}
      <AnimatePresence>
        {selectedExp && (
          <motion.div
            key="exp-detail-overlay"
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.16 }}
            className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={closeExperienceDetail}
          >
            <motion.div
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: 20 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label={selectedExp.title}
              className="w-full max-w-2xl max-h-[90dvh] rounded-t-3xl sm:rounded-3xl bg-[#FAF8F4] border border-[#E7E3DC] shadow-2xl flex flex-col overflow-hidden"
            >
              <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[#E7E3DC] bg-white shrink-0">
                <button
                  type="button"
                  onClick={closeExperienceDetail}
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-[#20211F] hover:bg-[#F5F2EC] cursor-pointer"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Back
                </button>
                <span className="rounded-full bg-[#EDF1EE] px-2.5 py-0.5 text-[10px] font-bold text-[#526457]">
                  {selectedExp.category}
                </span>
                <div className="flex items-center gap-1">
                  {Boolean(selectedExp.isOwn || selectedExp.authorId === user.id || (!selectedExp.isAnonymous && selectedExp.author?.id === user.id)) ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (hasRealBackend) {
                          apiClient
                            .deleteExperience(selectedExp.id)
                            .then(() => {
                              setServerExperiences((prev) => (prev ? prev.filter((item) => item.id !== selectedExp.id) : prev));
                              closeExperienceDetail();
                            })
                            .catch(() => setExpReplyNotice('Unable to delete experience.'));
                        } else {
                          setExperiences((prev) => prev.filter((item) => item.id !== selectedExp.id));
                          closeExperienceDetail();
                        }
                      }}
                      className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 cursor-pointer"
                      aria-label="Delete experience"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        handleReportItem(
                          'StudyExperience',
                          selectedExp.id,
                          `${selectedExp.title} (${selectedExp.category})`,
                          selectedExp.isAnonymous
                        )
                      }
                      className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50 cursor-pointer"
                      aria-label="Report experience"
                    >
                      <Flag className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
                <div className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-3">
                  <AuthorIdentity
                    isAnonymous={selectedExp.isAnonymous}
                    author={selectedExp.isAnonymous ? undefined : selectedExp.author}
                    timestamp={selectedExp.timestamp}
                    compact
                  />
                  {selectedExp.courseOrTopic && (
                    <p className="text-[11px] font-semibold text-[#526457]">
                      {selectedExp.courseOrTopic}
                    </p>
                  )}
                  <h2 className="font-display text-base sm:text-lg font-bold text-[#20211F]">
                    {selectedExp.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-[#55544E] leading-relaxed whitespace-pre-line">
                    {selectedExp.content}
                  </p>
                  <div className="flex items-center justify-between border-t border-slate-100 pt-2.5">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleToggleExpLike(selectedExp.id)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition active:scale-95 cursor-pointer',
                          selectedExp.likedByMe
                            ? 'border-rose-200 bg-rose-50 text-rose-600'
                            : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]'
                        )}
                      >
                        <Heart className={cn('h-3.5 w-3.5', selectedExp.likedByMe && 'fill-rose-500')} />
                        <span>{selectedExp.likes}</span>
                      </button>
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#77766F]">
                        <MessageSquare className="h-3.5 w-3.5" />
                        {expRepliesTotal} {expRepliesTotal === 1 ? 'reply' : 'replies'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        handleTriggerShare({
                          title: `${selectedExp.category}: ${selectedExp.title}`,
                          text: selectedExp.content.slice(0, 140),
                          url: `${window.location.origin}/study-hub?exp=${encodeURIComponent(selectedExp.id)}`,
                        })
                      }
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#77766F] hover:text-[#20211F] cursor-pointer"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      Share
                    </button>
                  </div>
                </div>

                {expReplyNotice && (
                  <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                    {expReplyNotice}
                  </div>
                )}

                <div className="space-y-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#77766F]">
                    Replies ({expRepliesTotal})
                  </h3>
                  {expRepliesLoading && expReplies.length === 0 ? (
                    <div className="py-6 text-center">
                      <Loader2 className="h-4 w-4 animate-spin text-[#526457] mx-auto" />
                    </div>
                  ) : expReplies.length === 0 ? (
                    <p className="text-xs text-[#77766F] py-3">No replies yet. Be the first to share a tip.</p>
                  ) : (
                    expReplies.map((reply) => {
                      const isOwnReply = Boolean(reply.isOwn || (!reply.isAnonymous && reply.author?.id === user.id));
                      const isLongReply = reply.content.length > 220;
                      const isReplyExpanded = Boolean(expandedReplyContent[reply.id]);
                      return (
                        <div key={reply.id} className="rounded-xl border border-[#E7E3DC] bg-white p-3 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <AuthorIdentity
                              isAnonymous={reply.isAnonymous}
                              author={reply.isAnonymous ? undefined : reply.author}
                              timestamp={new Date(reply.createdAt).toLocaleDateString()}
                              compact
                            />
                            {isOwnReply ? (
                              <button
                                type="button"
                                onClick={() => void handleDeleteExpReply(reply.id)}
                                className="rounded-lg p-1 text-rose-600 hover:bg-rose-50 cursor-pointer"
                                aria-label="Delete reply"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  handleReportItem(
                                    'StudyExperienceReply',
                                    reply.id,
                                    reply.content.slice(0, 100),
                                    reply.isAnonymous
                                  )
                                }
                                className="rounded-lg p-1 text-[#77766F] hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                                aria-label="Report reply"
                              >
                                <Flag className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                          <p className={cn(
                            'text-xs sm:text-sm text-[#20211F] leading-relaxed whitespace-pre-wrap break-words',
                            isLongReply && !isReplyExpanded && 'line-clamp-3'
                          )}>
                            {reply.content}
                          </p>
                          {isLongReply && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedReplyContent((prev) => ({ ...prev, [reply.id]: !isReplyExpanded }))
                              }
                              className="text-[11px] font-semibold text-[#526457] hover:underline cursor-pointer"
                            >
                              {isReplyExpanded ? 'Show less' : 'Show more'}
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}
                  {hasRealBackend && expRepliesHasMore && (
                    <div className="flex justify-center pt-1">
                      <button
                        type="button"
                        disabled={expRepliesLoading}
                        onClick={handleLoadMoreReplies}
                        className="rounded-full border border-[#E7E3DC] bg-white px-4 py-1.5 text-xs font-semibold text-[#20211F] hover:bg-[#F5F2EC] disabled:opacity-60 cursor-pointer"
                      >
                        {expRepliesLoading ? 'Loading...' : 'Load more replies'}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Text-only glass-style reply composer (no image/video controls) */}
              <form
                onSubmit={(e) => void handleSubmitExpReply(e)}
                className="border-t border-[#E7E3DC] bg-white/95 backdrop-blur-md p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-2 shrink-0"
              >
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={expReplyInput}
                    onChange={(e) => setExpReplyInput(e.target.value)}
                    placeholder="Write a helpful text reply..."
                    maxLength={1500}
                    className="min-w-0 flex-1 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs sm:text-sm text-[#20211F] placeholder:text-[#77766F] focus:outline-none focus:ring-2 focus:ring-[#526457]/30"
                  />
                  <button
                    type="submit"
                    disabled={expReplyPosting || !expReplyInput.trim()}
                    aria-label="Send reply"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#20211F] text-white hover:bg-[#3A3B37] disabled:opacity-40 cursor-pointer"
                  >
                    {expReplyPosting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  </button>
                </div>
                <IdentitySelectorPill
                  displayName={user.displayName}
                  isAnonymous={expReplyAnon}
                  onChange={setExpReplyAnon}
                />
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ShareSheetModal
        open={Boolean(sharePayload)}
        payload={sharePayload}
        onClose={() => setSharePayload(null)}
      />
    </div>
  );
};
