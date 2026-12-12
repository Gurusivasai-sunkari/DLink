import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Camera,
  ChevronDown,
  ChevronUp,
  CornerDownRight,
  Feather,
  Flag,
  Heart,
  ImagePlus,
  Laugh,
  MapPin,
  MoreHorizontal,
  Plus,
  Send,
  Share2,
  SmilePlus,
  Swords,
  Trophy,
  VenetianMask,
  Zap,
} from 'lucide-react';
import type { OpenMicEntry, PublicAuthor, ReactionType, UserProfile } from '../../types';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import {
  AuthorIdentity,
  IdentitySelectorPill,
} from '../anonymous-system/IdentityBadge';
import { Modal } from '../../components/Modal';
import { ShareSheetModal } from '../../components/ShareSheetModal';
import BouncingDotTabs from '../../components/ui/BouncingDotTabs';
import { cn } from '../../utils/cn';
import { apiClient, isBackendConfigured } from '../../services/api';
import { authStorage } from '../auth/mockAuth';
import { CAMPUS_REACTIONS, getReactionDef } from '../../utils/reactions';
import { sharePost, type SharePayload } from '../../utils/share';

type FunZoneTab = 'memes' | 'shots' | 'creative';
type CreativeFilter = 'all' | 'poetry' | 'stories' | 'art';
type MemeTheme = 'obsidian' | 'cobalt' | 'slate' | 'amber';
type QotdQuickReaction = 'like' | 'fire' | 'laugh';

const SUB_TABS: { id: FunZoneTab; label: string }[] = [
  { id: 'memes', label: 'Campus Memes' },
  { id: 'shots', label: 'Campus Shots' },
  { id: 'creative', label: 'Creative Corner' },
];

interface FunZonePageProps {
  user: UserProfile;
  isDemoMode?: boolean;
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
    label: 'Obsidian',
    cardClass: 'bg-[#0B0F19] border border-[#334155]',
    tagClass: 'bg-[#1E293B] text-[#06B6D4] border-[#334155]',
    textClass: 'text-[#F8FAFC]',
    metaClass: 'text-[#94A3B8]',
    previewClass: 'bg-[#0B0F19] border border-[#334155]',
  },
  cobalt: {
    label: 'Cobalt',
    cardClass: 'bg-[#172554] border border-[#1D4ED8]',
    tagClass: 'bg-[#2563EB]/25 text-[#93C5FD] border-[#3B82F6]/40',
    textClass: 'text-white',
    metaClass: 'text-blue-200/75',
    previewClass: 'bg-[#172554]',
  },
  slate: {
    label: 'Slate',
    cardClass: 'bg-[#1E293B] border border-[#475569]',
    tagClass: 'bg-[#0F172A] text-[#E2E8F0] border-[#334155]',
    textClass: 'text-[#F8FAFC]',
    metaClass: 'text-[#94A3B8]',
    previewClass: 'bg-[#1E293B]',
  },
  amber: {
    label: 'Ember',
    cardClass: 'bg-[#1C1917] border border-[#F97316]/40',
    tagClass: 'bg-[#F97316]/15 text-[#FB923C] border-[#F97316]/30',
    textClass: 'text-[#F8FAFC]',
    metaClass: 'text-stone-400',
    previewClass: 'bg-[#1C1917] border border-[#F97316]/40',
  },
};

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
    fallbackGradient: 'from-[#0F172A] to-[#1E293B]',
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
    fallbackGradient: 'from-[#0B0F19] to-[#1E293B]',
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
    fallbackGradient: 'from-[#111827] to-[#0B0F19]',
  },
];

