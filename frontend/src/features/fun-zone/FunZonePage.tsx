import React, { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronRight,
  Feather,
  Heart,
  ImagePlus,
  Laugh,
  MapPin,
  Plus,
  Send,
  Share2,
  SmilePlus,
  Sparkles,
  Swords,
  Trophy,
  VenetianMask,
} from 'lucide-react';
import type { OpenMicEntry, ReactionType, UserProfile } from '../../types';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import {
  AuthorIdentity,
  IdentitySelectorPill,
} from '../anonymous-system/IdentityBadge';
import { Modal } from '../../components/Modal';
import { ShareSheetModal } from '../../components/ShareSheetModal';
import { cn } from '../../utils/cn';
import { apiClient, isBackendConfigured } from '../../services/api';
import { authStorage } from '../auth/mockAuth';
import { CAMPUS_REACTIONS, getReactionDef } from '../../utils/reactions';
import { sharePost, type SharePayload } from '../../utils/share';

interface FunZonePageProps {
  user: UserProfile;
  isDemoMode?: boolean;
  openMic: OpenMicEntry[];
  onAddOpenMic: (entry: OpenMicEntry) => void;
  onToggleOpenMicLike: (entryId: string) => void;
  onNotify: (msg: string) => void;
}

type FunZoneTab = 'memes' | 'shots' | 'creative' | 'qotd';
type CreativeFilter = 'all' | 'poetry' | 'stories' | 'art';
type MemeTheme = 'dark' | 'sunset' | 'indigo' | 'emerald';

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

