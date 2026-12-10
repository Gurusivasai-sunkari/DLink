import React, { useEffect, useState } from 'react';
import {
  Eye,
  Feather,
  Heart,
  Laugh,
  MapPin,
  Plus,
  Send,
  Sparkles,
  Swords,
  VenetianMask,
} from 'lucide-react';
import type { OpenMicEntry, UserProfile } from '../../types';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import {
  AuthorIdentity,
  IdentitySelectorPill,
} from '../anonymous-system/IdentityBadge';
import { Modal } from '../../components/Modal';
import { cn } from '../../utils/cn';
import { apiClient, isBackendConfigured } from '../../services/api';
import { authStorage } from '../auth/mockAuth';

interface FunZonePageProps {
  user: UserProfile;
  isDemoMode?: boolean;
  openMic: OpenMicEntry[];
  onAddOpenMic: (entry: OpenMicEntry) => void;
  onToggleOpenMicLike: (entryId: string) => void;
  onNotify: (msg: string) => void;
}

export const FunZonePage: React.FC<FunZonePageProps> = ({
  user,
  isDemoMode = false,
  openMic,
  onAddOpenMic,
  onToggleOpenMicLike,
  onNotify,
}) => {
  // 1. Question of the Day (persisted)
  const [qotdPrompt, setQotdPrompt] = useState(
    'What campus spot or ritual makes your week better?'
  );
  const [qotdAnon, setQotdAnon] = useState(user.defaultAnonymous);
  const [qotdInput, setQotdInput] = useState('');
  const [qotdResponses, setQotdResponses] = useLocalStorage(
    'dlink_v1_qotd',
    isDemoMode
      ? [
          {
            id: 'q-1',
            authorLabel: 'Anonymous Student',
            isAnonymous: true,
            text: 'Secret shaded walkway from Vedavati Hostel straight to Academic Block C.',
            likes: 41,
          },
          {
            id: 'q-2',
            authorLabel: 'Diya Krishnan',
            isAnonymous: false,
            text: '24/7 rooftop hammock garden with fast Wi-Fi and fairy lights.',
            likes: 29,
          },
        ]
      : ([] as Array<{
          id: string;
          authorLabel: string;
          isAnonymous: boolean;
          text: string;
          likes: number;
        }>)
  );

  // 2. Meme of the Day / Campus Memes (persisted)
  const [memes, setMemes] = useLocalStorage(
    'dlink_v1_memes',
    isDemoMode
      ? [
          {
            id: 'meme-1',
            tag: 'POV: 11:57 PM Portal Submission',
            caption:
              '“The file uploaded in 0.4 seconds, now I’m staring at the ‘Submitted’ badge like I just defused a bomb.”',
            authorLabel: 'Anonymous Student',
            reactions: { laugh: 134, fire: 62, skull: 48 },
            myReaction: '' as '' | 'laugh' | 'fire' | 'skull',
          },
        ]
      : ([] as Array<{
          id: string;
          tag: string;
          caption: string;
          authorLabel: string;
          reactions: { laugh: number; fire: number; skull: number };
          myReaction: '' | 'laugh' | 'fire' | 'skull';
        }>)
  );
  const [memeCaption, setMemeCaption] = useState('');
  const [showMemeForm, setShowMemeForm] = useState(false);

  // 3. Campus Battles / This or That (persisted)
  const [battles, setBattles] = useLocalStorage(
    'dlink_v1_battles',
    isDemoMode
      ? [
          {
            id: 'b-1',
            title: 'Which is better?',
            left: { label: 'Morning Labs (8:30 AM)', votes: 68 },
            right: { label: 'Afternoon Labs (2:00 PM)', votes: 214 },
            voted: '' as '' | 'left' | 'right',
          },
          {
            id: 'b-2',
            title: 'Exam Night Fuel?',
            left: { label: 'Hostel Maggi + Chai', votes: 195 },
            right: { label: 'Iced Americano', votes: 109 },
            voted: '' as '' | 'left' | 'right',
          },
        ]
      : ([] as Array<{
          id: string;
          title: string;
          left: { label: string; votes: number };
          right: { label: string; votes: number };
          voted: '' | 'left' | 'right';
        }>)
  );

  // 4. Guess Campus Spot
  const [spotGuess, setSpotGuess] = useState('');
  const [spotRevealed, setSpotRevealed] = useState(false);

  // 5. Creative Corner (Open Mic)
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
        setQotdResponses(
          qRes.value.responses.map((r) => ({
            id: r.id,
            authorLabel: r.authorLabel,
            isAnonymous: r.isAnonymous,
            text: r.text,
            likes: 0,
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
      },
      ...prev,
    ]);
    setQotdInput('');
    onNotify('Response added to Question of the Day (demo mode)!');
  };

  const handleAddMeme = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memeCaption.trim()) return;
    setFunZoneError(null);
    if (hasBackend) {
      try {
        const res = await apiClient.createMeme({
          tag: 'SRM AP Campus Meme',
          caption: memeCaption.trim(),
          isAnonymous: user.defaultAnonymous,
        });
        setMemes((prev) => [res.meme, ...prev]);
        setMemeCaption('');
        setShowMemeForm(false);
        onNotify(res.heldForReview ? 'Meme held for moderation review.' : 'Meme posted to Fun Zone!');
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
        tag: 'SRM AP Campus Meme',
        caption: memeCaption.trim(),
        authorLabel: user.defaultAnonymous ? 'Anonymous Student' : user.displayName,
        reactions: { laugh: 1, fire: 0, skull: 0 },
        myReaction: 'laugh',
      },
      ...prev,
    ]);
    setMemeCaption('');
    setShowMemeForm(false);
    onNotify('Meme posted to Fun Zone (demo mode)!');
  };

  const handleReactMeme = async (memeId: string, key: 'laugh' | 'fire' | 'skull') => {
    const prevSnapshot = memes;
    setMemes((prev) =>
      prev.map((m) => {
        if (m.id !== memeId || m.myReaction === key) return m;
        const nextReactions = { ...m.reactions };
        if (m.myReaction) {
          nextReactions[m.myReaction] = Math.max(0, nextReactions[m.myReaction] - 1);
        }
        nextReactions[key] += 1;
        return { ...m, reactions: nextReactions, myReaction: key };
      })
    );
    if (hasBackend) {
      try {
        const res = await apiClient.reactMeme(memeId, key);
        setMemes((prev) =>
          prev.map((m) =>
            m.id === memeId
              ? { ...m, reactions: res.reactions, myReaction: res.myReaction as any }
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

  return (
    <div className="space-y-4">
      {funZoneError && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {funZoneError}
        </div>
      )}
      {/* 1. Question of the Day */}
      <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1 rounded-full bg-[#526457] px-2.5 py-0.5 text-[10px] font-bold text-white">
            <Sparkles className="h-3 w-3" /> Question of the Day
          </span>
          <span className="text-xs font-medium text-[#77766F]">
            {qotdResponses.length} responses
          </span>
        </div>
        <h2 className="font-display text-base font-bold text-[#20211F]">
          {qotdPrompt}
        </h2>

        <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
          {qotdResponses.map((r) => (
            <div
              key={r.id}
              className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3 text-xs"
            >
              <div className="flex items-center justify-between text-[11px] text-[#77766F] mb-1">
                <span className="font-semibold text-[#20211F] flex items-center gap-1">
                  {r.isAnonymous && <VenetianMask className="h-3 w-3 text-[#526457]" />}
                  {r.authorLabel}
                </span>
                <span>❤️ {r.likes}</span>
              </div>
              <p className="text-[#1E293B]">{r.text}</p>
            </div>
          ))}
        </div>

        <form onSubmit={handleQotdSubmit} className="space-y-2 border-t border-slate-100 pt-3">
          <div className="flex gap-2">
            <input
              type="text"
              value={qotdInput}
              onChange={(e) => setQotdInput(e.target.value)}
              placeholder="Drop your answer..."
              className="flex-1 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs focus:border-[#526457] focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={!qotdInput.trim()}
              className="rounded-xl bg-[#526457] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#435348] disabled:opacity-40"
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
      </section>

      {/* 2. Meme of the Day / Campus Memes */}
      <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1 rounded-full bg-rose-500 px-2.5 py-0.5 text-[10px] font-bold text-white">
            <Laugh className="h-3 w-3" /> Campus Memes
          </span>
          <button
            type="button"
            onClick={() => setShowMemeForm((v) => !v)}
            className="text-xs font-semibold text-[#526457] hover:underline"
          >
            {showMemeForm ? 'Close' : '+ Post Meme'}
          </button>
        </div>

        {showMemeForm && (
          <form
            onSubmit={handleAddMeme}
            className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3.5 space-y-2.5"
          >
            <textarea
              rows={2}
              value={memeCaption}
              onChange={(e) => setMemeCaption(e.target.value)}
              placeholder="Write your campus meme caption..."
              className="w-full rounded-lg border border-[#E7E3DC] bg-white p-2.5 text-xs focus:border-[#526457] focus:outline-none"
              required
            />
            <button
              type="submit"
              className="rounded-lg bg-[#526457] px-3 py-1.5 text-xs font-semibold text-white"
            >
              Publish Meme
            </button>
          </form>
        )}

        <div className="space-y-3">
          {memes.map((meme) => (
            <div key={meme.id} className="space-y-2.5">
              <div className="rounded-xl bg-slate-900 p-4 text-white">
                <p className="text-[11px] uppercase tracking-wider text-amber-300 font-semibold">
                  {meme.tag}
                </p>
                <p className="mt-1.5 font-display text-sm sm:text-base font-bold leading-snug">
                  {meme.caption}
                </p>
                <p className="mt-2.5 text-[11px] text-slate-400">
                  By {meme.authorLabel}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {[
                  { key: 'laugh' as const, emoji: '😂', count: meme.reactions.laugh },
                  { key: 'fire' as const, emoji: '🔥', count: meme.reactions.fire },
                  { key: 'skull' as const, emoji: '💀', count: meme.reactions.skull },
                ].map((btn) => (
                  <button
                    key={btn.key}
                    type="button"
                    onClick={() => handleReactMeme(meme.id, btn.key)}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-semibold transition',
                      meme.myReaction === btn.key
                        ? 'border-[#526457] bg-[#EDF1EE] text-[#526457]'
                        : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]'
                    )}
                  >
                    <span>{btn.emoji}</span>
                    <span>{btn.count}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 3. Campus Battles / This or That */}
      <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-[#20211F] flex items-center gap-2">
            <Swords className="h-4 w-4 text-[#526457]" />
            Campus Battles — This or That
          </h2>
          <span className="text-[11px] font-semibold text-[#526457]">Live Vote</span>
        </div>

        {battles.map((b) => {
          const total = b.left.votes + b.right.votes;
          const leftPct = total > 0 ? Math.round((b.left.votes / total) * 100) : 50;
          const rightPct = total > 0 ? 100 - leftPct : 50;
          return (
            <div
              key={b.id}
              className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3.5 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-[#20211F]">{b.title}</p>
                <span className="text-[11px] text-[#77766F]">{total} votes</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleVoteBattle(b.id, 'left')}
                  className={cn(
                    'rounded-xl border p-2.5 text-left text-xs transition',
                    b.voted === 'left'
                      ? 'border-[#526457] bg-[#526457] text-white font-semibold'
                      : 'border-[#E7E3DC] bg-white text-[#20211F] hover:border-[#526457]/50'
                  )}
                >
                  <p>{b.left.label}</p>
                  {b.voted && (
                    <p className="mt-1 font-mono text-[11px] opacity-90">{leftPct}%</p>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleVoteBattle(b.id, 'right')}
                  className={cn(
                    'rounded-xl border p-2.5 text-left text-xs transition',
                    b.voted === 'right'
                      ? 'border-slate-900 bg-slate-900 text-white font-semibold'
                      : 'border-[#E7E3DC] bg-white text-[#20211F] hover:border-slate-400'
                  )}
                >
                  <p>{b.right.label}</p>
                  {b.voted && (
                    <p className="mt-1 font-mono text-[11px] opacity-90">{rightPct}%</p>
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </section>

      {/* 4. Guess Campus Spot */}
      <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-[#20211F] flex items-center gap-2">
            <MapPin className="h-4 w-4 text-emerald-600" />
            Guess Campus Spot
          </h2>
          <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full">
            Local Daily Puzzle
          </span>
        </div>
        <div className="overflow-hidden rounded-xl border border-[#E7E3DC] relative">
          <img
            src="https://images.unsplash.com/photo-1562774053-701939374585?auto=format&fit=crop&w=900&q=80"
            alt="Guess this campus spot"
            className="h-40 w-full object-cover"
          />
          <span className="absolute bottom-2 left-2 rounded-lg bg-slate-900/80 px-2.5 py-1 text-[11px] font-medium text-white">
            Clue: Best breeze right after 4 PM classes
          </span>
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={spotGuess}
            onChange={(e) => setSpotGuess(e.target.value)}
            placeholder="Your guess (e.g. Academic Courtyard)..."
            className="flex-1 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs focus:border-emerald-500 focus:bg-white focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              setSpotRevealed(true);
              if (spotGuess.trim()) {
                onNotify('Guess locked in! Answer revealed below.');
              }
            }}
            className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <Eye className="h-3.5 w-3.5" />
            Reveal
          </button>
        </div>
        {spotRevealed && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950">
            <span className="font-bold">Answer:</span> West Courtyard & Brick Arcade (outside Academic Block).
          </div>
        )}
      </section>

      {/* 5. Creative Corner */}
      <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-[#20211F] flex items-center gap-2">
              <Feather className="h-4 w-4 text-[#526457]" />
              Creative Corner
            </h2>
            <p className="text-xs text-[#77766F]">
              Poetry, stories, photography, and campus art.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMicModalOpen(true)}
            className="inline-flex items-center gap-1 rounded-full bg-[#526457] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#435348]"
          >
            <Plus className="h-3.5 w-3.5" /> Share
          </button>
        </div>

        <div className="space-y-3">
          {openMic.map((entry) => (
            <article
              key={entry.id}
              className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-4 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <AuthorIdentity
                  isAnonymous={entry.isAnonymous}
                  author={entry.isAnonymous ? undefined : entry.author}
                  timestamp={entry.timestamp}
                  compact
                />
                <span className="rounded-full bg-white border border-[#E7E3DC] px-2.5 py-0.5 text-[10px] font-semibold text-[#526457]">
                  {entry.kind}
                </span>
              </div>
              <h3 className="font-display text-sm font-bold text-[#20211F]">
                {entry.title}
              </h3>
              <p className="whitespace-pre-line text-xs sm:text-sm text-[#1E293B] italic leading-relaxed">
                {entry.content}
              </p>
              {entry.imageUrl && (
                <img
                  src={entry.imageUrl}
                  alt={entry.title}
                  className="h-44 w-full rounded-xl object-cover border border-[#E7E3DC]"
                />
              )}
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => onToggleOpenMicLike(entry.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold transition',
                    entry.likedByMe
                      ? 'bg-rose-50 text-rose-600'
                      : 'bg-white border border-[#E7E3DC] text-[#55544E]'
                  )}
                >
                  <Heart className={cn('h-3.5 w-3.5', entry.likedByMe && 'fill-rose-500')} />
                  {entry.likes}
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <Modal
        open={micModalOpen}
        onClose={() => setMicModalOpen(false)}
        title="Share in Creative Corner"
      >
        <form onSubmit={handleMicSubmit} className="space-y-3">
          <select
            value={micKind}
            onChange={(e) => setMicKind(e.target.value as OpenMicEntry['kind'])}
            className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
          >
            {['Poetry', 'Story', 'Photography', 'Artwork', 'Creative Writing'].map((k) => (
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
              className="rounded-xl bg-[#526457] px-4 py-2 text-xs font-semibold text-white"
            >
              Publish
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
