import React, { useState } from 'react';
import {
  CheckCircle2,
  Dices,
  Eye,
  Flame,
  Gamepad2,
  Grid3X3,
  Laugh,
  MapPin,
  Send,
  Sparkles,
  Swords,
  VenetianMask,
  Zap,
} from 'lucide-react';
import type { UserProfile } from '../../types';
import { BINGO_TILES, DAILY_CHALLENGES } from '../../data/mockData';
import { AnonymousModeToggle } from '../anonymous-system/IdentityBadge';
import { cn } from '../../utils/cn';

interface FunZonePageProps {
  user: UserProfile;
  completedChallenges: string[];
  onCompleteChallenge: (id: string, title: string) => void;
  bingoChecked: number[];
  onToggleBingoTile: (index: number) => void;
  onNotify: (msg: string) => void;
}

const MYSTERY_PROMPTS = [
  'What is a tiny campus rumor you secretly hope is true?',
  'If your college major was a coffee order, what would it be?',
  'Which professor quote lives rent-free in your head?',
  'What song instantly reminds you of walking across campus at 6 PM?',
];

export const FunZonePage: React.FC<FunZonePageProps> = ({
  user,
  completedChallenges,
  onCompleteChallenge,
  bingoChecked,
  onToggleBingoTile,
  onNotify,
}) => {
  // Question of the day
  const [qotdAnon, setQotdAnon] = useState(user.defaultAnonymous);
  const [qotdInput, setQotdInput] = useState('');
  const [qotdResponses, setQotdResponses] = useState([
    {
      id: 'q-1',
      authorLabel: 'Anonymous Student',
      isAnonymous: true,
      text: 'Secret underground slide from Hostel Block B straight to Lecture Hall 101.',
      likes: 41,
    },
    {
      id: 'q-2',
      authorLabel: 'Diya Krishnan',
      isAnonymous: false,
      text: '24/7 rooftop hammock garden with fast Wi-Fi and fairy lights.',
      likes: 29,
    },
  ]);

  // Meme of the day
  const [memeReactions, setMemeReactions] = useState({ laugh: 134, fire: 62, skull: 48 });
  const [myMemeReaction, setMyMemeReaction] = useState<string | null>(null);
  const [memeCaption, setMemeCaption] = useState('');
  const [showMemeForm, setShowMemeForm] = useState(false);

  // Poll Battles
  const [battles, setBattles] = useState([
    {
      id: 'b-1',
      title: 'Which is better?',
      left: { label: 'Morning Classes (8:30 AM)', votes: 68 },
      right: { label: 'Afternoon Classes (2:00 PM)', votes: 214 },
      voted: '' as '' | 'left' | 'right',
    },
    {
      id: 'b-2',
      title: 'Exam Night Fuel?',
      left: { label: 'Hostel Maggi + Chai', votes: 195 },
      right: { label: 'Iced Americano', votes: 109 },
      voted: '' as '' | 'left' | 'right',
    },
  ]);

  // Mystery Box
  const [mysteryIdx, setMysteryIdx] = useState(0);
  const [mysteryAnswer, setMysteryAnswer] = useState('');
  const [mysteryAnon, setMysteryAnon] = useState(true);
  const [mysteryEntries, setMysteryEntries] = useState<
    { id: string; text: string; author: string }[]
  >([
    {
      id: 'm-1',
      text: '"This will not come in the exam" -> immediately appears as Q1 worth 15 marks.',
      author: 'Anonymous Student',
    },
  ]);

  // Hot Takes
  const [hotTakeInput, setHotTakeInput] = useState('');
  const [hotTakeAnon, setHotTakeAnon] = useState(true);
  const [hotTakes, setHotTakes] = useState([
    {
      id: 'ht-1',
      text: 'Group projects are actually fun when everyone uses a shared Kanban board on day one.',
      isAnonymous: true,
      authorLabel: 'Anonymous Student',
      agree: 54,
      disagree: 89,
      myVote: '' as '' | 'agree' | 'disagree',
    },
    {
      id: 'ht-2',
      text: 'The North Gate juice stall mango shake beats every café drink near campus.',
      isAnonymous: false,
      authorLabel: 'Rohan Kulkarni',
      agree: 112,
      disagree: 18,
      myVote: '' as '' | 'agree' | 'disagree',
    },
  ]);

  // Guess the Campus Spot
  const [spotGuess, setSpotGuess] = useState('');
  const [spotRevealed, setSpotRevealed] = useState(false);

  const handleQotdSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!qotdInput.trim()) return;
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
    onCompleteChallenge('ch-1', 'Answer today’s Question of the Day');
  };

  const handleVoteBattle = (battleId: string, side: 'left' | 'right') => {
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
    onCompleteChallenge('ch-2', 'Vote in a College Poll Battle');
  };

  const handleMysterySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!mysteryAnswer.trim()) return;
    setMysteryEntries((prev) => [
      {
        id: `m-${Date.now()}`,
        text: mysteryAnswer.trim(),
        author: mysteryAnon ? 'Anonymous Student' : user.displayName,
      },
      ...prev,
    ]);
    setMysteryAnswer('');
    onNotify('Mystery Box answer dropped!');
  };

  const handleHotTakeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hotTakeInput.trim()) return;
    setHotTakes((prev) => [
      {
        id: `ht-${Date.now()}`,
        text: hotTakeInput.trim(),
        isAnonymous: hotTakeAnon,
        authorLabel: hotTakeAnon ? 'Anonymous Student' : user.displayName,
        agree: 1,
        disagree: 0,
        myVote: 'agree',
      },
      ...prev,
    ]);
    setHotTakeInput('');
    onNotify(hotTakeAnon ? 'Anonymous hot take published!' : 'Hot take published!');
  };

  const handleReactMeme = (key: 'laugh' | 'fire' | 'skull') => {
    if (myMemeReaction === key) return;
    setMemeReactions((prev) => {
      const next = { ...prev };
      if (myMemeReaction) {
        next[myMemeReaction as 'laugh' | 'fire' | 'skull'] -= 1;
      }
      next[key] += 1;
      return next;
    });
    setMyMemeReaction(key);
  };

  return (
    <div className="space-y-6">
      {/* Playful Vibrant Header */}
      <section className="relative overflow-hidden rounded-2xl border border-amber-200/80 bg-gradient-to-br from-amber-50 via-white to-rose-50/70 p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 border border-amber-300/60">
              <Gamepad2 className="h-3.5 w-3.5" /> Pillar 02 • Fun Zone
            </span>
            <h1 className="mt-2 font-display text-xl sm:text-2xl font-extrabold text-[#17171B]">
              Campus Unplugged, Memes & Daily Vibes
            </h1>
            <p className="text-xs sm:text-sm text-[#525260] mt-0.5">
              Polls, bingo, hot takes, mystery prompts, and campus humor—jump in publicly or anonymously.
            </p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-white/80 px-3.5 py-2 text-right shrink-0">
            <p className="text-[11px] font-medium text-[#7E7E8F]">Bingo Progress</p>
            <p className="font-display text-lg font-bold text-amber-600">
              {bingoChecked.length}/{BINGO_TILES.length} tiles
            </p>
          </div>
        </div>
      </section>

      {/* Row 1: Question of the Day + Meme of the Day */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Question of the Day */}
        <section className="rounded-2xl border border-indigo-200 bg-white p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-600 px-2.5 py-0.5 text-[10px] font-bold text-white">
                <Sparkles className="h-3 w-3" /> Question of the Day
              </span>
              <span className="text-xs font-medium text-[#7E7E8F]">
                {140 + qotdResponses.length} responses
              </span>
            </div>
            <h2 className="mt-3 font-display text-base font-bold text-[#17171B]">
              If you could add one hidden feature to campus overnight, what would it be?
            </h2>

            <div className="mt-3 space-y-2 max-h-44 overflow-y-auto pr-1">
              {qotdResponses.map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3 text-xs"
                >
                  <div className="flex items-center justify-between text-[11px] text-[#7E7E8F] mb-1">
                    <span className="font-semibold text-[#17171B] flex items-center gap-1">
                      {r.isAnonymous && <VenetianMask className="h-3 w-3 text-indigo-600" />}
                      {r.authorLabel}
                    </span>
                    <span>❤️ {r.likes}</span>
                  </div>
                  <p className="text-[#2F2F38]">{r.text}</p>
                </div>
              ))}
            </div>
          </div>

          <form onSubmit={handleQotdSubmit} className="mt-4 space-y-2 border-t border-[#F0F0F5] pt-3">
            <AnonymousModeToggle
              isAnonymous={qotdAnon}
              onChange={setQotdAnon}
              label="Answer as"
              compact
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={qotdInput}
                onChange={(e) => setQotdInput(e.target.value)}
                placeholder="Drop your answer..."
                className="flex-1 rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-2 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={!qotdInput.trim()}
                className="rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </form>
        </section>

        {/* Meme of the Day */}
        <section className="rounded-2xl border border-rose-200/80 bg-white p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500 px-2.5 py-0.5 text-[10px] font-bold text-white">
                <Laugh className="h-3 w-3" /> Meme of the Day
              </span>
              <button
                type="button"
                onClick={() => setShowMemeForm((v) => !v)}
                className="text-xs font-semibold text-rose-600 hover:underline"
              >
                {showMemeForm ? 'Close' : '+ Submit Meme'}
              </button>
            </div>

            {showMemeForm ? (
              <div className="mt-3 rounded-xl border border-rose-100 bg-rose-50/50 p-3.5 space-y-2.5">
                <p className="text-xs font-semibold text-[#17171B]">
                  Pitch tomorrow’s Meme of the Day
                </p>
                <textarea
                  rows={3}
                  value={memeCaption}
                  onChange={(e) => setMemeCaption(e.target.value)}
                  placeholder="Write your meme caption or template idea..."
                  className="w-full rounded-lg border border-[#E4E4EA] bg-white p-2.5 text-xs focus:border-rose-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!memeCaption.trim()) return;
                    setMemeCaption('');
                    setShowMemeForm(false);
                    onNotify('Meme submitted to Fun Zone curation!');
                  }}
                  className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  Submit Meme
                </button>
              </div>
            ) : (
              <div className="mt-3 rounded-xl border border-[#EFEFF4] bg-slate-900 p-4 text-white">
                <p className="text-[11px] uppercase tracking-wider text-amber-300 font-semibold">
                  POV: 11:57 PM Portal Submission
                </p>
                <p className="mt-2 font-display text-base font-bold leading-snug">
                  “The file uploaded in 0.4 seconds, now I’m staring at the ‘Submitted’ badge like I just defused a bomb.”
                </p>
                <div className="mt-3 rounded-lg bg-slate-800/80 px-3 py-2 text-xs text-slate-300">
                  Submitted by <span className="font-semibold text-white">Anonymous Student</span> • 6h ago
                </div>
              </div>
            )}
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-[#F0F0F5] pt-3">
            <div className="flex items-center gap-2">
              {[
                { key: 'laugh' as const, emoji: '😂', count: memeReactions.laugh },
                { key: 'fire' as const, emoji: '🔥', count: memeReactions.fire },
                { key: 'skull' as const, emoji: '💀', count: memeReactions.skull },
              ].map((btn) => (
                <button
                  key={btn.key}
                  type="button"
                  onClick={() => handleReactMeme(btn.key)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition',
                    myMemeReaction === btn.key
                      ? 'border-rose-400 bg-rose-50 text-rose-700'
                      : 'border-[#E4E4EA] bg-[#F9F9FB] text-[#525260] hover:bg-white'
                  )}
                >
                  <span>{btn.emoji}</span>
                  <span>{btn.count}</span>
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Row 2: College Poll Battles + Daily Challenges */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-[#17171B] flex items-center gap-2">
              <Swords className="h-4 w-4 text-indigo-600" />
              College Poll Battles
            </h2>
            <span className="text-[11px] font-semibold text-indigo-600">Live Campus Vote</span>
          </div>

          {battles.map((b) => {
            const total = b.left.votes + b.right.votes;
            const leftPct = Math.round((b.left.votes / total) * 100);
            const rightPct = 100 - leftPct;
            return (
              <div
                key={b.id}
                className="rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-[#17171B]">{b.title}</p>
                  <span className="text-[11px] text-[#7E7E8F]">{total} votes</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleVoteBattle(b.id, 'left')}
                    className={cn(
                      'rounded-xl border p-2.5 text-left text-xs transition',
                      b.voted === 'left'
                        ? 'border-indigo-600 bg-indigo-600 text-white font-semibold'
                        : 'border-[#E4E4EA] bg-white text-[#17171B] hover:border-indigo-300'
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
                        ? 'border-violet-600 bg-violet-600 text-white font-semibold'
                        : 'border-[#E4E4EA] bg-white text-[#17171B] hover:border-violet-300'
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

        {/* Daily Challenges */}
        <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-[#17171B] flex items-center gap-2">
              <Zap className="h-4 w-4 text-amber-500" />
              Daily Challenges
            </h2>
            <span className="text-xs font-semibold text-amber-700 bg-amber-50 px-2.5 py-0.5 rounded-full">
              {completedChallenges.length}/{DAILY_CHALLENGES.length} Done
            </span>
          </div>
          <div className="space-y-2">
            {DAILY_CHALLENGES.map((ch) => {
              const done = completedChallenges.includes(ch.id);
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => onCompleteChallenge(ch.id, ch.title)}
                  className={cn(
                    'flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition',
                    done
                      ? 'border-emerald-200 bg-emerald-50/60'
                      : 'border-[#E4E4EA] bg-[#F9F9FB] hover:border-indigo-300'
                  )}
                >
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2
                      className={cn(
                        'h-4 w-4 shrink-0',
                        done ? 'text-emerald-600' : 'text-slate-300'
                      )}
                    />
                    <div>
                      <p
                        className={cn(
                          'text-xs font-semibold',
                          done ? 'text-emerald-950 line-through' : 'text-[#17171B]'
                        )}
                      >
                        {ch.title}
                      </p>
                      <p className="text-[11px] text-[#7E7E8F]">{ch.category}</p>
                    </div>
                  </div>
                  <span className="rounded-lg bg-white border border-[#E4E4EA] px-2 py-0.5 text-[11px] font-bold text-indigo-600">
                    +{ch.points} pts
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Row 3: Campus Bingo Interactive Board */}
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="font-display text-base font-bold text-[#17171B] flex items-center gap-2">
              <Grid3X3 className="h-4 w-4 text-indigo-600" />
              Campus Bingo — Semester Edition
            </h2>
            <p className="text-xs text-[#7E7E8F]">
              Tap the college moments you’ve experienced this semester.
            </p>
          </div>
          {bingoChecked.length >= 4 && (
            <span className="rounded-full bg-indigo-600 px-3 py-1 text-xs font-bold text-white">
              🎉 {bingoChecked.length} Marked!
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {BINGO_TILES.map((tile, idx) => {
            const marked = bingoChecked.includes(idx);
            return (
              <button
                key={idx}
                type="button"
                onClick={() => onToggleBingoTile(idx)}
                className={cn(
                  'flex min-h-[76px] flex-col justify-between rounded-xl border p-3 text-left text-xs transition',
                  marked
                    ? 'border-indigo-500 bg-indigo-600 text-white shadow-xs'
                    : 'border-[#E4E4EA] bg-[#F9F9FB] text-[#2F2F38] hover:border-indigo-300 hover:bg-white'
                )}
              >
                <span className="font-medium leading-snug">{tile}</span>
                <span
                  className={cn(
                    'mt-2 text-[10px] font-bold uppercase tracking-wider',
                    marked ? 'text-indigo-100' : 'text-[#7E7E8F]'
                  )}
                >
                  {marked ? '✓ Stamped' : 'Tap to mark'}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Row 4: Mystery Question Box + Guess the Campus Spot */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Mystery Question Box */}
        <section className="rounded-2xl border border-violet-200 bg-gradient-to-br from-violet-50/70 to-white p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-[#17171B] flex items-center gap-2">
              <Dices className="h-4 w-4 text-violet-600" />
              Mystery Question Box
            </h2>
            <button
              type="button"
              onClick={() => setMysteryIdx((i) => (i + 1) % MYSTERY_PROMPTS.length)}
              className="rounded-lg border border-violet-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-violet-700 hover:bg-violet-50"
            >
              Shuffle Prompt
            </button>
          </div>
          <p className="rounded-xl bg-white border border-violet-100 p-3.5 text-sm font-semibold text-[#17171B]">
            “{MYSTERY_PROMPTS[mysteryIdx]}”
          </p>
          <form onSubmit={handleMysterySubmit} className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#525260] font-medium">Submit anonymously?</span>
              <button
                type="button"
                onClick={() => setMysteryAnon((v) => !v)}
                className={cn(
                  'rounded-full px-2.5 py-0.5 text-[11px] font-semibold border',
                  mysteryAnon
                    ? 'bg-slate-900 text-indigo-200 border-slate-900'
                    : 'bg-white text-slate-700 border-[#E4E4EA]'
                )}
              >
                {mysteryAnon ? 'Anonymous Student' : user.displayName}
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={mysteryAnswer}
                onChange={(e) => setMysteryAnswer(e.target.value)}
                placeholder="Type your response..."
                className="flex-1 rounded-xl border border-[#E4E4EA] bg-white px-3 py-2 text-xs focus:border-violet-400 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!mysteryAnswer.trim()}
                className="rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-40"
              >
                Drop
              </button>
            </div>
          </form>
          <div className="space-y-1.5 pt-1">
            {mysteryEntries.slice(0, 2).map((entry) => (
              <div key={entry.id} className="rounded-lg bg-white/90 border border-[#EFEFF4] px-3 py-2 text-xs">
                <span className="font-semibold text-violet-700">{entry.author}: </span>
                <span className="text-[#2F2F38]">{entry.text}</span>
              </div>
            ))}
          </div>
        </section>

        {/* Guess the Campus Spot */}
        <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-[#17171B] flex items-center gap-2">
              <MapPin className="h-4 w-4 text-emerald-600" />
              Guess the Campus Spot
            </h2>
            <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full">
              Daily Clue
            </span>
          </div>
          <div className="overflow-hidden rounded-xl border border-[#E4E4EA] relative">
            <img
              src="https://images.unsplash.com/photo-1562774053-701939374585?auto=format&fit=crop&w=900&q=80"
              alt="Guess this campus spot"
              className="h-36 w-full object-cover"
            />
            <span className="absolute bottom-2 left-2 rounded-lg bg-slate-900/75 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-xs">
              Clue: Best breeze right after 4 PM classes
            </span>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={spotGuess}
              onChange={(e) => setSpotGuess(e.target.value)}
              placeholder="Your guess (e.g. Old Quad)..."
              className="flex-1 rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-2 text-xs focus:border-emerald-400 focus:bg-white focus:outline-none"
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
              <span className="font-bold">Answer:</span> Heritage Brick Arcade & West Courtyard (next to the Architecture Studio). 68% of students guessed it!
            </div>
          )}
        </section>
      </div>

      {/* Row 5: Hot Takes */}
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-[#17171B] flex items-center gap-2">
            <Flame className="h-4 w-4 text-orange-500" />
            Campus Hot Takes
          </h2>
          <span className="text-xs text-[#7E7E8F]">Share unpopular opinions respectfully</span>
        </div>

        <form onSubmit={handleHotTakeSubmit} className="space-y-2 rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3.5">
          <AnonymousModeToggle
            isAnonymous={hotTakeAnon}
            onChange={setHotTakeAnon}
            label="Hot take identity"
            compact
          />
          <div className="flex gap-2">
            <input
              type="text"
              value={hotTakeInput}
              onChange={(e) => setHotTakeInput(e.target.value)}
              placeholder="Drop a bold campus opinion..."
              className="flex-1 rounded-xl border border-[#E4E4EA] bg-white px-3.5 py-2 text-xs focus:border-indigo-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!hotTakeInput.trim()}
              className="rounded-xl bg-orange-600 px-4 py-2 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-40"
            >
              Post Take
            </button>
          </div>
        </form>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {hotTakes.map((ht) => (
            <div key={ht.id} className="rounded-xl border border-[#E4E4EA] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#17171B] flex items-center gap-1.5">
                  {ht.isAnonymous && <VenetianMask className="h-3.5 w-3.5 text-indigo-600" />}
                  {ht.authorLabel}
                </span>
                <span className="rounded-full bg-orange-50 px-2 py-0.5 text-[10px] font-bold text-orange-700">
                  Hot Take
                </span>
              </div>
              <p className="text-sm font-medium text-[#17171B]">“{ht.text}”</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setHotTakes((prev) =>
                      prev.map((item) =>
                        item.id === ht.id && item.myVote !== 'agree'
                          ? {
                              ...item,
                              agree: item.agree + 1,
                              disagree: item.myVote === 'disagree' ? item.disagree - 1 : item.disagree,
                              myVote: 'agree',
                            }
                          : item
                      )
                    )
                  }
                  className={cn(
                    'flex-1 rounded-lg border py-1.5 text-xs font-semibold transition',
                    ht.myVote === 'agree'
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                      : 'border-[#E4E4EA] text-[#525260] hover:bg-slate-50'
                  )}
                >
                  Agree ({ht.agree})
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setHotTakes((prev) =>
                      prev.map((item) =>
                        item.id === ht.id && item.myVote !== 'disagree'
                          ? {
                              ...item,
                              disagree: item.disagree + 1,
                              agree: item.myVote === 'agree' ? item.agree - 1 : item.agree,
                              myVote: 'disagree',
                            }
                          : item
                      )
                    )
                  }
                  className={cn(
                    'flex-1 rounded-lg border py-1.5 text-xs font-semibold transition',
                    ht.myVote === 'disagree'
                      ? 'border-rose-500 bg-rose-50 text-rose-700'
                      : 'border-[#E4E4EA] text-[#525260] hover:bg-slate-50'
                  )}
                >
                  Disagree ({ht.disagree})
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};
