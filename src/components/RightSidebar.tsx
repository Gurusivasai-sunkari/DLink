import React from 'react';
import {
  ArrowUpRight,
  Calendar,
  Flame,
  Hash,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import type {
  CampusEvent,
  CampusMood,
  NavSection,
  StudyGroup,
  UserProfile,
} from '../types';
import { TRENDING_TOPICS } from '../data/mockData';
import { cn } from '../utils/cn';

const MOODS: { mood: CampusMood; emoji: string; label: string }[] = [
  { mood: 'Happy', emoji: '😊', label: 'Happy' },
  { mood: 'Excited', emoji: '⚡', label: 'Excited' },
  { mood: 'Chill', emoji: '🎧', label: 'Chill' },
  { mood: 'Tired', emoji: '☕', label: 'Tired' },
  { mood: 'Stressed', emoji: '📚', label: 'Stressed' },
  { mood: 'Motivated', emoji: '🚀', label: 'Motivated' },
];

interface RightSidebarProps {
  activeSection: NavSection;
  user: UserProfile;
  events: CampusEvent[];
  studyGroups: StudyGroup[];
  moodCounts: Record<CampusMood, number>;
  joinedCommunities: string[];
  onSelectMood: (mood: CampusMood) => void;
  onToggleCommunity: (name: string) => void;
  onNavigate: (section: NavSection) => void;
  onSearchTag: (tag: string) => void;
}

export const RightSidebar: React.FC<RightSidebarProps> = ({
  activeSection,
  user,
  events,
  studyGroups,
  moodCounts,
  joinedCommunities,
  onSelectMood,
  onToggleCommunity,
  onNavigate,
  onSearchTag,
}) => {
  const totalMoods = Object.values(moodCounts).reduce((a, b) => a + b, 0);
  const topMood = (Object.keys(moodCounts) as CampusMood[]).sort(
    (a, b) => moodCounts[b] - moodCounts[a]
  )[0];

  const showTrending =
    activeSection === 'home' ||
    activeSection === 'community' ||
    activeSection === 'engagement';
  const showQotd = activeSection === 'home' || activeSection === 'engagement';
  const showMood = activeSection === 'home' || activeSection === 'fun-zone';
  const showEvents =
    activeSection === 'home' ||
    activeSection === 'utilities' ||
    activeSection === 'engagement';
  const showStreak = activeSection === 'home' || activeSection === 'fun-zone';
  const showCommunities =
    activeSection === 'home' ||
    activeSection === 'community' ||
    activeSection === 'study-hub';

  if (
    activeSection === 'admin' ||
    activeSection === 'access-denied' ||
    activeSection === 'dev-admin' ||
    activeSection === 'settings' ||
    activeSection === 'profile'
  ) {
    return null;
  }

  return (
    <aside className="hidden xl:flex w-80 shrink-0 flex-col gap-4">
      {/* Daily Streak Card */}
      {showStreak && (
        <div className="rounded-2xl border border-[#E4E4EA] bg-white p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600 border border-amber-100">
                <Flame className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xs font-semibold text-[#17171B]">
                  {user.streakDays}-Day Campus Streak
                </p>
                <p className="text-[11px] text-[#7E7E8F]">
                  Consistent & healthy participation
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('engagement')}
              className="text-xs font-semibold text-indigo-600 hover:underline"
            >
              View
            </button>
          </div>
          <div className="mt-3 grid grid-cols-7 gap-1.5">
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
              <div
                key={i}
                className={cn(
                  'flex h-7 items-center justify-center rounded-lg text-[11px] font-semibold',
                  i < user.streakDays
                    ? 'bg-indigo-600 text-white'
                    : 'bg-[#F3F3F7] text-[#7E7E8F]'
                )}
              >
                {d}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Question of the Day */}
      {showQotd && (
        <div className="rounded-2xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50/90 via-white to-violet-50/70 p-4">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-600 px-2.5 py-0.5 text-[10px] font-semibold text-white">
              <Sparkles className="h-3 w-3" /> Question of the Day
            </span>
            <span className="text-[11px] font-medium text-[#7E7E8F]">142 replies</span>
          </div>
          <p className="mt-2.5 font-display text-sm font-bold text-[#17171B] leading-snug">
            If you could add one hidden feature to campus overnight, what would it be?
          </p>
          <button
            type="button"
            onClick={() => onNavigate('fun-zone')}
            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-white border border-indigo-200 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 transition"
          >
            Answer in Fun Zone <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Campus Mood Meter */}
      {showMood && (
        <div className="rounded-2xl border border-[#E4E4EA] bg-white p-4">
          <div className="flex items-center justify-between mb-2.5">
            <div>
              <h4 className="font-display text-sm font-bold text-[#17171B]">
                Campus Mood Meter
              </h4>
              <p className="text-[11px] text-[#7E7E8F]">
                Top vibe: <span className="font-semibold text-indigo-600">{topMood}</span> ({totalMoods} check-ins)
              </p>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {MOODS.map((m) => {
              const selected = user.selectedMood === m.mood;
              return (
                <button
                  key={m.mood}
                  type="button"
                  onClick={() => onSelectMood(m.mood)}
                  className={cn(
                    'flex flex-col items-center gap-0.5 rounded-xl border px-2 py-2 text-xs transition',
                    selected
                      ? 'border-indigo-500 bg-indigo-50 text-indigo-900 font-semibold'
                      : 'border-[#E4E4EA] bg-[#F9F9FB] text-[#525260] hover:border-indigo-200'
                  )}
                >
                  <span className="text-base">{m.emoji}</span>
                  <span className="text-[11px]">{m.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Trending on Campus */}
      {showTrending && (
        <div className="rounded-2xl border border-[#E4E4EA] bg-white p-4">
          <div className="flex items-center justify-between mb-3">
            <h4 className="font-display text-sm font-bold text-[#17171B]">
              Trending on Campus
            </h4>
            <Hash className="h-4 w-4 text-[#7E7E8F]" />
          </div>
          <div className="space-y-2">
            {TRENDING_TOPICS.map((item) => (
              <button
                key={item.tag}
                type="button"
                onClick={() => onSearchTag(item.tag.replace('#', ''))}
                className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left hover:bg-[#F9F9FB] transition"
              >
                <div>
                  <p className="text-xs font-semibold text-[#17171B]">{item.tag}</p>
                  <p className="text-[11px] text-[#7E7E8F]">{item.posts} campus posts</p>
                </div>
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    item.trend === 'hot'
                      ? 'bg-rose-50 text-rose-600'
                      : 'bg-indigo-50 text-indigo-600'
                  )}
                >
                  {item.trend === 'hot' ? 'Buzzing' : 'Rising'}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Upcoming Events */}
      {showEvents && (
        <div className="rounded-2xl border border-[#E4E4EA] bg-white p-4">
          <div className="flex items-center justify-between mb-3">
            <h4 className="font-display text-sm font-bold text-[#17171B]">
              Upcoming Events
            </h4>
            <button
              type="button"
              onClick={() => onNavigate('utilities')}
              className="text-xs font-semibold text-indigo-600 hover:underline"
            >
              See all
            </button>
          </div>
          <div className="space-y-2.5">
            {events.slice(0, 2).map((ev) => (
              <div
                key={ev.id}
                onClick={() => onNavigate('utilities')}
                className="cursor-pointer rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-3 hover:border-indigo-200 transition"
              >
                <div className="flex items-center justify-between text-[11px] font-semibold text-indigo-600">
                  <span>{ev.countdown}</span>
                  <Calendar className="h-3.5 w-3.5" />
                </div>
                <p className="mt-1 text-xs font-semibold text-[#17171B] line-clamp-1">
                  {ev.title}
                </p>
                <p className="text-[11px] text-[#7E7E8F] mt-0.5">{ev.dateLabel}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Suggested Communities / Study Groups */}
      {showCommunities && (
        <div className="rounded-2xl border border-[#E4E4EA] bg-white p-4">
          <div className="flex items-center justify-between mb-3">
            <h4 className="font-display text-sm font-bold text-[#17171B]">
              {activeSection === 'study-hub' ? 'Active Study Groups' : 'Campus Clubs'}
            </h4>
            <Users className="h-4 w-4 text-[#7E7E8F]" />
          </div>
          {activeSection === 'study-hub' ? (
            <div className="space-y-2">
              {studyGroups.slice(0, 3).map((g) => (
                <div
                  key={g.id}
                  className="rounded-xl border border-[#EFEFF4] bg-[#F9F9FB] p-2.5"
                >
                  <p className="text-xs font-semibold text-[#17171B]">{g.name}</p>
                  <p className="text-[11px] text-[#7E7E8F]">
                    {g.memberCount}/{g.maxMembers} members • {g.schedule}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              {['Coding Club', 'Photography', 'Entrepreneurship', 'Music & Lit'].map(
                (club) => {
                  const joined = joinedCommunities.includes(club);
                  return (
                    <div
                      key={club}
                      className="flex items-center justify-between rounded-xl px-2 py-1.5"
                    >
                      <span className="text-xs font-medium text-[#17171B]">{club}</span>
                      <button
                        type="button"
                        onClick={() => onToggleCommunity(club)}
                        className={cn(
                          'rounded-lg px-2.5 py-1 text-[11px] font-semibold transition',
                          joined
                            ? 'bg-indigo-50 text-indigo-700'
                            : 'bg-[#F3F3F7] text-[#525260] hover:bg-indigo-600 hover:text-white'
                        )}
                      >
                        {joined ? 'Joined' : 'Join'}
                      </button>
                    </div>
                  );
                }
              )}
            </div>
          )}
        </div>
      )}

      {/* Privacy Notice Card on Community */}
      {activeSection === 'community' && (
        <div className="rounded-2xl border border-[#E4E4EA] bg-slate-900 p-4 text-white">
          <div className="flex items-center gap-2 text-indigo-300 text-xs font-semibold">
            <ShieldCheck className="h-4 w-4" />
            Anonymous Mode Promise
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-300">
            Choosing Anonymous Mode hides your name, handle, photo, department, and year
            across posts and replies. Keep discussions kind and respectful.
          </p>
        </div>
      )}
    </aside>
  );
};
