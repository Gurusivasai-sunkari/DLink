import { readSessionCollection } from '../../services/sessionStoragePolicy';
import { createFunPresentation, funZoneUnseen, isPresented, stableContentOrder } from '../../services/funZoneUnseen';
import { useViewState } from '../../hooks/useNavigationState';
import { captureThumbnail, imageViewer } from '../../components/media/imageViewerState';
import { PrivateMediaImage } from '../../components/PrivateMediaImage';
import type { MediaAttachmentItem } from '../../types';
import { mergeRecoveryRecords } from '../../services/feedReconciliation';
import {
  applyQotdReplyVisibilityResults,
  reconcileBattlesRecovery,
  reconcileQotdRecovery,
} from '../../services/recoveryReconciliation';
import { clearSubmittedDraft, createMutationLocks, insertConfirmed } from '../../services/mutationOwnership';
import {
  createReactionBaselineTracker,
  createReactionSequencer,
  createSerializedTargetQueue,
  cursorFromHistoricalPreview,
  resolveQotdDraftClear,
  resolveReactionErrorOutcome,
  shouldShowLoadMoreReplies,
  type ReplyPaginationCursor,
} from '../../services/reactionOrdering';
import React, { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowRight,
  Camera,
  ChevronDown,
  ChevronUp,
  Flag,
  Flame,
  ImagePlus,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Plus,
  Send,
  Share2,
  SmilePlus,
  Sparkles,
  Swords,
  VenetianMask,
  Zap,
} from 'lucide-react';
import type { OpenMicEntry, PublicAuthor, ReactionType, UserProfile } from '../../types';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { IdentitySelectorPill } from '../anonymous-system/IdentityBadge';
import { Modal } from '../../components/Modal';
import BouncingDotTabs from '../../components/ui/BouncingDotTabs';
import { realtimeClient } from '../../services/realtime';
import { ShareSheetModal } from '../../components/ShareSheetModal';
import GlassSelect from '../../components/ui/GlassSelect';
import { cn } from '../../utils/cn';
import { apiClient, isBackendConfigured, isPrivateMediaAccessPath } from '../../services/api';
import { authStorage } from '../auth/mockAuth';
import { CAMPUS_REACTIONS } from '../../utils/reactions';
import { sharePost, type SharePayload } from '../../utils/share';
import { compressImageToWebP, IMAGE_COMPRESS_PRESETS } from '../../utils/imageCompress';
import {
  buildFunZoneMediaPayload,
  createInitialFunZoneMediaState,
  createSessionMediaCleanup,
  FunZoneMediaController,
  type FunZoneMediaState,
  type FunZoneUploadPurpose,
} from '../../services/funZoneMedia';

type MemeTheme = 'obsidian' | 'indigo' | 'peach' | 'mint';
type QotdQuickReaction = 'like' | 'fire' | 'laugh';

function useStableContent<T extends { id: string }>(items: T[]) {
  const order = useRef<string[]>([]);
  return useMemo(() => {
    const next = stableContentOrder(order.current, items);
    order.current = next.map((item) => item.id);
    return next;
  }, [items]);
}

interface FunZonePageProps {
  user: UserProfile;
  isDemoMode?: boolean;
  initialFocus?: string;
  loadStatus?: 'loading' | 'ready' | 'error';
  openMic: OpenMicEntry[];
  onAddOpenMic: (entry: OpenMicEntry) => void | Promise<void>;
  onToggleOpenMicLike: (entryId: string) => void;
  onReactOpenMic?: (entryId: string, key: 'laugh' | 'fire' | 'skull') => void;
  onCreativeReacted?: (entryId: string, reactions: { laugh: number; fire: number; skull: number }) => void;
  onNotify: (msg: string) => void;
  onAuthorClick?: (author: PublicAuthor) => void;
  onReportQotdContent?: (payload: {
    targetType: 'DailyQuestionResponse' | 'DailyQuestionReply';
    targetId: string;
    targetSnippet: string;
    isAnonymousTarget: boolean;
  }) => void;
}

interface MemeItem {
  id: string;
  attachments?: MediaAttachmentItem[];
  tag: string;
  caption: string;
  imageUrl?: string;
  theme?: MemeTheme;
  isOwn?: boolean;
  authorId?: string;
  authorName?: string;
  authorLabel: string;
  reactions: Record<string, number>;
  myReaction: string;
}

interface BattleItem {
  id: string;
  title: string;
  left: { label: string; votes: number };
  right: { label: string; votes: number };
  voted: '' | 'left' | 'right';
  suggestedBy?: string;
}

interface CampusShotItem {
  id: string;
  attachments?: MediaAttachmentItem[];
  location: string;
  caption: string;
  imageUrl: string;
  isOwn?: boolean;
  authorId?: string;
  authorName?: string;
  authorLabel: string;
  isAnonymous: boolean;
  timestamp: string;
  likes: number;
  likedByMe?: boolean;
  reactions?: { laugh: number; fire: number; skull: number };
  myReaction?: '' | 'laugh' | 'fire' | 'skull';
  fallbackGradient: string;
  fromOpenMic?: boolean;
}

interface QotdReplyItem {
  id: string;
  authorLabel: string;
  isAnonymous: boolean;
  isOwn?: boolean;
  author?: PublicAuthor;
  text: string;
  timestamp: string;
  createdAt?: string;
  reactions: Record<QotdQuickReaction, number>;
  myReaction?: QotdQuickReaction | '';
}

interface QotdAnswerItem {
  id: string;
  authorLabel: string;
  isAnonymous: boolean;
  isOwn?: boolean;
  author?: PublicAuthor;
  text: string;
  timestamp: string;
  reactions: Record<QotdQuickReaction, number>;
  myReaction?: QotdQuickReaction | '';
  replyCount?: number;
  repliesHasMore?: boolean;
  replies: QotdReplyItem[];
}

const CAMPUS_TAG_OPTIONS = [
  '📍 Main Gate',
  '📚 Library',
  '🏢 Hostel',
  '☕ Canteen',
  '✨ General',
  'MEME',
  'POETRY',
  'ART',
];

function getInitials(label?: string | null): string {
  const cleaned = (label ?? '').replace(/[^a-zA-Z0-9\s]/g, '').trim();
  if (!cleaned) return 'ST';
  const parts = cleaned.split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

const DEFAULT_DEMO_MEMES: MemeItem[] = [
  {
    id: 'meme-1',
    tag: 'POV: 11:57 PM Portal',
    caption:
      '“Uploaded in 0.4s, now staring at the ‘Submitted’ badge like I just defused a bomb.”',
    theme: 'obsidian',
    authorLabel: 'Anonymous Student',
    reactions: { laugh: 134, fire: 62, skull: 48 },
    myReaction: '',
  },
  {
    id: 'meme-2',
    tag: '8:30 AM Lecture',
    caption:
      'Walking into Block C with iced coffee pretending I didn’t wake up 11 minutes ago.',
    theme: 'indigo',
    authorLabel: 'Rohan Verma',
    reactions: { laugh: 92, fire: 41, skull: 76 },
    myReaction: '',
  },
  {
    id: 'meme-3',
    tag: 'Hostel Wi-Fi',
    caption:
      'Works at 4K during reels, disconnects the exact second the quiz timer starts.',
    theme: 'peach',
    authorLabel: 'Aarav Mehta',
    reactions: { laugh: 118, fire: 29, skull: 84 },
    myReaction: '',
  },
  {
    id: 'meme-4',
    tag: 'Lab Viva',
    caption:
      'When the external asks “why did you use this resistor?” and you just smile.',
    theme: 'mint',
    authorLabel: 'Diya Krishnan',
    reactions: { laugh: 77, fire: 19, skull: 53 },
    myReaction: '',
  },
];

const DEFAULT_DEMO_SHOTS: CampusShotItem[] = [
  {
    id: 'shot-1',
    location: 'Library Terrace',
    caption: 'Golden hour hitting the glass facade right before evening chai.',
    imageUrl:
      'https://images.unsplash.com/photo-1541339907198-e08756dedf3f?auto=format&fit=crop&w=1000&q=80',
    authorLabel: 'Aarav Mehta',
    isAnonymous: false,
    timestamp: '2h ago',
    likes: 84,
    likedByMe: false,
    fallbackGradient: 'from-indigo-100 to-purple-100',
  },
  {
    id: 'shot-2',
    location: 'Main Gate',
    caption: 'Post-monsoon reflections on the walkway after 5 PM lab let out.',
    imageUrl:
      'https://images.unsplash.com/photo-1523050854058-8df90110c9f1?auto=format&fit=crop&w=1000&q=80',
    authorLabel: 'Diya Krishnan',
    isAnonymous: false,
    timestamp: '6h ago',
    likes: 112,
    likedByMe: false,
    fallbackGradient: 'from-orange-100 to-rose-100',
  },
  {
    id: 'shot-3',
    location: 'Vedavati Hostel',
    caption: 'Late-night corridor lights while the whole wing preps for viva.',
    imageUrl:
      'https://images.unsplash.com/photo-1519452575417-564c1401ecc0?auto=format&fit=crop&w=1000&q=80',
    authorLabel: 'Anonymous Student',
    isAnonymous: true,
    timestamp: '1d ago',
    likes: 67,
    likedByMe: false,
    fallbackGradient: 'from-emerald-100 to-teal-100',
  },
  {
    id: 'shot-4',
    location: 'Academic Quad',
    caption: 'Crisp morning light across the brick arcade before first period.',
    imageUrl:
      'https://images.unsplash.com/photo-1562774053-701939374585?auto=format&fit=crop&w=1000&q=80',
    authorLabel: 'Rohan Verma',
    isAnonymous: false,
    timestamp: '2d ago',
    likes: 53,
    likedByMe: false,
    fallbackGradient: 'from-sky-100 to-indigo-100',
  },
];

const INITIAL_QOTD_ANSWERS: QotdAnswerItem[] = [
  {
    id: 'q-1',
    authorLabel: 'Anonymous Student',
    isAnonymous: true,
    text: 'Sleep wins every single time. Proxy squad assemble.',
    timestamp: '2h ago',
    reactions: { like: 41, fire: 12, laugh: 8 },
    myReaction: '',
    replies: [
      {
        id: 'qr-1',
        authorLabel: 'Aarav Mehta',
        isAnonymous: false,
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
        text: '74% is basically 75% if you squint hard enough.',
        timestamp: '1h ago',
        reactions: { like: 14, fire: 4, laugh: 6 },
        myReaction: '',
      },
    ],
  },
  {
    id: 'q-2',
    authorLabel: 'Diya Krishnan',
    isAnonymous: false,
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
    text: '8 AM lecture in a hoodie, then straight back to bed at 9:05 AM.',
    timestamp: '4h ago',
    reactions: { like: 29, fire: 18, laugh: 5 },
    myReaction: '',
    replies: [],
  },
  {
    id: 'q-3',
    authorLabel: 'Rohan Verma',
    isAnonymous: false,
    text: '74% is living on the edge—not risking detained list for 2 hours.',
    timestamp: '5h ago',
    reactions: { like: 19, fire: 8, laugh: 4 },
    myReaction: '',
    replies: [],
  },
  {
    id: 'q-4',
    authorLabel: 'Anonymous Student',
    isAnonymous: true,
    text: 'Depends entirely on whether the prof takes attendance at 8:01 or 8:45.',
    timestamp: '7h ago',
    reactions: { like: 22, fire: 9, laugh: 3 },
    myReaction: '',
    replies: [],
  },
];

const QOTD_QUICK_REACTIONS: Array<{
  key: QotdQuickReaction;
  emoji: string;
  label: string;
}> = [
  { key: 'like', emoji: '👍', label: 'Like' },
  { key: 'fire', emoji: '🔥', label: 'Fire' },
  { key: 'laugh', emoji: '😂', label: 'Haha' },
];

const SHOT_GRADIENTS = [
  'from-indigo-100 to-purple-100',
  'from-orange-100 to-rose-100',
  'from-emerald-100 to-teal-100',
];

const ImageWithFallback: React.FC<{
  src?: string;
  contentKey?: string;
  attachments?: MediaAttachmentItem[];
  alt: string;
  locationLabel?: string;
  gradientClass?: string;
  className?: string;
}> = ({
  src,
  contentKey,
  attachments,
  alt,
  locationLabel,
  gradientClass = 'from-indigo-100 to-purple-100',
  className = 'h-36 w-full object-cover',
}) => {
  const [failed, setFailed] = useState(false);

  const attachment = attachments?.find((item) => item.kind === 'image');
  const preview = attachment?.url || attachment?.originalUrl || src;

  if (!preview || failed) {
    return (
      <div
        className={cn(
          'flex flex-col items-center justify-center bg-gradient-to-br text-[#0F172A] p-4 text-center',
          gradientClass,
          className
        )}
      >
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/80 mb-1.5 shadow-xs">
          <Camera className="h-4 w-4 text-indigo-600" />
        </div>
        <p className="font-display text-xs font-bold tracking-tight line-clamp-1">
          {locationLabel || alt}
        </p>
      </div>
    );
  }

  const open = (image: HTMLImageElement, keyboard: boolean) => {
    imageViewer.open([{
      id: attachment?.mediaId || 'photo',
      preview, original: attachment?.originalUrl || preview,
      width: attachment?.width, height: attachment?.height,
      thumbnail: () => captureThumbnail(image),
    }], 0, image, keyboard, contentKey ? { postId: 'fun:' + contentKey } : undefined);
  };

  if (isPrivateMediaAccessPath(preview)) {
    return <PrivateMediaImage src={preview} variant="feed" alt={alt} className={className} onOpen={open} />;
  }

  return (
    <img
      src={preview}
      alt={alt}
      onError={() => setFailed(true)}
      className={className}
      loading="lazy"
      decoding="async"
      role="button"
      aria-haspopup="dialog"
      tabIndex={0}
      onClick={(event) => { event.stopPropagation(); open(event.currentTarget, false); }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) open(event.currentTarget, true);
      }}
    />
  );
};

type FunZoneMainTab = 'pulse' | 'drops';

