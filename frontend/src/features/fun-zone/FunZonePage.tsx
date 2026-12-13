import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Camera,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CornerDownRight,
  Flag,
  ImagePlus,
  MapPin,
  MoreHorizontal,
  Plus,
  Send,
  Share2,
  SmilePlus,
  Swords,
  VenetianMask,
  Zap,
} from 'lucide-react';
import type { OpenMicEntry, PublicAuthor, ReactionType, UserProfile } from '../../types';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { IdentitySelectorPill } from '../anonymous-system/IdentityBadge';
import { Modal } from '../../components/Modal';
import { QotdHeroCard } from '../../components/QotdHeroCard';
import { ShareSheetModal } from '../../components/ShareSheetModal';
import { cn } from '../../utils/cn';
import { apiClient, isBackendConfigured } from '../../services/api';
import { authStorage } from '../auth/mockAuth';
import { CAMPUS_REACTIONS } from '../../utils/reactions';
import { sharePost, type SharePayload } from '../../utils/share';

type MemeTheme = 'obsidian' | 'indigo' | 'peach' | 'mint';
type QotdQuickReaction = 'like' | 'fire' | 'laugh';

const SEEN_STORAGE_KEY = 'dlink_funzone_seen_ids';

function readSeenIds(): Set<string> {
  try {
    const raw = localStorage.getItem(SEEN_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function recordSeenIds(ids: string[]) {
  if (ids.length === 0) return;
  try {
    const existing = readSeenIds();
    for (const id of ids) existing.add(id);
    // Keep bounded to last 300 IDs so storage stays lean
    const bounded = Array.from(existing).slice(-300);
    localStorage.setItem(SEEN_STORAGE_KEY, JSON.stringify(bounded));
  } catch {
    // Ignore storage quota errors
  }
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function rotateUnseenFirst<T extends { id: string }>(
  items: T[],
  seenSnapshot: Set<string>
): T[] {
  const unseen = items.filter((item) => !seenSnapshot.has(item.id));
  const seen = items.filter((item) => seenSnapshot.has(item.id));
  return [...shuffleArray(unseen), ...seen];
}

interface FunZonePageProps {
  user: UserProfile;
  isDemoMode?: boolean;
  initialFocus?: string;
  openMic: OpenMicEntry[];
  onAddOpenMic: (entry: OpenMicEntry) => void;
  onToggleOpenMicLike: (entryId: string) => void;
  onNotify: (msg: string) => void;
  onAuthorClick?: (author: PublicAuthor) => void;
  onReportQotdContent?: (payload: {
    targetType: 'Comment';
    targetId: string;
    targetSnippet: string;
    isAnonymousTarget: boolean;
  }) => void;
}

interface MemeItem {
  id: string;
  tag: string;
  caption: string;
  imageUrl?: string;
  theme?: MemeTheme;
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
  location: string;
  caption: string;
  imageUrl: string;
  authorId?: string;
  authorName?: string;
  authorLabel: string;
  isAnonymous: boolean;
  timestamp: string;
  likes: number;
  likedByMe?: boolean;
  fallbackGradient: string;
  fromOpenMic?: boolean;
}

interface QotdReplyItem {
  id: string;
  authorLabel: string;
  isAnonymous: boolean;
  author?: PublicAuthor;
  text: string;
  timestamp: string;
  reactions: Record<QotdQuickReaction, number>;
  myReaction?: QotdQuickReaction | '';
}

interface QotdAnswerItem {
  id: string;
  authorLabel: string;
  isAnonymous: boolean;
  author?: PublicAuthor;
  text: string;
  timestamp: string;
  reactions: Record<QotdQuickReaction, number>;
  myReaction?: QotdQuickReaction | '';
  replies: QotdReplyItem[];
}

const MEME_THEMES: Record<
  MemeTheme,
  {
    label: string;
    cardClass: string;
    tagClass: string;
    textClass: string;
    metaClass: string;
    previewClass: string;
  }
> = {
  obsidian: {
    label: 'Slate',
    cardClass: 'bg-slate-900 border border-slate-800',
    tagClass: 'bg-white/10 text-indigo-200 border-white/15',
    textClass: 'text-white',
    metaClass: 'text-slate-400',
    previewClass: 'bg-slate-900',
  },
  indigo: {
    label: 'Indigo',
    cardClass: 'bg-gradient-to-br from-indigo-600 to-violet-600 border border-indigo-500',
    tagClass: 'bg-white/20 text-white border-white/25',
    textClass: 'text-white',
    metaClass: 'text-indigo-100',
    previewClass: 'bg-gradient-to-br from-indigo-600 to-violet-600',
  },
  peach: {
    label: 'Peach',
    cardClass: 'bg-gradient-to-br from-orange-50 to-rose-50 border border-rose-200',
    tagClass: 'bg-white text-rose-700 border-rose-200',
    textClass: 'text-[#0F172A]',
    metaClass: 'text-rose-700/80',
    previewClass: 'bg-gradient-to-br from-orange-100 to-rose-100',
  },
  mint: {
    label: 'Mint',
    cardClass: 'bg-gradient-to-br from-emerald-50 to-teal-50 border border-emerald-200',
    tagClass: 'bg-white text-emerald-700 border-emerald-200',
    textClass: 'text-[#0F172A]',
    metaClass: 'text-emerald-700/80',
    previewClass: 'bg-gradient-to-br from-emerald-100 to-teal-100',
  },
};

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
  alt: string;
  locationLabel?: string;
  gradientClass?: string;
  className?: string;
}> = ({
  src,
  alt,
  locationLabel,
  gradientClass = 'from-indigo-100 to-purple-100',
  className = 'h-36 w-full object-cover',
}) => {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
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

  return (
    <img
      src={src}
      alt={alt}
      onError={() => setFailed(true)}
      className={className}
      loading="lazy"
    />
  );
};

export const FunZonePage: React.FC<FunZonePageProps> = ({
  user,
  isDemoMode = false,
  initialFocus,
  openMic,
  onAddOpenMic,
  onToggleOpenMicLike,
  onNotify,
  onAuthorClick,
  onReportQotdContent,
}) => {
  const qotdSectionRef = useRef<HTMLDivElement>(null);

  // Snapshot seen IDs once on mount so current render stays stable while next refresh rotates unseen to top
  const initialSeenRef = useRef<Set<string>>(readSeenIds());

  type FunZoneTab = 'all' | 'memes' | 'shots' | 'creativity' | 'qotd';
  const [activeTab, setActiveTab] = useState<FunZoneTab>(
    initialFocus === 'qotd' ? 'qotd' : 'all'
  );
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
  const [qotdSuggestedBy, setQotdSuggestedBy] = useState<string>('Diya Krishnan');
  const [qotdAnswers, setQotdAnswers] = useLocalStorage<QotdAnswerItem[]>(
    'dlink_v1_qotd_home',
    isDemoMode ? INITIAL_QOTD_ANSWERS : []
  );
  const [qotdInput, setQotdInput] = useState('');
  const [qotdAnon, setQotdAnon] = useState(user.defaultAnonymous);
  const [qotdExpanded, setQotdExpanded] = useState(initialFocus === 'qotd');
  const [qotdVisibleCount, setQotdVisibleCount] = useState(3);
  const [qotdOpenReplies, setQotdOpenReplies] = useState<Record<string, boolean>>({});
  const [qotdReplyingToId, setQotdReplyingToId] = useState<string | null>(null);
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
  const [memeTag, setMemeTag] = useState('SRM AP Campus Meme');
  const [memeCaption, setMemeCaption] = useState('');
  const [memeTheme, setMemeTheme] = useState<MemeTheme>('obsidian');
  const [memeImageUrl, setMemeImageUrl] = useState('');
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
  const [shotImageUrl, setShotImageUrl] = useState('');
  const [shotAnon, setShotAnon] = useState(user.defaultAnonymous);

  // 5. Creative Drops
  const [micModalOpen, setMicModalOpen] = useState(false);
  const [micKind, setMicKind] = useState<OpenMicEntry['kind']>('Poetry');
  const [micTitle, setMicTitle] = useState('');
  const [micContent, setMicContent] = useState('');
  const [micAnon, setMicAnon] = useState(user.defaultAnonymous);
  const [funZoneError, setFunZoneError] = useState<string | null>(null);

  const hasBackend = isBackendConfigured() && Boolean(authStorage.getToken());

  useEffect(() => {
    if (initialFocus === 'qotd') {
      setActiveTab('qotd');
      setQotdExpanded(true);
      qotdSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [initialFocus]);

  useEffect(() => {
    if (!hasBackend) return;
    let cancelled = false;
    Promise.allSettled([
      apiClient.getQotd(),
      apiClient.listMemes(),
      apiClient.listBattles(),
    ]).then(([qRes, mRes, bRes]) => {
      if (cancelled) return;
      if (qRes.status === 'fulfilled') {
        setQotdPrompt(qRes.value.question.prompt);
        const maybeSuggester = (qRes.value.question as { suggestedBy?: string })
          .suggestedBy;
        if (maybeSuggester) setQotdSuggestedBy(maybeSuggester);
        if (Array.isArray(qRes.value.responses) && qRes.value.responses.length > 0) {
          setQotdAnswers(
            qRes.value.responses.map((r) => ({
              id: r.id,
              authorLabel: r.authorLabel,
              isAnonymous: r.isAnonymous,
              text: r.text,
              timestamp: 'Today',
              reactions: { like: 0, fire: 0, laugh: 0 },
              myReaction: '',
              replies: [],
            }))
          );
        }
      }
      if (mRes.status === 'fulfilled') {
        setMemes(mRes.value.memes);
      }
      if (bRes.status === 'fulfilled') {
        setBattles(bRes.value.battles);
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

  const activeBattle = battles[0] ?? null;

  // Combine Campus Shots (local/demo + openMic Photography)
  const rawShots = useMemo<CampusShotItem[]>(() => {
    const micPhotos: CampusShotItem[] = openMic
      .filter((e) => e.kind === 'Photography')
      .map((e, idx) => ({
        id: e.id,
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
        fallbackGradient: SHOT_GRADIENTS[idx % SHOT_GRADIENTS.length],
        fromOpenMic: true,
      }));
    return [...micPhotos, ...campusShots];
  }, [openMic, campusShots]);

  const rawCreative = useMemo(
    () => openMic.filter((e) => e.kind !== 'Photography'),
    [openMic]
  );

  // No-Repeat Content Engine: rotate unseen shuffled items to top, seen items to bottom
  const orderedMemes = useMemo(
    () => rotateUnseenFirst(memes, initialSeenRef.current),
    [memes]
  );
  const orderedShots = useMemo(
    () => rotateUnseenFirst(rawShots, initialSeenRef.current),
    [rawShots]
  );
  const orderedCreative = useMemo(
    () => rotateUnseenFirst(rawCreative, initialSeenRef.current),
    [rawCreative]
  );

  // Record viewed IDs in localStorage (`dlink_funzone_seen_ids`) after mount/render
  useEffect(() => {
    const idsToMark = [
      ...orderedMemes.slice(0, 6).map((m) => m.id),
      ...orderedShots.slice(0, 6).map((s) => s.id),
      ...orderedCreative.slice(0, 6).map((c) => c.id),
    ];
    recordSeenIds(idsToMark);
  }, [orderedMemes, orderedShots, orderedCreative]);

  const handleReactExtra = (
    itemId: string,
    key: 'laugh' | 'fire' | 'skull',
    baseLikes = 0
  ) => {
    setPoppingReaction(`${itemId}-${key}`);
    setTimeout(() => setPoppingReaction(null), 260);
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

  const handleImageFileUpload = (
    file: File | undefined,
    setter: (val: string) => void
  ) => {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      onNotify('Image should be under 4 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setter(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  // QOTD Handlers
  const handleQotdSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = qotdInput.trim();
    if (!trimmed) return;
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

    if (hasBackend) {
      try {
        const res = await apiClient.submitQotdResponse(trimmed, qotdAnon);
        setQotdAnswers((prev) => [
          {
            id: res.response.id,
            authorLabel: res.response.authorLabel,
            isAnonymous: res.response.isAnonymous,
            author: localAuthor,
            text: res.response.text,
            timestamp: 'Just now',
            reactions: { like: 0, fire: 0, laugh: 0 },
            myReaction: '',
            replies: [],
          },
          ...prev,
        ]);
        setQotdInput('');
        setQotdExpanded(true);
        onNotify(
          res.heldForReview
            ? 'Response held for moderation review.'
            : 'Response added to Question of the Day.'
        );
      } catch (err) {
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
    setQotdInput('');
    setQotdExpanded(true);
    onNotify('Response added to Question of the Day.');
  };

  const toggleQotdAnswerReaction = (answerId: string, key: QotdQuickReaction) => {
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
  };

  const toggleQotdReplyReaction = (
    answerId: string,
    replyId: string,
    key: QotdQuickReaction
  ) => {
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
  };

  const handleQotdReplySubmit = (e: React.FormEvent, answerId: string) => {
    e.preventDefault();
    const trimmed = qotdReplyInput.trim();
    if (!trimmed) return;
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
    setQotdReplyingToId(null);
  };

  const handleReportQotd = (id: string, snippet: string, isAnonymousTarget: boolean) => {
    setQotdMenuId(null);
    if (onReportQotdContent) {
      onReportQotdContent({
        targetType: 'Comment',
        targetId: id,
        targetSnippet: snippet,
        isAnonymousTarget,
      });
    } else {
      onNotify('Reported to moderation queue.');
    }
  };

  const handleSuggestQotd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!suggestQotdText.trim()) return;
    const suggestedBy = suggestQotdAnon ? 'Anonymous Student' : user.displayName;
    setQotdSuggestions((prev) => [
      {
        id: `qs-${Date.now()}`,
        question: suggestQotdText.trim(),
        suggestedBy,
        isAnonymous: suggestQotdAnon,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    setSuggestQotdText('');
    setSuggestQotdOpen(false);
    onNotify('Sent to Admins for approval.');
  };

  const handleTriggerShare = async (payload: SharePayload) => {
    const outcome = await sharePost(payload);
    if (outcome === 'fallback') {
      setSharePayload(payload);
    }
  };

  const handleAddMeme = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memeCaption.trim()) return;
    setFunZoneError(null);
    const cleanTag = memeTag.trim() || 'SRM AP Campus Meme';
    const cleanImage = memeImageUrl.trim() || undefined;
    if (hasBackend) {
      try {
        const res = await apiClient.createMeme({
          tag: cleanTag,
          caption: memeCaption.trim(),
          imageUrl: cleanImage,
          isAnonymous: memeAnon,
        });
        setMemes((prev) => [
          {
            ...res.meme,
            theme: memeTheme,
            ...(!memeAnon ? { authorId: user.id, authorName: user.displayName } : {}),
          },
          ...prev,
        ]);
        setMemeCaption('');
        setMemeImageUrl('');
        setMemeModalOpen(false);
        onNotify(
          res.heldForReview
            ? 'Meme held for moderation review.'
            : 'Meme posted to Fun Zone.'
        );
      } catch (err) {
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
        imageUrl: cleanImage,
        theme: memeTheme,
        ...(!memeAnon ? { authorId: user.id, authorName: user.displayName } : {}),
        authorLabel: memeAnon ? 'Anonymous Student' : user.displayName,
        reactions: { laugh: 1, fire: 0, skull: 0 },
        myReaction: 'laugh',
      },
      ...prev,
    ]);
    setMemeCaption('');
    setMemeImageUrl('');
    setMemeModalOpen(false);
    onNotify('Meme posted to Fun Zone.');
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
    const existing = battles.find((b) => b.id === battleId);
    if (existing?.voted) return; // One-time vote lock
    const prevSnapshot = battles;
    if (hasBackend) {
      try {
        const res = await apiClient.voteBattle(battleId, side);
        setBattles((prev) => prev.map((b) => (b.id === battleId ? res.battle : b)));
        onNotify('Battle vote recorded.');
      } catch (err) {
        setBattles(prevSnapshot);
        onNotify(err instanceof Error ? err.message : 'Failed to vote in battle.');
      }
      return;
    }
    setBattles((prev) =>
      prev.map((b) => {
        if (b.id !== battleId || b.voted) return b;
        return {
          ...b,
          voted: side,
          left: { ...b.left, votes: b.left.votes + (side === 'left' ? 1 : 0) },
          right: { ...b.right, votes: b.right.votes + (side === 'right' ? 1 : 0) },
        };
      })
    );
  };

  const handleAddShot = (e: React.FormEvent) => {
    e.preventDefault();
    if (!shotCaption.trim()) return;
    const cleanLocation = shotLocation.trim() || 'Campus Corner';
    const cleanUrl =
      shotImageUrl.trim() ||
      'https://images.unsplash.com/photo-1541339907198-e08756dedf3f?auto=format&fit=crop&w=1000&q=80';

    if (hasBackend) {
      onAddOpenMic({
        id: `shot-${Date.now()}`,
        kind: 'Photography',
        title: cleanLocation,
        content: shotCaption.trim(),
        imageUrl: cleanUrl,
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
    } else {
      setCampusShots((prev) => [
        {
          id: `shot-${Date.now()}`,
          location: cleanLocation,
          caption: shotCaption.trim(),
          imageUrl: cleanUrl,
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
      onNotify('Campus Shot shared.');
    }

    setShotCaption('');
    setShotImageUrl('');
    setShotModalOpen(false);
  };

  const handleMicSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!micTitle.trim() || !micContent.trim()) return;
    onAddOpenMic({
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
    setMicTitle('');
    setMicContent('');
    setMicModalOpen(false);
  };

  const handleSuggestBattle = (e: React.FormEvent) => {
    e.preventDefault();
    if (!suggestBattleLeft.trim() || !suggestBattleRight.trim()) return;
    const suggestedBy = suggestBattleAnon ? 'Anonymous Student' : user.displayName;
    setBattleSuggestions((prev) => [
      {
        id: `bs-${Date.now()}`,
        title: suggestBattleTitle.trim() || 'Which would you pick?',
        left: suggestBattleLeft.trim(),
        right: suggestBattleRight.trim(),
        suggestedBy,
        isAnonymous: suggestBattleAnon,
        createdAt: new Date().toISOString(),
      },
      ...prev,
    ]);
    setSuggestBattleTitle('');
    setSuggestBattleLeft('');
    setSuggestBattleRight('');
    setSuggestBattleOpen(false);
    onNotify("Submitted to Admins for tomorrow's battle.");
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

    if (activeTab === 'memes') return memesList;
    if (activeTab === 'shots') return shotsList;
    if (activeTab === 'creativity') return creativeList;

    // Interleave Memes, Shots, and Creativity cleanly for 'all'
    const merged: UnifiedItem[] = [];
    const maxLen = Math.max(memesList.length, shotsList.length, creativeList.length);
    for (let i = 0; i < maxLen; i += 1) {
      if (memesList[i]) merged.push(memesList[i]);
      if (shotsList[i]) merged.push(shotsList[i]);
      if (creativeList[i]) merged.push(creativeList[i]);
    }
    return merged;
  }, [activeTab, orderedMemes, orderedShots, orderedCreative]);

  return (
    <div className="space-y-4 pb-20 overflow-x-hidden text-[#111827]">
      {funZoneError && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-2.5 text-xs font-medium text-amber-800">
          {funZoneError}
        </div>
      )}

      {/* 1. Synced Question of the Day Hero Banner + Discussion Thread */}
      <div ref={qotdSectionRef} className="space-y-3">
        <QotdHeroCard
          prompt={qotdPrompt}
          suggestedBy={qotdSuggestedBy || 'Anonymous Student'}
          responseCount={qotdAnswers.length}
          onSuggestClick={() => setSuggestQotdOpen(true)}
          showJoinCta={false}
        />

        {/* Frosted White Glass QOTD Discussion & Voting Card */}
        <div className="rounded-2xl border border-slate-100 bg-white/95 backdrop-blur-md p-4 sm:p-5 shadow-[0_4px_20px_-4px_rgba(99,102,241,0.08)] space-y-3">
          <form onSubmit={handleQotdSubmit} className="space-y-2">
            <div className="flex gap-2">
              <input
                type="text"
                value={qotdInput}
                onChange={(e) => setQotdInput(e.target.value)}
                placeholder="Share your move on today's question..."
                className="flex-1 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-indigo-400 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={!qotdInput.trim()}
                className="inline-flex items-center justify-center rounded-xl bg-gradient-to-r from-[#6366F1] to-[#7C3AED] px-4 py-2.5 text-xs font-semibold text-white shadow-xs hover:opacity-95 disabled:opacity-40 transition active:scale-[0.98]"
                aria-label="Send QOTD response"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
            <IdentitySelectorPill
              displayName={user.displayName}
              isAnonymous={qotdAnon}
              onChange={setQotdAnon}
            />
          </form>

          {qotdAnswers.length > 0 && (
            <div className="pt-1">
              {!qotdExpanded ? (
                <button
                  type="button"
                  onClick={() => {
                    setQotdExpanded(true);
                    setQotdVisibleCount(3);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-indigo-100 bg-indigo-50/70 px-3.5 py-1.5 text-xs font-semibold text-[#6366F1] hover:bg-indigo-100/70 transition active:scale-[0.98] cursor-pointer"
                >
                  <span>View responses ({qotdAnswers.length})</span>
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              ) : (
                <div className="space-y-2.5 animate-fade-up">
                  {visibleQotdAnswers.map((ans) => {
                    const replies = ans.replies ?? [];
                    const repliesOpen = Boolean(qotdOpenReplies[ans.id]);
                    const menuKey = `qotd-ans-${ans.id}`;

                    return (
                      <div
                        key={ans.id}
                        className="rounded-2xl border border-slate-100 bg-slate-50/80 p-3.5 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-[11px]">
                            {ans.isAnonymous ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-[#0F172A]">
                                <VenetianMask className="h-3.5 w-3.5 text-[#6366F1]" />
                                Anonymous Student
                              </span>
                            ) : ans.author && onAuthorClick ? (
                              <button
                                type="button"
                                onClick={() => onAuthorClick(ans.author!)}
                                className="font-semibold text-[#0F172A] hover:text-[#6366F1] hover:underline"
                              >
                                {ans.authorLabel}
                              </button>
                            ) : (
                              <span className="font-semibold text-[#0F172A]">
                                {ans.authorLabel}
                              </span>
                            )}
                            <span className="text-[#64748B]">• {ans.timestamp}</span>
                          </div>

                          <div className="relative">
                            <button
                              type="button"
                              onClick={() =>
                                setQotdMenuId((prev) =>
                                  prev === menuKey ? null : menuKey
                                )
                              }
                              className="rounded-lg p-1 text-[#64748B] hover:bg-white hover:text-[#0F172A]"
                              aria-label="Answer options"
                            >
                              <MoreHorizontal className="h-3.5 w-3.5" />
                            </button>
                            {qotdMenuId === menuKey && (
                              <div className="absolute right-0 top-full mt-1 w-32 rounded-xl border border-slate-100 bg-white p-1 shadow-lg z-20">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleReportQotd(ans.id, ans.text, ans.isAnonymous)
                                  }
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                                >
                                  <Flag className="h-3.5 w-3.5" />
                                  Report
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        <p className="text-xs sm:text-sm text-[#0F172A] leading-relaxed">
                          {ans.text}
                        </p>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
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
                                    'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition active:scale-95',
                                    active
                                      ? 'border-indigo-200 bg-indigo-50 text-[#6366F1]'
                                      : 'border-slate-200 bg-white text-[#475569] hover:bg-slate-50'
                                  )}
                                >
                                  <span>{rx.emoji}</span>
                                  <span>{count}</span>
                                </button>
                              );
                            })}
                          </div>

                          <div className="flex items-center gap-3 text-[11px] font-semibold text-[#475569]">
                            <button
                              type="button"
                              onClick={() =>
                                setQotdReplyingToId((prev) =>
                                  prev === ans.id ? null : ans.id
                                )
                              }
                              className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                            >
                              <CornerDownRight className="h-3 w-3" />
                              Reply
                            </button>
                            {replies.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setQotdOpenReplies((prev) => ({
                                    ...prev,
                                    [ans.id]: !prev[ans.id],
                                  }))
                                }
                                className="text-[#6366F1] hover:underline"
                              >
                                {repliesOpen
                                  ? 'Hide Replies'
                                  : `Show Replies (${replies.length})`}
                              </button>
                            )}
                          </div>
                        </div>

                        {qotdReplyingToId === ans.id && (
                          <form
                            onSubmit={(e) => handleQotdReplySubmit(e, ans.id)}
                            className="space-y-2 border-t border-slate-200/70 pt-2 animate-fade-up"
                          >
                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={qotdReplyInput}
                                onChange={(e) => setQotdReplyInput(e.target.value)}
                                placeholder={`Replying to ${ans.authorLabel}...`}
                                className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs focus:border-indigo-400 focus:outline-none"
                                autoFocus
                              />
                              <button
                                type="submit"
                                disabled={!qotdReplyInput.trim()}
                                className="rounded-xl bg-[#6366F1] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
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

                        {replies.length > 0 && repliesOpen && (
                          <div className="mt-2 space-y-2 border-l-2 border-indigo-200 pl-3">
                            {replies.map((rep) => {
                              const repMenuKey = `qotd-rep-${rep.id}`;
                              return (
                                <div
                                  key={rep.id}
                                  className="rounded-xl border border-slate-100 bg-white p-2.5 space-y-1.5"
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex items-center gap-1.5 text-[11px]">
                                      {rep.isAnonymous ? (
                                        <span className="inline-flex items-center gap-1 font-semibold text-[#0F172A]">
                                          <VenetianMask className="h-3 w-3 text-[#6366F1]" />
                                          Anonymous Student
                                        </span>
                                      ) : rep.author && onAuthorClick ? (
                                        <button
                                          type="button"
                                          onClick={() => onAuthorClick(rep.author!)}
                                          className="font-semibold text-[#0F172A] hover:underline"
                                        >
                                          {rep.authorLabel}
                                        </button>
                                      ) : (
                                        <span className="font-semibold text-[#0F172A]">
                                          {rep.authorLabel}
                                        </span>
                                      )}
                                      <span className="text-[#64748B]">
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
                                        className="rounded-lg p-1 text-[#64748B] hover:bg-slate-50 hover:text-[#0F172A]"
                                        aria-label="Reply options"
                                      >
                                        <MoreHorizontal className="h-3.5 w-3.5" />
                                      </button>
                                      {qotdMenuId === repMenuKey && (
                                        <div className="absolute right-0 top-full mt-1 w-32 rounded-xl border border-slate-100 bg-white p-1 shadow-lg z-20">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              handleReportQotd(
                                                rep.id,
                                                rep.text,
                                                rep.isAnonymous
                                              )
                                            }
                                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                                          >
                                            <Flag className="h-3.5 w-3.5" />
                                            Report
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  <p className="text-xs text-[#0F172A]">{rep.text}</p>

                                  <div className="flex flex-wrap items-center gap-1.5">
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
                                            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition active:scale-95',
                                            active
                                              ? 'border-indigo-200 bg-indigo-50 text-[#6366F1]'
                                              : 'border-slate-200 bg-slate-50 text-[#475569]'
                                          )}
                                        >
                                          <span>{rx.emoji}</span>
                                          <span>{count}</span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  <div className="flex items-center justify-between pt-1">
                    {hasMoreQotd ? (
                      <button
                        type="button"
                        onClick={() => setQotdVisibleCount((c) => c + 5)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#6366F1] hover:underline cursor-pointer"
                      >
                        <span>View more</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <span />
                    )}
                    <button
                      type="button"
                      onClick={() => setQotdExpanded(false)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                    >
                      <span>Collapse</span>
                      <ChevronUp className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 2. Campus Battle — This or That */}
      <section className="rounded-2xl border border-[#E2DFD7] bg-[#FDFCFA] p-5 shadow-xs space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-50 text-[#6366F1]">
              <Swords className="h-4 w-4" />
            </span>
            <h2 className="font-display text-sm sm:text-base font-bold text-[#111827]">
              Campus Battle — This or That
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setSuggestBattleOpen(true)}
            className="inline-flex items-center gap-1 rounded-full border border-[#E2DFD7] bg-[#F3F1EC] px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-[#EAE7E0] transition active:scale-[0.98] cursor-pointer"
          >
            <span>Suggest a Battle</span>
            <ArrowRight className="h-3 w-3" />
          </button>
        </div>

        {!activeBattle ? (
          <div className="rounded-xl border border-[#E2DFD7] bg-[#F3F1EC] p-4 text-center text-xs text-[#6B7280]">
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
                <p className="text-xs sm:text-sm font-bold text-[#111827]">
                  {activeBattle.title}
                </p>
                <span className="text-[11px] font-semibold text-[#6B7280]">
                  {total} votes
                </span>
              </div>

              {!activeBattle.voted ? (
                /* Before Voting: Side-by-side Option A & Option B with Central VS Badge */
                <div className="relative grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => handleVoteBattle(activeBattle.id, 'left')}
                    className="flex flex-col justify-between rounded-2xl border border-violet-200/80 bg-violet-50/80 p-4 text-left transition-all duration-200 hover:border-violet-400 active:scale-[0.98] cursor-pointer"
                  >
                    <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-violet-700">
                      Option A
                    </span>
                    <p className="mt-2 font-display text-xs sm:text-sm font-bold text-[#111827] leading-snug">
                      {activeBattle.left.label}
                    </p>
                    <div className="mt-3 text-[11px] font-semibold text-violet-700">
                      {activeBattle.left.votes} votes
                    </div>
                  </button>

                  {/* Central Glowing VS Lightning Badge */}
                  <div
                    className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-indigo-600 to-purple-600 text-[10px] font-extrabold text-white shadow-[0_0_16px_rgba(99,102,241,0.45)] ring-4 ring-[#FDFCFA]"
                    aria-hidden="true"
                  >
                    <Zap className="h-3 w-3 mr-0.5 text-amber-300 fill-amber-300" />
                    VS
                  </div>

                  <button
                    type="button"
                    onClick={() => handleVoteBattle(activeBattle.id, 'right')}
                    className="flex flex-col justify-between rounded-2xl border border-sky-200/80 bg-sky-50/80 p-4 text-left transition-all duration-200 hover:border-sky-400 active:scale-[0.98] cursor-pointer"
                  >
                    <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-sky-700">
                      Option B
                    </span>
                    <p className="mt-2 font-display text-xs sm:text-sm font-bold text-[#111827] leading-snug">
                      {activeBattle.right.label}
                    </p>
                    <div className="mt-3 text-[11px] font-semibold text-sky-700">
                      {activeBattle.right.votes} votes
                    </div>
                  </button>
                </div>
              ) : (
                /* After Voting: Option Boxes Hidden -> Only Sleek Versus (VS) Tug-of-War Bar */
                <div className="space-y-3 pt-1 animate-fade-up">
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                    <div className="min-w-0 text-left">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-display text-xs sm:text-sm font-bold text-[#111827] truncate">
                          {activeBattle.left.label}
                        </span>
                        {activeBattle.voted === 'left' && (
                          <span className="inline-flex items-center rounded-full bg-violet-100 border border-violet-300 px-2 py-0.5 text-[10px] font-bold text-violet-800">
                            ✓ Voted
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 font-mono text-xs font-extrabold text-violet-700">
                        {leftPct}%{' '}
                        <span className="font-sans font-medium text-[#6B7280]">
                          ({activeBattle.left.votes} votes)
                        </span>
                      </p>
                    </div>

                    <div
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-600 to-purple-600 text-[10px] font-extrabold text-white shadow-[0_0_14px_rgba(99,102,241,0.4)]"
                      aria-hidden="true"
                    >
                      VS
                    </div>

                    <div className="min-w-0 text-right">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {activeBattle.voted === 'right' && (
                          <span className="inline-flex items-center rounded-full bg-sky-100 border border-sky-300 px-2 py-0.5 text-[10px] font-bold text-sky-800">
                            ✓ Voted
                          </span>
                        )}
                        <span className="font-display text-xs sm:text-sm font-bold text-[#111827] truncate">
                          {activeBattle.right.label}
                        </span>
                      </div>
                      <p className="mt-0.5 font-mono text-xs font-extrabold text-sky-700">
                        {rightPct}%{' '}
                        <span className="font-sans font-medium text-[#6B7280]">
                          ({activeBattle.right.votes} votes)
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-[#EAE7E0]">
                    <div
                      className="h-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-all duration-500"
                      style={{ width: `${leftPct}%` }}
                    />
                    <div
                      className="h-full bg-gradient-to-r from-sky-400 to-cyan-500 transition-all duration-500"
                      style={{ width: `${rightPct}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-center pt-1">
                <span className="rounded-full border border-[#E2DFD7] bg-[#F3F1EC] px-3 py-0.5 text-[11px] font-medium text-[#374151]">
                  Suggested by {activeBattle.suggestedBy || 'Anonymous Student'} • {total} total votes
                </span>
              </div>
            </div>
          );
        })()}
      </section>

      {/* 3. Option 3: Tactile 3D Floating Glass Bubble Tab Bar (No + Post in Tab Bar) */}
      <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar py-1.5 px-0.5">
        {(
          [
            {
              id: 'all',
              label: '✨ All',
              activeClass:
                'border-transparent bg-gradient-to-r from-orange-500 to-rose-500 text-white shadow-[0_6px_18px_-3px_rgba(249,115,22,0.5)] ring-1 ring-white/40',
              inactiveClass:
                'border-orange-200 bg-[#FFEDD5]/85 text-orange-950 shadow-[0_2px_8px_-2px_rgba(249,115,22,0.16)] hover:bg-[#FFEDD5]',
            },
            {
              id: 'memes',
              label: '😂 Memes',
              activeClass:
                'border-transparent bg-gradient-to-r from-purple-600 to-pink-500 text-white shadow-[0_6px_18px_-3px_rgba(168,85,247,0.5)] ring-1 ring-white/40',
              inactiveClass:
                'border-purple-200 bg-[#F3E8FF] text-purple-950 shadow-[0_2px_8px_-2px_rgba(168,85,247,0.16)] hover:bg-purple-100',
            },
            {
              id: 'shots',
              label: '📸 Shots',
              activeClass:
                'border-transparent bg-gradient-to-r from-blue-600 to-cyan-500 text-white shadow-[0_6px_18px_-3px_rgba(37,99,235,0.5)] ring-1 ring-white/40',
              inactiveClass:
                'border-sky-200 bg-[#E0F2FE] text-sky-950 shadow-[0_2px_8px_-2px_rgba(14,165,233,0.16)] hover:bg-sky-100',
            },
            {
              id: 'creativity',
              label: '🎨 Creativity',
              activeClass:
                'border-transparent bg-gradient-to-r from-emerald-500 to-teal-500 text-white shadow-[0_6px_18px_-3px_rgba(16,185,129,0.5)] ring-1 ring-white/40',
              inactiveClass:
                'border-emerald-200 bg-[#DCFCE7] text-emerald-950 shadow-[0_2px_8px_-2px_rgba(16,185,129,0.16)] hover:bg-emerald-100',
            },
            {
              id: 'qotd',
              label: '💬 QOTD',
              activeClass:
                'border-transparent bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-[0_6px_18px_-3px_rgba(245,158,11,0.5)] ring-1 ring-white/40',
              inactiveClass:
                'border-amber-200 bg-[#FEF3C7] text-amber-950 shadow-[0_2px_8px_-2px_rgba(245,158,11,0.16)] hover:bg-amber-100',
            },
          ] as Array<{
            id: FunZoneTab;
            label: string;
            activeClass: string;
            inactiveClass: string;
          }>
        ).map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setPostMenuOpen(false);
                if (tab.id === 'qotd') {
                  setQotdExpanded(true);
                  qotdSectionRef.current?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'start',
                  });
                }
              }}
              className={cn(
                'shrink-0 rounded-full border px-4 py-2 text-xs font-extrabold backdrop-blur-md transition-all duration-300 active:scale-[0.96] cursor-pointer',
                isActive ? tab.activeClass : tab.inactiveClass
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* 4. Unified Feed Header + Contextual "+ Post" Sub-Options Menu */}
      {activeTab === 'qotd' ? (
        <section className="rounded-2xl border border-[#E2DFD7] bg-[#FDFCFA] p-5 text-center space-y-2.5 shadow-xs">
          <p className="font-display text-sm font-bold text-[#111827]">
            💬 Question of the Day Focus
          </p>
          <p className="text-xs text-[#374151]">
            Vote, reply, and read responses in the Question of the Day section above.
          </p>
          <button
            type="button"
            onClick={() => {
              setQotdExpanded(true);
              qotdSectionRef.current?.scrollIntoView({
                behavior: 'smooth',
                block: 'start',
              });
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-orange-500 to-rose-500 px-4 py-1.5 text-xs font-bold text-white shadow-xs hover:opacity-95 transition active:scale-[0.98] cursor-pointer"
          >
            Jump to QOTD Discussion
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </section>
      ) : (
        <section className="space-y-4">
          <div className="relative flex items-center justify-between gap-2 rounded-2xl border border-[#E2DFD7] bg-[#FDFCFA] px-4 py-3 shadow-xs">
            <div>
              <h2 className="font-display text-sm sm:text-base font-bold text-[#111827]">
                {activeTab === 'all'
                  ? 'All Fun Zone Drops'
                  : activeTab === 'memes'
                    ? '😂 Campus Memes'
                    : activeTab === 'shots'
                      ? '📸 Campus Shots'
                      : '🎨 Campus Creativity'}
              </h2>
              <p className="text-xs text-[#6B7280]">
                {unifiedFeedItems.length}{' '}
                {unifiedFeedItems.length === 1 ? 'post' : 'posts'} • Unseen first
              </p>
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  if (activeTab === 'all') {
                    setPostMenuOpen((prev) => !prev);
                  } else if (activeTab === 'memes') {
                    setMemeModalOpen(true);
                  } else if (activeTab === 'shots') {
                    setShotModalOpen(true);
                  } else if (activeTab === 'creativity') {
                    setMicModalOpen(true);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-orange-500 to-rose-500 px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95 transition active:scale-[0.98] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>
                  {activeTab === 'all'
                    ? 'Post'
                    : activeTab === 'memes'
                      ? 'Post Meme'
                      : activeTab === 'shots'
                        ? 'Post Shot'
                        : 'Post Creativity'}
                </span>
              </button>

              {activeTab === 'all' && postMenuOpen && (
                <div className="absolute right-0 top-full mt-2 w-72 rounded-2xl border border-[#E2DFD7] bg-[#FDFCFA] p-2 shadow-xl z-30 animate-fade-up space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      setPostMenuOpen(false);
                      setActiveTab('memes');
                      setMemeModalOpen(true);
                    }}
                    className="flex w-full items-start gap-3 rounded-xl p-2.5 text-left hover:bg-[#F3F1EC] transition cursor-pointer"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-orange-100 text-base">
                      😂
                    </span>
                    <div>
                      <p className="text-xs font-bold text-[#111827]">Campus Meme</p>
                      <p className="text-[11px] text-[#6B7280]">
                        Post relatable campus humor
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPostMenuOpen(false);
                      setActiveTab('shots');
                      setShotModalOpen(true);
                    }}
                    className="flex w-full items-start gap-3 rounded-xl p-2.5 text-left hover:bg-[#F3F1EC] transition cursor-pointer"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-base">
                      📸
                    </span>
                    <div>
                      <p className="text-xs font-bold text-[#111827]">Campus Shot</p>
                      <p className="text-[11px] text-[#6B7280]">
                        Share campus clicks &amp; moments
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setPostMenuOpen(false);
                      setActiveTab('creativity');
                      setMicModalOpen(true);
                    }}
                    className="flex w-full items-start gap-3 rounded-xl p-2.5 text-left hover:bg-[#F3F1EC] transition cursor-pointer"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-base">
                      🎨
                    </span>
                    <div>
                      <p className="text-xs font-bold text-[#111827]">Campus Creativity</p>
                      <p className="text-[11px] text-[#6B7280]">
                        Showcase art, poetry, edits &amp; talent
                      </p>
                    </div>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Single-Column Full-Width Vertical Feed Cards (Classic Design) */}
          <div className="space-y-4">
            {unifiedFeedItems.length === 0 ? (
              <div className="rounded-2xl border border-[#E2DFD7] bg-[#FDFCFA] p-8 text-center text-xs text-[#6B7280]">
                No posts in this category yet. Tap + Post above to share the first one!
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
                      className="overflow-hidden rounded-2xl border border-[#E2DFD7] bg-[#FDFCFA] shadow-xs"
                    >
                      {meme.imageUrl && (
                        <ImageWithFallback
                          src={meme.imageUrl}
                          alt={meme.tag}
                          locationLabel={meme.tag}
                          className="w-full max-h-80 object-cover"
                        />
                      )}

                      <div className="bg-[#1E222D] p-4 space-y-2">
                        <span className="inline-flex rounded-full bg-orange-500/20 border border-orange-400/30 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-orange-300">
                          CAMPUS MEME
                        </span>
                        <p className="font-display text-sm sm:text-base font-bold text-white leading-snug">
                          {meme.caption}
                        </p>
                        <p className="text-xs font-medium text-white/75">
                          By {meme.authorLabel}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2 px-4 py-3 bg-[#FDFCFA]">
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
                                    ? 'border-indigo-300 bg-indigo-50 text-[#111827]'
                                    : 'border-[#E2DFD7] bg-[#F3F1EC] text-[#111827] hover:bg-[#EAE7E0]',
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
                              className="inline-flex items-center justify-center rounded-full border border-[#E2DFD7] bg-[#FDFCFA] p-1.5 text-[#374151] hover:bg-[#F3F1EC] cursor-pointer"
                              aria-label="More reactions"
                            >
                              <SmilePlus className="h-3.5 w-3.5" />
                            </button>
                            {openMemeTrayId === meme.id && (
                              <div className="absolute bottom-full left-0 mb-2 grid grid-cols-5 gap-1 rounded-2xl border border-[#E2DFD7] bg-[#FDFCFA] p-1.5 shadow-xl z-20 w-52 animate-fade-up">
                                {CAMPUS_REACTIONS.map((r) => (
                                  <button
                                    key={r.type}
                                    type="button"
                                    title={r.label}
                                    onClick={() => handleReactMeme(meme.id, r.type)}
                                    className={cn(
                                      'flex h-8 w-8 items-center justify-center rounded-xl text-base transition hover:scale-115 hover:bg-[#F3F1EC]',
                                      meme.myReaction === r.type &&
                                        'bg-indigo-50 ring-1 ring-indigo-300'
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
                          className="rounded-full p-1.5 text-[#6B7280] hover:bg-[#F3F1EC] hover:text-[#111827] cursor-pointer"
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
                  const rx = extraReactions[shot.id] || {
                    laugh: shot.likes,
                    fire: 0,
                    skull: 0,
                  };

                  return (
                    <article
                      key={`shot-${shot.id}`}
                      className="overflow-hidden rounded-2xl border border-[#E2DFD7] bg-[#FDFCFA] shadow-xs"
                    >
                      <div className="relative">
                        <ImageWithFallback
                          src={shot.imageUrl}
                          alt={shot.location}
                          locationLabel={shot.location}
                          gradientClass={shot.fallbackGradient}
                          className="w-full max-h-80 object-cover"
                        />
                        <span className="absolute top-3 left-3 inline-flex items-center gap-1 rounded-full bg-[#FDFCFA]/95 backdrop-blur-xs border border-[#E2DFD7] px-2.5 py-1 text-[11px] font-bold text-[#111827] shadow-xs">
                          <MapPin className="h-3 w-3 text-[#6366F1]" />
                          {shot.location}
                        </span>
                      </div>

                      <div className="bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-700 p-4 space-y-2">
                        <span className="inline-flex rounded-full bg-white/20 border border-white/25 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                          CAMPUS SHOT
                        </span>
                        <p className="font-display text-sm sm:text-base font-bold text-white leading-snug">
                          {shot.caption}
                        </p>
                        <p className="text-xs font-medium text-white/85">
                          By {shot.authorLabel}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2 px-4 py-3 bg-[#FDFCFA]">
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
                                if (shot.fromOpenMic && pill.key === 'laugh') {
                                  onToggleOpenMicLike(shot.id);
                                }
                              }}
                              className={cn(
                                'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition active:scale-95 cursor-pointer',
                                rx.my === pill.key
                                  ? 'border-indigo-300 bg-indigo-50 text-[#111827]'
                                  : 'border-[#E2DFD7] bg-[#F3F1EC] text-[#111827] hover:bg-[#EAE7E0]'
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
                          className="rounded-full p-1.5 text-[#6B7280] hover:bg-[#F3F1EC] hover:text-[#111827] cursor-pointer"
                          aria-label="Share campus shot"
                        >
                          <Share2 className="h-4 w-4" />
                        </button>
                      </div>
                    </article>
                  );
                }

                const creative = entry.item;
                const rx = extraReactions[creative.id] || {
                  laugh: creative.likes,
                  fire: 0,
                  skull: 0,
                };
                const authorName = creative.isAnonymous
                  ? 'Anonymous Student'
                  : creative.author?.name || 'DLink Student';

                return (
                  <article
                    key={`creative-${creative.id}`}
                    className="overflow-hidden rounded-2xl border border-[#E2DFD7] bg-[#FDFCFA] shadow-xs"
                  >
                    {creative.imageUrl ? (
                      <ImageWithFallback
                        src={creative.imageUrl}
                        alt={creative.title}
                        locationLabel={creative.kind}
                        className="w-full max-h-80 object-cover"
                      />
                    ) : (
                      <div className="bg-[#F3F1EC] p-5 border-b border-[#E2DFD7] space-y-2">
                        <span className="inline-flex rounded-full border border-[#E2DFD7] bg-[#FDFCFA] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#374151]">
                          {creative.kind}
                        </span>
                        <p className="font-editorial text-sm sm:text-base italic text-[#111827] leading-relaxed">
                          &ldquo;{creative.content}&rdquo;
                        </p>
                      </div>
                    )}

                    <div className="bg-[#1E222D] p-4 space-y-2">
                      <span className="inline-flex rounded-full bg-purple-500/20 border border-purple-400/30 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-purple-200">
                        CAMPUS CREATIVITY
                      </span>
                      <p className="font-display text-sm sm:text-base font-bold text-white leading-snug">
                        {creative.title}
                      </p>
                      <p className="text-xs font-medium text-white/75">
                        By {authorName}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 px-4 py-3 bg-[#FDFCFA]">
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
                              if (pill.key === 'laugh') {
                                onToggleOpenMicLike(creative.id);
                              }
                            }}
                            className={cn(
                              'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition active:scale-95 cursor-pointer',
                              rx.my === pill.key
                                ? 'border-indigo-300 bg-indigo-50 text-[#111827]'
                                : 'border-[#E2DFD7] bg-[#F3F1EC] text-[#111827] hover:bg-[#EAE7E0]'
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
                        className="rounded-full p-1.5 text-[#6B7280] hover:bg-[#F3F1EC] hover:text-[#111827] cursor-pointer"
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
        </section>
      )}

      {/* Post Meme Modal */}
      <Modal
        open={memeModalOpen}
        onClose={() => setMemeModalOpen(false)}
        title="Post a Campus Meme"
        subtitle="Drop a quote-card or upload a meme image."
      >
        <form onSubmit={handleAddMeme} className="space-y-3.5">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
              Meme Tag
            </label>
            <input
              type="text"
              value={memeTag}
              onChange={(e) => setMemeTag(e.target.value)}
              placeholder="e.g. POV: 8:30 AM Lecture"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs focus:border-[#6366F1] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
              Card Style
            </label>
            <div className="grid grid-cols-4 gap-2">
              {(Object.keys(MEME_THEMES) as MemeTheme[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setMemeTheme(key)}
                  className={cn(
                    'flex flex-col items-center gap-1 rounded-xl border p-2 text-[11px] font-semibold transition',
                    memeTheme === key
                      ? 'border-[#6366F1] bg-indigo-50 text-[#0F172A]'
                      : 'border-slate-200 bg-white text-[#475569]'
                  )}
                >
                  <span
                    className={cn(
                      'h-4 w-full rounded-md',
                      MEME_THEMES[key].previewClass
                    )}
                  />
                  <span>{MEME_THEMES[key].label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
              Caption
            </label>
            <textarea
              rows={3}
              value={memeCaption}
              onChange={(e) => setMemeCaption(e.target.value)}
              placeholder="Write your campus meme caption..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs focus:border-[#6366F1] focus:bg-white focus:outline-none resize-none"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
              Optional Image
            </label>
            <div className="flex items-center gap-2">
              <input
                type="url"
                value={memeImageUrl}
                onChange={(e) => setMemeImageUrl(e.target.value)}
                placeholder="Paste image URL or upload..."
                className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs focus:border-[#6366F1] focus:bg-white focus:outline-none"
              />
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-slate-50 shrink-0">
                <ImagePlus className="h-3.5 w-3.5 text-[#6366F1]" />
                <span>Upload</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) =>
                    handleImageFileUpload(e.target.files?.[0], setMemeImageUrl)
                  }
                />
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <IdentitySelectorPill
              displayName={user.displayName}
              isAnonymous={memeAnon}
              onChange={setMemeAnon}
            />
            <button
              type="submit"
              className="rounded-full bg-gradient-to-r from-orange-500 to-rose-500 px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95"
            >
              Publish Meme
            </button>
          </div>
        </form>
      </Modal>

      {/* Share Campus Shot Modal */}
      <Modal
        open={shotModalOpen}
        onClose={() => setShotModalOpen(false)}
        title="Share a Campus Shot"
        subtitle="Post a sunset, monsoon view, or campus corner."
      >
        <form onSubmit={handleAddShot} className="space-y-3.5">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
              Location Tag
            </label>
            <input
              type="text"
              value={shotLocation}
              onChange={(e) => setShotLocation(e.target.value)}
              placeholder="e.g. Library Terrace, Main Gate"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs focus:border-[#6366F1] focus:bg-white focus:outline-none"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
              Photo
            </label>
            <div className="flex items-center gap-2">
              <input
                type="url"
                value={shotImageUrl}
                onChange={(e) => setShotImageUrl(e.target.value)}
                placeholder="Paste image URL or upload..."
                className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs focus:border-[#6366F1] focus:bg-white focus:outline-none"
              />
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-slate-50 shrink-0">
                <Camera className="h-3.5 w-3.5 text-[#6366F1]" />
                <span>Upload</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) =>
                    handleImageFileUpload(e.target.files?.[0], setShotImageUrl)
                  }
                />
              </label>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
              Caption
            </label>
            <textarea
              rows={2}
              value={shotCaption}
              onChange={(e) => setShotCaption(e.target.value)}
              placeholder="What makes this moment worth sharing?"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs focus:border-[#6366F1] focus:bg-white focus:outline-none resize-none"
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
              className="rounded-full bg-gradient-to-r from-orange-500 to-rose-500 px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95"
            >
              Post Shot
            </button>
          </div>
        </form>
      </Modal>

      {/* Creative Drops Modal */}
      <Modal
        open={micModalOpen}
        onClose={() => setMicModalOpen(false)}
        title="Share in Creative Drops"
        subtitle="Poetry, short stories, sketches & creative writing."
      >
        <form onSubmit={handleMicSubmit} className="space-y-3">
          <select
            value={micKind}
            onChange={(e) => setMicKind(e.target.value as OpenMicEntry['kind'])}
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
          >
            {['Poetry', 'Story', 'Artwork', 'Creative Writing'].map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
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
              className="rounded-full bg-gradient-to-r from-orange-500 to-rose-500 px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95"
            >
              Publish
            </button>
          </div>
        </form>
      </Modal>

      {/* Suggest a Question Modal */}
      <Modal
        open={suggestQotdOpen}
        onClose={() => setSuggestQotdOpen(false)}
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
              className="rounded-full bg-gradient-to-r from-[#6366F1] to-[#7C3AED] px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95"
            >
              Send for Approval
            </button>
          </div>
        </form>
      </Modal>

      {/* Suggest a Battle Modal */}
      <Modal
        open={suggestBattleOpen}
        onClose={() => setSuggestBattleOpen(false)}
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
              className="rounded-full bg-gradient-to-r from-[#6366F1] to-[#7C3AED] px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95"
            >
              Submit Battle Idea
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
