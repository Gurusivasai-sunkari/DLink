import React from 'react';
import {
  Award,
  BarChart2,
  Calendar,
  CheckCircle2,
  Flame,
  HeartHandshake,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type {
  CampusEvent,
  CampusMood,
  CommunityPost,
  StudyDoubt,
  UserProfile,
} from '../../types';
import { cn } from '../../utils/cn';

const MOOD_LIST: { mood: CampusMood; emoji: string; color: string }[] = [
  { mood: 'Happy', emoji: '😊', color: 'bg-emerald-500' },
  { mood: 'Excited', emoji: '⚡', color: 'bg-amber-500' },
  { mood: 'Chill', emoji: '🎧', color: 'bg-sky-500' },
  { mood: 'Tired', emoji: '☕', color: 'bg-slate-500' },
  { mood: 'Stressed', emoji: '📚', color: 'bg-rose-500' },
  { mood: 'Motivated', emoji: '🚀', color: 'bg-indigo-600' },
];

interface EngagementPageProps {
  user: UserProfile;
  posts: CommunityPost[];
  doubts: StudyDoubt[];
  events: CampusEvent[];
  moodCounts: Record<CampusMood, number>;
  completedChallenges: string[];
  pollVotesCount: number;
  onSelectMood: (mood: CampusMood) => void;
}

export const EngagementPage: React.FC<EngagementPageProps> = ({
  user,
  posts,
  doubts,
  events,
  moodCounts,
  completedChallenges,
  pollVotesCount,
  onSelectMood,
}) => {
  const totalMoodVotes = Object.values(moodCounts).reduce((a, b) => a + b, 0);
  const myPostsCount = posts.filter((p) => !p.isAnonymous && p.author?.id === user.id).length + 2;
  const answersCount = doubts.reduce(
    (sum, d) => sum + d.answers.filter((a) => !a.isAnonymous && a.author?.id === user.id).length,
    3
  );
  const totalContributions =
    myPostsCount + pollVotesCount + answersCount + completedChallenges.length;

  const badges = [
    {
      name: 'First Post',
      desc: 'Shared your first thought on DLink',
      earned: true,
      icon: Sparkles,
    },
    {
      name: 'Helpful Student',
      desc: 'Helped peers in Study Hub & Ask a Senior',
      earned: true,
      icon: HeartHandshake,
    },
    {
      name: 'Study Helper',
      desc: 'Answered academic doubts clearly',
      earned: answersCount >= 3,
      icon: CheckCircle2,
    },
    {
      name: 'Poll Master',
      desc: 'Participated in campus polls',
      earned: pollVotesCount >= 1,
      icon: BarChart2,
    },
    {
      name: 'Community Contributor',
      desc: 'Active across 3+ campus spaces',
      earned: true,
      icon: Award,
    },
    {
      name: 'Challenge Champion',
      desc: 'Completed 2+ Fun Zone daily challenges',
      earned: completedChallenges.length >= 2,
      icon: Flame,
    },
    {
      name: 'Creative Contributor',
      desc: 'Shared stories, memes, or Open Mic art',
      earned: false,
      icon: Sparkles,
    },
  ];

  const topPost = [...posts].sort((a, b) => b.likes - a.likes)[0];

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-50 px-2.5 py-0.5 text-[11px] font-semibold text-violet-700 border border-violet-200">
          <Award className="h-3.5 w-3.5" /> Pillar 04 • Engagement & Campus Pulse
        </span>
        <h1 className="mt-1.5 font-display text-xl sm:text-2xl font-bold text-[#17171B]">
          Meaningful Participation & Weekly Recap
        </h1>
        <p className="text-xs sm:text-sm text-[#525260] mt-0.5">
          Celebrate consistency, peer helpfulness, and collective campus energy—zero toxic leaderboards.
        </p>

        {/* Personal Engagement Overview */}
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          {[
            { label: 'Posts Shared', value: myPostsCount },
            { label: 'Polls Voted', value: pollVotesCount },
            { label: 'Doubts Answered', value: answersCount },
            { label: 'Challenges Done', value: completedChallenges.length },
            { label: 'Total Impact', value: totalContributions },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3 text-center"
            >
              <p className="font-display text-xl font-bold text-indigo-600">
                {stat.value}
              </p>
              <p className="text-[11px] font-medium text-[#525260] mt-0.5">
                {stat.label}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Streak + Campus Mood Meter */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-[#17171B] flex items-center gap-2">
                <Flame className="h-4 w-4 text-amber-500" />
                Participation Streak
              </h2>
              <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-700">
                {user.streakDays} Days
              </span>
            </div>
            <p className="mt-1 text-xs text-[#525260]">
              You’ve shown up for your campus community {user.streakDays} days in a row. Keep your own healthy pace!
            </p>
            <div className="mt-4 grid grid-cols-7 gap-2">
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, i) => {
                const active = i < user.streakDays;
                return (
                  <div
                    key={day}
                    className={cn(
                      'flex flex-col items-center justify-center rounded-xl border py-2.5 text-xs',
                      active
                        ? 'border-indigo-500 bg-indigo-600 text-white font-semibold'
                        : 'border-[#E4E4EA] bg-[#F9F9FB] text-[#7E7E8F]'
                    )}
                  >
                    <span>{day}</span>
                    <span className="mt-1 text-[10px]">{active ? '✓' : '•'}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3 text-xs text-indigo-950">
            <span className="font-semibold">Next Milestone:</span> 1 more active day unlocks the{' '}
            <span className="font-bold">7-Day Steady Spark</span> milestone!
          </div>
        </section>

        {/* Campus Mood Meter */}
        <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-[#17171B]">
                Campus Mood Meter
              </h2>
              <p className="text-[11px] text-[#7E7E8F]">
                Anonymous aggregated pulse across {totalMoodVotes} students
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {MOOD_LIST.map((m) => {
              const selected = user.selectedMood === m.mood;
              return (
                <button
                  key={m.mood}
                  type="button"
                  onClick={() => onSelectMood(m.mood)}
                  className={cn(
                    'flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-semibold transition',
                    selected
                      ? 'border-indigo-600 bg-indigo-50 text-indigo-800'
                      : 'border-[#E4E4EA] bg-[#F9F9FB] text-[#525260] hover:bg-white'
                  )}
                >
                  <span>{m.emoji}</span>
                  <span>{m.mood}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-2 pt-1">
            {MOOD_LIST.map((m) => {
              const count = moodCounts[m.mood];
              const pct = Math.round((count / totalMoodVotes) * 100);
              return (
                <div key={m.mood} className="space-y-1">
                  <div className="flex justify-between text-[11px] font-medium text-[#525260]">
                    <span>
                      {m.emoji} {m.mood}
                    </span>
                    <span className="font-mono">{pct}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={cn('h-full rounded-full transition-all duration-300', m.color)}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Badges & Achievements */}
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-display text-base font-bold text-[#17171B]">
            Badges & Milestones
          </h2>
          <span className="text-xs font-semibold text-indigo-600">
            {badges.filter((b) => b.earned).length}/{badges.length} Earned
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {badges.map((b) => {
            const Icon = b.icon;
            return (
              <div
                key={b.name}
                className={cn(
                  'rounded-xl border p-3.5 transition',
                  b.earned
                    ? 'border-indigo-200 bg-indigo-50/40'
                    : 'border-[#E4E4EA] bg-[#F9F9FB] opacity-70'
                )}
              >
                <div className="flex items-center justify-between">
                  <div
                    className={cn(
                      'flex h-8 w-8 items-center justify-center rounded-lg',
                      b.earned
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-200 text-slate-500'
                    )}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <span
                    className={cn(
                      'text-[10px] font-bold uppercase',
                      b.earned ? 'text-indigo-700' : 'text-[#7E7E8F]'
                    )}
                  >
                    {b.earned ? 'Unlocked' : 'In Progress'}
                  </span>
                </div>
                <p className="mt-2.5 text-xs font-bold text-[#17171B]">{b.name}</p>
                <p className="mt-0.5 text-[11px] text-[#525260]">{b.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Campus Weekly Recap & Community Activity */}
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-[#17171B] flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-indigo-600" />
              Campus Weekly Recap & Highlights
            </h2>
            <p className="text-xs text-[#7E7E8F]">
              What made DLink lively this week
            </p>
          </div>
          <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
            +24% active participation
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-4">
            <p className="text-[11px] font-bold uppercase text-indigo-600">Top Discussion</p>
            <p className="mt-1.5 text-xs font-bold text-[#17171B]">
              {topPost?.title || topPost?.content.slice(0, 60)}
            </p>
            <p className="mt-1 text-[11px] text-[#7E7E8F]">
              {topPost?.likes} reactions • {topPost?.category}
            </p>
          </div>

          <div className="rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-4">
            <p className="text-[11px] font-bold uppercase text-sky-600">Helpful Academic Answer</p>
            <p className="mt-1.5 text-xs font-bold text-[#17171B]">
              Why Linux CFS uses Red-Black Trees over AVL
            </p>
            <p className="mt-1 text-[11px] text-[#7E7E8F]">
              28 student upvotes in Study Hub
            </p>
          </div>

          <div className="rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-4">
            <p className="text-[11px] font-bold uppercase text-emerald-600">Next Big Event</p>
            <p className="mt-1.5 text-xs font-bold text-[#17171B]">
              {events[0]?.title}
            </p>
            <p className="mt-1 text-[11px] text-[#7E7E8F] flex items-center gap-1">
              <Calendar className="h-3 w-3" /> {events[0]?.date} • {events[0]?.time}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