const FunZoneTabBar: React.FC<{
  activeTab: FunZoneMainTab;
  onSelectTab: (tab: FunZoneMainTab) => void;
  prefersReducedMotion: boolean;
}> = React.memo(({ activeTab, onSelectTab, prefersReducedMotion }) => {
  const [uiTab, setUiTab] = useState<FunZoneMainTab>(activeTab);
  const lastActiveRef = useRef<FunZoneMainTab>(activeTab);
  const pendingTapRef = useRef<FunZoneMainTab | null>(null);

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
      <LayoutGroup id="funzone-tabs">
        <div
          role="tablist"
          aria-label="Daily Pulse and Fun Drops"
          className="relative grid w-full max-w-[340px] sm:max-w-sm mx-auto grid-cols-2 rounded-full border border-black/[0.08] bg-[#F5F3EE] p-1"
        >
          {[
            { id: 'pulse' as const, label: 'Daily Pulse', icon: Flame },
            { id: 'drops' as const, label: 'Fun Drops', icon: Sparkles },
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
                    layoutId="funzone-main-segment"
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

export const FunZonePage: React.FC<FunZonePageProps> = ({
  user,
  isDemoMode = false,
  initialFocus,
  loadStatus = 'ready',
  openMic,
  onAddOpenMic,
  onToggleOpenMicLike,
  onReactOpenMic,
  onCreativeReacted,
  onNotify,
  onAuthorClick,
  onReportQotdContent,
}) => {
  const battleSectionRef = useRef<HTMLElement>(null);
  const qotdSectionRef = useRef<HTMLDivElement>(null);

  const feedRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();

  type PulseFilter = 'all' | 'qotd' | 'battles';
  type DropsFilter = 'all' | 'memes' | 'shots' | 'creativity';
  const [mainTab, setMainTab] = useViewState<FunZoneMainTab>('fun-zone:main-tab', 'pulse');
  const [pulseFilter, setPulseFilter] = useViewState<PulseFilter>(
    'fun-zone:pulse-filter',
    initialFocus === 'qotd' ? 'qotd' : initialFocus === 'battle' ? 'battles' : 'all'
  );
  const [dropsFilter, setDropsFilter] = useViewState<DropsFilter>('fun-zone:drops-filter', 'all');
  const [postMenuOpen, setPostMenuOpen] = useState(false);
  const [openMemeTrayId, setOpenMemeTrayId] = useState<string | null>(null);
  const [extraReactions, setExtraReactions] = useState<
    Record<string, { laugh: number; fire: number; skull: number; my?: 'laugh' | 'fire' | 'skull' }>
  >({});
  const [sharePayload, setSharePayload] = useState<SharePayload | null>(null);

  // 1. Question of the Day
  const [qotdPrompt, setQotdPrompt] = useState(
    "What's one unwritten campus rule every fresher learns in Week 1?"
  );
  const [qotdId, setQotdId] = useState<string | null>(null);
  const [qotdSuggestedBy, setQotdSuggestedBy] = useState<string>(
    isDemoMode ? 'Diya Krishnan' : 'Campus Member'
  );
  const [qotdAnswers, setQotdAnswers] = useLocalStorage<QotdAnswerItem[]>(
    'dlink_v1_qotd_home',
    isDemoMode ? INITIAL_QOTD_ANSWERS : []
  );
  const [qotdInput, setQotdInput] = useState('');
  const [qotdAnon, setQotdAnon] = useState(user.defaultAnonymous);
  const [qotdExpanded, setQotdExpanded] = useState(initialFocus === 'qotd');
  const [qotdVisibleCount, setQotdVisibleCount] = useState(3);
  const [qotdOpenReplies, setQotdOpenReplies] = useState<Record<string, boolean>>({});
  const [qotdReplyTarget, setQotdReplyTarget] = useState<{
    answerId: string;
    targetId: string;
    targetName: string;
  } | null>(null);
  const [qotdReplyInput, setQotdReplyInput] = useState('');
  const [qotdReplyAnon, setQotdReplyAnon] = useState(user.defaultAnonymous);
  const [qotdMenuId, setQotdMenuId] = useState<string | null>(null);

  // Suggest a Question Modal
  const [suggestQotdOpen, setSuggestQotdOpen] = useState(false);
  const [suggestQotdText, setSuggestQotdText] = useState('');
  const [suggestQotdAnon, setSuggestQotdAnon] = useState(false);
  const [, setQotdSuggestions] = useLocalStorage<
    Array<{
      id: string;
      question: string;
      suggestedBy: string;
      isAnonymous: boolean;
      createdAt: string;
    }>
  >('dlink_v1_qotd_suggestions', []);

  // 2. Campus Battle — This or That (Single Active Battle)
  const [battles, setBattles] = useLocalStorage<BattleItem[]>(
    'dlink_v1_battles',
    isDemoMode
      ? [
          {
            id: 'b-1',
            title: 'Which is better?',
            left: { label: 'Morning Labs (8:30 AM)', votes: 68 },
            right: { label: 'Afternoon Labs (2:00 PM)', votes: 214 },
            voted: '',
            suggestedBy: 'Aarav Mehta',
          },
        ]
      : []
  );
  const [suggestBattleOpen, setSuggestBattleOpen] = useState(false);
  const [suggestBattleTitle, setSuggestBattleTitle] = useState('');
  const [suggestBattleLeft, setSuggestBattleLeft] = useState('');
  const [suggestBattleRight, setSuggestBattleRight] = useState('');
  const [suggestBattleAnon, setSuggestBattleAnon] = useState(false);
  const [, setBattleSuggestions] = useLocalStorage<
    Array<{
      id: string;
      title: string;
      left: string;
      right: string;
      suggestedBy: string;
      isAnonymous: boolean;
      createdAt: string;
    }>
  >('dlink_v1_battle_suggestions', []);

  // 3. Campus Memes
  const [memes, setMemes] = useLocalStorage<MemeItem[]>(
    'dlink_v1_memes',
    isDemoMode ? DEFAULT_DEMO_MEMES : []
  );
  const [memeModalOpen, setMemeModalOpen] = useState(false);
  const [memeTag, setMemeTag] = useState('MEME');
  const [memeCaption, setMemeCaption] = useState('');
  const [memeMediaState, setMemeMediaState] = useState<FunZoneMediaState>(
    createInitialFunZoneMediaState
  );
  const [memeAnon, setMemeAnon] = useState(user.defaultAnonymous);
  const [poppingReaction, setPoppingReaction] = useState<string | null>(null);

  // 4. Campus Shots
  const [campusShots, setCampusShots] = useLocalStorage<CampusShotItem[]>(
    'dlink_v1_campus_shots',
    isDemoMode ? DEFAULT_DEMO_SHOTS : []
  );
  const [shotModalOpen, setShotModalOpen] = useState(false);
  const [shotLocation, setShotLocation] = useState('Library Terrace');
  const [shotCaption, setShotCaption] = useState('');
  const [shotMediaState, setShotMediaState] = useState<FunZoneMediaState>(
    createInitialFunZoneMediaState
  );
  const [shotAnon, setShotAnon] = useState(user.defaultAnonymous);

  // 5. Creative Drops
  const [micModalOpen, setMicModalOpen] = useState(false);
  const [micKind, setMicKind] = useState<OpenMicEntry['kind']>('Poetry');
  const [micTitle, setMicTitle] = useState('');
  const [micContent, setMicContent] = useState('');
  const [micAnon, setMicAnon] = useState(user.defaultAnonymous);
  const [funFeedReady, setFunFeedReady] = useState(() => !isBackendConfigured() || !authStorage.getToken());
  const [funZoneError, setFunZoneError] = useState<string | null>(null);
  const [qotdSubmitting, setQotdSubmitting] = useState(false);
  const [suggestQotdSubmitting, setSuggestQotdSubmitting] = useState(false);
  const [suggestBattleSubmitting, setSuggestBattleSubmitting] = useState(false);
  const [battleVoting, setBattleVoting] = useState(false);
  const [memeSubmitting, setMemeSubmitting] = useState(false);
  const [shotSubmitting, setShotSubmitting] = useState(false);
  const [micSubmitting, setMicSubmitting] = useState(false);

  const hasBackend = isBackendConfigured() && Boolean(authStorage.getToken());

  useEffect(() => {
    if (initialFocus === 'battle') {
      setMainTab('pulse');
      setPulseFilter('battles');
      battleSectionRef.current?.scrollIntoView({ block: 'start' });
    }
    if (initialFocus === 'qotd') {
      setMainTab('pulse');
      setPulseFilter('qotd');
      setQotdExpanded(true);
      qotdSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [initialFocus]);

  const activeQotd = useRef(qotdId);

  useEffect(() => {
    if (!hasBackend) return;
    let cancelled = false;
    const startingQuestion = activeQotd.current;
    const qotdBaseline = new Map(qotdAnswers.map((answer) => [answer.id, answer]));
    const memeBaseline = new Map(memes.map((meme) => [meme.id, meme]));
    const battleBaseline = new Map(battles.map((battle) => [battle.id, battle]));
    Promise.allSettled([
      apiClient.getQotd(),
      Array.isArray(readSessionCollection('dlink_v1_memes')) ? Promise.resolve({ memes: readSessionCollection('dlink_v1_memes') as MemeItem[] }) : apiClient.listMemes(),
      apiClient.listBattles(),
    ]).then(([qRes, mRes, bRes]) => {
      if (cancelled) return;
      setFunFeedReady(true);
      if (qRes.status === 'fulfilled' && activeQotd.current === startingQuestion) {
        const question = qRes.value.question?.id ?? null;
        const sameQuestion = startingQuestion === question;
        activeQotd.current = question;
        setQotdId(question);
        setQotdPrompt(qRes.value.question.prompt);
        const maybeSuggester = (qRes.value.question as { suggestedBy?: string })
          .suggestedBy;
        setQotdSuggestedBy(maybeSuggester || 'Campus Member');
        if (Array.isArray(qRes.value.responses)) {
          // H02: Initialize authoritative historical reply continuation cursors from preview payload.
          if (!sameQuestion) qotdReplyCursorsRef.current.clear();
          for (const r of qRes.value.responses as any[]) {
            if (!qotdReplyCursorsRef.current.has(r.id)) {
              qotdReplyCursorsRef.current.set(
                r.id,
                Array.isArray(r.replies) ? cursorFromHistoricalPreview(r.replies) : null,
              );
            }
          }
          setQotdAnswers((prev) => activeQotd.current !== question ? prev : mergeRecoveryRecords(
            sameQuestion ? prev : [], qRes.value.responses.map((r: any) => ({
              id: r.id,
              authorLabel: r.authorLabel,
              isAnonymous: r.isAnonymous,
              isOwn: Boolean(r.isOwn),
              text: r.text,
              timestamp: 'Today',
              reactions: r.reactions ?? { like: 0, fire: 0, laugh: 0 },
              myReaction: (r.myReaction ?? '') as '' | 'like' | 'fire' | 'laugh',
              replyCount: typeof r.replyCount === 'number' ? r.replyCount : Array.isArray(r.replies) ? r.replies.length : 0,
              repliesHasMore: Boolean(r.repliesHasMore),
              replies: Array.isArray(r.replies) ? r.replies.map((rep: any) => ({
                ...rep,
                timestamp: rep.timestamp || 'Today',
                reactions: rep.reactions ?? { like: 0, fire: 0, laugh: 0 },
                myReaction: (rep.myReaction ?? '') as '' | 'like' | 'fire' | 'laugh',
              })) : [],
            })), sameQuestion ? qotdBaseline : new Map(),
          ));
        }
      }
      if (mRes.status === 'fulfilled') {
        setMemes((prev) => mergeRecoveryRecords(prev, mRes.value.memes.filter((item) => !funZoneUnseen.isRemoved('meme:' + item.id)), memeBaseline));
      }
      if (bRes.status === 'fulfilled') {
        setBattles((prev) => mergeRecoveryRecords(prev, bRes.value.battles, battleBaseline));
      }
      if (
        qRes.status === 'rejected' &&
        mRes.status === 'rejected' &&
        bRes.status === 'rejected'
      ) {
        setFunZoneError('Unable to load Fun Zone data from backend.');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [hasBackend]);

  // REVIEW-13 F02/F03 / REVIEW-14 A10: Apply schedule-updated and reconnect-recovery
  // QOTD/battle responses while preserving newer realtime answers and battle votes.
  const qotdUpdatedAtRef = useRef<number>(0);
  const qotdAnswerUpdatedAtRef = useRef<Map<string, number>>(new Map());
  const deletedQotdAnswerIdsRef = useRef<Map<string, number>>(new Map());
  const deletedQotdReplyIdsRef = useRef<Set<string>>(new Set());
  const qotdReplyCreatedAtRef = useRef<Map<string, number>>(new Map());
  const qotdRecoverySeqRef = useRef(0);
  const battlesUpdatedAtRef = useRef<Map<string, number>>(new Map());
  const deletedBattleIdsRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    if (!hasBackend) return;
    const onQotd = (ev: Event) => {
      const data = (ev as CustomEvent<any>).detail;
      if (!data?.question) return;
      const requestedAt = typeof data.__requestedAt === 'number' ? data.__requestedAt : Date.now();
      if (requestedAt < qotdUpdatedAtRef.current) return;
      const questionId = data.question.id ?? null;
      const sameQuestion = activeQotd.current === questionId;
      const myRecoverySeq = ++qotdRecoverySeqRef.current;
      const ownerEpoch = qotdReactionSeqRef.current.getSessionEpoch();
      activeQotd.current = questionId;
      setQotdId(questionId);
      setQotdPrompt(data.question.prompt);
      const maybeSuggester = (data.question as { suggestedBy?: string }).suggestedBy;
      setQotdSuggestedBy(maybeSuggester || 'Campus Member');
      if (Array.isArray(data.responses)) {
        // F03: Collect previously loaded deep reply IDs that are NOT covered by an authoritative
        // complete preview so we can verify their live visibility in bounded 250-ID batches.
        const deepReplyIdsToVerify: string[] = [];
        if (sameQuestion && questionId) {
          const previewById = new Map<string, any>(
            data.responses.filter((r: any) => r?.id).map((r: any) => [r.id, r]),
          );
          for (const ans of qotdAnswersRef.current) {
            const incomingAns = previewById.get(ans.id);
            if (!incomingAns) continue;
            const incReplies = Array.isArray(incomingAns.replies) ? incomingAns.replies : [];
            const incCount = typeof incomingAns.replyCount === 'number' ? incomingAns.replyCount : undefined;
            const isComplete =
              !Boolean(incomingAns.repliesHasMore) &&
              incCount !== undefined &&
              incCount === incReplies.length;
            if (isComplete) continue;
            const previewReplyIds = new Set(incReplies.map((r: any) => r?.id).filter(Boolean));
            for (const rep of ans.replies ?? []) {
              if (!rep?.id || previewReplyIds.has(rep.id)) continue;
              const createdAt = qotdReplyCreatedAtRef.current.get(rep.id);
              if (createdAt !== undefined && createdAt > requestedAt) continue;
              deepReplyIdsToVerify.push(rep.id);
            }
          }
        }
        setQotdAnswers((prev) => {
          if (activeQotd.current !== questionId) return prev;
          return reconcileQotdRecovery(
            prev,
            data.responses,
            sameQuestion,
            requestedAt,
            qotdAnswerUpdatedAtRef.current,
            deletedQotdAnswerIdsRef.current,
            deletedQotdReplyIdsRef.current,
            qotdReplyCreatedAtRef.current,
          ) as QotdAnswerItem[];
        });
        if (questionId && deepReplyIdsToVerify.length > 0) {
          void apiClient
            .checkQotdReplyVisibility(questionId, deepReplyIdsToVerify)
            .then((vis) => {
              if (myRecoverySeq !== qotdRecoverySeqRef.current) return;
              if (activeQotd.current !== questionId) return;
              if (qotdReactionSeqRef.current.getSessionEpoch() !== ownerEpoch) return;
              const checkedSet = new Set(vis.checkedIds || []);
              const removedSet = new Set(vis.removedIds || []);
              for (const rid of removedSet) {
                if (!checkedSet.has(rid)) continue;
                if (deletedQotdReplyIdsRef.current.size >= 500) {
                  const oldest = deletedQotdReplyIdsRef.current.values().next().value;
                  if (oldest !== undefined) deletedQotdReplyIdsRef.current.delete(oldest);
                }
                deletedQotdReplyIdsRef.current.add(rid);
              }
              setQotdAnswers((prev) =>
                applyQotdReplyVisibilityResults(
                  prev,
                  checkedSet,
                  removedSet,
                  vis.replyCounts || {},
                  requestedAt,
                  qotdReplyCreatedAtRef.current,
                ) as QotdAnswerItem[],
              );
            })
            .catch(() => {
              // Failed visibility check must never delete unchecked replies.
            });
        }
      }
      qotdUpdatedAtRef.current = Math.max(qotdUpdatedAtRef.current, requestedAt);
    };
    const onBattles = (ev: Event) => {
      const data = (ev as CustomEvent<any>).detail;
      if (!Array.isArray(data?.battles)) return;
      const requestedAt = typeof data.__requestedAt === 'number' ? data.__requestedAt : Date.now();
      setBattles((prev) =>
        reconcileBattlesRecovery(
          prev,
          data.battles,
          requestedAt,
          battlesUpdatedAtRef.current,
          deletedBattleIdsRef.current,
        ),
      );
    };
    window.addEventListener('dlink:funzone-qotd', onQotd);
    window.addEventListener('dlink:funzone-battles', onBattles);
    return () => {
      window.removeEventListener('dlink:funzone-qotd', onQotd);
      window.removeEventListener('dlink:funzone-battles', onBattles);
    };
  }, [hasBackend]);

  useEffect(() => {
    if (!hasBackend) return;
    const unsubItem = realtimeClient.subscribe<{
      kind: 'qotd' | 'battle';
      action: 'activated' | 'deleted';
      id: string;
      item?: {
        id: string;
        prompt?: string;
        title?: string;
        leftLabel?: string;
        rightLabel?: string;
        suggestedBy?: string;
        isActive?: boolean;
      };
      replacement?: { id: string; prompt: string; suggestedBy?: string };
    }>('fun_zone:item_updated', (ev) => {
      if (ev.kind === 'qotd' && ev.action === 'activated' && ev.item?.prompt) {
        activeQotd.current = ev.id;
        setQotdId(ev.id);
        setQotdPrompt(ev.item.prompt);
        if (ev.item.suggestedBy) setQotdSuggestedBy(ev.item.suggestedBy);
        setQotdAnswers([]);
        void apiClient.getQotd().then((res) => {
          if (res.question?.id !== ev.id || activeQotd.current !== ev.id) return;
          setQotdAnswers(res.responses.map((r) => ({
            id: r.id, authorLabel: r.authorLabel, isAnonymous: r.isAnonymous,
            isOwn: Boolean(r.isOwn), text: r.text, timestamp: 'Today',
            reactions: { like: 0, fire: 0, laugh: 0 }, myReaction: '', replies: [],
          })));
        }).catch(() => {});
      } else if (ev.kind === 'qotd' && ev.action === 'deleted' && ev.id === qotdId) {
        activeQotd.current = ev.replacement?.id ?? null;
        setQotdId(activeQotd.current);
        setQotdPrompt(ev.replacement?.prompt ?? 'Loading current question...');
        setQotdSuggestedBy(ev.replacement?.suggestedBy ?? 'Campus Member');
        setQotdAnswers([]);
        void apiClient.getQotd().then((res) => {
          if (res.question?.id !== ev.replacement?.id || activeQotd.current !== ev.replacement?.id) return;
          setQotdAnswers(res.responses.map((r) => ({
            id: r.id, authorLabel: r.authorLabel, isAnonymous: r.isAnonymous,
            isOwn: Boolean(r.isOwn), text: r.text, timestamp: 'Today',
            reactions: { like: 0, fire: 0, laugh: 0 }, myReaction: '', replies: [],
          })));
        }).catch(() => {});
      } else if (ev.kind === 'battle' && ev.action === 'activated' && ev.item) {
        const b = ev.item;
        battlesUpdatedAtRef.current.set(b.id, Date.now());
        deletedBattleIdsRef.current.delete(b.id);
        setBattles((prev) => {
          const exists = prev.some((x) => x.id === b.id);
          if (exists) return prev;
          return [
            {
              id: b.id,
              title: b.title || 'Which would you pick?',
              left: { label: b.leftLabel || 'Option A', votes: 0 },
              right: { label: b.rightLabel || 'Option B', votes: 0 },
              voted: '',
              suggestedBy: b.suggestedBy || 'Campus Member',
            },
            ...prev,
          ];
        });
      } else if (ev.kind === 'battle' && ev.action === 'deleted') {
        if (deletedBattleIdsRef.current.size >= 500) {
          const oldest = deletedBattleIdsRef.current.keys().next().value;
          if (oldest !== undefined) deletedBattleIdsRef.current.delete(oldest);
        }
        deletedBattleIdsRef.current.set(ev.id, Date.now());
        battlesUpdatedAtRef.current.set(ev.id, Date.now());
        setBattles((prev) => prev.filter((x) => x.id !== ev.id));
      }
    });
    const unsubVote = realtimeClient.subscribe<{
      id: string;
      left: { label: string; votes: number };
      right: { label: string; votes: number };
    }>('fun_zone:battle_voted', (ev) => {
      if (!ev?.id) return;
      battlesUpdatedAtRef.current.set(ev.id, Date.now());
      setBattles((prev) =>
        prev.map((b) =>
          b.id === ev.id
            ? {
                ...b,
                left: { ...b.left, votes: ev.left.votes },
                right: { ...b.right, votes: ev.right.votes },
              }
            : b
        )
      );
    });
    const unsubRespCreated = realtimeClient.subscribe<{ questionId: string; response: any }>(
      'fun_zone:response_created',
      (ev) => {
        const r = ev?.response;
        if (!r?.id || ev.questionId !== activeQotd.current) return;
        qotdAnswerUpdatedAtRef.current.set(r.id, Date.now());
        setQotdAnswers((prev) => {
          if (prev.some((a) => a.id === r.id)) return prev;
          return [
            {
              id: r.id,
              authorLabel: r.authorLabel || 'Student',
              isAnonymous: Boolean(r.isAnonymous),
              isOwn: false,
              text: r.text || '',
              timestamp: 'Just now',
              reactions: { like: 0, fire: 0, laugh: 0 },
              myReaction: '',
              replies: [],
            },
            ...prev,
          ];
        });
      }
    );
    const unsubRespDeleted = realtimeClient.subscribe<{ id: string }>(
      'fun_zone:response_deleted',
      (ev) => {
        if (!ev?.id) return;
        deletedQotdAnswerIdsRef.current.set(ev.id, Date.now());
        setQotdAnswers((prev) => prev.filter((a) => a.id !== ev.id));
      }
    );
    const unsubRespReacted = realtimeClient.subscribe<{ responseId: string; reactions: { like: number; fire: number; laugh: number } }>(
      'fun_zone:response_reacted',
      (ev) => {
        if (!ev?.responseId || !ev.reactions) return;
        qotdReactionBaselineRef.current.update(`ans:${ev.responseId}`, (cur) => ({
          ...cur,
          reactions: { ...ev.reactions },
        }));
        setQotdAnswers((prev) =>
          prev.map((a) => (a.id === ev.responseId ? { ...a, reactions: ev.reactions } : a))
        );
      }
    );
    const unsubReplyCreated = realtimeClient.subscribe<{ responseId: string; reply: any }>(
      'fun_zone:reply_created',
      (ev) => {
        const rep = ev?.reply;
        if (!ev?.responseId || !rep?.id) return;
        if (qotdReplyCreatedAtRef.current.size >= 500) {
          const oldest = qotdReplyCreatedAtRef.current.keys().next().value;
          if (oldest !== undefined) qotdReplyCreatedAtRef.current.delete(oldest);
        }
        qotdReplyCreatedAtRef.current.set(rep.id, Date.now());
        setQotdAnswers((prev) =>
          prev.map((a) => {
            if (a.id !== ev.responseId) return a;
            const list = a.replies ?? [];
            if (list.some((r) => r.id === rep.id)) return a;
            return {
              ...a,
              replies: [
                ...list,
                {
                  ...rep,
                  isOwn: false,
                  timestamp: 'Just now',
                  reactions: rep.reactions ?? { like: 0, fire: 0, laugh: 0 },
                  myReaction: '',
                },
              ],
            };
          })
        );
      }
    );
    const unsubReplyOwned = realtimeClient.subscribe<{ responseId: string; replyId: string }>(
      'fun_zone:reply_owned',
      (ev) => {
        if (!ev?.responseId || !ev?.replyId) return;
        setQotdAnswers((prev) =>
          prev.map((a) =>
            a.id === ev.responseId
              ? {
                  ...a,
                  replies: (a.replies ?? []).map((r) =>
                    r.id === ev.replyId ? { ...r, isOwn: true } : r
                  ),
                }
              : a
          )
        );
      }
    );
    const unsubReplyReacted = realtimeClient.subscribe<{ responseId: string; replyId: string; reactions: { like: number; fire: number; laugh: number } }>(
      'fun_zone:reply_reacted',
      (ev) => {
        if (!ev?.responseId || !ev?.replyId || !ev.reactions) return;
        qotdReactionBaselineRef.current.update(`rep:${ev.replyId}`, (cur) => ({
          ...cur,
          reactions: { ...ev.reactions },
        }));
        setQotdAnswers((prev) =>
          prev.map((a) =>
            a.id === ev.responseId
              ? {
                  ...a,
                  replies: (a.replies ?? []).map((r) =>
                    r.id === ev.replyId ? { ...r, reactions: ev.reactions } : r
                  ),
                }
              : a
          )
        );
      }
    );
    const unsubReplyDeleted = realtimeClient.subscribe<{ responseId: string; replyId: string }>(
      'fun_zone:reply_deleted',
      (ev) => {
        if (!ev?.responseId || !ev?.replyId) return;
        // S03: Track bounded deleted reply IDs so recovery merge never resurrects removed replies.
        if (deletedQotdReplyIdsRef.current.size >= 500) {
          const oldest = deletedQotdReplyIdsRef.current.values().next().value;
          if (oldest !== undefined) deletedQotdReplyIdsRef.current.delete(oldest);
        }
        deletedQotdReplyIdsRef.current.add(ev.replyId);
        setQotdAnswers((prev) =>
          prev.map((a) =>
            a.id === ev.responseId
              ? {
                  ...a,
                  replies: (a.replies ?? []).filter((r) => r.id !== ev.replyId),
                  replyCount: typeof a.replyCount === 'number' ? Math.max(0, a.replyCount - 1) : a.replyCount,
                }
              : a
          )
        );
      }
    );
    const unsubCreativeReacted = realtimeClient.subscribe<{ entryId: string; reactions: { laugh: number; fire: number; skull: number } }>(
      'fun_zone:creative_reacted',
      (ev) => {
        if (!ev?.entryId || !ev.reactions) return;
        // S05: Update authoritative openMic aggregates used by backend-enabled Creative/Campus Shot cards.
        onCreativeReacted?.(ev.entryId, ev.reactions);
        setExtraReactions((prev) => ({
          ...prev,
          [ev.entryId]: { ...ev.reactions, my: prev[ev.entryId]?.my },
        }));
      }
    );
    return () => {
      unsubItem();
      unsubVote();
      unsubRespCreated();
      unsubRespDeleted();
      unsubRespReacted();
      unsubReplyCreated();
      unsubReplyOwned();
      unsubReplyReacted();
      unsubReplyDeleted();
      unsubCreativeReacted();
    };
  }, [hasBackend, qotdId, setQotdAnswers]);

  const activeBattle = battles[0] ?? null;

  // Combine Campus Shots (local/demo + openMic Photography)
  const rawShots = useMemo<CampusShotItem[]>(() => {
    const micPhotos: CampusShotItem[] = openMic
      .filter((e) => e.kind === 'Photography')
      .map((e, idx) => ({
        id: e.id,
        attachments: e.attachments,
        location: e.title || 'Campus Corner',
        caption: e.content,
        imageUrl:
          e.imageUrl ||
          'https://images.unsplash.com/photo-1523050854058-8df90110c9f1?auto=format&fit=crop&w=1000&q=80',
        authorLabel: e.isAnonymous
          ? 'Anonymous Student'
          : e.author?.name || 'DLink Student',
        isAnonymous: e.isAnonymous,
        timestamp: e.timestamp,
        likes: e.likes,
        likedByMe: e.likedByMe,
        reactions: e.reactions,
        myReaction: e.myReaction,
        fallbackGradient: SHOT_GRADIENTS[idx % SHOT_GRADIENTS.length],
        fromOpenMic: true,
        isOwn: e.isOwn,
        authorId: e.author?.id,
      }));
    return [...micPhotos, ...campusShots];
  }, [openMic, campusShots]);

  const rawCreative = useMemo(
    () => openMic.filter((e) => e.kind !== 'Photography'),
    [openMic]
  );

  // Retain existing order when reactions, refreshes or arrivals replace objects.
  const orderedMemes = useStableContent(memes);
  const orderedShots = useStableContent(rawShots);
  const orderedCreative = useStableContent(rawCreative);

  useEffect(() => {
    funZoneUnseen.publish('meme', memes.map((item) => ({ key: 'meme:' + item.id,
      categories: ['memes'], own: item.isOwn || item.authorId === user.id })));
    funZoneUnseen.publish('shot', campusShots.map((item) => ({ key: 'shot:' + item.id,
      categories: ['shots'], own: item.isOwn || item.authorId === user.id })));
    funZoneUnseen.publish('creative', openMic.map((item) => ({ key: 'creative:' + item.id,
      categories: [item.kind === 'Photography' ? 'shots' : 'creativity'], own: item.isOwn || item.author?.id === user.id })));
  }, [memes, campusShots, openMic, user.id]);

  const handleReactExtra = (
    itemId: string,
    key: 'laugh' | 'fire' | 'skull',
    baseLikes = 0
  ) => {
    setPoppingReaction(`${itemId}-${key}`);
    setTimeout(() => setPoppingReaction(null), 260);
    if (hasBackend && onReactOpenMic) {
      onReactOpenMic(itemId, key);
      return;
    }
    setExtraReactions((prev) => {
      const curr = prev[itemId] || {
        laugh: baseLikes,
        fire: 0,
        skull: 0,
      };
      const wasSame = curr.my === key;
      const next = { ...curr };
      if (curr.my) {
        next[curr.my] = Math.max(0, next[curr.my] - 1);
      }
      if (wasSame) {
        next.my = undefined;
      } else {
        next[key] = (next[key] ?? 0) + 1;
        next.my = key;
      }
      return { ...prev, [itemId]: next };
    });
  };

  const createMediaDeps = (useBackend: boolean) => ({
    createPreviewUrl: useBackend ? (file: File) => URL.createObjectURL(file) : undefined,
    revokePreviewUrl: useBackend ? (url: string) => URL.revokeObjectURL(url) : undefined,
    compressImage: (file: File, purpose: FunZoneUploadPurpose) =>
      compressImageToWebP(
        file,
        purpose === 'campus_shot' ? IMAGE_COMPRESS_PRESETS.campus_shot : IMAGE_COMPRESS_PRESETS.fun_zone
      ),
    readPreviewDataUrl: (file: File) =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') resolve(reader.result);
          else reject(new Error('Could not read preview image.'));
        };
        reader.onerror = () => reject(new Error('Could not read preview image.'));
        reader.readAsDataURL(file);
      }),
    uploadToR2: async (
      file: File,
      purpose: FunZoneUploadPurpose,
      options: { signal: AbortSignal; existingMediaId?: string }
    ) => {
      if (!useBackend) {
        return { media: { id: `demo-${Date.now()}` } };
      }
      return apiClient.uploadFileDirectToR2(file, purpose, {
        signal: options.signal,
        existingMediaId: options.existingMediaId,
      });
    },
    deleteMedia: useBackend ? createSessionMediaCleanup((id) => apiClient.deleteMedia(id)) : undefined,
  });

  const memeControllerRef = useRef<FunZoneMediaController | null>(null);
  if (!memeControllerRef.current) {
    memeControllerRef.current = new FunZoneMediaController(
      'fun_zone',
      createMediaDeps(hasBackend),
      setMemeMediaState
    );
  }
  const shotControllerRef = useRef<FunZoneMediaController | null>(null);
  if (!shotControllerRef.current) {
    shotControllerRef.current = new FunZoneMediaController(
      'campus_shot',
      createMediaDeps(hasBackend),
      setShotMediaState
    );
  }

  useEffect(() => {
    memeControllerRef.current?.releasePreviewsExcept(memeMediaState.previewUrl);
    shotControllerRef.current?.releasePreviewsExcept(shotMediaState.previewUrl);
  }, [memeMediaState.previewUrl, shotMediaState.previewUrl]);

  useEffect(() => () => {
    memeControllerRef.current?.dispose();
    shotControllerRef.current?.dispose();
  }, []);

  const [submissionLocks] = useState(createMutationLocks);
  const submissionMounted = useRef(true);
  useEffect(() => {
    submissionMounted.current = true;
    return () => { submissionMounted.current = false; };
  }, []);
  const beginSubmission = (key: string) => submissionLocks.begin(key, () => submissionMounted.current);
  const modalRevision = useRef({ mic: 0, qotd: 0, battle: 0, meme: 0, shot: 0 });
  const creativeDraft = useRef({ micTitle, micContent, micAnon, micKind });
  creativeDraft.current = { micTitle, micContent, micAnon, micKind };
  const mediaDraft = useRef({ memeCaption, memeTag, memeAnon, memeMediaState, shotCaption, shotLocation, shotAnon, shotMediaState });
  mediaDraft.current = { memeCaption, memeTag, memeAnon, memeMediaState, shotCaption, shotLocation, shotAnon, shotMediaState };
  const suggestionDraft = useRef({ suggestQotdText, suggestQotdAnon, suggestBattleTitle, suggestBattleLeft, suggestBattleRight, suggestBattleAnon });
  suggestionDraft.current = { suggestQotdText, suggestQotdAnon, suggestBattleTitle, suggestBattleLeft, suggestBattleRight, suggestBattleAnon };

  // QOTD Handlers
  const handleQotdSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = qotdInput.trim();
    if (!trimmed || qotdSubmitting || (hasBackend && !qotdId)) return;
    const op = beginSubmission('qotd');
    if (!op) return;
    setQotdSubmitting(true);
    setFunZoneError(null);
    const localAuthor: PublicAuthor | undefined = qotdAnon
      ? undefined
      : {
          id: user.id,
          name: user.displayName,
          handle: user.handle,
          avatarColor: user.avatarColor,
          initials: user.initials,
          department: user.department,
          year: user.year,
          verified: true,
        };

    try {
      if (hasBackend) {
        try {
          const res = await apiClient.submitQotdResponse(trimmed, qotdAnon);
          if (!op.owns() || activeQotd.current !== qotdId) return;
          setQotdAnswers((prev) => prev.some((answer) => answer.id === res.response.id)
            ? prev.map((answer) => answer.id === res.response.id ? { ...answer, isOwn: true } : answer)
            : [
            {
              id: res.response.id,
              authorLabel: res.response.authorLabel,
              isAnonymous: res.response.isAnonymous,
              isOwn: true,
              author: res.response.isAnonymous ? undefined : localAuthor,
              text: res.response.text,
              timestamp: 'Just now',
              reactions: { like: 0, fire: 0, laugh: 0 },
              myReaction: '',
              replies: [],
            },
            ...prev,
          ]);
          setQotdInput((current) => clearSubmittedDraft(current, qotdInput, ''));
          setQotdExpanded(true);
          onNotify(
            res.heldForReview
              ? 'Reply held for moderation review.'
              : 'Reply posted!'
          );
        } catch (err) {
          if (!op.owns() || activeQotd.current !== qotdId) return;
          const msg = err instanceof Error ? err.message : 'Failed to submit response.';
          setFunZoneError(msg);
          onNotify(msg);
        }
        return;
      }

      setQotdAnswers((prev) => [
        {
          id: `q-${Date.now()}`,
          authorLabel: qotdAnon ? 'Anonymous Student' : user.displayName,
          isAnonymous: qotdAnon,
          author: localAuthor,
          text: trimmed,
          timestamp: 'Just now',
          reactions: { like: 1, fire: 0, laugh: 0 },
          myReaction: 'like',
          replies: [],
        },
        ...prev,
      ]);
      setQotdInput((current) => clearSubmittedDraft(current, qotdInput, ''));
      setQotdExpanded(true);
      onNotify('Reply posted!');
    } finally {
      if (op.owns()) setQotdSubmitting(false);
      op.release();
    }
  };

  const qotdReactionSeqRef = useRef(createReactionSequencer());
  const qotdReactionQueueRef = useRef(createSerializedTargetQueue());
  const qotdReactionBaselineRef = useRef(
    createReactionBaselineTracker<{
      reactions: { like: number; fire: number; laugh: number };
      myReaction: '' | 'like' | 'fire' | 'laugh';
    }>(),
  );
  const qotdAnswersRef = useRef<QotdAnswerItem[]>(qotdAnswers);
  qotdAnswersRef.current = qotdAnswers;
  const qotdReplyCursorsRef = useRef<Map<string, ReplyPaginationCursor | null>>(new Map());
  const qotdReplyLoadingRef = useRef<Set<string>>(new Set());
  const qotdDraftRevisionRef = useRef(0);
  const qotdReplyTargetRef = useRef(qotdReplyTarget);
  qotdReplyTargetRef.current = qotdReplyTarget;
  const qotdActiveUserIdRef = useRef(user.id);
  useEffect(() => {
    if (qotdActiveUserIdRef.current !== user.id) {
      qotdActiveUserIdRef.current = user.id;
      qotdReactionSeqRef.current.advanceSession();
      qotdReactionBaselineRef.current.clear();
      qotdReactionQueueRef.current.clearAll();
      qotdReplyCursorsRef.current.clear();
      qotdReplyLoadingRef.current.clear();
    }
  }, [user.id]);

  const toggleQotdAnswerReaction = (answerId: string, key: QotdQuickReaction) => {
    const target = qotdAnswers.find((a) => a.id === answerId);
    if (!target) return;
    const targetKey = `ans:${answerId}`;
    const op = qotdReactionSeqRef.current.next(targetKey);
    // P02: Capture confirmed server baseline once per active chain; never overwrite with unconfirmed optimistic state.
    qotdReactionBaselineRef.current.ensure(targetKey, {
      reactions: { ...(target.reactions || { like: 0, fire: 0, laugh: 0 }) },
      myReaction: target.myReaction ?? '',
    });
    // F09: Bound map size cleanly.
    if (qotdAnswerUpdatedAtRef.current.size >= 500) {
      const oldest = qotdAnswerUpdatedAtRef.current.keys().next().value;
      if (oldest !== undefined) qotdAnswerUpdatedAtRef.current.delete(oldest);
    }
    qotdAnswerUpdatedAtRef.current.set(answerId, Date.now());
    setQotdAnswers((prev) =>
      prev.map((a) => {
        if (a.id !== answerId) return a;
        const nextReactions = { ...(a.reactions || { like: 0, fire: 0, laugh: 0 }) };
        if (a.myReaction === key) {
          nextReactions[key] = Math.max(0, (nextReactions[key] ?? 1) - 1);
          return { ...a, reactions: nextReactions, myReaction: '' };
        }
        if (a.myReaction) {
          nextReactions[a.myReaction] = Math.max(
            0,
            (nextReactions[a.myReaction] ?? 1) - 1
          );
        }
        nextReactions[key] = (nextReactions[key] ?? 0) + 1;
        return { ...a, reactions: nextReactions, myReaction: key };
      })
    );
    if (hasBackend) {
      const ownerEpoch = qotdReactionSeqRef.current.getSessionEpoch();
      const ownerToken = authStorage.getToken();
      void qotdReactionQueueRef.current
        .enqueue(targetKey, () => {
          if (qotdReactionSeqRef.current.getSessionEpoch() !== ownerEpoch || !ownerToken || authStorage.getToken() !== ownerToken) {
            return Promise.resolve(null);
          }
          return apiClient.reactQotdResponse(answerId, key);
        })
        .then((res) => {
          if (res === null) return;
          if (qotdReactionSeqRef.current.getSessionEpoch() !== ownerEpoch) return;
          // P02: Server actually committed this reaction — always advance the confirmed baseline.
          qotdReactionBaselineRef.current.confirm(targetKey, {
            reactions: { ...res.reactions },
            myReaction: res.myReaction,
          });
          // H01 / S02: Discard stale UI completion if a newer intention or session owns this target.
          if (!qotdReactionSeqRef.current.isCurrent(targetKey, op)) return;
          qotdReactionSeqRef.current.settle(targetKey, op);
          qotdReactionBaselineRef.current.delete(targetKey);
          setQotdAnswers((prev) =>
            prev.map((a) =>
              a.id === answerId
                ? { ...a, reactions: res.reactions, myReaction: res.myReaction }
                : a
            )
          );
        })
        .catch(async (err) => {
          // H01 / S02 / F02: Stale failure MUST NOT overwrite newer confirmed state.
          if (!qotdReactionSeqRef.current.isCurrent(targetKey, op)) return;
          const fallback = qotdReactionBaselineRef.current.get(targetKey) ?? {
            reactions: { ...(target.reactions || { like: 0, fire: 0, laugh: 0 }) },
            myReaction: target.myReaction ?? '',
          };
          const outcome = await resolveReactionErrorOutcome(
            err,
            () => apiClient.getQotdResponseReactionState(answerId),
            fallback,
          );
          if (!qotdReactionSeqRef.current.isCurrent(targetKey, op)) return;
          if (qotdReactionSeqRef.current.getSessionEpoch() !== ownerEpoch) return;
          if (outcome.status === 'reconciled') {
            qotdReactionBaselineRef.current.confirm(targetKey, outcome.state);
            qotdReactionSeqRef.current.settle(targetKey, op);
            qotdReactionBaselineRef.current.delete(targetKey);
            setQotdAnswers((prev) =>
              prev.map((a) =>
                a.id === answerId
                  ? { ...a, reactions: outcome.state.reactions, myReaction: outcome.state.myReaction }
                  : a
              )
            );
          } else if (outcome.status === 'rolled_back') {
            qotdReactionSeqRef.current.settle(targetKey, op);
            qotdReactionBaselineRef.current.delete(targetKey);
            setQotdAnswers((prev) =>
              prev.map((a) =>
                a.id === answerId
                  ? { ...a, reactions: outcome.state.reactions, myReaction: outcome.state.myReaction }
                  : a
              )
            );
            onNotify('Could not update reaction.');
          } else {
            // Uncertain outcome: keep target unlocked without falsely claiming rollback.
            qotdReactionSeqRef.current.settle(targetKey, op);
            onNotify('Connection lost while updating reaction. Please refresh to confirm.');
          }
        });
    }
  };

  const toggleQotdReplyReaction = (
    answerId: string,
    replyId: string,
    key: QotdQuickReaction
  ) => {
    const parent = qotdAnswers.find((a) => a.id === answerId);
    const targetReply = parent?.replies?.find((r) => r.id === replyId);
    if (!targetReply) return;
    const targetKey = `rep:${replyId}`;
    const op = qotdReactionSeqRef.current.next(targetKey);
    // P02: Capture confirmed server baseline once per active chain; never overwrite with unconfirmed optimistic state.
    qotdReactionBaselineRef.current.ensure(targetKey, {
      reactions: { ...(targetReply.reactions || { like: 0, fire: 0, laugh: 0 }) },
      myReaction: targetReply.myReaction ?? '',
    });
    setQotdAnswers((prev) =>
      prev.map((a) => {
        if (a.id !== answerId) return a;
        return {
          ...a,
          replies: (a.replies ?? []).map((r) => {
            if (r.id !== replyId) return r;
            const nextReactions = { ...(r.reactions || { like: 0, fire: 0, laugh: 0 }) };
            if (r.myReaction === key) {
              nextReactions[key] = Math.max(0, (nextReactions[key] ?? 1) - 1);
              return { ...r, reactions: nextReactions, myReaction: '' };
            }
            if (r.myReaction) {
              nextReactions[r.myReaction] = Math.max(
                0,
                (nextReactions[r.myReaction] ?? 1) - 1
              );
            }
            nextReactions[key] = (nextReactions[key] ?? 0) + 1;
            return { ...r, reactions: nextReactions, myReaction: key };
          }),
        };
      })
    );
    if (hasBackend) {
      const ownerEpoch = qotdReactionSeqRef.current.getSessionEpoch();
      const ownerToken = authStorage.getToken();
      void qotdReactionQueueRef.current
        .enqueue(targetKey, () => {
          if (qotdReactionSeqRef.current.getSessionEpoch() !== ownerEpoch || !ownerToken || authStorage.getToken() !== ownerToken) {
            return Promise.resolve(null);
          }
          return apiClient.reactQotdReply(replyId, key);
        })
        .then((res) => {
          if (res === null) return;
          if (qotdReactionSeqRef.current.getSessionEpoch() !== ownerEpoch) return;
          qotdReactionBaselineRef.current.confirm(targetKey, {
            reactions: { ...res.reactions },
            myReaction: res.myReaction,
          });
          // H01 / S02: Discard stale UI completion if a newer intention or session owns this target.
          if (!qotdReactionSeqRef.current.isCurrent(targetKey, op)) return;
          qotdReactionSeqRef.current.settle(targetKey, op);
          qotdReactionBaselineRef.current.delete(targetKey);
          setQotdAnswers((prev) =>
            prev.map((a) =>
              a.id === answerId
                ? {
                    ...a,
                    replies: (a.replies ?? []).map((r) =>
                      r.id === replyId
                        ? { ...r, reactions: res.reactions, myReaction: res.myReaction }
                        : r
                    ),
                  }
                : a
            )
          );
        })
        .catch(async (err) => {
          // H01 / S02 / F02: Stale failure MUST NOT overwrite newer confirmed state.
          if (!qotdReactionSeqRef.current.isCurrent(targetKey, op)) return;
          const fallback = qotdReactionBaselineRef.current.get(targetKey) ?? {
            reactions: { ...(targetReply.reactions || { like: 0, fire: 0, laugh: 0 }) },
            myReaction: targetReply.myReaction ?? '',
          };
          const outcome = await resolveReactionErrorOutcome(
            err,
            () => apiClient.getQotdReplyReactionState(replyId),
            fallback,
          );
          if (!qotdReactionSeqRef.current.isCurrent(targetKey, op)) return;
          if (qotdReactionSeqRef.current.getSessionEpoch() !== ownerEpoch) return;
          if (outcome.status === 'reconciled') {
            qotdReactionBaselineRef.current.confirm(targetKey, outcome.state);
            qotdReactionSeqRef.current.settle(targetKey, op);
            qotdReactionBaselineRef.current.delete(targetKey);
            setQotdAnswers((prev) =>
              prev.map((a) =>
                a.id === answerId
                  ? {
                      ...a,
                      replies: (a.replies ?? []).map((r) =>
                        r.id === replyId
                          ? { ...r, reactions: outcome.state.reactions, myReaction: outcome.state.myReaction }
                          : r
                      ),
                    }
                  : a
              )
            );
          } else if (outcome.status === 'rolled_back') {
            qotdReactionSeqRef.current.settle(targetKey, op);
            qotdReactionBaselineRef.current.delete(targetKey);
            setQotdAnswers((prev) =>
              prev.map((a) =>
                a.id === answerId
                  ? {
                      ...a,
                      replies: (a.replies ?? []).map((r) =>
                        r.id === replyId
                          ? { ...r, reactions: outcome.state.reactions, myReaction: outcome.state.myReaction }
                          : r
                      ),
                    }
                  : a
              )
            );
            onNotify('Could not update reply reaction.');
          } else {
            qotdReactionSeqRef.current.settle(targetKey, op);
            onNotify('Connection lost while updating reply reaction. Please refresh to confirm.');
          }
        });
    }
  };

  const qotdReplyInFlightRef = useRef<Set<string>>(new Set());

  const handleQotdReplySubmit = (
    e: React.FormEvent,
    answerId: string,
    targetName?: string
  ) => {
    e.preventDefault();
    const raw = qotdReplyInput.trim();
    if (!raw) return;
    if (qotdReplyInFlightRef.current.has(answerId)) return;
    const mentionPrefix = targetName ? `@${targetName}` : '';
    const trimmed =
      mentionPrefix && !raw.toLowerCase().startsWith(mentionPrefix.toLowerCase())
        ? `${mentionPrefix} ${raw}`
        : raw;
    const submittedTargetId =
      qotdReplyTarget && qotdReplyTarget.answerId === answerId
        ? qotdReplyTarget.targetId
        : answerId;
    const submittedParentReplyId =
      submittedTargetId !== answerId ? submittedTargetId : null;
    const submittedSnapshot = {
      accountId: qotdActiveUserIdRef.current,
      questionId: activeQotd.current,
      answerId,
      targetId: submittedTargetId,
      draftRevision: qotdDraftRevisionRef.current,
    };

    if (hasBackend) {
      qotdReplyInFlightRef.current.add(answerId);
      void apiClient
        .createQotdReply(answerId, {
          text: trimmed,
          isAnonymous: qotdReplyAnon,
          parentReplyId: submittedParentReplyId,
        })
        .then((res) => {
          // H04: Clear ONLY when account, question, exact targetId, and draftRevision still match.
          const decision = resolveQotdDraftClear(submittedSnapshot, {
            accountId: qotdActiveUserIdRef.current,
            questionId: activeQotd.current,
            target: qotdReplyTargetRef.current
              ? {
                  answerId: qotdReplyTargetRef.current.answerId,
                  targetId: qotdReplyTargetRef.current.targetId,
                }
              : null,
            draftRevision: qotdDraftRevisionRef.current,
          });
          if (decision.clearText) setQotdReplyInput('');
          if (decision.clearTarget) setQotdReplyTarget(null);
          if (qotdActiveUserIdRef.current !== submittedSnapshot.accountId) return;
          if (res.heldForReview) {
            onNotify('Reply submitted for moderation review.');
            return;
          }
          const rep = res.reply;
          if (rep?.id) {
            setQotdAnswers((prev) =>
              prev.map((a) => {
                if (a.id !== answerId) return a;
                const list = a.replies ?? [];
                if (list.some((r) => r.id === rep.id)) {
                  return {
                    ...a,
                    replies: list.map((r) => (r.id === rep.id ? { ...r, isOwn: true } : r)),
                  };
                }
                return {
                  ...a,
                  replies: [
                    ...list,
                    {
                      ...rep,
                      isOwn: true,
                      timestamp: 'Just now',
                      reactions: rep.reactions ?? { like: 0, fire: 0, laugh: 0 },
                      myReaction: '',
                    },
                  ],
                };
              })
            );
          }
          setQotdOpenReplies((prev) => ({ ...prev, [answerId]: true }));
          onNotify('Reply posted!');
        })
        .catch((err) => {
          onNotify(err instanceof Error ? err.message : 'Unable to post reply.');
        })
        .finally(() => {
          qotdReplyInFlightRef.current.delete(answerId);
        });
      return;
    }

    const newReply: QotdReplyItem = {
      id: `qr-${Date.now()}`,
      authorLabel: qotdReplyAnon ? 'Anonymous Student' : user.displayName,
      isAnonymous: qotdReplyAnon,
      ...(qotdReplyAnon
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
      text: trimmed,
      timestamp: 'Just now',
      reactions: { like: 0, fire: 0, laugh: 0 },
      myReaction: '',
    };
    setQotdAnswers((prev) =>
      prev.map((a) =>
        a.id === answerId ? { ...a, replies: [...(a.replies ?? []), newReply] } : a
      )
    );
    setQotdOpenReplies((prev) => ({ ...prev, [answerId]: true }));
    setQotdReplyInput('');
    setQotdReplyTarget(null);
    onNotify('Reply posted!');
  };

  // F01: targetType is REQUIRED (no unsafe default to DailyQuestionResponse).
  const handleReportQotd = (
    id: string,
    snippet: string,
    isAnonymousTarget: boolean,
    targetType: 'DailyQuestionResponse' | 'DailyQuestionReply',
  ) => {
    setQotdMenuId(null);
    if (onReportQotdContent) {
      onReportQotdContent({
        targetType,
        targetId: id,
        targetSnippet: snippet,
        isAnonymousTarget,
      });
    } else {
      onNotify('Reported to moderation queue.');
    }
  };

  const handleSuggestQotd = async (e: React.FormEvent) => {
    e.preventDefault();
    const promptText = suggestQotdText.trim();
    if (!promptText || suggestQotdSubmitting) return;
    const op = beginSubmission('suggest:qotd');
    if (!op) return;
    const revision = modalRevision.current.qotd;
    setSuggestQotdSubmitting(true);
    try {
      if (isBackendConfigured() && authStorage.getToken()) {
        try {
          await apiClient.suggestQotd({
            prompt: promptText,
            isAnonymous: suggestQotdAnon,
          });
        } catch (err) {
          if (!op.owns()) return;
          onNotify(
            err instanceof Error ? err.message : 'Unable to submit QOTD suggestion.'
          );
          return;
        }
      }
      if (!op.owns()) return;
      const suggestedBy = suggestQotdAnon ? 'Anonymous Student' : user.displayName;
      setQotdSuggestions((prev) => [
        {
          id: `qs-${Date.now()}`,
          question: promptText,
          suggestedBy,
          isAnonymous: suggestQotdAnon,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      if (revision === modalRevision.current.qotd && suggestionDraft.current.suggestQotdText === suggestQotdText && suggestionDraft.current.suggestQotdAnon === suggestQotdAnon) {
        setSuggestQotdText('');
        setSuggestQotdOpen(false);
      }
      onNotify('Sent to Admins for approval.');
    } finally {
      if (op.owns()) setSuggestQotdSubmitting(false);
      op.release();
    }
  };

  const handleTriggerShare = async (payload: SharePayload) => {
    const outcome = await sharePost(payload);
    if (outcome === 'fallback') {
      setSharePayload(payload);
    }
  };

  const handleAddMeme = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memeCaption.trim() || memeSubmitting || memeMediaState.uploading) return;
    const op = beginSubmission('meme');
    if (!op) return;
    const revision = modalRevision.current.meme;
    setMemeSubmitting(true);
    setFunZoneError(null);
    const cleanTag = memeTag.trim() || 'SRM AP Campus Meme';
    const mediaPayload = buildFunZoneMediaPayload(memeMediaState);
    try {
      if (hasBackend) {
        try {
          const res = await apiClient.createMeme({
            tag: cleanTag,
            caption: memeCaption.trim(),
            ...mediaPayload,
            isAnonymous: memeAnon,
          });
          if (!op.owns()) return;
          funZoneUnseen.own('meme:' + res.meme.id);
          if (!res.heldForReview) setMemes((prev) => insertConfirmed(prev, {
              isOwn: true,
              ...res.meme,
              ...(!memeAnon ? { authorId: user.id, authorName: user.displayName } : {}),
            }, true));
          if (mediaDraft.current.memeCaption === memeCaption &&
              mediaDraft.current.memeTag === memeTag &&
              mediaDraft.current.memeAnon === memeAnon &&
              mediaDraft.current.memeMediaState === memeMediaState) {
            setMemeCaption('');
            memeControllerRef.current?.clear(false);
            if (revision === modalRevision.current.meme) setMemeModalOpen(false);
          }
          onNotify(
            res.heldForReview
              ? 'Meme held for moderation review.'
              : 'Posted to Fun Zone!'
          );
        } catch (err) {
          if (!op.owns()) return;
          const msg = err instanceof Error ? err.message : 'Failed to publish meme.';
          setFunZoneError(msg);
          onNotify(msg);
        }
        return;
      }
      setMemes((prev) => [
        {
          id: `meme-${Date.now()}`,
          tag: cleanTag,
          caption: memeCaption.trim(),
          imageUrl: mediaPayload.imageUrl || memeMediaState.previewUrl || undefined,
          ...(!memeAnon ? { authorId: user.id, authorName: user.displayName } : {}),
          authorLabel: memeAnon ? 'Anonymous Student' : user.displayName,
          reactions: { laugh: 1, fire: 0, skull: 0 },
          myReaction: 'laugh',
        },
        ...prev,
      ]);
      setMemeCaption('');
      memeControllerRef.current?.clear(false);
      setMemeModalOpen(false);
      onNotify('Posted to Fun Zone!');
    } finally {
      if (op.owns()) setMemeSubmitting(false);
      op.release();
    }
  };

  const handleReactMeme = async (memeId: string, key: ReactionType) => {
    setPoppingReaction(`${memeId}-${key}`);
    setTimeout(() => setPoppingReaction(null), 240);
    setOpenMemeTrayId(null);

    const prevSnapshot = memes;
    setMemes((prev) =>
      prev.map((m) => {
        if (m.id !== memeId) return m;
        const nextReactions = { ...(m.reactions || {}) };
        if (m.myReaction === key) {
          nextReactions[key] = Math.max(0, (nextReactions[key] ?? 1) - 1);
          return { ...m, reactions: nextReactions, myReaction: '' };
        }
        if (m.myReaction) {
          nextReactions[m.myReaction] = Math.max(0, (nextReactions[m.myReaction] ?? 1) - 1);
        }
        nextReactions[key] = (nextReactions[key] ?? 0) + 1;
        return { ...m, reactions: nextReactions, myReaction: key };
      })
    );
    if (hasBackend && (key === 'laugh' || key === 'fire' || key === 'skull')) {
      try {
        const res = await apiClient.reactMeme(memeId, key);
        setMemes((prev) =>
          prev.map((m) =>
            m.id === memeId
              ? {
                  ...m,
                  reactions: { ...(m.reactions || {}), ...res.reactions },
                  myReaction: res.myReaction || '',
                }
              : m
          )
        );
      } catch (err) {
        setMemes(prevSnapshot);
        onNotify(err instanceof Error ? err.message : 'Failed to react to meme.');
      }
    }
  };

  const handleVoteBattle = async (battleId: string, side: 'left' | 'right') => {
    const battle = battles.find(({ id }) => id === battleId);
    if (!battle || battle.voted || battleVoting) return;
    const op = beginSubmission('battle:vote');
    if (!op) return;
    setBattleVoting(true);
    try {
      const result = hasBackend ? await apiClient.voteBattle(battleId, side) : undefined;
      if (!op.owns()) return;
      setBattles((prev) => prev.map((item) => item.id !== battleId ? item : result?.battle ?? {
        ...item, voted: side,
        [side]: { ...item[side], votes: item[side].votes + 1 },
      }));
      onNotify('Vote recorded!');
    } catch (error) {
      if (op.owns()) onNotify(error instanceof Error ? error.message : 'Failed to vote in battle.');
    } finally {
      if (op.owns()) setBattleVoting(false);
      op.release();
    }
  };

  const handleAddShot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shotCaption.trim() || shotSubmitting || shotMediaState.uploading) return;
    const op = beginSubmission('shot');
    if (!op) return;
    const revision = modalRevision.current.shot;
    setShotSubmitting(true);
    setFunZoneError(null);
    try {
      const cleanLocation = shotLocation.trim() || 'Campus Corner';
      const mediaPayload = buildFunZoneMediaPayload(shotMediaState);
      const fallbackUrl =
        'https://images.unsplash.com/photo-1541339907198-e08756dedf3f?auto=format&fit=crop&w=1000&q=80';

      if (hasBackend) {
        try {
          await onAddOpenMic({
            id: `shot-${Date.now()}`,
            kind: 'Photography',
            title: cleanLocation,
            content: shotCaption.trim(),
            ...(mediaPayload.mediaIds
              ? { mediaIds: mediaPayload.mediaIds }
              : { imageUrl: mediaPayload.imageUrl || fallbackUrl }),
            isAnonymous: shotAnon,
            ...(shotAnon
              ? {}
              : {
                  authorId: user.id,
                  authorName: user.displayName,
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
            likes: 1,
            likedByMe: true,
            timestamp: 'Just now',
          });
          if (!op.owns()) return;
          if (mediaDraft.current.shotCaption === shotCaption &&
              mediaDraft.current.shotLocation === shotLocation &&
              mediaDraft.current.shotAnon === shotAnon &&
              mediaDraft.current.shotMediaState === shotMediaState) {
            setShotCaption('');
            shotControllerRef.current?.clear(false);
            if (revision === modalRevision.current.shot) setShotModalOpen(false);
          }
        } catch (err) {
          if (!op.owns()) return;
          const msg = err instanceof Error ? err.message : 'Failed to post Campus Shot.';
          setFunZoneError(msg);
        }
        return;
      }
      setCampusShots((prev) => [
        {
          id: `shot-${Date.now()}`,
          location: cleanLocation,
          caption: shotCaption.trim(),
          imageUrl: mediaPayload.imageUrl || shotMediaState.previewUrl || fallbackUrl,
          ...(!shotAnon ? { authorId: user.id, authorName: user.displayName } : {}),
          authorLabel: shotAnon ? 'Anonymous Student' : user.displayName,
          isAnonymous: shotAnon,
          timestamp: 'Just now',
          likes: 1,
          likedByMe: true,
          fallbackGradient: SHOT_GRADIENTS[prev.length % SHOT_GRADIENTS.length],
        },
        ...prev,
      ]);
      onNotify('Posted to Fun Zone!');
      setShotCaption('');
      shotControllerRef.current?.clear(false);
      setShotModalOpen(false);
    } finally {
      if (op.owns()) setShotSubmitting(false);
      op.release();
    }
  };

  const handleMicSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!micTitle.trim() || !micContent.trim() || micSubmitting) return;
    const op = beginSubmission('mic');
    if (!op) return;
    const revision = modalRevision.current.mic;
    setMicSubmitting(true);
    try {
      await onAddOpenMic({
        id: `om-${Date.now()}`,
        kind: micKind,
        title: micTitle.trim(),
        content: micContent.trim(),
        isAnonymous: micAnon,
        ...(micAnon
          ? {}
          : {
              authorId: user.id,
              authorName: user.displayName,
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
        likes: 1,
        likedByMe: true,
        timestamp: 'Just now',
      });
      if (!op.owns() || revision !== modalRevision.current.mic) return;
      const draft = creativeDraft.current;
      if (draft.micTitle !== micTitle || draft.micContent !== micContent ||
          draft.micAnon !== micAnon || draft.micKind !== micKind) return;
      setMicTitle('');
      setMicContent('');
      setMicModalOpen(false);
    } catch {
      // The shared Creative Corner handler reports the failure. Retain this draft.
    } finally {
      if (op.owns()) setMicSubmitting(false);
      op.release();
    }
  };

  const handleSuggestBattle = async (e: React.FormEvent) => {
    e.preventDefault();
    const leftText = suggestBattleLeft.trim();
    const rightText = suggestBattleRight.trim();
    if (!leftText || !rightText || suggestBattleSubmitting) return;
    const titleText = suggestBattleTitle.trim() || 'Which would you pick?';
    const op = beginSubmission('suggest:battle');
    if (!op) return;
    const revision = modalRevision.current.battle;
    setSuggestBattleSubmitting(true);
    try {
      if (isBackendConfigured() && authStorage.getToken()) {
        try {
          await apiClient.suggestBattle({
            title: titleText,
            leftLabel: leftText,
            rightLabel: rightText,
            isAnonymous: suggestBattleAnon,
          });
        } catch (err) {
          if (!op.owns()) return;
          onNotify(
            err instanceof Error ? err.message : 'Unable to submit battle suggestion.'
          );
          return;
        }
      }
      if (!op.owns()) return;
      const suggestedBy = suggestBattleAnon ? 'Anonymous Student' : user.displayName;
      setBattleSuggestions((prev) => [
        {
          id: `bs-${Date.now()}`,
          title: titleText,
          left: leftText,
          right: rightText,
          suggestedBy,
          isAnonymous: suggestBattleAnon,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      if (revision === modalRevision.current.battle && suggestionDraft.current.suggestBattleTitle === suggestBattleTitle && suggestionDraft.current.suggestBattleLeft === suggestBattleLeft && suggestionDraft.current.suggestBattleRight === suggestBattleRight && suggestionDraft.current.suggestBattleAnon === suggestBattleAnon) {
        setSuggestBattleTitle('');
        setSuggestBattleLeft('');
        setSuggestBattleRight('');
        setSuggestBattleOpen(false);
      }
      onNotify("Submitted to Admins for tomorrow's battle.");
    } finally {
      if (op.owns()) setSuggestBattleSubmitting(false);
      op.release();
    }
  };

  const visibleQotdAnswers = qotdAnswers.slice(0, qotdVisibleCount);
  const hasMoreQotd = qotdAnswers.length > qotdVisibleCount;

  // Build unified vertical feed items combining Memes, Shots, and Creativity (unseen-first via ordered* arrays)
  const unifiedFeedItems = useMemo(() => {
    type UnifiedItem =
      | { kind: 'memes'; item: MemeItem }
      | { kind: 'shots'; item: CampusShotItem }
      | { kind: 'creativity'; item: OpenMicEntry };

    const memesList: UnifiedItem[] = orderedMemes.map((item) => ({ kind: 'memes', item }));
    const shotsList: UnifiedItem[] = orderedShots.map((item) => ({ kind: 'shots', item }));
    const creativeList: UnifiedItem[] = orderedCreative.map((item) => ({
      kind: 'creativity',
      item,
    }));

    if (dropsFilter === 'memes') return memesList;
    if (dropsFilter === 'shots') return shotsList;
    if (dropsFilter === 'creativity') return creativeList;

    // Interleave Memes, Shots, and Creativity cleanly for 'all'
    const merged: UnifiedItem[] = [];
    const maxLen = Math.max(memesList.length, shotsList.length, creativeList.length);
    for (let i = 0; i < maxLen; i += 1) {
      if (memesList[i]) merged.push(memesList[i]);
      if (shotsList[i]) merged.push(shotsList[i]);
      if (creativeList[i]) merged.push(creativeList[i]);
    }
    return merged;
  }, [dropsFilter, orderedMemes, orderedShots, orderedCreative]);

  useEffect(() => {
    const root = feedRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const presentation = createFunPresentation(funZoneUnseen.acknowledge, funZoneUnseen.capture());
    const owns = presentation.owns;
    const observer = new IntersectionObserver((entries) => {
      if (!owns() || document.querySelector('dialog[open], [aria-modal="true"]')) return;
      const keys = entries.filter((entry) => isPresented(entry.isIntersecting,
        entry.intersectionRect.height, entry.boundingClientRect.height, document.visibilityState !== 'hidden'))
        .map((entry) => (entry.target as HTMLElement).dataset.funKey!).filter(Boolean);
      presentation.acknowledge(keys);
    }, { threshold: [0, .25, .5, 1] });
    root.querySelectorAll('[data-fun-key]').forEach((node) => observer.observe(node));
    const recheck = () => {
      if (!owns() || document.visibilityState === 'hidden' || document.querySelector('dialog[open], [aria-modal="true"]')) return;
      const keys = Array.from(root.querySelectorAll<HTMLElement>('[data-fun-key]')).filter((node) => {
        const r = node.getBoundingClientRect();
        return isPresented(r.bottom > 0 && r.top < window.innerHeight,
          Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0), r.height, true);
      }).map((node) => node.dataset.funKey!);
      presentation.acknowledge(keys);
    };
    recheck();
    document.addEventListener('visibilitychange', recheck);
    return () => { presentation.dispose(); observer.disconnect(); document.removeEventListener('visibilitychange', recheck); };
  }, [unifiedFeedItems, mainTab, dropsFilter, memeModalOpen, shotModalOpen, micModalOpen]);

  return (
    <div className="min-h-[65vh] space-y-4 overflow-x-hidden pb-24 text-[#20211F]">
      {/* Compact Dark Sliding Pill/Bubble Toggle: Daily Pulse | Fun Drops */}
      <FunZoneTabBar
        activeTab={mainTab}
        onSelectTab={(tab) => {
          setMainTab(tab);
          setPostMenuOpen(false);
        }}
        prefersReducedMotion={Boolean(prefersReducedMotion)}
      />

      {/* Sub-filter row (Dot • indicator matching Study Hub) */}
      <div className="w-full px-4 py-1 overflow-x-auto whitespace-nowrap no-scrollbar">
        {mainTab === 'pulse' ? (
          <BouncingDotTabs
            labels={['All', 'QOTD', 'Battles']}
            activeIndex={Math.max(
              0,
              (['all', 'qotd', 'battles'] as const).indexOf(pulseFilter)
            )}
            onChange={(idx) => {
              const keys = ['all', 'qotd', 'battles'] as const;
              const chosen = keys[idx];
              if (chosen) setPulseFilter(chosen);
              setPostMenuOpen(false);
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
        ) : (
          <BouncingDotTabs
            labels={['All', 'Memes', 'Shots', 'Creativity']}
            activeIndex={Math.max(
              0,
              (['all', 'memes', 'shots', 'creativity'] as const).indexOf(dropsFilter)
            )}
            onChange={(idx) => {
              const keys = ['all', 'memes', 'shots', 'creativity'] as const;
              const chosen = keys[idx];
              if (chosen) setDropsFilter(chosen);
              setPostMenuOpen(false);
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
        )}
      </div>

      {funZoneError && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs font-medium text-amber-800">
          {funZoneError}
        </div>
      )}

      <AnimatePresence mode="wait" initial={false}>
      {/* TAB 1: DAILY PULSE (Question of the Day & Campus Battle) */}
      {mainTab === 'pulse' && (
        <motion.div
          key={`pulse-${pulseFilter}`}
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="space-y-4 will-change-[transform,opacity] motion-reduce:transition-none"
        >
          {(pulseFilter === 'all' || pulseFilter === 'qotd') && (
            <div
              ref={qotdSectionRef}
              className="rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 space-y-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#F5F2EC] text-[#20211F]">
                    <MessageCircle className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="font-display text-sm sm:text-base font-bold text-[#20211F]">
                      Question of the Day
                    </h2>
                    <p className="text-[11px] font-medium text-[#77766F]">
                      {qotdAnswers.length} {qotdAnswers.length === 1 ? 'response' : 'responses'} • Suggested by {qotdSuggestedBy || 'Anonymous Student'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSuggestQotdOpen(true)}
                  className="inline-flex items-center gap-1 rounded-full border border-[#E7E3DC] bg-[#FCFBF7] px-3 py-1.5 text-xs font-semibold text-[#20211F] hover:bg-[#F5F2EC] transition active:scale-[0.98] cursor-pointer"
                >
                  <span>Suggest Q</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>

              <p className="text-sm sm:text-base font-semibold text-[#20211F] leading-snug">
                {qotdPrompt}
              </p>

              <div className="rounded-xl bg-[#FAF8F4] border border-[#E7E3DC] p-3 space-y-3">
                <form onSubmit={handleQotdSubmit}>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={qotdInput}
                      onChange={(e) => setQotdInput(e.target.value)}
                      placeholder="Share your move on today's question..."
                      className="flex-1 bg-white rounded-xl px-3.5 py-2 text-sm text-[#20211F] placeholder-[#9CA3AF] border border-[#E7E3DC] focus:border-[#20211F] focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!qotdInput.trim() || qotdSubmitting || (hasBackend && !qotdId)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#20211F] text-white hover:bg-[#333532] disabled:opacity-40 transition active:scale-[0.97] cursor-pointer"
                      aria-label="Send QOTD response"
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <IdentitySelectorPill
                      displayName={user.displayName}
                      isAnonymous={qotdAnon}
                      onChange={setQotdAnon}
                    />

                    {qotdAnswers.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setQotdExpanded((prev) => {
                            const next = !prev;
                            if (next) setQotdVisibleCount(3);
                            return next;
                          });
                        }}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#20211F] hover:underline cursor-pointer"
                      >
                        <span>
                          {qotdExpanded
                            ? `Hide responses (${qotdAnswers.length})`
                            : `View responses (${qotdAnswers.length})`}
                        </span>
                        {qotdExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
            </div>
          </form>

          {qotdAnswers.length > 0 && qotdExpanded && (
            <div className="space-y-4 border-t border-[#F0D5CC] pt-3.5 animate-fade-up">
              {visibleQotdAnswers.map((ans) => {
                const replies = ans.replies ?? [];
                const menuKey = `qotd-ans-${ans.id}`;
                const displayAuthor = ans.isAnonymous
                  ? 'Anonymous Student'
                  : ans.authorLabel;
                const remainingReplies = qotdAnswers.length - visibleQotdAnswers.length;

                return (
                  <div key={ans.id} className="space-y-2">
                    <div className="flex items-start gap-2.5">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#FF5E62]/20 to-[#FF9966]/30 border border-[#F0D5CC] text-[11px] font-bold text-[#9A3412]">
                        {ans.isAnonymous ? (
                          <VenetianMask className="h-3.5 w-3.5 text-[#9A3412]" />
                        ) : (
                          getInitials(displayAuthor)
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            {ans.isAnonymous ? (
                              <span className="font-bold text-slate-900">
                                Anonymous Student
                              </span>
                            ) : ans.author && onAuthorClick ? (
                              <button
                                type="button"
                                onClick={() => onAuthorClick(ans.author!)}
                                className="font-bold text-slate-900 hover:text-[#312E81] hover:underline cursor-pointer"
                              >
                                {displayAuthor}
                              </button>
                            ) : (
                              <span className="font-bold text-slate-900">
                                {displayAuthor}
                              </span>
                            )}
                            <span className="text-[11px] text-slate-500">
                              • {ans.timestamp}
                            </span>
                          </div>

                          <div className="relative">
                            <button
                              type="button"
                              onClick={() =>
                                setQotdMenuId((prev) =>
                                  prev === menuKey ? null : menuKey
                                )
                              }
                              className="rounded-lg p-1 text-slate-500 hover:bg-[#FCE3DA] hover:text-slate-900 cursor-pointer"
                              aria-label="Answer options"
                            >
                              <MoreHorizontal className="h-3.5 w-3.5" />
                            </button>
                            {qotdMenuId === menuKey && (
                              <div className="absolute right-0 top-full mt-1 w-32 rounded-xl border border-[#F0D5CC] bg-white p-1 shadow-lg z-20">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleReportQotd(ans.id, ans.text, ans.isAnonymous, 'DailyQuestionResponse')
                                  }
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  <Flag className="h-3.5 w-3.5" />
                                  Report
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        <p className="text-xs text-slate-800 leading-relaxed">
                          {ans.text}
                        </p>

                        {/* Interactive Reaction Pills + Inline "• Reply" immediately next to them */}
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {QOTD_QUICK_REACTIONS.map((rx) => {
                            const count = ans.reactions?.[rx.key] ?? 0;
                            const active = ans.myReaction === rx.key;
                            return (
                              <button
                                key={rx.key}
                                type="button"
                                onClick={() =>
                                  toggleQotdAnswerReaction(ans.id, rx.key)
                                }
                                title={rx.label}
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition active:scale-95 cursor-pointer',
                                  active
                                    ? 'border-[#FF5E62] bg-white text-[#9A3412]'
                                    : 'border-[#F3C8B9] bg-[#FCE3DA] text-slate-800 hover:bg-[#FAD6CA]'
                                )}
                              >
                                <span>{rx.emoji}</span>
                                <span>{count}</span>
                              </button>
                            );
                          })}

                          <button
                            type="button"
                            onClick={() =>
                              setQotdReplyTarget((prev) =>
                                prev?.targetId === ans.id
                                  ? null
                                  : {
                                      answerId: ans.id,
                                      targetId: ans.id,
                                      targetName: displayAuthor,
                                    }
                              )
                            }
                            className="ml-1 text-xs font-semibold text-[#312E81] hover:underline cursor-pointer"
                          >
                            • Reply
                          </button>

                          {replies.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setQotdOpenReplies((prev) => ({
                                  ...prev,
                                  [ans.id]: !(prev[ans.id] ?? true),
                                }))
                              }
                              className="text-[11px] font-semibold text-[#9A3412] hover:underline cursor-pointer"
                            >
                              {(qotdOpenReplies[ans.id] ?? true)
                                ? `• Hide replies (${replies.length})`
                                : `• View replies (${replies.length})`}
                            </button>
                          )}
                        </div>

                        {qotdReplyTarget?.targetId === ans.id && (
                          <form
                            onSubmit={(e) =>
                              handleQotdReplySubmit(
                                e,
                                ans.id,
                                qotdReplyTarget.targetName
                              )
                            }
                            className="mt-2 space-y-2 pt-1 animate-fade-up"
                          >
                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={qotdReplyInput}
                                onChange={(e) => {
                                  qotdDraftRevisionRef.current += 1;
                                  setQotdReplyInput(e.target.value);
                                }}
                                placeholder={`Replying to @${qotdReplyTarget.targetName}...`}
                                className="flex-1 rounded-xl border border-[#F0D5CC] bg-white px-3 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:border-[#FF5E62] focus:outline-none"
                                autoFocus
                              />
                              <button
                                type="submit"
                                disabled={!qotdReplyInput.trim()}
                                className="rounded-xl bg-gradient-to-br from-[#FF5E62] to-[#FF9966] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
                              >
                                Send
                              </button>
                            </div>
                            <IdentitySelectorPill
                              displayName={user.displayName}
                              isAnonymous={qotdReplyAnon}
                              onChange={setQotdReplyAnon}
                            />
                          </form>
                        )}
                      </div>
                    </div>

                    {/* Nested Replies with Thin Curved L-Shaped Coral-Peach Thread Line */}
                    {(replies.length > 0 || shouldShowLoadMoreReplies(replies.length, ans.replyCount, ans.repliesHasMore)) && (qotdOpenReplies[ans.id] ?? true) && (
                      <div className="ml-4 space-y-2.5">
                        {replies.map((rep) => {
                          const repMenuKey = `qotd-rep-${rep.id}`;
                          const repAuthor = rep.isAnonymous
                            ? 'Anonymous Student'
                            : rep.authorLabel;
                          return (
                            <div key={rep.id} className="relative pl-5">
                              {/* Curved L-shaped thread connector */}
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute left-0 top-0 h-4 w-4 rounded-bl-lg border-b-[1.5px] border-l-[1.5px] border-[#E8B8A8]"
                              />
                              <div className="flex items-start gap-2">
                                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/80 border border-[#F0D5CC] text-[10px] font-bold text-[#9A3412]">
                                  {rep.isAnonymous ? (
                                    <VenetianMask className="h-3 w-3 text-[#9A3412]" />
                                  ) : (
                                    getInitials(repAuthor)
                                  )}
                                </div>

                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                      {rep.isAnonymous ? (
                                        <span className="font-bold text-slate-900">
                                          Anonymous Student
                                        </span>
                                      ) : rep.author && onAuthorClick ? (
                                        <button
                                          type="button"
                                          onClick={() => onAuthorClick(rep.author!)}
                                          className="font-bold text-slate-900 hover:text-[#312E81] hover:underline cursor-pointer"
                                        >
                                          {repAuthor}
                                        </button>
                                      ) : (
                                        <span className="font-bold text-slate-900">
                                          {repAuthor}
                                        </span>
                                      )}
                                      <span className="text-slate-500">
                                        • {rep.timestamp}
                                      </span>
                                    </div>

                                    <div className="relative">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setQotdMenuId((prev) =>
                                            prev === repMenuKey ? null : repMenuKey
                                          )
                                        }
                                        className="rounded-lg p-1 text-slate-500 hover:bg-[#FCE3DA] hover:text-slate-900 cursor-pointer"
                                        aria-label="Reply options"
                                      >
                                        <MoreHorizontal className="h-3.5 w-3.5" />
                                      </button>
                                      {qotdMenuId === repMenuKey && (
                                        <div className="absolute right-0 top-full mt-1 w-32 rounded-xl border border-[#F0D5CC] bg-white p-1 shadow-lg z-20">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleReportQotd(
                                                rep.id,
                                                rep.text,
                                                rep.isAnonymous,
                                                'DailyQuestionReply'
                                              )
                                            }
                                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 cursor-pointer"
                                          >
                                            <Flag className="h-3.5 w-3.5" />
                                            Report
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  <p className="text-xs text-slate-800 leading-relaxed">
                                    {rep.text}
                                  </p>

                                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                    {QOTD_QUICK_REACTIONS.map((rx) => {
                                      const count = rep.reactions?.[rx.key] ?? 0;
                                      const active = rep.myReaction === rx.key;
                                      return (
                                        <button
                                          key={rx.key}
                                          type="button"
                                          onClick={() =>
                                            toggleQotdReplyReaction(
                                              ans.id,
                                              rep.id,
                                              rx.key
                                            )
                                          }
                                          className={cn(
                                            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition active:scale-95 cursor-pointer',
                                            active
                                              ? 'border-[#FF5E62] bg-white text-[#9A3412]'
                                              : 'border-[#F3C8B9] bg-[#FCE3DA] text-slate-800 hover:bg-[#FAD6CA]'
                                          )}
                                        >
                                          <span>{rx.emoji}</span>
                                          <span>{count}</span>
                                        </button>
                                      );
                                    })}

                                    <button
                                      type="button"
                                      onClick={() =>
                                        setQotdReplyTarget((prev) =>
                                          prev?.targetId === rep.id
                                            ? null
                                            : {
                                                answerId: ans.id,
                                                targetId: rep.id,
                                                targetName: repAuthor,
                                              }
                                        )
                                      }
                                      className="ml-1 text-xs font-semibold text-[#312E81] hover:underline cursor-pointer"
                                    >
                                      • Reply
                                    </button>
                                  </div>

                                  {qotdReplyTarget?.targetId === rep.id && (
                                    <form
                                      onSubmit={(e) =>
                                        handleQotdReplySubmit(
                                          e,
                                          ans.id,
                                          qotdReplyTarget.targetName
                                        )
                                      }
                                      className="mt-2 space-y-2 pt-1 animate-fade-up"
                                    >
                                      <div className="flex gap-2">
                                        <input
                                          type="text"
                                          value={qotdReplyInput}
                                          onChange={(e) => {
                                            qotdDraftRevisionRef.current += 1;
                                            setQotdReplyInput(e.target.value);
                                          }}
                                          placeholder={`Replying to @${qotdReplyTarget.targetName}...`}
                                          className="flex-1 rounded-xl border border-[#F0D5CC] bg-white px-3 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:border-[#FF5E62] focus:outline-none"
                                          autoFocus
                                        />
                                        <button
                                          type="submit"
                                          disabled={!qotdReplyInput.trim()}
                                          className="rounded-xl bg-gradient-to-br from-[#FF5E62] to-[#FF9966] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
                                        >
                                          Send
                                        </button>
                                      </div>
                                      <IdentitySelectorPill
                                        displayName={user.displayName}
                                        isAnonymous={qotdReplyAnon}
                                        onChange={setQotdReplyAnon}
                                      />
                                    </form>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        {shouldShowLoadMoreReplies(replies.length, ans.replyCount, ans.repliesHasMore) && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!hasBackend) return;
                              if (qotdReplyLoadingRef.current.has(ans.id)) return;
                              qotdReplyLoadingRef.current.add(ans.id);
                              const reqQuestionId = activeQotd.current;
                              const reqUserId = qotdActiveUserIdRef.current;
                              // H02: Use authoritative historical cursor — never derive from appended realtime replies.
                              const cursor = qotdReplyCursorsRef.current.get(ans.id) ?? null;
                              void apiClient
                                .listQotdReplies(ans.id, {
                                  limit: 50,
                                  ...(cursor ? { afterCreatedAt: cursor.afterCreatedAt, afterId: cursor.afterId } : {}),
                                })
                                .then((page) => {
                                  if (activeQotd.current !== reqQuestionId || qotdActiveUserIdRef.current !== reqUserId) return;
                                  if (page.nextCursor) {
                                    qotdReplyCursorsRef.current.set(ans.id, page.nextCursor);
                                  } else if (page.replies.length > 0) {
                                    qotdReplyCursorsRef.current.set(
                                      ans.id,
                                      cursorFromHistoricalPreview(page.replies),
                                    );
                                  }
                                  setQotdAnswers((prev) =>
                                    prev.map((a) => {
                                      if (a.id !== ans.id) return a;
                                      const existing = new Set(a.replies.map((x) => x.id));
                                      const added = page.replies
                                        .filter((rep: any) => !existing.has(rep.id))
                                        .map((rep: any) => ({
                                          ...rep,
                                          timestamp: rep.timestamp || 'Today',
                                          reactions: rep.reactions ?? { like: 0, fire: 0, laugh: 0 },
                                          myReaction: (rep.myReaction ?? '') as '' | 'like' | 'fire' | 'laugh',
                                        }));
                                      return {
                                        ...a,
                                        replies: [...a.replies, ...added],
                                        replyCount: page.totalCount,
                                        repliesHasMore: page.hasMore,
                                      };
                                    })
                                  );
                                })
                                .catch(() => {
                                  onNotify('Could not load more replies. Please try again.');
                                })
                                .finally(() => {
                                  qotdReplyLoadingRef.current.delete(ans.id);
                                });
                            }}
                            className="pl-5 text-xs font-semibold text-[#9A3412] hover:underline cursor-pointer"
                          >
                            Load more replies
                            {typeof ans.replyCount === 'number' && ans.replyCount > replies.length
                              ? ` (${ans.replyCount - replies.length} remaining)`
                              : ''}
                          </button>
                        )}
                      </div>
                    )}

                    {remainingReplies < 0 && null}
                  </div>
                );
              })}

              {hasMoreQotd && (
                <button
                  type="button"
                  onClick={() => setQotdVisibleCount((c) => c + 5)}
                  className="inline-flex w-full items-center justify-center gap-1 pt-2 text-center text-xs font-semibold text-[#9A3412] hover:underline cursor-pointer"
                >
                  <span>
                    View more responses ({qotdAnswers.length - visibleQotdAnswers.length}{' '}
                    remaining)
                  </span>
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}
              </div>
            </div>
          )}

          {/* 2. Campus Battle — This or That (Standalone Card Below) */}
          {(pulseFilter === 'all' || pulseFilter === 'battles') && (
            <section ref={battleSectionRef} className="scroll-mt-16 rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#F5F2EC] text-[#20211F]">
                    <Swords className="h-4 w-4" />
                  </span>
                  <h2 className="font-display text-sm sm:text-base font-bold text-[#20211F]">
                    Campus Battle — This or That
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={() => setSuggestBattleOpen(true)}
                  className="inline-flex items-center gap-1 rounded-full border border-[#E7E3DC] bg-[#FCFBF7] px-3 py-1.5 text-xs font-semibold text-[#20211F] hover:bg-[#F5F2EC] transition active:scale-[0.98] cursor-pointer"
                >
                  <span>Suggest a Battle</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>

              {!activeBattle ? (
                <div className="rounded-xl border border-[#E7E3DC] bg-[#FAF8F4] p-4 text-center text-xs text-[#77766F]">
                  No active campus battle right now.
                </div>
              ) : (() => {
                const total = activeBattle.left.votes + activeBattle.right.votes;
                const leftPct =
                  total > 0 ? Math.round((activeBattle.left.votes / total) * 100) : 50;
                const rightPct = 100 - leftPct;

                return (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs sm:text-sm font-bold text-[#20211F]">
                        {activeBattle.title}
                      </p>
                      <span className="text-[11px] font-semibold text-[#77766F]">
                        {total} votes
                      </span>
                    </div>

                    {!activeBattle.voted ? (
                      <div className="relative grid grid-cols-2 gap-3">
                        <button
                          type="button"
                          disabled={battleVoting}
                          onClick={() => handleVoteBattle(activeBattle.id, 'left')}
                          className="flex flex-col justify-between rounded-2xl border border-[#E7E3DC] bg-[#FAF8F4] p-4 text-left transition-all duration-200 hover:border-[#20211F] active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                        >
                          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#77766F]">
                            Option A
                          </span>
                          <p className="mt-2 font-display text-xs sm:text-sm font-bold text-[#20211F] leading-snug">
                            {activeBattle.left.label}
                          </p>
                          <div className="mt-3 text-[11px] font-semibold text-[#55544E]">
                            {activeBattle.left.votes} votes
                          </div>
                        </button>

                        <div
                          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-[#20211F] text-[10px] font-extrabold text-white shadow-sm ring-4 ring-white"
                          aria-hidden="true"
                        >
                          <Zap className="h-3 w-3 mr-0.5 text-amber-300 fill-amber-300" />
                          VS
                        </div>

                        <button
                          type="button"
                          disabled={battleVoting}
                          onClick={() => handleVoteBattle(activeBattle.id, 'right')}
                          className="flex flex-col justify-between rounded-2xl border border-[#E7E3DC] bg-[#FAF8F4] p-4 text-left transition-all duration-200 hover:border-[#20211F] active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                        >
                          <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#77766F]">
                            Option B
                          </span>
                          <p className="mt-2 font-display text-xs sm:text-sm font-bold text-[#20211F] leading-snug">
                            {activeBattle.right.label}
                          </p>
                          <div className="mt-3 text-[11px] font-semibold text-[#55544E]">
                            {activeBattle.right.votes} votes
                          </div>
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3 pt-1 animate-fade-up">
                        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                          <div className="min-w-0 text-left">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-display text-xs sm:text-sm font-bold text-[#20211F] truncate">
                                {activeBattle.left.label}
                              </span>
                              {activeBattle.voted === 'left' && (
                                <span className="inline-flex items-center rounded-full border border-[#E7E3DC] bg-[#F5F2EC] px-2 py-0.5 text-[10px] font-bold text-[#20211F]">
                                  ✓ Voted
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 font-mono text-xs font-extrabold text-[#20211F]">
                              {leftPct}%{' '}
                              <span className="font-sans font-medium text-[#77766F]">
                                ({activeBattle.left.votes} votes)
                              </span>
                            </p>
                          </div>

                          <div
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#20211F] text-[10px] font-extrabold text-white ring-4 ring-white"
                            aria-hidden="true"
                          >
                            VS
                          </div>

                          <div className="min-w-0 text-right">
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              {activeBattle.voted === 'right' && (
                                <span className="inline-flex items-center rounded-full border border-[#E7E3DC] bg-[#F5F2EC] px-2 py-0.5 text-[10px] font-bold text-[#20211F]">
                                  ✓ Voted
                                </span>
                              )}
                              <span className="font-display text-xs sm:text-sm font-bold text-[#20211F] truncate">
                                {activeBattle.right.label}
                              </span>
                            </div>
                            <p className="mt-0.5 font-mono text-xs font-extrabold text-[#526457]">
                              {rightPct}%{' '}
                              <span className="font-sans font-medium text-[#77766F]">
                                ({activeBattle.right.votes} votes)
                              </span>
                            </p>
                          </div>
                        </div>

                        <div className="flex h-3 w-full overflow-hidden rounded-full bg-[#EDE6DC]">
                          <div
                            className="h-full bg-[#20211F] transition-all duration-500"
                            style={{ width: `${leftPct}%` }}
                          />
                          <div
                            className="h-full bg-[#526457] transition-all duration-500"
                            style={{ width: `${rightPct}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <div className="flex justify-center pt-1">
                      <span className="rounded-full border border-[#E7E3DC] bg-[#FAF8F4] px-3 py-0.5 text-[11px] font-medium text-[#55544E]">
                        Suggested by {activeBattle.suggestedBy || 'Anonymous Student'} • {total} total votes
                      </span>
                    </div>
                  </div>
                );
              })()}
            </section>
          )}
        </motion.div>
      )}

      {/* TAB 2: FUN DROPS (Memes, Shots, Creativity) */}
      {mainTab === 'drops' && (
        <motion.section
          key={`drops-${dropsFilter}`}
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="space-y-4 will-change-[transform,opacity] motion-reduce:transition-none"
        >
          <div className="space-y-4" ref={feedRef}>
            {unifiedFeedItems.length === 0 ? (
              <div className="rounded-2xl border border-[#E2DFD7] bg-[#FDFCFA] p-8 text-center text-xs text-[#6B7280]">
                {!funFeedReady || loadStatus === 'loading' ? 'Loading Fun Zone...' : funZoneError || loadStatus === 'error' ? 'Unable to load this category. Please try again.' : 'No posts in this category yet. Tap + Post above to share the first one!'}
              </div>
            ) : (
              unifiedFeedItems.map((entry) => {
                if (entry.kind === 'memes') {
                  const meme = entry.item;
                  const laughCount = meme.reactions?.laugh ?? 0;
                  const fireCount = meme.reactions?.fire ?? 0;
                  const skullCount = meme.reactions?.skull ?? 0;

                  return (
                    <article
                      key={`meme-${meme.id}`}
                      data-fun-key={'meme:' + meme.id}
                      data-scroll-anchor={'meme:' + meme.id}
                      className="overflow-hidden rounded-2xl border border-[#EDE6DC] bg-white shadow-2xs"
                    >
                      {(meme.imageUrl || meme.attachments?.some((item) => item.kind === 'image')) && (
                        <div className="relative bg-slate-100">
                          <ImageWithFallback
                            contentKey={'meme:' + meme.id}
                            src={meme.imageUrl}
                            attachments={meme.attachments}
                            alt={meme.tag}
                            locationLabel={meme.tag}
                            className="w-full h-auto max-h-[480px] object-cover"
                          />
                          {meme.tag && (
                            <span className="absolute top-3 left-3 inline-flex items-center gap-1 rounded-full bg-white/85 backdrop-blur-md px-3 py-1 text-xs font-medium text-slate-800 shadow-xs">
                              {meme.tag}
                            </span>
                          )}
                        </div>
                      )}

                      <div className="bg-white p-4 space-y-2">
                        <span className="inline-flex rounded-full border border-[#EDE6DC] bg-[#FAF8F4] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                          CAMPUS MEME{!meme.imageUrl && meme.tag ? ` • ${meme.tag}` : ''}
                        </span>
                        <p className="text-base font-semibold text-slate-900 leading-snug">
                          {meme.caption}
                        </p>
                        <p className="text-xs font-medium text-slate-500">
                          By {meme.authorLabel}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-[#EDE6DC]/60 px-4 py-3 bg-white">
                        <div className="flex flex-wrap items-center gap-1.5 relative">
                          {(
                            [
                              { type: 'laugh' as ReactionType, emoji: '😂', count: laughCount },
                              { type: 'fire' as ReactionType, emoji: '🔥', count: fireCount },
                              { type: 'skull' as ReactionType, emoji: '💀', count: skullCount },
                            ]
                          ).map((pill) => {
                            const isSelected = meme.myReaction === pill.type;
                            const isPopping = poppingReaction === `${meme.id}-${pill.type}`;
                            return (
                              <button
                                key={pill.type}
                                type="button"
                                onClick={() => handleReactMeme(meme.id, pill.type)}
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition active:scale-95 cursor-pointer',
                                  isSelected
                                    ? 'border-[#FF5E62] bg-[#FFF1F2] text-[#E11D48]'
                                    : 'border-[#EDE6DC] bg-[#FAF8F4] text-slate-800 hover:bg-[#F3F1EC]',
                                  isPopping && 'scale-105'
                                )}
                              >
                                <span>{pill.emoji}</span>
                                <span>{pill.count}</span>
                              </button>
                            );
                          })}

                          <div className="relative">
                            <button
                              type="button"
                              onClick={() =>
                                setOpenMemeTrayId((prev) =>
                                  prev === meme.id ? null : meme.id
                                )
                              }
                              className="inline-flex items-center justify-center rounded-full border border-[#EDE6DC] bg-white p-1.5 text-slate-600 hover:bg-[#FAF8F4] cursor-pointer"
                              aria-label="More reactions"
                            >
                              <SmilePlus className="h-3.5 w-3.5" />
                            </button>
                            {openMemeTrayId === meme.id && (
                              <div className="absolute bottom-full left-0 mb-2 grid grid-cols-5 gap-1 rounded-2xl border border-[#EDE6DC] bg-white p-1.5 shadow-xl z-20 w-52 animate-fade-up">
                                {CAMPUS_REACTIONS.map((r) => (
                                  <button
                                    key={r.type}
                                    type="button"
                                    title={r.label}
                                    onClick={() => handleReactMeme(meme.id, r.type)}
                                    className={cn(
                                      'flex h-8 w-8 items-center justify-center rounded-xl text-base transition hover:scale-115 hover:bg-[#FAF8F4]',
                                      meme.myReaction === r.type &&
                                        'bg-[#FFF1F2] ring-1 ring-[#FF5E62]'
                                    )}
                                  >
                                    {r.emoji}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            handleTriggerShare({
                              title: meme.tag || 'Campus Meme on DLink',
                              text: meme.caption,
                              url: `${window.location.origin}/fun-zone?meme=${encodeURIComponent(meme.id)}`,
                            })
                          }
                          className="rounded-full p-1.5 text-slate-500 hover:bg-[#FAF8F4] hover:text-slate-900 cursor-pointer"
                          aria-label="Share meme"
                        >
                          <Share2 className="h-4 w-4" />
                        </button>
                      </div>
                    </article>
                  );
                }

                if (entry.kind === 'shots') {
                  const shot = entry.item;
                  const rx =
                    hasBackend && shot.fromOpenMic && shot.reactions
                      ? { ...shot.reactions, my: shot.myReaction || undefined }
                      : extraReactions[shot.id] || {
                          laugh: shot.likes,
                          fire: 0,
                          skull: 0,
                        };

                  return (
                    <article
                      key={`shot-${shot.fromOpenMic ? 'creative' : 'shot'}-${shot.id}`}
                      data-fun-key={(shot.fromOpenMic ? 'creative:' : 'shot:') + shot.id}
                      data-scroll-anchor={(shot.fromOpenMic ? 'creative:' : 'shot:') + shot.id}
                      className="overflow-hidden rounded-2xl border border-[#EDE6DC] bg-white shadow-2xs"
                    >
                      <div className="relative bg-slate-100">
                        <ImageWithFallback
                          contentKey={(shot.fromOpenMic ? 'creative:' : 'shot:') + shot.id}
                          src={shot.imageUrl}
                          attachments={shot.attachments}
                          alt={shot.location}
                          locationLabel={shot.location}
                          gradientClass={shot.fallbackGradient}
                          className="w-full h-auto max-h-[480px] object-cover"
                        />
                        <span className="absolute top-3 left-3 inline-flex items-center gap-1 rounded-full bg-white/85 backdrop-blur-md px-3 py-1 text-xs font-medium text-slate-800 shadow-xs">
                          <MapPin className="h-3 w-3 text-[#E11D48]" />
                          {shot.location}
                        </span>
                      </div>

                      <div className="bg-white p-4 space-y-2">
                        <span className="inline-flex rounded-full border border-[#EDE6DC] bg-[#FAF8F4] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                          CAMPUS SHOT
                        </span>
                        <p className="text-base font-semibold text-slate-900 leading-snug">
                          {shot.caption}
                        </p>
                        <p className="text-xs font-medium text-slate-500">
                          By {shot.authorLabel} • {shot.timestamp}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-[#EDE6DC]/60 px-4 py-3 bg-white">
                        <div className="flex items-center gap-1.5">
                          {(
                            [
                              { key: 'laugh' as const, emoji: '😂', count: rx.laugh },
                              { key: 'fire' as const, emoji: '🔥', count: rx.fire },
                              { key: 'skull' as const, emoji: '💀', count: rx.skull },
                            ]
                          ).map((pill) => (
                            <button
                              key={pill.key}
                              type="button"
                              onClick={() => {
                                handleReactExtra(shot.id, pill.key, shot.likes);
                                if (!hasBackend && shot.fromOpenMic && pill.key === 'laugh') {
                                  onToggleOpenMicLike(shot.id);
                                }
                              }}
                              className={cn(
                                'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition active:scale-95 cursor-pointer',
                                rx.my === pill.key
                                  ? 'border-[#FF5E62] bg-[#FFF1F2] text-[#E11D48]'
                                  : 'border-[#EDE6DC] bg-[#FAF8F4] text-slate-800 hover:bg-[#F3F1EC]'
                              )}
                            >
                              <span>{pill.emoji}</span>
                              <span>{pill.count}</span>
                            </button>
                          ))}
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            handleTriggerShare({
                              title: `${shot.location} — Campus Shot`,
                              text: shot.caption,
                              url: `${window.location.origin}/fun-zone?shot=${encodeURIComponent(shot.id)}`,
                            })
                          }
                          className="rounded-full p-1.5 text-slate-500 hover:bg-[#FAF8F4] hover:text-slate-900 cursor-pointer"
                          aria-label="Share campus shot"
                        >
                          <Share2 className="h-4 w-4" />
                        </button>
                      </div>
                    </article>
                  );
                }

                const creative = entry.item;
                const rx =
                  hasBackend && creative.reactions
                    ? { ...creative.reactions, my: creative.myReaction || undefined }
                    : extraReactions[creative.id] || {
                        laugh: creative.likes,
                        fire: 0,
                        skull: 0,
                      };
                const authorName = creative.isAnonymous
                  ? 'Anonymous Student'
                  : creative.author?.name || 'DLink Student';

                if (creative.imageUrl || creative.attachments?.some((item) => item.kind === 'image')) {
                  return (
                    <article
                      key={`creative-${creative.id}`}
                      data-fun-key={'creative:' + creative.id}
                      data-scroll-anchor={'creative:' + creative.id}
                      className="overflow-hidden rounded-2xl border border-[#EDE6DC] bg-white shadow-2xs"
                    >
                      <div className="relative bg-slate-100">
                        <ImageWithFallback
                          contentKey={'creative:' + creative.id}
                          src={creative.imageUrl}
                          attachments={creative.attachments}
                          alt={creative.title}
                          locationLabel={creative.kind}
                          className="w-full h-auto max-h-[480px] object-cover"
                        />
                        <span className="absolute top-3 left-3 inline-flex rounded-full bg-white/85 backdrop-blur-md px-3 py-1 text-xs font-medium text-slate-800 shadow-xs">
                          {creative.kind}
                        </span>
                      </div>

                      <div className="bg-white p-4 space-y-2">
                        <span className="inline-flex rounded-full border border-[#EDE6DC] bg-[#FAF8F4] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                          CREATIVE
                        </span>
                        <p className="text-base font-semibold text-slate-900 leading-snug">
                          {creative.title}
                        </p>
                        <p className="text-xs font-medium text-slate-500">
                          By {authorName} • {creative.timestamp}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2 border-t border-[#EDE6DC]/60 px-4 py-3 bg-white">
                        <div className="flex items-center gap-1.5">
                          {(
                            [
                              { key: 'laugh' as const, emoji: '😂', count: rx.laugh },
                              { key: 'fire' as const, emoji: '🔥', count: rx.fire },
                              { key: 'skull' as const, emoji: '💀', count: rx.skull },
                            ]
                          ).map((pill) => (
                            <button
                              key={pill.key}
                              type="button"
                              onClick={() => {
                                handleReactExtra(creative.id, pill.key, creative.likes);
                                if (!hasBackend && pill.key === 'laugh') {
                                  onToggleOpenMicLike(creative.id);
                                }
                              }}
                              className={cn(
                                'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition active:scale-95 cursor-pointer',
                                rx.my === pill.key
                                  ? 'border-[#FF5E62] bg-[#FFF1F2] text-[#E11D48]'
                                  : 'border-[#EDE6DC] bg-[#FAF8F4] text-slate-800 hover:bg-[#F3F1EC]'
                              )}
                            >
                              <span>{pill.emoji}</span>
                              <span>{pill.count}</span>
                            </button>
                          ))}
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            handleTriggerShare({
                              title: `${creative.title} — Campus Creativity`,
                              text: creative.content.slice(0, 140),
                              url: `${window.location.origin}/fun-zone?creative=${encodeURIComponent(creative.id)}`,
                            })
                          }
                          className="rounded-full p-1.5 text-slate-500 hover:bg-[#FAF8F4] hover:text-slate-900 cursor-pointer"
                          aria-label="Share creative piece"
                        >
                          <Share2 className="h-4 w-4" />
                        </button>
                      </div>
                    </article>
                  );
                }

                /* Text-Only Creativity / Poetry / Quote Card: Warm Ivory Paper Card */
                return (
                  <article
                    key={`creative-${creative.id}`}
                      data-fun-key={'creative:' + creative.id}
                      data-scroll-anchor={'creative:' + creative.id}
                    className="rounded-2xl border border-[#EAE2D6] border-l-4 border-l-amber-500 bg-[#FAF8F4] p-5 shadow-2xs"
                  >
                    <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-800">
                      {creative.kind.toUpperCase()}
                    </span>

                    <p className="mt-3 font-serif italic text-base leading-relaxed text-slate-900">
                      &ldquo;{creative.content}&rdquo;
                    </p>

                    <div className="my-3.5 border-t border-[#EAE2D6]" />

                    <div className="space-y-1">
                      <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                        {creative.title}
                      </h3>
                      <p className="text-xs font-medium text-slate-500">
                        By {authorName} • {creative.timestamp}
                      </p>
                    </div>

                    <div className="mt-3.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {(
                          [
                            { key: 'laugh' as const, emoji: '😂', count: rx.laugh },
                            { key: 'fire' as const, emoji: '🔥', count: rx.fire },
                            { key: 'skull' as const, emoji: '💀', count: rx.skull },
                          ]
                        ).map((pill) => (
                          <button
                            key={pill.key}
                            type="button"
                            onClick={() => {
                              handleReactExtra(creative.id, pill.key, creative.likes);
                              if (!hasBackend && pill.key === 'laugh') {
                                onToggleOpenMicLike(creative.id);
                              }
                            }}
                            className={cn(
                              'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition active:scale-95 cursor-pointer',
                              rx.my === pill.key
                                ? 'border-[#FF5E62] bg-[#FFF1F2] text-[#E11D48]'
                                : 'border-[#EAE2D6] bg-white text-slate-800 hover:bg-[#F3F1EC]'
                            )}
                          >
                            <span>{pill.emoji}</span>
                            <span>{pill.count}</span>
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          handleTriggerShare({
                            title: `${creative.title} — Campus Creativity`,
                            text: creative.content.slice(0, 140),
                            url: `${window.location.origin}/fun-zone?creative=${encodeURIComponent(creative.id)}`,
                          })
                        }
                        className="rounded-full p-1.5 text-slate-500 hover:bg-white hover:text-slate-900 cursor-pointer"
                        aria-label="Share creative piece"
                      >
                        <Share2 className="h-4 w-4" />
                      </button>
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </motion.section>
      )}
      </AnimatePresence>

      {/* Fixed Floating Action Button (Matching Study Hub) */}
      <div className="fixed bottom-20 right-4 z-30 md:bottom-8 md:right-8">
        <div className="relative">
          {mainTab === 'drops' && dropsFilter === 'all' && postMenuOpen && (
            <div className="absolute right-0 bottom-full mb-3 w-72 rounded-2xl border border-[#E7E3DC] bg-white p-2 shadow-xl z-40 animate-fade-up space-y-1">
              <button
                type="button"
                onClick={() => {
                  setPostMenuOpen(false);
                  setDropsFilter('memes');
                  setMemeModalOpen(true);
                }}
                className="flex w-full items-start gap-3 rounded-xl p-2.5 text-left hover:bg-[#F5F2EC] transition cursor-pointer"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F5F2EC] text-base">
                  😂
                </span>
                <div>
                  <p className="text-xs font-bold text-[#20211F]">Campus Meme</p>
                  <p className="text-[11px] text-[#77766F]">
                    Post relatable campus humor
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPostMenuOpen(false);
                  setDropsFilter('shots');
                  setShotModalOpen(true);
                }}
                className="flex w-full items-start gap-3 rounded-xl p-2.5 text-left hover:bg-[#F5F2EC] transition cursor-pointer"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F5F2EC] text-base">
                  📸
                </span>
                <div>
                  <p className="text-xs font-bold text-[#20211F]">Campus Shot</p>
                  <p className="text-[11px] text-[#77766F]">
                    Share campus clicks &amp; moments
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPostMenuOpen(false);
                  setDropsFilter('creativity');
                  setMicModalOpen(true);
                }}
                className="flex w-full items-start gap-3 rounded-xl p-2.5 text-left hover:bg-[#F5F2EC] transition cursor-pointer"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F5F2EC] text-base">
                  🎨
                </span>
                <div>
                  <p className="text-xs font-bold text-[#20211F]">Campus Creativity</p>
                  <p className="text-[11px] text-[#77766F]">
                    Showcase art, poetry, edits &amp; talent
                  </p>
                </div>
              </button>
            </div>
          )}

          {mainTab === 'pulse' && pulseFilter === 'all' && postMenuOpen && (
            <div className="absolute right-0 bottom-full mb-3 w-64 rounded-2xl border border-[#E7E3DC] bg-white p-2 shadow-xl z-40 animate-fade-up space-y-1">
              <button
                type="button"
                onClick={() => {
                  setPostMenuOpen(false);
                  setSuggestQotdOpen(true);
                }}
                className="flex w-full items-start gap-3 rounded-xl p-2.5 text-left hover:bg-[#F5F2EC] transition cursor-pointer"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F5F2EC] text-[#20211F]">
                  <MessageCircle className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-xs font-bold text-[#20211F]">Suggest a Question</p>
                  <p className="text-[11px] text-[#77766F]">
                    Pitch tomorrow&apos;s QOTD
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPostMenuOpen(false);
                  setSuggestBattleOpen(true);
                }}
                className="flex w-full items-start gap-3 rounded-xl p-2.5 text-left hover:bg-[#F5F2EC] transition cursor-pointer"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#F5F2EC] text-[#20211F]">
                  <Swords className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-xs font-bold text-[#20211F]">Suggest a Battle</p>
                  <p className="text-[11px] text-[#77766F]">
                    Pitch a This or That matchup
                  </p>
                </div>
              </button>
            </div>
          )}

          <button
            type="button"
            aria-label={
              mainTab === 'pulse'
                ? pulseFilter === 'qotd'
                  ? 'Suggest a Question'
                  : pulseFilter === 'battles'
                    ? 'Suggest a Battle'
                    : 'Suggest'
                : dropsFilter === 'memes'
                  ? 'Post Meme'
                  : dropsFilter === 'shots'
                    ? 'Post Shot'
                    : dropsFilter === 'creativity'
                      ? 'Post Creativity'
                      : 'Post Drop'
            }
            onClick={() => {
              if (mainTab === 'pulse') {
                if (pulseFilter === 'qotd') {
                  setSuggestQotdOpen(true);
                } else if (pulseFilter === 'battles') {
                  setSuggestBattleOpen(true);
                } else {
                  setPostMenuOpen((prev) => !prev);
                }
                return;
              }
              if (dropsFilter === 'all') {
                setPostMenuOpen((prev) => !prev);
              } else if (dropsFilter === 'memes') {
                setMemeModalOpen(true);
              } else if (dropsFilter === 'shots') {
                setShotModalOpen(true);
              } else if (dropsFilter === 'creativity') {
                setMicModalOpen(true);
              }
            }}
            className="group w-12 h-12 md:w-auto md:min-w-12 md:px-0 [@media(hover:hover)]:hover:px-4 rounded-full bg-[#18181B] hover:bg-[#27272A] text-white shadow-[0_8px_24px_rgba(24,24,27,0.22)] flex items-center justify-center transition-transform active:scale-95 cursor-pointer"
          >
            <Plus className="h-5 w-5 shrink-0 text-white" />
            <span className="hidden md:inline-block overflow-hidden whitespace-nowrap max-w-0 opacity-0 ml-0 text-xs font-semibold transition-all duration-200 ease-out [@media(hover:hover)]:group-hover:max-w-[150px] [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-hover:ml-2">
              {mainTab === 'pulse'
                ? pulseFilter === 'qotd'
                  ? 'Suggest Question'
                  : pulseFilter === 'battles'
                    ? 'Suggest Battle'
                    : 'Suggest'
                : dropsFilter === 'memes'
                  ? 'Post Meme'
                  : dropsFilter === 'shots'
                    ? 'Post Shot'
                    : dropsFilter === 'creativity'
                      ? 'Post Creativity'
                      : 'Post Drop'}
            </span>
          </button>
        </div>
      </div>

      {/* Post Meme Modal */}
      <Modal
        open={memeModalOpen}
        onClose={() => {
          if (!submissionLocks.has('meme')) memeControllerRef.current?.clear(true);
          modalRevision.current.meme += 1;
          setMemeModalOpen(false);
        }}
        title="Post a Campus Meme"
        subtitle="Drop a relatable meme or upload an image of any size."
      >
        <form onSubmit={handleAddMeme} className="space-y-3.5">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
              Campus Tag / Location
            </label>
            <div className="flex flex-wrap gap-1.5">
              {CAMPUS_TAG_OPTIONS.map((tagOption) => (
                <button
                  key={tagOption}
                  type="button"
                  onClick={() => setMemeTag(tagOption)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer',
                    memeTag === tagOption
                      ? 'border-transparent bg-gradient-to-r from-[#FF5E62] to-[#FF9966] text-white'
                      : 'border-[#EDE6DC] bg-[#FAF8F4] text-slate-700 hover:bg-[#F3F1EC]'
                  )}
                >
                  {tagOption}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={memeTag}
              onChange={(e) => setMemeTag(e.target.value)}
              placeholder="Or type a custom tag..."
              className="w-full rounded-xl border border-[#EDE6DC] bg-[#FAF8F4] px-3.5 py-2 text-xs focus:border-[#FF5E62] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
              Caption
            </label>
            <textarea
              rows={3}
              value={memeCaption}
              onChange={(e) => setMemeCaption(e.target.value)}
              placeholder="Write your campus meme caption..."
              className="w-full rounded-xl border border-[#EDE6DC] bg-[#FAF8F4] p-3 text-xs focus:border-[#FF5E62] focus:bg-white focus:outline-none resize-none"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
              Optional Image
            </label>
            <div className="flex items-center gap-2">
              <input
                type="url"
                value={memeMediaState.externalUrl}
                onChange={(e) => memeControllerRef.current?.setExternalUrl(e.target.value)}
                placeholder="Paste image URL or upload..."
                className="flex-1 rounded-xl border border-[#EDE6DC] bg-[#FAF8F4] px-3 py-2 text-xs focus:border-[#FF5E62] focus:bg-white focus:outline-none"
              />
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#EDE6DC] bg-white px-3 py-2 text-xs font-semibold text-slate-900 hover:bg-[#FAF8F4] shrink-0">
                <ImagePlus className="h-3.5 w-3.5 text-[#E11D48]" />
                <span>{memeMediaState.uploading ? 'Uploading...' : 'Upload'}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    void memeControllerRef.current?.selectFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
            {memeMediaState.error && (
              <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] text-rose-700">
                <span>{memeMediaState.error}</span>
                {memeMediaState.pendingFile && (
                  <button
                    type="button"
                    onClick={() => void memeControllerRef.current?.retry()}
                    className="font-semibold underline shrink-0 cursor-pointer"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}
            {memeMediaState.previewUrl && (
              <div className="mt-2 overflow-hidden rounded-xl border border-[#EDE6DC] bg-[#FAF8F4] p-1.5">
                <img
                  src={memeMediaState.previewUrl}
                  alt="Meme preview"
                  className="w-full h-auto max-h-72 object-contain rounded-xl"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <IdentitySelectorPill
              displayName={user.displayName}
              isAnonymous={memeAnon}
              onChange={setMemeAnon}
            />
            <button
              type="submit"
              disabled={memeSubmitting || memeMediaState.uploading}
              className="rounded-full bg-gradient-to-r from-[#FF5E62] to-[#FF9966] px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              {memeSubmitting ? 'Publishing...' : 'Publish Meme'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Share Campus Shot Modal */}
      <Modal
        open={shotModalOpen}
        onClose={() => {
          if (!submissionLocks.has('shot')) shotControllerRef.current?.clear(true);
          modalRevision.current.shot += 1;
          setShotModalOpen(false);
        }}
        title="Share a Campus Shot"
        subtitle="Post a sunset, monsoon view, or campus corner in any aspect ratio."
      >
        <form onSubmit={handleAddShot} className="space-y-3.5">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
              Campus Tag / Location
            </label>
            <div className="flex flex-wrap gap-1.5">
              {CAMPUS_TAG_OPTIONS.slice(0, 5).map((locOption) => {
                const cleanLoc = locOption.replace(/^[^\w]+\s*/, '');
                const selected = shotLocation === cleanLoc || shotLocation === locOption;
                return (
                  <button
                    key={locOption}
                    type="button"
                    onClick={() => setShotLocation(cleanLoc)}
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer',
                      selected
                        ? 'border-transparent bg-gradient-to-r from-[#FF5E62] to-[#FF9966] text-white'
                        : 'border-[#EDE6DC] bg-[#FAF8F4] text-slate-700 hover:bg-[#F3F1EC]'
                    )}
                  >
                    {locOption}
                  </button>
                );
              })}
            </div>
            <input
              type="text"
              value={shotLocation}
              onChange={(e) => setShotLocation(e.target.value)}
              placeholder="e.g. Library Terrace, Main Gate"
              className="w-full rounded-xl border border-[#EDE6DC] bg-[#FAF8F4] px-3.5 py-2 text-xs focus:border-[#FF5E62] focus:bg-white focus:outline-none"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
              Photo
            </label>
            <div className="flex items-center gap-2">
              <input
                type="url"
                value={shotMediaState.externalUrl}
                onChange={(e) => shotControllerRef.current?.setExternalUrl(e.target.value)}
                placeholder="Paste image URL or upload..."
                className="flex-1 rounded-xl border border-[#EDE6DC] bg-[#FAF8F4] px-3 py-2 text-xs focus:border-[#FF5E62] focus:bg-white focus:outline-none"
              />
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#EDE6DC] bg-white px-3 py-2 text-xs font-semibold text-slate-900 hover:bg-[#FAF8F4] shrink-0">
                <Camera className="h-3.5 w-3.5 text-[#E11D48]" />
                <span>{shotMediaState.uploading ? 'Uploading...' : 'Upload'}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    void shotControllerRef.current?.selectFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
            {shotMediaState.error && (
              <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] text-rose-700">
                <span>{shotMediaState.error}</span>
                {shotMediaState.pendingFile && (
                  <button
                    type="button"
                    onClick={() => void shotControllerRef.current?.retry()}
                    className="font-semibold underline shrink-0 cursor-pointer"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}
            {shotMediaState.previewUrl && (
              <div className="mt-2 overflow-hidden rounded-xl border border-[#EDE6DC] bg-[#FAF8F4] p-1.5">
                <img
                  src={shotMediaState.previewUrl}
                  alt="Shot preview"
                  className="w-full h-auto max-h-72 object-contain rounded-xl"
                />
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
              Caption
            </label>
            <textarea
              rows={2}
              value={shotCaption}
              onChange={(e) => setShotCaption(e.target.value)}
              placeholder="What makes this moment worth sharing?"
              className="w-full rounded-xl border border-[#EDE6DC] bg-[#FAF8F4] p-3 text-xs focus:border-[#FF5E62] focus:bg-white focus:outline-none resize-none"
              required
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <IdentitySelectorPill
              displayName={user.displayName}
              isAnonymous={shotAnon}
              onChange={setShotAnon}
            />
            <button
              type="submit"
              disabled={shotSubmitting || shotMediaState.uploading}
              className="rounded-full bg-gradient-to-r from-[#FF5E62] to-[#FF9966] px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
            >
              {shotSubmitting ? 'Posting...' : 'Post Shot'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Creative Drops Modal */}
      <Modal
        open={micModalOpen}
        onClose={() => { modalRevision.current.mic += 1; setMicModalOpen(false); }}
        title="Share in Creative Drops"
        subtitle="Poetry, short stories, sketches & creative writing."
      >
        <form onSubmit={handleMicSubmit} className="space-y-3">
          <GlassSelect
            size="md"
            className="w-full"
            value={micKind}
            onValueChange={(v) => setMicKind(v as OpenMicEntry['kind'])}
            options={['Poetry', 'Story', 'Artwork', 'Creative Writing'].map((k) => ({
              value: k,
              label: k,
            }))}
          />
          <input
            type="text"
            value={micTitle}
            onChange={(e) => setMicTitle(e.target.value)}
            placeholder="Title of your piece..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs"
            required
          />
          <textarea
            rows={4}
            value={micContent}
            onChange={(e) => setMicContent(e.target.value)}
            placeholder="Write your poem, story, or creative note..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs resize-none"
            required
          />
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <IdentitySelectorPill
              displayName={user.displayName}
              isAnonymous={micAnon}
              onChange={setMicAnon}
            />
            <button
              type="submit"
              disabled={micSubmitting}
              className="rounded-full bg-gradient-to-r from-orange-500 to-rose-500 px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95 disabled:opacity-50"
            >
              {micSubmitting ? 'Publishing...' : 'Publish'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Suggest a Question Modal */}
      <Modal
        open={suggestQotdOpen}
        onClose={() => { modalRevision.current.qotd += 1; setSuggestQotdOpen(false); }}
        title="Suggest a Question"
        subtitle="Pitch a Question of the Day prompt for campus review."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSuggestQotd} className="space-y-3.5">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
              Question Prompt
            </label>
            <textarea
              rows={3}
              value={suggestQotdText}
              onChange={(e) => setSuggestQotdText(e.target.value)}
              placeholder="e.g. What's the most underrated study spot on campus?"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs focus:border-[#6366F1] focus:bg-white focus:outline-none resize-none"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
              Attribution
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSuggestQotdAnon(false)}
                className={cn(
                  'rounded-xl border px-3 py-2 text-xs font-semibold transition',
                  !suggestQotdAnon
                    ? 'border-[#6366F1] bg-[#6366F1] text-white'
                    : 'border-slate-200 bg-slate-50 text-[#475569]'
                )}
              >
                Credit my name
              </button>
              <button
                type="button"
                onClick={() => setSuggestQotdAnon(true)}
                className={cn(
                  'rounded-xl border px-3 py-2 text-xs font-semibold transition',
                  suggestQotdAnon
                    ? 'border-[#6366F1] bg-[#6366F1] text-white'
                    : 'border-slate-200 bg-slate-50 text-[#475569]'
                )}
              >
                Anonymous Student
              </button>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={suggestQotdSubmitting || !suggestQotdText.trim()}
              className="rounded-full bg-gradient-to-r from-[#6366F1] to-[#7C3AED] px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95 disabled:opacity-50"
            >
              {suggestQotdSubmitting ? 'Sending...' : 'Send for Approval'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Suggest a Battle Modal */}
      <Modal
        open={suggestBattleOpen}
        onClose={() => { modalRevision.current.battle += 1; setSuggestBattleOpen(false); }}
        title="Suggest a Battle"
        subtitle="Pitch a This or That matchup for tomorrow's campus vote."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSuggestBattle} className="space-y-3.5">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
              Battle Question (optional)
            </label>
            <input
              type="text"
              value={suggestBattleTitle}
              onChange={(e) => setSuggestBattleTitle(e.target.value)}
              placeholder="e.g. Best rainy day campus spot?"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs focus:border-[#6366F1] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                Option A
              </label>
              <input
                type="text"
                value={suggestBattleLeft}
                onChange={(e) => setSuggestBattleLeft(e.target.value)}
                placeholder="e.g. Canteen Samosa"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs focus:border-[#6366F1] focus:bg-white focus:outline-none"
                required
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
                Option B
              </label>
              <input
                type="text"
                value={suggestBattleRight}
                onChange={(e) => setSuggestBattleRight(e.target.value)}
                placeholder="e.g. Hostel Maggi"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs focus:border-[#6366F1] focus:bg-white focus:outline-none"
                required
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
              Attribution
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSuggestBattleAnon(false)}
                className={cn(
                  'rounded-xl border px-3 py-2 text-xs font-semibold transition',
                  !suggestBattleAnon
                    ? 'border-[#6366F1] bg-[#6366F1] text-white'
                    : 'border-slate-200 bg-slate-50 text-[#475569]'
                )}
              >
                Post with my name
              </button>
              <button
                type="button"
                onClick={() => setSuggestBattleAnon(true)}
                className={cn(
                  'rounded-xl border px-3 py-2 text-xs font-semibold transition',
                  suggestBattleAnon
                    ? 'border-[#6366F1] bg-[#6366F1] text-white'
                    : 'border-slate-200 bg-slate-50 text-[#475569]'
                )}
              >
                Anonymous Student
              </button>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={suggestBattleSubmitting || !suggestBattleLeft.trim() || !suggestBattleRight.trim()}
              className="rounded-full bg-gradient-to-r from-[#6366F1] to-[#7C3AED] px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95 disabled:opacity-50"
            >
              {suggestBattleSubmitting ? 'Submitting...' : 'Submit Battle Idea'}
            </button>
          </div>
        </form>
      </Modal>

      <ShareSheetModal
        open={Boolean(sharePayload)}
        payload={sharePayload}
        onClose={() => setSharePayload(null)}
      />
    </div>
  );
};