interface QotdResponseItem {
  id: string;
  authorLabel: string;
  isAnonymous: boolean;
  text: string;
  likes: number;
  likedByMe?: boolean;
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

const MEME_THEMES: Record<
  MemeTheme,
  { label: string; cardClass: string; tagClass: string; previewClass: string }
> = {
  dark: {
    label: 'Midnight',
    cardClass: 'bg-gradient-to-br from-slate-900 via-slate-800 to-zinc-900 text-white',
    tagClass: 'bg-amber-400/15 text-amber-300 border-amber-400/30',
    previewClass: 'bg-slate-900',
  },
  sunset: {
    label: 'Sunset',
    cardClass: 'bg-gradient-to-br from-rose-600 via-orange-500 to-amber-500 text-white',
    tagClass: 'bg-white/20 text-white border-white/30',
    previewClass: 'bg-gradient-to-br from-rose-600 to-amber-500',
  },
  indigo: {
    label: 'Neon Indigo',
    cardClass: 'bg-gradient-to-br from-indigo-700 via-violet-700 to-fuchsia-600 text-white',
    tagClass: 'bg-white/15 text-fuchsia-100 border-white/25',
    previewClass: 'bg-gradient-to-br from-indigo-600 to-fuchsia-600',
  },
  emerald: {
    label: 'Campus Mint',
    cardClass: 'bg-gradient-to-br from-emerald-700 via-teal-700 to-cyan-700 text-white',
    tagClass: 'bg-white/15 text-emerald-100 border-white/25',
    previewClass: 'bg-gradient-to-br from-emerald-600 to-cyan-600',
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
    fallbackGradient: 'from-amber-500 via-rose-500 to-violet-600',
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
    fallbackGradient: 'from-emerald-500 via-teal-500 to-cyan-600',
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
    fallbackGradient: 'from-indigo-600 via-purple-600 to-pink-500',
  },
];

const SHOT_GRADIENTS = [
  'from-emerald-500 via-teal-500 to-cyan-600',
  'from-amber-500 via-orange-500 to-rose-500',
  'from-indigo-600 via-violet-600 to-fuchsia-600',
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
  gradientClass = 'from-emerald-500 via-teal-500 to-cyan-600',
  className = 'h-56 w-full object-cover',
}) => {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={cn(
          'flex flex-col items-center justify-center bg-gradient-to-br text-white p-6 text-center',
          gradientClass,
          className
        )}
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/20 backdrop-blur-sm mb-2.5">
          <Camera className="h-6 w-6 text-white" />
        </div>
        <p className="font-display text-sm font-bold tracking-tight">
          {locationLabel || alt}
        </p>
        <p className="text-[11px] text-white/80 mt-0.5">Campus Moment</p>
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
}) => {
  const [activeTab, setActiveTab] = useState<FunZoneTab>('memes');
  const [dropVibeOpen, setDropVibeOpen] = useState(false);
  const [openMemeTrayId, setOpenMemeTrayId] = useState<string | null>(null);
  const [sharePayload, setSharePayload] = useState<SharePayload | null>(null);

  // 1. Question of the Day (persisted)
  const [qotdPrompt, setQotdPrompt] = useState(
    'What campus spot or ritual makes your week better?'
  );
  const [qotdSuggestedBy, setQotdSuggestedBy] = useState<string>('Diya Krishnan');
  const [qotdAnon, setQotdAnon] = useState(user.defaultAnonymous);
  const [qotdInput, setQotdInput] = useState('');
  const [suggestQotdOpen, setSuggestQotdOpen] = useState(false);
  const [suggestQotdText, setSuggestQotdText] = useState('');
  const [suggestQotdAnon, setSuggestQotdAnon] = useState(false);
  const [, setQotdSuggestions] = useLocalStorage<
    Array<{ id: string; question: string; suggestedBy: string; isAnonymous: boolean; createdAt: string }>
  >('dlink_v1_qotd_suggestions', []);
  const [qotdResponses, setQotdResponses] = useLocalStorage<QotdResponseItem[]>(
    'dlink_v1_qotd',
    isDemoMode
      ? [
          {
            id: 'q-1',
            authorLabel: 'Anonymous Student',
            isAnonymous: true,
            text: 'Secret shaded walkway from Vedavati Hostel straight to Academic Block C.',
            likes: 41,
            likedByMe: false,
          },
          {
            id: 'q-2',
            authorLabel: 'Diya Krishnan',
            isAnonymous: false,
            text: '24/7 rooftop hammock garden with fast Wi-Fi and fairy lights.',
            likes: 29,
            likedByMe: false,
          },
        ]
      : []
  );

  // 2. Campus Memes (persisted)
  const [memes, setMemes] = useLocalStorage<MemeItem[]>(
    'dlink_v1_memes',
    isDemoMode
      ? [
          {
            id: 'meme-1',
            tag: 'POV: 11:57 PM Portal Submission',
            caption:
              '“The file uploaded in 0.4 seconds, now I’m staring at the ‘Submitted’ badge like I just defused a bomb.”',
            theme: 'dark',
            authorLabel: 'Anonymous Student',
            reactions: { laugh: 134, fire: 62, skull: 48 },
            myReaction: '',
          },
          {
            id: 'meme-2',
            tag: '8:30 AM Lecture Energy',
            caption:
              'Me walking into Block C with an iced coffee pretending I didn’t just wake up 11 minutes ago.',
            theme: 'indigo',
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
  const [memeTheme, setMemeTheme] = useState<MemeTheme>('dark');
  const [memeImageUrl, setMemeImageUrl] = useState('');
  const [memeAnon, setMemeAnon] = useState(user.defaultAnonymous);
  const [poppingReaction, setPoppingReaction] = useState<string | null>(null);

  // 3. Campus Battles / This or That (persisted)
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
          {
            id: 'b-2',
            title: 'Exam Night Fuel?',
            left: { label: 'Hostel Maggi + Chai', votes: 195 },
            right: { label: 'Iced Americano', votes: 109 },
            voted: '',
            suggestedBy: 'Anonymous Student',
          },
        ]
      : []
  );
  const [activeBattleIdx, setActiveBattleIdx] = useState(0);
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

  // 4. Campus Shots (replaces Guess Campus Spot)
  const [campusShots, setCampusShots] = useLocalStorage<CampusShotItem[]>(
    'dlink_v1_campus_shots',
    isDemoMode ? DEFAULT_DEMO_SHOTS : []
  );
  const [shotModalOpen, setShotModalOpen] = useState(false);
  const [shotLocation, setShotLocation] = useState('Library Terrace');
  const [shotCaption, setShotCaption] = useState('');
  const [shotImageUrl, setShotImageUrl] = useState('');
  const [shotAnon, setShotAnon] = useState(user.defaultAnonymous);

  // 5. Creative Corner (Open Mic)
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
        const maybeSuggestedBy = (qRes.value.question as { suggestedBy?: string }).suggestedBy;
        if (maybeSuggestedBy) {
          setQotdSuggestedBy(maybeSuggestedBy);
        }
        setQotdResponses(
          qRes.value.responses.map((r) => ({
            id: r.id,
            authorLabel: r.authorLabel,
            isAnonymous: r.isAnonymous,
            text: r.text,
            likes: 0,
            likedByMe: false,
          }))
        );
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

  // Keep activeBattleIdx in bounds
  useEffect(() => {
    if (battles.length > 0 && activeBattleIdx >= battles.length) {
      setActiveBattleIdx(0);
    }
  }, [battles.length, activeBattleIdx]);

  const activeBattle = battles[activeBattleIdx] ?? null;

  // Compute live campus vibes count
  const liveVibeCount = useMemo(() => {
    const battleVotes = battles.reduce(
      (sum, b) => sum + b.left.votes + b.right.votes,
      0
    );
    const memeReactions = memes.reduce(
      (sum, m) =>
        sum + Object.values(m.reactions || {}).reduce((a, b) => a + (b || 0), 0),
      0
    );
    if (hasBackend) {
      return battleVotes + memeReactions + qotdResponses.length + openMic.length;
    }
    return Math.max(420, 420 + battleVotes + memeReactions + qotdResponses.length + openMic.length);
  }, [hasBackend, battles, memes, qotdResponses.length, openMic.length]);

  // Top Meme ID for "🏆 Top Campus Vibe" badge
  const topMemeId = useMemo(() => {
    if (memes.length === 0) return null;
    let bestId: string | null = null;
    let bestScore = 0;
    for (const m of memes) {
      const score = Object.values(m.reactions || {}).reduce((a, b) => a + (b || 0), 0);
      if (score > bestScore) {
        bestScore = score;
        bestId = m.id;
      }
    }
    return bestId;
  }, [memes]);

  // Combined Campus Shots (local/demo shots + openMic Photography entries)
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

  // Filtered Creative Corner entries (non-photography creative pieces, or all if user includes them)
  const filteredCreativeEntries = useMemo(() => {
    const base = openMic.filter((e) => e.kind !== 'Photography');
    if (creativeFilter === 'all') return base;
    if (creativeFilter === 'poetry') return base.filter((e) => e.kind === 'Poetry');
    if (creativeFilter === 'stories')
      return base.filter((e) => e.kind === 'Story' || e.kind === 'Creative Writing');
    return base.filter((e) => e.kind === 'Artwork');
  }, [openMic, creativeFilter]);

  const handleImageFileUpload = async (
    file: File | undefined,
    setter: (val: string) => void
  ) => {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      const msg = 'Image should be under 8 MB.';
      setFunZoneError(msg);
      onNotify(msg);
      return;
    }
    setFunZoneError(null);
    if (hasBackend) {
      try {
        const res = await apiClient.uploadFileDirectToR2(file, 'post_image');
        setter(res.media.variants?.feedUrl || res.media.publicUrl || '');
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Image upload failed. Please wait a moment and try again.';
        setFunZoneError(msg);
        onNotify(msg);
      }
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

  const handleQotdSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qotdInput.trim()) return;
    setFunZoneError(null);
    if (hasBackend) {
      try {
        const res = await apiClient.submitQotdResponse(qotdInput.trim(), qotdAnon);
        setQotdResponses((prev) => [
          {
            id: res.response.id,
            authorLabel: res.response.authorLabel,
            isAnonymous: res.response.isAnonymous,
            text: res.response.text,
            likes: 0,
            likedByMe: false,
          },
          ...prev,
        ]);
        setQotdInput('');
        onNotify(
          res.heldForReview
            ? 'Response held for moderation review.'
            : 'Response added to Question of the Day!'
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to submit response.';
        setFunZoneError(msg);
        onNotify(msg);
      }
      return;
    }
    setQotdResponses((prev) => [
      {
        id: `q-${Date.now()}`,
        authorLabel: qotdAnon ? 'Anonymous Student' : user.displayName,
        isAnonymous: qotdAnon,
        text: qotdInput.trim(),
        likes: 1,
        likedByMe: true,
      },
      ...prev,
    ]);
    setQotdInput('');
    onNotify('Response added to Question of the Day (demo mode)!');
  };

  const handleToggleQotdLike = (responseId: string) => {
    setQotdResponses((prev) =>
      prev.map((r) => {
        if (r.id !== responseId) return r;
        const nextLiked = !r.likedByMe;
        return {
          ...r,
          likedByMe: nextLiked,
          likes: nextLiked ? r.likes + 1 : Math.max(0, r.likes - 1),
        };
      })
    );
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
            : 'Meme posted to Fun Zone!'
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
    onNotify('Meme posted to Fun Zone (demo mode)!');
  };

  const handleTriggerShare = async (payload: SharePayload) => {
    const outcome = await sharePost(payload);
    if (outcome === 'fallback') {
      setSharePayload(payload);
    }
  };

  const handleReactMeme = async (memeId: string, key: ReactionType) => {
    setPoppingReaction(`${memeId}-${key}`);
    setTimeout(() => setPoppingReaction(null), 260);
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
        onNotify('Battle vote recorded!');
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
      onNotify('Campus Shot shared!');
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

  const handleNextBattle = () => {
    if (battles.length <= 1) return;
    setActiveBattleIdx((prev) => (prev + 1) % battles.length);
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
    onNotify("Submitted to Admins for tomorrow's battle!");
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
    onNotify('Sent to Admins for approval!');
  };

  const subTabs: Array<{
    id: FunZoneTab;
    emoji: string;
    label: string;
    activeClass: string;
  }> = [
    {
      id: 'memes',
      emoji: '😂',
      label: 'Campus Memes',
      activeClass:
        'bg-gradient-to-r from-amber-500 to-rose-500 text-white border-transparent shadow-sm shadow-rose-500/20',
    },
    {
      id: 'shots',
      emoji: '📸',
      label: 'Campus Shots',
      activeClass:
        'bg-gradient-to-r from-emerald-500 to-teal-500 text-white border-transparent shadow-sm shadow-emerald-500/20',
    },
    {
      id: 'qotd',
      emoji: '💬',
      label: 'Question of the Day',
      activeClass:
        'bg-gradient-to-r from-sky-500 to-indigo-500 text-white border-transparent shadow-sm shadow-sky-500/20',
    },
    {
      id: 'creative',
      emoji: '🎨',
      label: 'Creative Corner',
      activeClass:
        'bg-gradient-to-r from-purple-500 to-pink-500 text-white border-transparent shadow-sm shadow-purple-500/20',
    },
  ];

  return (
    <div className="space-y-4 pb-6 overflow-x-hidden">
      {funZoneError && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-800">
          {funZoneError}
        </div>
      )}

      {/* 1. Vibrant Fun Zone Header Banner */}
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 p-4 sm:p-5 text-white shadow-md">
        <div
          className="pointer-events-none absolute -right-8 -top-8 h-32 w-32 rounded-full bg-amber-400/25 blur-2xl"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -bottom-10 left-1/3 h-28 w-28 rounded-full bg-cyan-300/20 blur-2xl"
          aria-hidden="true"
        />
        <div className="relative z-10 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold backdrop-blur-xs">
              <span>🔥</span>
              <span>{liveVibeCount}+ Campus Vibes Today</span>
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-extrabold tracking-tight text-white">
              Fun Zone
            </h1>
            <p className="text-xs sm:text-sm text-indigo-100">
              Memes, campus battles, golden-hour shots &amp; creative drops.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setDropVibeOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 self-start sm:self-center rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-indigo-700 shadow-sm transition hover:bg-amber-50 active:scale-95 shrink-0"
          >
            <Plus className="h-4 w-4 stroke-[2.5]" />
            Drop a Vibe
          </button>
        </div>
      </section>

      {/* 2. Top Hero Card: Campus Battles — This or That (Instant Open + Auto-Shrink on Vote) */}
      <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 shadow-xs transition-all duration-300">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-rose-500 text-white shadow-xs">
              <Swords className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-sm sm:text-base font-bold text-[#20211F] leading-tight">
                ⚔️ Campus Battles — This or That
              </h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSuggestBattleOpen(true)}
              className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100 transition active:scale-95"
            >
              <span>💡</span>
              <span>Suggest a Battle</span>
            </button>
            {battles.length > 1 && (
              <div className="flex items-center gap-1">
                {battles.map((b, idx) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setActiveBattleIdx(idx)}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition',
                      idx === activeBattleIdx
                        ? 'bg-[#20211F] text-white'
                        : 'bg-[#F5F2EC] text-[#55544E] hover:bg-[#EDE8DF]'
                    )}
                  >
                    <span>#{idx + 1}</span>
                    {b.voted && <CheckCircle2 className="h-3 w-3 text-emerald-400" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {!activeBattle ? (
          <div className="rounded-xl bg-[#F5F2EC] p-4 text-center text-xs text-[#77766F]">
            No active campus battles right now. Check back soon!
          </div>
        ) : (() => {
          const total = activeBattle.left.votes + activeBattle.right.votes;
          const leftPct = total > 0 ? Math.round((activeBattle.left.votes / total) * 100) : 50;
          const rightPct = 100 - leftPct;
          const hasVoted = Boolean(activeBattle.voted);

          return (
            <div className="transition-all duration-300">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <p className="text-xs sm:text-sm font-bold text-[#20211F]">
                    {activeBattle.title}
                  </p>
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#E7E3DC] bg-[#F5F2EC] px-2.5 py-0.5 text-[10px] font-semibold text-[#55544E]">
                    Suggested by {activeBattle.suggestedBy || 'Anonymous Student'}
                  </span>
                </div>
                <span className="shrink-0 rounded-full bg-[#F5F2EC] px-2.5 py-0.5 text-[11px] font-semibold text-[#55544E]">
                  {total} votes
                </span>
              </div>

              {!hasVoted ? (
                /* Before voting: Side-by-side colorful tactile cards */
                <div className="grid grid-cols-2 gap-2.5 sm:gap-3 transition-all duration-300">
                  <button
                    type="button"
                    onClick={() => handleVoteBattle(activeBattle.id, 'left')}
                    className="group relative flex flex-col justify-between rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 via-orange-50 to-amber-100/80 p-3.5 sm:p-4 text-left transition-all duration-200 hover:scale-[1.02] hover:border-amber-400 hover:shadow-sm active:scale-[0.98]"
                  >
                    <span className="inline-flex w-fit items-center rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800">
                      Option A
                    </span>
                    <p className="mt-2 font-display text-xs sm:text-sm font-extrabold text-amber-950 leading-snug">
                      {activeBattle.left.label}
                    </p>
                    <p className="mt-2.5 text-[11px] font-semibold text-amber-700">
                      {activeBattle.left.votes} votes
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleVoteBattle(activeBattle.id, 'right')}
                    className="group relative flex flex-col justify-between rounded-2xl border border-indigo-200 bg-gradient-to-br from-sky-50 via-blue-50 to-indigo-100/80 p-3.5 sm:p-4 text-left transition-all duration-200 hover:scale-[1.02] hover:border-indigo-400 hover:shadow-sm active:scale-[0.98]"
                  >
                    <span className="inline-flex w-fit items-center rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-indigo-800">
                      Option B
                    </span>
                    <p className="mt-2 font-display text-xs sm:text-sm font-extrabold text-indigo-950 leading-snug">
                      {activeBattle.right.label}
                    </p>
                    <p className="mt-2.5 text-[11px] font-semibold text-indigo-700">
                      {activeBattle.right.votes} votes
                    </p>
                  </button>
                </div>
              ) : (
                /* Immediately after voting: Compact slim result bar */
                <div className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC]/70 p-3 space-y-2.5 transition-all duration-300 animate-fade-up">
                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full bg-gradient-to-r from-amber-500 to-orange-500 transition-all duration-500"
                      style={{ width: `${leftPct}%` }}
                    />
                    <div
                      className="h-full bg-gradient-to-r from-sky-500 to-indigo-600 transition-all duration-500"
                      style={{ width: `${rightPct}%` }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 font-semibold',
                          activeBattle.voted === 'left'
                            ? 'text-amber-800'
                            : 'text-[#55544E]'
                        )}
                      >
                        {activeBattle.voted === 'left' && <span>✅</span>}
                        <span className="truncate max-w-[140px] sm:max-w-[190px]">
                          {activeBattle.left.label}
                        </span>
                        <span className="font-mono font-bold text-amber-600">
                          {leftPct}%
                        </span>
                      </span>
                      <span className="text-[#B5AFA4]">vs</span>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1 font-semibold',
                          activeBattle.voted === 'right'
                            ? 'text-indigo-800'
                            : 'text-[#55544E]'
                        )}
                      >
                        {activeBattle.voted === 'right' && <span>✅</span>}
                        <span className="truncate max-w-[140px] sm:max-w-[190px]">
                          {activeBattle.right.label}
                        </span>
                        <span className="font-mono font-bold text-indigo-600">
                          {rightPct}%
                        </span>
                      </span>
                    </div>

                    {battles.length > 1 && (
                      <button
                        type="button"
                        onClick={handleNextBattle}
                        className="inline-flex items-center gap-1 rounded-full bg-white border border-[#E7E3DC] px-3 py-1 text-[11px] font-bold text-[#20211F] hover:bg-[#20211F] hover:text-white transition shrink-0"
                      >
                        Next Battle <ChevronRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })()}
      </section>

      {/* 3. Sticky Colorful Emoji Sub-Tab Filter Bar */}
      <div className="sticky top-14 z-20 -mx-1 px-1 py-2 bg-[#F5F2EC]/90 backdrop-blur-md">
        <div
          className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5"
          role="tablist"
          aria-label="Fun Zone sections"
        >
          {subTabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-bold transition-all active:scale-95',
                  isActive
                    ? tab.activeClass
                    : 'border-[#E7E3DC] bg-white text-[#55544E] hover:border-[#D4CFC5] hover:text-[#20211F]'
                )}
              >
                <span className="text-sm leading-none">{tab.emoji}</span>
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. Sub-Tab Content Panels */}
      {activeTab === 'memes' && (
        <section className="space-y-3.5 animate-fade-up">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div>
              <h2 className="font-display text-base font-bold text-[#20211F] flex items-center gap-1.5">
                <Laugh className="h-4 w-4 text-rose-500" />
                Campus Memes
              </h2>
              <p className="text-xs text-[#77766F]">
                Relatable campus moments &amp; hostel humor.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMemeModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-amber-500 to-rose-500 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:opacity-95 active:scale-95"
            >
              <Plus className="h-3.5 w-3.5" />
              Post Meme
            </button>
          </div>

          {memes.length === 0 ? (
            <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center space-y-2">
              <p className="text-2xl">😂</p>
              <p className="font-display text-sm font-bold text-[#20211F]">
                No memes yet today
              </p>
              <p className="text-xs text-[#77766F]">
                Be the first to drop a relatable campus meme!
              </p>
            </div>
          ) : (
            <div className="space-y-3.5">
              {memes.map((meme) => {
                const theme = MEME_THEMES[meme.theme || 'dark'];
                const isTopVibe = topMemeId === meme.id;
                return (
                  <article
                    key={meme.id}
                    className="rounded-2xl border border-[#E7E3DC] bg-white p-3.5 sm:p-4 shadow-xs space-y-3"
                  >
                    {isTopVibe && (
                      <div className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-xs">
                        <Trophy className="h-3 w-3" />
                        🏆 Top Campus Vibe
                      </div>
                    )}

                    <div className={cn('overflow-hidden rounded-2xl', theme.cardClass)}>
                      {meme.imageUrl && (
                        <ImageWithFallback
                          src={meme.imageUrl}
                          alt={meme.tag}
                          locationLabel={meme.tag}
                          gradientClass="from-amber-500 via-rose-500 to-violet-600"
                          className="h-56 w-full object-cover"
                        />
                      )}
                      <div className="p-4 sm:p-5">
                        <span
                          className={cn(
                            'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider',
                            theme.tagClass
                          )}
                        >
                          {meme.tag}
                        </span>
                        <p className="mt-2.5 font-display text-sm sm:text-base font-bold leading-snug text-white">
                          {meme.caption}
                        </p>
                        <p className="mt-3 text-[11px] text-white/75 font-medium">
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
                                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition-all duration-200 active:scale-90',
                                  isSelected
                                    ? def.activeClass
                                    : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E] hover:bg-[#EDE8DF]',
                                  isPopping && 'scale-110'
                                )}
                                title={def.label}
                              >
                                <span className={cn('transition-transform', isPopping && 'scale-125')}>
                                  {def.emoji}
                                </span>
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
                              'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold transition active:scale-95',
                              openMemeTrayId === meme.id
                                ? 'border-[#20211F] bg-[#20211F] text-white'
                                : 'border-[#E7E3DC] bg-white text-[#55544E] hover:bg-[#F5F2EC]'
                            )}
                            aria-label="Open 10-emoji reaction picker"
                          >
                            <SmilePlus className="h-3.5 w-3.5" />
                          </button>

                          {openMemeTrayId === meme.id && (
                            <div className="absolute bottom-full left-0 mb-2 grid grid-cols-5 gap-1 rounded-2xl border border-[#E7E3DC] bg-white p-1.5 shadow-xl z-20 w-52 animate-fade-up">
                              {CAMPUS_REACTIONS.map((r) => (
                                <button
                                  key={r.type}
                                  type="button"
                                  title={r.label}
                                  onClick={() => handleReactMeme(meme.id, r.type)}
                                  className={cn(
                                    'flex h-8 w-8 items-center justify-center rounded-xl text-base transition hover:scale-120 hover:bg-[#F5F2EC]',
                                    meme.myReaction === r.type &&
                                      'bg-[#EDF1EE] ring-1 ring-[#526457]'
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
                        className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium text-[#55544E] hover:bg-[#F5F2EC] hover:text-[#20211F] transition active:scale-95 shrink-0"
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
              <h2 className="font-display text-base font-bold text-[#20211F] flex items-center gap-1.5">
                <Camera className="h-4 w-4 text-emerald-600" />
                Campus Shots
              </h2>
              <p className="text-xs text-[#77766F]">
                Sunsets, monsoon skies, hostel life &amp; favorite corners.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShotModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-emerald-500 to-teal-500 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:opacity-95 active:scale-95"
            >
              <Plus className="h-3.5 w-3.5" />
              Share Shot
            </button>
          </div>

          {allShots.length === 0 ? (
            <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center space-y-2">
              <p className="text-2xl">📸</p>
              <p className="font-display text-sm font-bold text-[#20211F]">
                No campus shots yet
              </p>
              <p className="text-xs text-[#77766F]">
                Share a sunset, monsoon click, or cozy hostel corner!
              </p>
            </div>
          ) : (
            <div className="space-y-3.5">
              {allShots.map((shot) => {
                const isTopVibe = topShotId === shot.id;
                return (
                  <article
                    key={shot.id}
                    className="overflow-hidden rounded-2xl border border-[#E7E3DC] bg-white shadow-xs"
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
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600/90 backdrop-blur-xs px-2.5 py-1 text-[11px] font-bold text-white shadow-xs">
                          <MapPin className="h-3 w-3" />
                          📍 {shot.location}
                        </span>
                        {isTopVibe && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-500 to-rose-500 px-2.5 py-1 text-[11px] font-bold text-white shadow-xs">
                            🏆 Top Campus Vibe
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="p-4 space-y-3">
                      <p className="text-xs sm:text-sm font-medium text-[#20211F] leading-relaxed">
                        {shot.caption}
                      </p>
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#F0ECE5]">
                        <div className="flex items-center gap-1.5 text-[11px] text-[#77766F]">
                          {shot.isAnonymous && (
                            <VenetianMask className="h-3.5 w-3.5 text-emerald-600" />
                          )}
                          <span className="font-semibold text-[#20211F]">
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
                              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition active:scale-90',
                              shot.likedByMe
                                ? 'border-rose-200 bg-rose-50 text-rose-600'
                                : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E] hover:bg-[#EDE8DF]'
                            )}
                          >
                            <Heart
                              className={cn('h-3.5 w-3.5', shot.likedByMe && 'fill-rose-500')}
                            />
                            <span>{shot.likes}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleTriggerShare({
                                title: `📍 ${shot.location} — Campus Shot`,
                                text: shot.caption,
                                url: `${window.location.origin}/fun-zone?shot=${encodeURIComponent(shot.id)}`,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-full border border-[#E7E3DC] bg-white px-2.5 py-1 text-xs font-semibold text-[#55544E] hover:bg-[#F5F2EC] transition active:scale-95"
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
              <h2 className="font-display text-base font-bold text-[#20211F] flex items-center gap-1.5">
                <Feather className="h-4 w-4 text-purple-600" />
                Creative Corner
              </h2>
              <p className="text-xs text-[#77766F]">
                Student poetry, short stories, sketches &amp; art.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setMicModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-purple-500 to-pink-500 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:opacity-95 active:scale-95"
            >
              <Plus className="h-3.5 w-3.5" />
              Share
            </button>
          </div>

          {/* Emoji Filter Chips */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            {[
              { id: 'all' as const, label: '✨ All' },
              { id: 'poetry' as const, label: '✍️ Poetry' },
              { id: 'stories' as const, label: '📖 Stories' },
              { id: 'art' as const, label: '🖌️ Art & Sketches' },
            ].map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setCreativeFilter(chip.id)}
                className={cn(
                  'shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition',
                  creativeFilter === chip.id
                    ? 'border-purple-300 bg-purple-50 text-purple-700'
                    : 'border-[#E7E3DC] bg-white text-[#55544E] hover:bg-[#F5F2EC]'
                )}
              >
                {chip.label}
              </button>
            ))}
          </div>

          {filteredCreativeEntries.length === 0 ? (
            <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center space-y-2">
              <p className="text-2xl">🎨</p>
              <p className="font-display text-sm font-bold text-[#20211F]">
                Nothing in this filter yet
              </p>
              <p className="text-xs text-[#77766F]">
                Share a poem, short story, or sketch with campus!
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredCreativeEntries.map((entry) => (
                <article
                  key={entry.id}
                  className="rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 space-y-3 shadow-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <AuthorIdentity
                      isAnonymous={entry.isAnonymous}
                      author={entry.isAnonymous ? undefined : entry.author}
                      timestamp={entry.timestamp}
                      compact
                    />
                    <span className="rounded-full border border-purple-200 bg-purple-50 px-2.5 py-0.5 text-[10px] font-bold text-purple-700 shrink-0">
                      {entry.kind}
                    </span>
                  </div>
                  <h3 className="font-display text-sm sm:text-base font-bold text-[#20211F]">
                    {entry.title}
                  </h3>
                  <p className="whitespace-pre-line text-xs sm:text-sm text-[#1E293B] italic leading-relaxed">
                    {entry.content}
                  </p>
                  {entry.imageUrl && (
                    <ImageWithFallback
                      src={entry.imageUrl}
                      alt={entry.title}
                      locationLabel={entry.title}
                      gradientClass="from-purple-500 via-pink-500 to-rose-500"
                      className="h-48 w-full rounded-xl object-cover border border-[#E7E3DC]"
                    />
                  )}
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onToggleOpenMicLike(entry.id)}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition active:scale-90',
                        entry.likedByMe
                          ? 'border-rose-200 bg-rose-50 text-rose-600'
                          : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E] hover:bg-[#EDE8DF]'
                      )}
                    >
                      <Heart
                        className={cn('h-3.5 w-3.5', entry.likedByMe && 'fill-rose-500')}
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
                      className="inline-flex items-center gap-1 rounded-full border border-[#E7E3DC] bg-white px-2.5 py-1 text-xs font-semibold text-[#55544E] hover:bg-[#F5F2EC] transition active:scale-95"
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

      {activeTab === 'qotd' && (
        <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 space-y-4 shadow-xs animate-fade-up">
          <div className="rounded-2xl bg-gradient-to-br from-sky-500 via-blue-600 to-indigo-600 p-4 text-white space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                <Sparkles className="h-3 w-3" /> Question of the Day
              </span>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-sky-100">
                  {qotdResponses.length} responses
                </span>
                <button
                  type="button"
                  onClick={() => setSuggestQotdOpen(true)}
                  className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-bold text-indigo-700 shadow-xs hover:bg-sky-50 transition active:scale-95"
                >
                  <span>💡</span>
                  <span>Suggest a Question</span>
                </button>
              </div>
            </div>
            <h2 className="font-display text-base sm:text-lg font-extrabold leading-snug">
              {qotdPrompt}
            </h2>
            <div className="pt-0.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-50">
                Suggested by {qotdSuggestedBy || 'Anonymous Student'}
              </span>
            </div>
          </div>

          <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
            {qotdResponses.length === 0 ? (
              <p className="py-4 text-center text-xs text-[#77766F]">
                No responses yet. Be the first to answer!
              </p>
            ) : (
              qotdResponses.map((r) => (
                <div
                  key={r.id}
                  className="rounded-2xl border border-[#E7E3DC] bg-[#F5F2EC]/70 p-3.5 text-xs space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#77766F]">
                    <span className="font-bold text-[#20211F] flex items-center gap-1.5">
                      {r.isAnonymous && (
                        <VenetianMask className="h-3.5 w-3.5 text-indigo-600" />
                      )}
                      {r.authorLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleToggleQotdLike(r.id)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold transition active:scale-90',
                        r.likedByMe
                          ? 'bg-rose-50 text-rose-600'
                          : 'bg-white text-[#55544E] border border-[#E7E3DC]'
                      )}
                    >
                      <Heart
                        className={cn('h-3 w-3', r.likedByMe && 'fill-rose-500')}
                      />
                      <span>{r.likes}</span>
                    </button>
                  </div>
                  <p className="text-xs sm:text-sm text-[#1E293B] leading-relaxed">
                    {r.text}
                  </p>
                </div>
              ))
            )}
          </div>

          <form
            onSubmit={handleQotdSubmit}
            className="space-y-2.5 border-t border-[#EFECE6] pt-3"
          >
            <div className="flex gap-2">
              <input
                type="text"
                value={qotdInput}
                onChange={(e) => setQotdInput(e.target.value)}
                placeholder="Drop your answer..."
                className="flex-1 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2.5 text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={!qotdInput.trim()}
                className="inline-flex items-center justify-center rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:opacity-95 disabled:opacity-40 transition"
                aria-label="Send QOTD response"
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
            <IdentitySelectorPill
              displayName={user.displayName}
              isAnonymous={qotdAnon}
              onChange={setQotdAnon}
            />
          </form>
        </section>
      )}

      {/* Drop a Vibe Quick Launcher Modal */}
      <Modal
        open={dropVibeOpen}
        onClose={() => setDropVibeOpen(false)}
        title="Drop a Vibe"
        subtitle="Pick what you want to share with campus right now."
        maxWidthClass="max-w-md"
      >
        <div className="grid grid-cols-1 gap-2.5">
          <button
            type="button"
            onClick={() => {
              setDropVibeOpen(false);
              setMemeModalOpen(true);
            }}
            className="flex items-center gap-3.5 rounded-2xl border border-amber-200 bg-gradient-to-r from-amber-50 to-rose-50 p-3.5 text-left transition hover:border-amber-400 active:scale-[0.99]"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500 to-rose-500 text-lg text-white shadow-xs">
              😂
            </span>
            <div>
              <p className="font-display text-sm font-bold text-[#20211F]">
                Post a Campus Meme
              </p>
              <p className="text-xs text-[#55544E]">
                Quote-card or image meme for the feed
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setDropVibeOpen(false);
              setShotModalOpen(true);
            }}
            className="flex items-center gap-3.5 rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-teal-50 p-3.5 text-left transition hover:border-emerald-400 active:scale-[0.99]"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 to-teal-500 text-lg text-white shadow-xs">
              📸
            </span>
            <div>
              <p className="font-display text-sm font-bold text-[#20211F]">
                Share a Campus Shot
              </p>
              <p className="text-xs text-[#55544E]">
                Sunsets, monsoon clicks, or favorite spots
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setDropVibeOpen(false);
              setMicModalOpen(true);
            }}
            className="flex items-center gap-3.5 rounded-2xl border border-purple-200 bg-gradient-to-r from-purple-50 to-pink-50 p-3.5 text-left transition hover:border-purple-400 active:scale-[0.99]"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-purple-500 to-pink-500 text-lg text-white shadow-xs">
              🎨
            </span>
            <div>
              <p className="font-display text-sm font-bold text-[#20211F]">
                Share in Creative Corner
              </p>
              <p className="text-xs text-[#55544E]">
                Poetry, short stories, sketches &amp; art
              </p>
            </div>
          </button>
        </div>
      </Modal>

      {/* Post Meme Modal */}
      <Modal
        open={memeModalOpen}
        onClose={() => setMemeModalOpen(false)}
        title="Post a Campus Meme"
        subtitle="Drop a bold quote-card or upload a meme image."
      >
        <form onSubmit={handleAddMeme} className="space-y-3.5">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#55544E]">
              Meme Tag
            </label>
            <input
              type="text"
              value={memeTag}
              onChange={(e) => setMemeTag(e.target.value)}
              placeholder="e.g. POV: 8:30 AM Lecture"
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs focus:border-rose-400 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#55544E]">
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
                      ? 'border-[#20211F] bg-[#F5F2EC]'
                      : 'border-[#E7E3DC] bg-white'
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
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#55544E]">
              Caption
            </label>
            <textarea
              rows={3}
              value={memeCaption}
              onChange={(e) => setMemeCaption(e.target.value)}
              placeholder="Write your campus meme caption..."
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3 text-xs focus:border-rose-400 focus:bg-white focus:outline-none resize-none"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#55544E]">
              Optional Image
            </label>
            <div className="flex items-center gap-2">
              <input
                type="url"
                value={memeImageUrl}
                onChange={(e) => setMemeImageUrl(e.target.value)}
                placeholder="Paste image URL or upload..."
                className="flex-1 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs focus:border-rose-400 focus:bg-white focus:outline-none"
              />
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#E7E3DC] bg-white px-3 py-2 text-xs font-semibold text-[#20211F] hover:bg-[#F5F2EC] shrink-0">
                <ImagePlus className="h-3.5 w-3.5 text-rose-500" />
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
              className="rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95"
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
        subtitle="Post your favorite sunset, monsoon view, or campus corner."
      >
        <form onSubmit={handleAddShot} className="space-y-3.5">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#55544E]">
              Location Tag
            </label>
            <input
              type="text"
              value={shotLocation}
              onChange={(e) => setShotLocation(e.target.value)}
              placeholder="e.g. Library Terrace, Main Gate"
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs focus:border-emerald-500 focus:bg-white focus:outline-none"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#55544E]">
              Photo
            </label>
            <div className="flex items-center gap-2">
              <input
                type="url"
                value={shotImageUrl}
                onChange={(e) => setShotImageUrl(e.target.value)}
                placeholder="Paste image URL or upload..."
                className="flex-1 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs focus:border-emerald-500 focus:bg-white focus:outline-none"
              />
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#E7E3DC] bg-white px-3 py-2 text-xs font-semibold text-[#20211F] hover:bg-[#F5F2EC] shrink-0">
                <Camera className="h-3.5 w-3.5 text-emerald-600" />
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
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#55544E]">
              Vibe Caption
            </label>
            <textarea
              rows={2}
              value={shotCaption}
              onChange={(e) => setShotCaption(e.target.value)}
              placeholder="What makes this moment special?"
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3 text-xs focus:border-emerald-500 focus:bg-white focus:outline-none resize-none"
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
              className="rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95"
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
        <form onSubmit={handleMicSubmit} className="space-y-3">
          <select
            value={micKind}
            onChange={(e) => setMicKind(e.target.value as OpenMicEntry['kind'])}
            className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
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
            className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs"
            required
          />
          <textarea
            rows={4}
            value={micContent}
            onChange={(e) => setMicContent(e.target.value)}
            placeholder="Write your poem, story, or creative note..."
            className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs resize-none"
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
              className="rounded-xl bg-gradient-to-r from-purple-500 to-pink-500 px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95"
            >
              Publish
            </button>
          </div>
        </form>
      </Modal>

      {/* Suggest a Battle Modal */}
      <Modal
        open={suggestBattleOpen}
        onClose={() => setSuggestBattleOpen(false)}
        title="💡 Suggest a Battle"
        subtitle="Pitch a fun This or That matchup for tomorrow's campus battle."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSuggestBattle} className="space-y-3.5">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#55544E]">
              Battle Question (optional)
            </label>
            <input
              type="text"
              value={suggestBattleTitle}
              onChange={(e) => setSuggestBattleTitle(e.target.value)}
              placeholder="e.g. Best rainy day campus spot?"
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs focus:border-amber-400 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wide text-amber-700">
                Option A
              </label>
              <input
                type="text"
                value={suggestBattleLeft}
                onChange={(e) => setSuggestBattleLeft(e.target.value)}
                placeholder="e.g. Canteen Samosa"
                className="w-full rounded-xl border border-amber-200 bg-amber-50/50 px-3 py-2 text-xs focus:border-amber-400 focus:bg-white focus:outline-none"
                required
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wide text-indigo-700">
                Option B
              </label>
              <input
                type="text"
                value={suggestBattleRight}
                onChange={(e) => setSuggestBattleRight(e.target.value)}
                placeholder="e.g. Hostel Maggi"
                className="w-full rounded-xl border border-indigo-200 bg-indigo-50/50 px-3 py-2 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none"
                required
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#55544E]">
              Attribution
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSuggestBattleAnon(false)}
                className={cn(
                  'rounded-xl border px-3 py-2 text-xs font-semibold transition',
                  !suggestBattleAnon
                    ? 'border-[#20211F] bg-[#20211F] text-white'
                    : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]'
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
                    ? 'border-[#20211F] bg-[#20211F] text-white'
                    : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]'
                )}
              >
                Anonymous Student
              </button>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              className="rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95"
            >
              Submit Battle Idea
            </button>
          </div>
        </form>
      </Modal>

      {/* Suggest a Question Modal */}
      <Modal
        open={suggestQotdOpen}
        onClose={() => setSuggestQotdOpen(false)}
        title="💡 Suggest a Question"
        subtitle="Send a Question of the Day prompt to Admins for approval."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSuggestQotd} className="space-y-3.5">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#55544E]">
              Your Question
            </label>
            <textarea
              rows={3}
              value={suggestQotdText}
              onChange={(e) => setSuggestQotdText(e.target.value)}
              placeholder="e.g. What's the most underrated hangout spot on campus?"
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none resize-none"
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wide text-[#55544E]">
              Attribution
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSuggestQotdAnon(false)}
                className={cn(
                  'rounded-xl border px-3 py-2 text-xs font-semibold transition',
                  !suggestQotdAnon
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]'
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
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]'
                )}
              >
                Suggest as Anonymous Student
              </button>
            </div>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              className="rounded-xl bg-gradient-to-r from-sky-500 to-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:opacity-95"
            >
              Send for Approval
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