const INITIAL_QOTD_ANSWERS: QotdAnswerItem[] = [
  {
    id: 'q-1',
    authorLabel: 'Anonymous Student',
    isAnonymous: true,
    text: 'Secret shaded walkway from Vedavati Hostel straight to Academic Block C.',
    timestamp: '2h ago',
    reactions: { like: 41, fire: 12, laugh: 3 },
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
          avatarColor: 'bg-[#2563EB] text-white',
          initials: 'AM',
          department: 'CSE',
          year: '4th Year',
          verified: true,
        },
        text: 'That breeze at 4 PM saves lives during summer semester.',
        timestamp: '1h ago',
        reactions: { like: 9, fire: 4, laugh: 2 },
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
      avatarColor: 'bg-[#0D9488] text-white',
      initials: 'DK',
      department: 'CSE',
      year: '3rd Year',
      verified: true,
    },
    text: '24/7 rooftop hammock garden with fast Wi-Fi and fairy lights.',
    timestamp: '4h ago',
    reactions: { like: 29, fire: 18, laugh: 1 },
    myReaction: '',
    replies: [],
  },
  {
    id: 'q-3',
    authorLabel: 'Rohan Verma',
    isAnonymous: false,
    text: 'Midnight iced coffee runs outside the main canteen right after submission.',
    timestamp: '5h ago',
    reactions: { like: 19, fire: 8, laugh: 4 },
    myReaction: '',
    replies: [],
  },
  {
    id: 'q-4',
    authorLabel: 'Anonymous Student',
    isAnonymous: true,
    text: 'Quiet corner on Library Floor 3 overlooking the quad.',
    timestamp: '7h ago',
    reactions: { like: 14, fire: 5, laugh: 0 },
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
  'from-[#0F172A] to-[#1E293B]',
  'from-[#0B0F19] to-[#1E293B]',
  'from-[#111827] to-[#0B0F19]',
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
  gradientClass = 'from-[#0F172A] to-[#1E293B]',
  className = 'h-56 w-full object-cover',
}) => {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={cn(
          'flex flex-col items-center justify-center bg-gradient-to-br text-[#F8FAFC] p-6 text-center',
          gradientClass,
          className
        )}
      >
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/10 mb-2">
          <Camera className="h-5 w-5 text-[#06B6D4]" />
        </div>
        <p className="font-display text-sm font-semibold tracking-tight">
          {locationLabel || alt}
        </p>
        <p className="text-[11px] text-[#94A3B8] mt-0.5">Campus Shot</p>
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
  openMic,
  onAddOpenMic,
  onToggleOpenMicLike,
  onNotify,
  onAuthorClick,
  onReportQotdContent,
}) => {
  const [activeTab, setActiveTab] = useState<FunZoneTab>('memes');
  const [openMemeTrayId, setOpenMemeTrayId] = useState<string | null>(null);
  const [sharePayload, setSharePayload] = useState<SharePayload | null>(null);

  // 1. Question of the Day (Progressive Curiosity Loop)
  const [qotdPrompt, setQotdPrompt] = useState(
    'What campus spot or ritual makes your week better?'
  );
  const [qotdSuggestedBy, setQotdSuggestedBy] = useState<string>('Diya Krishnan');
  const [qotdAnswers, setQotdAnswers] = useLocalStorage<QotdAnswerItem[]>(
    'dlink_v1_qotd_home',
    isDemoMode ? INITIAL_QOTD_ANSWERS : []
  );
  const [qotdInput, setQotdInput] = useState('');
  const [qotdAnon, setQotdAnon] = useState(user.defaultAnonymous);
  const [qotdExpanded, setQotdExpanded] = useState(false);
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

  // 2. Strictly 1 Active Campus Battle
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
    isDemoMode
      ? [
          {
            id: 'meme-1',
            tag: 'POV: 11:57 PM Portal Submission',
            caption:
              '“The file uploaded in 0.4 seconds, now I’m staring at the ‘Submitted’ badge like I just defused a bomb.”',
            theme: 'obsidian',
            authorLabel: 'Anonymous Student',
            reactions: { laugh: 134, fire: 62, skull: 48 },
            myReaction: '',
          },
          {
            id: 'meme-2',
            tag: '8:30 AM Lecture Energy',
            caption:
              'Me walking into Block C with an iced coffee pretending I didn’t just wake up 11 minutes ago.',
            theme: 'cobalt',
            authorLabel: 'Rohan Verma',
            reactions: { laugh: 92, fire: 41, skull: 76 },
            myReaction: '',
          },
        ]
      : []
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

  // 5. Creative Corner
  const [creativeFilter, setCreativeFilter] = useState<CreativeFilter>('all');
  const [micModalOpen, setMicModalOpen] = useState(false);
  const [micKind, setMicKind] = useState<OpenMicEntry['kind']>('Poetry');
  const [micTitle, setMicTitle] = useState('');
  const [micContent, setMicContent] = useState('');
  const [micAnon, setMicAnon] = useState(user.defaultAnonymous);
  const [funZoneError, setFunZoneError] = useState<string | null>(null);

  const hasBackend = isBackendConfigured() && Boolean(authStorage.getToken());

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

  // Strictly 1 active featured Campus Battle
  const activeBattle = battles[0] ?? null;

  const topMemeId = useMemo(() => {
    if (memes.length === 0) return null;
    let bestId: string | null = null;
    let bestScore = 0;
    for (const m of memes) {
      const score = Object.values(m.reactions || {}).reduce(
        (a, b) => a + (b || 0),
        0
      );
      if (score > bestScore) {
        bestScore = score;
        bestId = m.id;
      }
    }
    return bestId;
  }, [memes]);

  const allShots = useMemo<CampusShotItem[]>(() => {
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

  const topShotId = useMemo(() => {
    if (allShots.length === 0) return null;
    let bestId: string | null = null;
    let bestLikes = 0;
    for (const s of allShots) {
      if (s.likes > bestLikes) {
        bestLikes = s.likes;
        bestId = s.id;
      }
    }
    return bestId;
  }, [allShots]);

  const filteredCreativeEntries = useMemo(() => {
    const base = openMic.filter((e) => e.kind !== 'Photography');
    if (creativeFilter === 'all') return base;
    if (creativeFilter === 'poetry') return base.filter((e) => e.kind === 'Poetry');
    if (creativeFilter === 'stories')
      return base.filter((e) => e.kind === 'Story' || e.kind === 'Creative Writing');
    return base.filter((e) => e.kind === 'Artwork');
  }, [openMic, creativeFilter]);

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
        setActiveTab('memes');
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
    setActiveTab('memes');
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
        if (b.id !== battleId || b.voted === side) return b;
        const leftDelta = side === 'left' ? 1 : b.voted === 'left' ? -1 : 0;
        const rightDelta = side === 'right' ? 1 : b.voted === 'right' ? -1 : 0;
        return {
          ...b,
          voted: side,
          left: { ...b.left, votes: b.left.votes + leftDelta },
          right: { ...b.right, votes: b.right.votes + rightDelta },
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
    setActiveTab('shots');
  };

  const handleToggleShotLike = (shot: CampusShotItem) => {
    if (shot.fromOpenMic) {
      onToggleOpenMicLike(shot.id);
      return;
    }
    setCampusShots((prev) =>
      prev.map((s) => {
        if (s.id !== shot.id) return s;
        const nextLiked = !s.likedByMe;
        return {
          ...s,
          likedByMe: nextLiked,
          likes: nextLiked ? s.likes + 1 : Math.max(0, s.likes - 1),
        };
      })
    );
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
    setActiveTab('creative');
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

  const activeTabIndex = Math.max(
    0,
    SUB_TABS.findIndex((t) => t.id === activeTab)
  );

  const visibleQotdAnswers = qotdAnswers.slice(0, qotdVisibleCount);
  const hasMoreQotd = qotdAnswers.length > qotdVisibleCount;

  return (
    <div className="space-y-4 pb-8 overflow-x-hidden text-[#F8FAFC]">
      {funZoneError && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-950/40 px-4 py-2.5 text-xs font-medium text-amber-200">
          {funZoneError}
        </div>
      )}

      {/* 1. Section 1 (Top): Question of the Day (Curiosity Loop + Progressive Responses) */}
      <section className="rounded-2xl border border-[#334155] bg-[#111827] p-4 sm:p-5 space-y-3.5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-md border border-[#334155] bg-[#1E293B] px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-[#06B6D4]">
            <Zap className="h-3 w-3 text-[#F97316]" />
            <span>QUESTION OF THE DAY • {qotdAnswers.length} responses</span>
          </div>

          <button
            type="button"
            onClick={() => setSuggestQotdOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#334155] bg-[#1E293B]/70 px-2.5 py-1.5 text-xs font-medium text-[#E2E8F0] hover:border-[#2563EB] hover:text-white transition cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5 text-[#06B6D4]" />
            <span>Suggest a Question</span>
          </button>
        </div>

        <div className="space-y-1">
          <h2 className="font-display text-base sm:text-lg font-bold text-white leading-snug">
            {qotdPrompt}
          </h2>
          <p className="text-[11px] text-[#94A3B8]">
            Suggested by{' '}
            <span className="font-semibold text-[#E2E8F0]">
              {qotdSuggestedBy || 'Anonymous Student'}
            </span>
          </p>
        </div>

        <form onSubmit={handleQotdSubmit} className="space-y-2 border-t border-[#1E293B] pt-3">
          <div className="flex gap-2">
            <input
              type="text"
              value={qotdInput}
              onChange={(e) => setQotdInput(e.target.value)}
              placeholder="Drop your take..."
              className="flex-1 rounded-xl border border-[#334155] bg-[#0B0F19] px-3.5 py-2 text-xs text-white placeholder:text-[#64748B] focus:border-[#2563EB] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!qotdInput.trim()}
              className="inline-flex items-center justify-center rounded-xl bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-40 transition"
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

        {/* Progressive Responses Toggle */}
        {qotdAnswers.length > 0 && (
          <div className="pt-1">
            {!qotdExpanded ? (
              <button
                type="button"
                onClick={() => {
                  setQotdExpanded(true);
                  setQotdVisibleCount(3);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#1E293B] px-3 py-1.5 text-xs font-semibold text-[#E2E8F0] hover:border-[#06B6D4] hover:text-white transition cursor-pointer"
              >
                <span>View responses ({qotdAnswers.length})</span>
                <ChevronDown className="h-3.5 w-3.5 text-[#06B6D4]" />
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
                      className="rounded-xl border border-[#334155] bg-[#0B0F19]/80 p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[11px]">
                          {ans.isAnonymous ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-[#E2E8F0]">
                              <VenetianMask className="h-3.5 w-3.5 text-[#06B6D4]" />
                              Anonymous Student
                            </span>
                          ) : ans.author && onAuthorClick ? (
                            <button
                              type="button"
                              onClick={() => onAuthorClick(ans.author!)}
                              className="font-semibold text-white hover:text-[#06B6D4] hover:underline"
                            >
                              {ans.authorLabel}
                            </button>
                          ) : (
                            <span className="font-semibold text-white">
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
                            className="rounded-lg p-1 text-[#94A3B8] hover:bg-[#1E293B] hover:text-white"
                            aria-label="Answer options"
                          >
                            <MoreHorizontal className="h-3.5 w-3.5" />
                          </button>
                          {qotdMenuId === menuKey && (
                            <div className="absolute right-0 top-full mt-1 w-32 rounded-xl border border-[#334155] bg-[#1E293B] p-1 shadow-xl z-20">
                              <button
                                type="button"
                                onClick={() =>
                                  handleReportQotd(ans.id, ans.text, ans.isAnonymous)
                                }
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-400 hover:bg-rose-950/60"
                              >
                                <Flag className="h-3.5 w-3.5" />
                                Report
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      <p className="text-xs sm:text-sm text-[#E2E8F0] leading-relaxed">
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
                                  'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition active:scale-95',
                                  active
                                    ? 'border-[#2563EB] bg-[#2563EB]/20 text-[#93C5FD]'
                                    : 'border-[#334155] bg-[#1E293B] text-[#94A3B8] hover:text-white'
                                )}
                              >
                                <span>{rx.emoji}</span>
                                <span>{count}</span>
                              </button>
                            );
                          })}
                        </div>

                        <div className="flex items-center gap-3 text-[11px] font-semibold text-[#94A3B8]">
                          <button
                            type="button"
                            onClick={() =>
                              setQotdReplyingToId((prev) =>
                                prev === ans.id ? null : ans.id
                              )
                            }
                            className="inline-flex items-center gap-1 hover:text-white"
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
                              className="text-[#06B6D4] hover:underline"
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
                          className="space-y-2 border-t border-[#1E293B] pt-2 animate-fade-up"
                        >
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={qotdReplyInput}
                              onChange={(e) => setQotdReplyInput(e.target.value)}
                              placeholder={`Replying to ${ans.authorLabel}...`}
                              className="flex-1 rounded-lg border border-[#334155] bg-[#111827] px-3 py-1.5 text-xs text-white focus:border-[#2563EB] focus:outline-none"
                              autoFocus
                            />
                            <button
                              type="submit"
                              disabled={!qotdReplyInput.trim()}
                              className="rounded-lg bg-[#2563EB] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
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
                        <div className="mt-2 space-y-2 border-l-2 border-[#334155] pl-3">
                          {replies.map((rep) => {
                            const repMenuKey = `qotd-rep-${rep.id}`;
                            return (
                              <div
                                key={rep.id}
                                className="rounded-xl border border-[#334155] bg-[#111827] p-2.5 space-y-1.5"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-center gap-1.5 text-[11px]">
                                    {rep.isAnonymous ? (
                                      <span className="inline-flex items-center gap-1 font-semibold text-[#E2E8F0]">
                                        <VenetianMask className="h-3 w-3 text-[#06B6D4]" />
                                        Anonymous Student
                                      </span>
                                    ) : rep.author && onAuthorClick ? (
                                      <button
                                        type="button"
                                        onClick={() => onAuthorClick(rep.author!)}
                                        className="font-semibold text-white hover:underline"
                                      >
                                        {rep.authorLabel}
                                      </button>
                                    ) : (
                                      <span className="font-semibold text-white">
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
                                      className="rounded-lg p-1 text-[#94A3B8] hover:bg-[#1E293B] hover:text-white"
                                      aria-label="Reply options"
                                    >
                                      <MoreHorizontal className="h-3.5 w-3.5" />
                                    </button>
                                    {qotdMenuId === repMenuKey && (
                                      <div className="absolute right-0 top-full mt-1 w-32 rounded-xl border border-[#334155] bg-[#1E293B] p-1 shadow-xl z-20">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleReportQotd(
                                              rep.id,
                                              rep.text,
                                              rep.isAnonymous
                                            )
                                          }
                                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-400 hover:bg-rose-950/60"
                                        >
                                          <Flag className="h-3.5 w-3.5" />
                                          Report
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                </div>

                                <p className="text-xs text-[#E2E8F0]">{rep.text}</p>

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
                                          'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium transition active:scale-95',
                                          active
                                            ? 'border-[#2563EB] bg-[#2563EB]/20 text-[#93C5FD]'
                                            : 'border-[#334155] bg-[#1E293B] text-[#94A3B8]'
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
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#06B6D4] hover:underline cursor-pointer"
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
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#94A3B8] hover:text-white cursor-pointer"
                  >
                    <span>Collapse</span>
                    <ChevronUp className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 2. Section 2: Strictly 1 Featured Campus Battle ("This or That" Face-Off) */}
      <section className="rounded-2xl border border-[#334155] bg-[#111827] p-4 sm:p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-[#334155] bg-[#1E293B] text-[#F97316]">
              <Swords className="h-3.5 w-3.5" />
            </span>
            <h2 className="font-display text-sm sm:text-base font-bold text-white tracking-tight">
              Campus Battle
            </h2>
            <span className="text-[11px] font-medium text-[#94A3B8]">
              This or That
            </span>
          </div>

          <button
            type="button"
            onClick={() => setSuggestBattleOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#334155] bg-[#1E293B]/70 px-2.5 py-1.5 text-xs font-medium text-[#E2E8F0] hover:border-[#2563EB] hover:text-white transition cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5 text-[#F97316]" />
            <span>Suggest a Battle</span>
          </button>
        </div>

        {!activeBattle ? (
          <div className="rounded-xl border border-[#334155] bg-[#0B0F19] p-4 text-center text-xs text-[#94A3B8]">
            No active campus battle right now.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <p className="text-xs sm:text-sm font-bold text-white">
                  {activeBattle.title}
                </p>
                <span className="rounded-md border border-[#334155] bg-[#1E293B] px-2 py-0.5 text-[10px] font-medium text-[#94A3B8]">
                  Suggested by {activeBattle.suggestedBy || 'Anonymous Student'}
                </span>
              </div>
              <span className="shrink-0 text-[11px] font-semibold text-[#94A3B8]">
                {activeBattle.left.votes + activeBattle.right.votes} votes
              </span>
            </div>

            {/* 2-Column Side-by-Side Card Layout */}
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => handleVoteBattle(activeBattle.id, 'left')}
                className={cn(
                  'flex flex-col justify-between rounded-xl border p-3.5 sm:p-4 text-left transition-all cursor-pointer active:scale-[0.99]',
                  activeBattle.voted === 'left'
                    ? 'border-[#D97706] bg-[#FDF8EE] text-[#20211F] ring-2 ring-[#F59E0B]/40'
                    : 'border-[#EDE2CC] bg-[#FDF8EE] text-[#20211F] hover:border-[#D97706]'
                )}
              >
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#92400E]">
                  OPTION A
                </span>
                <p className="mt-2 font-display text-xs sm:text-sm font-bold text-[#20211F] leading-snug">
                  {activeBattle.left.label}
                </p>
                <p className="mt-3 text-[11px] font-medium text-[#78716C]">
                  {activeBattle.left.votes} {activeBattle.left.votes === 1 ? 'vote' : 'votes'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => handleVoteBattle(activeBattle.id, 'right')}
                className={cn(
                  'flex flex-col justify-between rounded-xl border p-3.5 sm:p-4 text-left transition-all cursor-pointer active:scale-[0.99]',
                  activeBattle.voted === 'right'
                    ? 'border-[#2563EB] bg-[#EFF6FF] text-[#0F172A] ring-2 ring-[#3B82F6]/40'
                    : 'border-[#DBEAFE] bg-[#EFF6FF] text-[#0F172A] hover:border-[#2563EB]'
                )}
              >
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#1D4ED8]">
                  OPTION B
                </span>
                <p className="mt-2 font-display text-xs sm:text-sm font-bold text-[#0F172A] leading-snug">
                  {activeBattle.right.label}
                </p>
                <p className="mt-3 text-[11px] font-medium text-[#64748B]">
                  {activeBattle.right.votes} {activeBattle.right.votes === 1 ? 'vote' : 'votes'}
                </p>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 3. Sub-Navigation Matching Communities Tab Style (BouncingDotTabs) */}
      <div className="border-b border-[#1E293B] px-1 pt-1">
        <div className="min-w-0 overflow-x-auto no-scrollbar">
          <div className="min-w-[320px]">
            <BouncingDotTabs
              labels={SUB_TABS.map((t) => t.label)}
              activeIndex={activeTabIndex}
              onChange={(idx) => {
                const chosen = SUB_TABS[idx];
                if (chosen) setActiveTab(chosen.id);
              }}
              background="transparent"
              activeColor="#F8FAFC"
              inactiveColor="#94A3B8"
              dotColor="#06B6D4"
              size={8}
              arc={32}
              font={{
                fontFamily: '"Inter", system-ui, sans-serif',
                fontWeight: 600,
                fontSize: 13.5,
                letterSpacing: '-0.01em',
                lineHeight: '1.2em',
              }}
            />
          </div>
        </div>
      </div>

      {/* 4. Sub-Tab Content Panels */}
      {activeTab === 'memes' && (
        <section className="space-y-3.5 animate-fade-up">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div>
              <h2 className="font-display text-sm sm:text-base font-bold text-white flex items-center gap-1.5">
                <Laugh className="h-4 w-4 text-[#06B6D4]" />
                Campus Memes
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Relatable campus moments &amp; hostel humor.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMemeModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] transition active:scale-95"
            >
              <Plus className="h-3.5 w-3.5" />
              Post Meme
            </button>
          </div>

          {memes.length === 0 ? (
            <div className="rounded-2xl border border-[#334155] bg-[#111827] p-8 text-center space-y-1.5">
              <p className="font-display text-sm font-bold text-white">
                No memes yet today
              </p>
              <p className="text-xs text-[#94A3B8]">
                Be the first to drop a relatable campus meme.
              </p>
            </div>
          ) : (
            <div className="space-y-3.5">
              {memes.map((meme) => {
                const theme =
                  MEME_THEMES[meme.theme || 'obsidian'] ?? MEME_THEMES.obsidian;
                const isTopVibe = topMemeId === meme.id;
                return (
                  <article
                    key={meme.id}
                    className="rounded-2xl border border-[#334155] bg-[#111827] p-3.5 sm:p-4 shadow-sm space-y-3"
                  >
                    {isTopVibe && (
                      <div className="inline-flex items-center gap-1 rounded-md border border-[#F97316]/40 bg-[#F97316]/15 px-2 py-0.5 text-[11px] font-semibold text-[#FB923C]">
                        <Trophy className="h-3 w-3" />
                        Top Campus Vibe
                      </div>
                    )}

                    <div className={cn('overflow-hidden rounded-xl', theme.cardClass)}>
                      {meme.imageUrl && (
                        <ImageWithFallback
                          src={meme.imageUrl}
                          alt={meme.tag}
                          locationLabel={meme.tag}
                          className="h-56 w-full object-cover"
                        />
                      )}
                      <div className="p-4 sm:p-5">
                        <span
                          className={cn(
                            'inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider',
                            theme.tagClass
                          )}
                        >
                          {meme.tag}
                        </span>
                        <p
                          className={cn(
                            'mt-2.5 font-display text-sm sm:text-base font-bold leading-snug',
                            theme.textClass
                          )}
                        >
                          {meme.caption}
                        </p>
                        <p className={cn('mt-3 text-[11px] font-medium', theme.metaClass)}>
                          By {meme.authorLabel}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 relative">
                        {Object.entries(meme.reactions || {})
                          .filter(([, count]) => (count ?? 0) > 0)
                          .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
                          .slice(0, 4)
                          .map(([key, count]) => {
                            const def = getReactionDef(key);
                            if (!def) return null;
                            const isSelected = meme.myReaction === key;
                            const isPopping = poppingReaction === `${meme.id}-${key}`;
                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() => handleReactMeme(meme.id, def.type)}
                                className={cn(
                                  'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-all duration-200 active:scale-95',
                                  isSelected
                                    ? 'border-[#2563EB] bg-[#2563EB]/20 text-[#93C5FD]'
                                    : 'border-[#334155] bg-[#1E293B] text-[#CBD5E1] hover:text-white',
                                  isPopping && 'scale-105'
                                )}
                                title={def.label}
                              >
                                <span>{def.emoji}</span>
                                <span>{count}</span>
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
                            className={cn(
                              'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition active:scale-95',
                              openMemeTrayId === meme.id
                                ? 'border-[#2563EB] bg-[#2563EB] text-white'
                                : 'border-[#334155] bg-[#0B0F19] text-[#94A3B8] hover:text-white'
                            )}
                            aria-label="Open reaction picker"
                          >
                            <SmilePlus className="h-3.5 w-3.5" />
                          </button>

                          {openMemeTrayId === meme.id && (
                            <div className="absolute bottom-full left-0 mb-2 grid grid-cols-5 gap-1 rounded-2xl border border-[#334155] bg-[#1E293B] p-1.5 shadow-2xl z-20 w-52 animate-fade-up">
                              {CAMPUS_REACTIONS.map((r) => (
                                <button
                                  key={r.type}
                                  type="button"
                                  title={r.label}
                                  onClick={() => handleReactMeme(meme.id, r.type)}
                                  className={cn(
                                    'flex h-8 w-8 items-center justify-center rounded-xl text-base transition hover:scale-115 hover:bg-[#334155]',
                                    meme.myReaction === r.type &&
                                      'bg-[#2563EB]/30 ring-1 ring-[#2563EB]'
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
                        className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium text-[#94A3B8] hover:bg-[#1E293B] hover:text-white transition active:scale-95 shrink-0"
                        aria-label="Share meme"
                      >
                        <Share2 className="h-4 w-4" />
                        <span className="hidden sm:inline">Share</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {activeTab === 'shots' && (
        <section className="space-y-3.5 animate-fade-up">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div>
              <h2 className="font-display text-sm sm:text-base font-bold text-white flex items-center gap-1.5">
                <Camera className="h-4 w-4 text-[#06B6D4]" />
                Campus Shots
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Sunsets, monsoon skies, hostel life &amp; campus corners.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShotModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] transition active:scale-95"
            >
              <Plus className="h-3.5 w-3.5" />
              Share Shot
            </button>
          </div>

          {allShots.length === 0 ? (
            <div className="rounded-2xl border border-[#334155] bg-[#111827] p-8 text-center space-y-1.5">
              <p className="font-display text-sm font-bold text-white">
                No campus shots yet
              </p>
              <p className="text-xs text-[#94A3B8]">
                Share a sunset, monsoon click, or cozy hostel corner.
              </p>
            </div>
          ) : (
            <div className="space-y-3.5">
              {allShots.map((shot) => {
                const isTopVibe = topShotId === shot.id;
                return (
                  <article
                    key={shot.id}
                    className="overflow-hidden rounded-2xl border border-[#334155] bg-[#111827] shadow-sm"
                  >
                    <div className="relative">
                      <ImageWithFallback
                        src={shot.imageUrl}
                        alt={shot.location}
                        locationLabel={shot.location}
                        gradientClass={shot.fallbackGradient}
                        className="h-56 sm:h-64 w-full object-cover"
                      />
                      <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-[#0B0F19]/80 backdrop-blur-xs px-2.5 py-1 text-[11px] font-semibold text-white">
                          <MapPin className="h-3 w-3 text-[#06B6D4]" />
                          {shot.location}
                        </span>
                        {isTopVibe && (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-[#F97316]/40 bg-[#0B0F19]/85 px-2.5 py-1 text-[11px] font-semibold text-[#FB923C]">
                            <Trophy className="h-3 w-3" />
                            Top Vibe
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="p-4 space-y-3">
                      <p className="text-xs sm:text-sm font-medium text-[#E2E8F0] leading-relaxed">
                        {shot.caption}
                      </p>
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#1E293B]">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#94A3B8]">
                          {shot.isAnonymous && (
                            <VenetianMask className="h-3.5 w-3.5 text-[#06B6D4]" />
                          )}
                          <span className="font-semibold text-white">
                            {shot.authorLabel}
                          </span>
                          <span>•</span>
                          <span>{shot.timestamp}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleToggleShotLike(shot)}
                            className={cn(
                              'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition active:scale-95',
                              shot.likedByMe
                                ? 'border-rose-500/40 bg-rose-950/50 text-rose-400'
                                : 'border-[#334155] bg-[#1E293B] text-[#CBD5E1] hover:text-white'
                            )}
                          >
                            <Heart
                              className={cn('h-3.5 w-3.5', shot.likedByMe && 'fill-rose-400')}
                            />
                            <span>{shot.likes}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleTriggerShare({
                                title: `${shot.location} — Campus Shot`,
                                text: shot.caption,
                                url: `${window.location.origin}/fun-zone?shot=${encodeURIComponent(shot.id)}`,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[#334155] bg-[#0B0F19] px-2.5 py-1 text-xs font-semibold text-[#94A3B8] hover:text-white transition active:scale-95"
                            aria-label="Share campus shot"
                          >
                            <Share2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {activeTab === 'creative' && (
        <section className="space-y-3.5 animate-fade-up">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div>
              <h2 className="font-display text-sm sm:text-base font-bold text-white flex items-center gap-1.5">
                <Feather className="h-4 w-4 text-[#06B6D4]" />
                Creative Corner
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Student poetry, short stories, sketches &amp; art.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMicModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] transition active:scale-95"
            >
              <Plus className="h-3.5 w-3.5" />
              Share
            </button>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {[
              { id: 'all' as const, label: 'All' },
              { id: 'poetry' as const, label: 'Poetry' },
              { id: 'stories' as const, label: 'Stories' },
              { id: 'art' as const, label: 'Art & Sketches' },
            ].map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setCreativeFilter(chip.id)}
                className={cn(
                  'shrink-0 rounded-lg border px-3 py-1 text-xs font-semibold transition',
                  creativeFilter === chip.id
                    ? 'border-[#2563EB] bg-[#2563EB] text-white'
                    : 'border-[#334155] bg-[#111827] text-[#94A3B8] hover:text-white'
                )}
              >
                {chip.label}
              </button>
            ))}
          </div>

          {filteredCreativeEntries.length === 0 ? (
            <div className="rounded-2xl border border-[#334155] bg-[#111827] p-8 text-center space-y-1.5">
              <p className="font-display text-sm font-bold text-white">
                Nothing in this filter yet
              </p>
              <p className="text-xs text-[#94A3B8]">
                Share a poem, short story, or sketch with campus.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredCreativeEntries.map((entry) => (
                <article
                  key={entry.id}
                  className="rounded-2xl border border-[#334155] bg-[#111827] p-4 sm:p-5 space-y-3 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <AuthorIdentity
                      isAnonymous={entry.isAnonymous}
                      author={entry.isAnonymous ? undefined : entry.author}
                      timestamp={entry.timestamp}
                      compact
                    />
                    <span className="rounded-md border border-[#334155] bg-[#1E293B] px-2 py-0.5 text-[10px] font-semibold text-[#06B6D4] shrink-0">
                      {entry.kind}
                    </span>
                  </div>
                  <h3 className="font-display text-sm sm:text-base font-bold text-white">
                    {entry.title}
                  </h3>
                  <p className="whitespace-pre-line text-xs sm:text-sm text-[#CBD5E1] italic leading-relaxed">
                    {entry.content}
                  </p>
                  {entry.imageUrl && (
                    <ImageWithFallback
                      src={entry.imageUrl}
                      alt={entry.title}
                      locationLabel={entry.title}
                      className="h-48 w-full rounded-xl object-cover border border-[#334155]"
                    />
                  )}
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onToggleOpenMicLike(entry.id)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition active:scale-95',
                        entry.likedByMe
                          ? 'border-rose-500/40 bg-rose-950/50 text-rose-400'
                          : 'border-[#334155] bg-[#1E293B] text-[#CBD5E1] hover:text-white'
                      )}
                    >
                      <Heart
                        className={cn('h-3.5 w-3.5', entry.likedByMe && 'fill-rose-400')}
                      />
                      <span>{entry.likes}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleTriggerShare({
                          title: `${entry.title} — Creative Corner`,
                          text: entry.content.slice(0, 140),
                          url: `${window.location.origin}/fun-zone?creative=${encodeURIComponent(entry.id)}`,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-[#334155] bg-[#0B0F19] px-2.5 py-1 text-xs font-semibold text-[#94A3B8] hover:text-white transition active:scale-95"
                      aria-label="Share creative piece"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Post Meme Modal */}
      <Modal
        open={memeModalOpen}
        onClose={() => setMemeModalOpen(false)}
        title="Post a Campus Meme"
        subtitle="Drop a quote-card or upload a meme image."
      >
        <form onSubmit={handleAddMeme} className="space-y-3.5 text-[#0F172A]">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
              Meme Tag
            </label>
            <input
              type="text"
              value={memeTag}
              onChange={(e) => setMemeTag(e.target.value)}
              placeholder="e.g. POV: 8:30 AM Lecture"
              className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs focus:border-[#2563EB] focus:bg-white focus:outline-none"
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
                      ? 'border-[#2563EB] bg-[#EFF6FF] text-[#0F172A]'
                      : 'border-[#E2E8F0] bg-white text-[#475569]'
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
              className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs focus:border-[#2563EB] focus:bg-white focus:outline-none resize-none"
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
                className="flex-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs focus:border-[#2563EB] focus:bg-white focus:outline-none"
              />
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] shrink-0">
                <ImagePlus className="h-3.5 w-3.5 text-[#2563EB]" />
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
              className="rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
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
        <form onSubmit={handleAddShot} className="space-y-3.5 text-[#0F172A]">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
              Location Tag
            </label>
            <input
              type="text"
              value={shotLocation}
              onChange={(e) => setShotLocation(e.target.value)}
              placeholder="e.g. Library Terrace, Main Gate"
              className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs focus:border-[#2563EB] focus:bg-white focus:outline-none"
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
                className="flex-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs focus:border-[#2563EB] focus:bg-white focus:outline-none"
              />
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] shrink-0">
                <Camera className="h-3.5 w-3.5 text-[#2563EB]" />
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
              className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs focus:border-[#2563EB] focus:bg-white focus:outline-none resize-none"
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
              className="rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
            >
              Post Shot
            </button>
          </div>
        </form>
      </Modal>

      {/* Creative Corner Modal */}
      <Modal
        open={micModalOpen}
        onClose={() => setMicModalOpen(false)}
        title="Share in Creative Corner"
        subtitle="Poetry, short stories, sketches & creative writing."
      >
        <form onSubmit={handleMicSubmit} className="space-y-3 text-[#0F172A]">
          <select
            value={micKind}
            onChange={(e) => setMicKind(e.target.value as OpenMicEntry['kind'])}
            className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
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
            className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs"
            required
          />
          <textarea
            rows={4}
            value={micContent}
            onChange={(e) => setMicContent(e.target.value)}
            placeholder="Write your poem, story, or creative note..."
            className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs resize-none"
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
              className="rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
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
        <form onSubmit={handleSuggestQotd} className="space-y-3.5 text-[#0F172A]">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
              Question Prompt
            </label>
            <textarea
              rows={3}
              value={suggestQotdText}
              onChange={(e) => setSuggestQotdText(e.target.value)}
              placeholder="e.g. What's the most underrated study spot on campus?"
              className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs focus:border-[#2563EB] focus:bg-white focus:outline-none resize-none"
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
                    ? 'border-[#0F172A] bg-[#0F172A] text-white'
                    : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]'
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
                    ? 'border-[#0F172A] bg-[#0F172A] text-white'
                    : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]'
                )}
              >
                Anonymous Student
              </button>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              className="rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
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
        <form onSubmit={handleSuggestBattle} className="space-y-3.5 text-[#0F172A]">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#475569]">
              Battle Question (optional)
            </label>
            <input
              type="text"
              value={suggestBattleTitle}
              onChange={(e) => setSuggestBattleTitle(e.target.value)}
              placeholder="e.g. Best rainy day campus spot?"
              className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs focus:border-[#2563EB] focus:bg-white focus:outline-none"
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
                className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs focus:border-[#2563EB] focus:bg-white focus:outline-none"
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
                className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs focus:border-[#2563EB] focus:bg-white focus:outline-none"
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
                    ? 'border-[#0F172A] bg-[#0F172A] text-white'
                    : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]'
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
                    ? 'border-[#0F172A] bg-[#0F172A] text-white'
                    : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]'
                )}
              >
                Anonymous Student
              </button>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              className="rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8]"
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
