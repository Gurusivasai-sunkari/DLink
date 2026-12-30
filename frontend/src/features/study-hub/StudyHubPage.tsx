import { MediaGallery } from '../../components/media/MediaGallery';
import { apiClient } from '../../services/api';
import { realtimeClient } from '../../services/realtime';
import { accountStorageKey } from '../../services/sessionStoragePolicy';
import { sessionBoundary } from '../../services/sessionBoundary';
import { createMutationLocks, clearSubmittedDraft } from '../../services/mutationOwnership';
import React, { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowBigUp,
  Award,
  BookOpen,
  CheckCircle2,
  Flag,
  Heart,
  HelpCircle,
  MoreHorizontal,
  Plus,
  Share2,
  Trash2,
} from 'lucide-react';
import type {
  StudyCategory,
  StudyDoubt,
  StudyExperience,
  StudyExperienceCategory,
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
    targetType: 'Post' | 'Comment' | 'Resource';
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
  const [postingExp, setPostingExp] = useState(false);

  const mapServerExperience = (raw: any): StudyExperience => {
    const isAnon = Boolean(raw.isAnonymous);
    const name = raw.author?.displayName || 'Student';
    const initials = name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p: string) => p[0]?.toUpperCase() || '')
      .join('') || 'S';
    return {
      id: raw.id,
      category: (raw.category || 'Exam Prep') as StudyExperienceCategory,
      title: raw.title,
      courseOrTopic: raw.topic || undefined,
      content: raw.content,
      isAnonymous: isAnon,
      authorId: raw.isOwn ? user.id : undefined,
      ...(isAnon || !raw.author
        ? {}
        : {
            author: {
              id: raw.author.id,
              name,
              handle: raw.author.id,
              avatarColor: '#6366f1',
              initials,
              department: raw.author.department || '',
              year: raw.author.year || '',
              verified: true,
            },
          }),
      timestamp: raw.createdAt ? new Date(raw.createdAt).toLocaleDateString() : 'Today',
      likes: Number(raw.likes || 0),
      likedByMe: Boolean(raw.liked),
    };
  };

  useEffect(() => {
    if (!hasRealBackend) return;
    let cancelled = false;
    apiClient
      .listExperiences({ limit: 30 })
      .then((res) => {
        if (cancelled) return;
        setServerExperiences((res.experiences || []).map(mapServerExperience));
      })
      .catch(() => {
        if (!cancelled) setExperienceError('Unable to load campus experiences right now.');
      });

    const onRefresh = (ev: Event) => {
      const data = (ev as CustomEvent<any>).detail;
      if (Array.isArray(data?.experiences)) {
        setServerExperiences(data.experiences.map(mapServerExperience));
      }
    };
    window.addEventListener('dlink:study-experiences-refresh', onRefresh);
    const unsubCreated = realtimeClient.subscribe<{ id?: string; experience?: any }>(
      'study:experience_created',
      (ev) => {
        if (!ev?.experience?.id) return;
        const mapped = mapServerExperience(ev.experience);
        setServerExperiences((prev) => {
          const list = prev ?? [];
          return list.some((x) => x.id === mapped.id) ? list : [mapped, ...list];
        });
      }
    );
    const unsubDeleted = realtimeClient.subscribe<{ id?: string }>('study:experience_deleted', (ev) => {
      if (!ev?.id) return;
      setServerExperiences((prev) => (prev ? prev.filter((x) => x.id !== ev.id) : prev));
    });
    const unsubLike = realtimeClient.subscribe<{ id?: string; likes?: number }>(
      'study:experience_like_updated',
      (ev) => {
        if (!ev?.id || typeof ev.likes !== 'number') return;
        setServerExperiences((prev) =>
          prev ? prev.map((x) => (x.id === ev.id ? { ...x, likes: ev.likes! } : x)) : prev
        );
      }
    );
    return () => {
      cancelled = true;
      window.removeEventListener('dlink:study-experiences-refresh', onRefresh);
      unsubCreated();
      unsubDeleted();
      unsubLike();
    };
  }, [hasRealBackend]);

  const visibleExperiences = hasRealBackend
    ? (serverExperiences ?? [])
    : experiences.length > 0
      ? experiences
      : INITIAL_EXPERIENCES;
  const [expFilter, setExpFilter] = useViewState<'All' | StudyExperienceCategory>('study-hub:experience-filter', 'All');
  const [expModalOpen, setExpModalOpen] = useState(false);
  const [expCategory, setExpCategory] = useState<StudyExperienceCategory>('Exam Prep');
  const [experienceError, setExperienceError] = useState<string | null>(null);
  const [expTitle, setExpTitle] = useState('');
  const [expCourse, setExpCourse] = useState('');
  const [expContent, setExpContent] = useState('');
  const [expAnon, setExpAnon] = useState(user.defaultAnonymous);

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
    targetType: 'Post' | 'Comment' | 'Resource',
    targetId: string,
    targetSnippet: string,
    isAnonymousTarget: boolean
  ) => {
    setOpenMenuId(null);
    if (onReportContent) {
      onReportContent({ targetType, targetId, targetSnippet, isAnonymousTarget });
    }
  };

  const normalizedSearch = searchQuery.trim().toLowerCase();

  const filteredExperiences = useMemo(() => {
    return visibleExperiences.filter((e) => {
      if (expFilter !== 'All' && e.category !== expFilter) return false;
      if (normalizedSearch) {
        const hay = `${e.title} ${e.content} ${e.courseOrTopic || ''} ${e.category}`.toLowerCase();
        if (!hay.includes(normalizedSearch)) return false;
      }
      return true;
    });
  }, [experiences, expFilter, normalizedSearch]);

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
      try {
        const res = await apiClient.createExperience({
          category: expCategory,
          title: expTitle.trim(),
          topic: expCourse.trim(),
          content: expContent.trim(),
          isAnonymous: expAnon,
        });
        const mapped = mapServerExperience(res.experience);
        setServerExperiences((prev) => {
          const list = prev ?? [];
          return list.some((x) => x.id === mapped.id) ? list : [mapped, ...list];
        });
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
      const prevSnapshot = serverExperiences;
      setServerExperiences((prev) =>
        prev
          ? prev.map((e) =>
              e.id === expId
                ? {
                    ...e,
                    likedByMe: !e.likedByMe,
                    likes: e.likedByMe ? Math.max(0, e.likes - 1) : e.likes + 1,
                  }
                : e
            )
          : prev
      );
      apiClient
        .toggleExperienceLike(expId)
        .then((res) => {
          setServerExperiences((prev) =>
            prev ? prev.map((e) => (e.id === expId ? { ...e, likedByMe: res.liked, likes: res.likes } : e)) : prev
          );
        })
        .catch(() => {
          setServerExperiences(prevSnapshot);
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

          <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={expFilter}
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="will-change-[transform,opacity] motion-reduce:transition-none"
          >
          {filteredExperiences.length === 0 ? (
            <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center space-y-2">
              <p className="text-sm font-semibold text-[#20211F]">
                No study experiences in this category yet.
              </p>
              <p className="text-xs text-[#77766F]">
                Share your exam prep strategy, viva tips, or placement notes!
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredExperiences.map((exp) => {
                const menuKey = `exp-${exp.id}`;
                return (
                  <article
                    key={exp.id}
                    data-scroll-anchor={'experience:' + exp.id}
                    className="rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <AuthorIdentity
                        isAnonymous={exp.isAnonymous}
                        author={exp.isAnonymous ? undefined : exp.author}
                        timestamp={exp.timestamp}
                        compact
                      />
                      <div className="flex items-center gap-1.5 shrink-0 relative">
                        <span className="rounded-full bg-[#EDF1EE] px-2.5 py-0.5 text-[10px] font-bold text-[#526457]">
                          {exp.category}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setOpenMenuId((prev) => (prev === menuKey ? null : menuKey))
                          }
                          className="rounded-lg p-1 text-[#77766F] hover:bg-[#F5F2EC] hover:text-[#20211F]"
                          aria-label="More options"
                        >
                          <MoreHorizontal className="h-4 w-4" />
                        </button>
                        {openMenuId === menuKey && (
                          <div className="absolute right-0 top-full mt-1 w-36 rounded-xl border border-[#E7E3DC] bg-white p-1 shadow-lg z-20">
                            {exp.author?.id === user.id ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  if (hasRealBackend) {
                                    apiClient
                                      .deleteExperience(exp.id)
                                      .then(() => setServerExperiences((prev) => (prev ? prev.filter((item) => item.id !== exp.id) : prev)))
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
                                onClick={() =>
                                  handleReportItem(
                                    'Post',
                                    exp.id,
                                    `${exp.title} (${exp.category})`,
                                    exp.isAnonymous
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

                    <div>
                      {exp.courseOrTopic && (
                        <p className="text-[11px] font-semibold text-[#526457] mb-0.5">
                          {exp.courseOrTopic}
                        </p>
                      )}
                      <h3 className="font-display text-sm sm:text-base font-bold text-[#20211F]">
                        {exp.title}
                      </h3>
                      <p className="mt-1 text-xs sm:text-sm text-[#55544E] leading-relaxed whitespace-pre-line">
                        {exp.content}
                      </p>
                    </div>

                    <div className="flex items-center justify-between border-t border-slate-100 pt-2.5">
                      <button
                        type="button"
                        onClick={() => handleToggleExpLike(exp.id)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition active:scale-95',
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
                        onClick={() =>
                          handleTriggerShare({
                            title: `${exp.category}: ${exp.title}`,
                            text: exp.content.slice(0, 140),
                            url: `${window.location.origin}/study-hub?exp=${encodeURIComponent(exp.id)}`,
                          })
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#77766F] hover:text-[#20211F]"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        <span>Share</span>
                      </button>
                    </div>
                  </article>
                );
              })}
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
                                  'Post',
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
                                            'Comment',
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

      <ShareSheetModal
        open={Boolean(sharePayload)}
        payload={sharePayload}
        onClose={() => setSharePayload(null)}
      />
    </div>
  );
};
