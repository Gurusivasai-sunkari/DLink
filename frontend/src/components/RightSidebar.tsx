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
  Community,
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
  communities: Community[];
  moodCounts: Record<CampusMood, number>;
  onSelectMood: (mood: CampusMood) => void;
  onToggleCommunity: (communityId: string) => void;
  onNavigate: (section: NavSection) => void;
  onSearchTag: (tag: string) => void;
}

export const RightSidebar: React.FC<RightSidebarProps> = ({
  activeSection,
  user,
  events,
  studyGroups,
  communities,
  moodCounts,
  onSelectMood,
  onToggleCommunity,
  onNavigate,
  onSearchTag,
}) => {
  const totalMoods = Object.values(moodCounts).reduce((a, b) => a + b, 0);
  const topMood = (Object.keys(moodCounts) as CampusMood[]).sort(
    (a, b) => moodCounts[b] - moodCounts[a]
  )[0];

  const showTrending = activeSection === 'home' || activeSection === 'communities';
  const showQotd = activeSection === 'home';
  const showMood = activeSection === 'home' || activeSection === 'discover';
  const showEvents =
    activeSection === 'home' ||
    activeSection === 'discover' ||
    activeSection === 'communities';
  const showStreak = activeSection === 'home' || activeSection === 'discover';
  const showCommunities =
    activeSection === 'home' ||
    activeSection === 'communities' ||
    activeSection === 'study-hub';

  if (
    activeSection === 'admin' ||
    activeSection === 'access-denied' ||
    activeSection === 'dev-admin' ||
    activeSection === 'settings' ||
    activeSection === 'profile' ||
    activeSection === 'calendar'
  ) {
    return null;
  }

  return (
    <aside className="hidden xl:flex w-80 shrink-0 flex-col gap-4">
      {/* Daily Streak Card */}
      {showStreak && (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600 border border-amber-200">
                <Flame className="h-4 w-4" />
              </div>
              <div>
                <p className="text-xs font-semibold text-[#0F172A]">
                  {user.streakDays}-Day Campus Streak
                </p>
                <p className="text-[11px] text-[#64748B]">
                  Steady portal engagement
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('discover')}
              className="text-xs font-semibold text-[#1E3A8A] hover:underline"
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
                    ? 'bg-[#1E3A8A] text-white'
                    : 'bg-[#F1F5F9] text-[#64748B]'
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
        <div className="rounded-2xl border border-[#BFDBFE] bg-gradient-to-br from-[#EFF6FF] via-white to-slate-50 p-4">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#1E3A8A] px-2.5 py-0.5 text-[10px] font-semibold text-white">
              <Sparkles className="h-3 w-3" /> Question of the Day
            </span>
            <span className="text-[11px] font-medium text-[#64748B]">142 replies</span>
          </div>
          <p className="mt-2.5 font-display text-sm font-bold text-[#0F172A] leading-snug">
            If you could add one hidden feature to campus overnight, what would it be?
          </p>
          <button
            type="button"
            onClick={() => onNavigate('discover')}
            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-white border border-[#BFDBFE] px-3 py-2 text-xs font-semibold text-[#1E3A8A] hover:bg-[#EFF6FF] transition"
          >
            Answer in Discover <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Campus Mood Meter */}
      {showMood && (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between mb-2.5">
            <div>
              <h4 className="font-display text-sm font-bold text-[#0F172A]">
                Campus Mood Meter
              </h4>
              <p className="text-[11px] text-[#64748B]">
                Top vibe: <span className="font-semibold text-[#1E3A8A]">{topMood}</span> ({totalMoods} check-ins)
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
                      ? 'border-[#1E3A8A] bg-[#EFF6FF] text-[#1E3A8A] font-semibold'
                      : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:border-[#93C5FD]'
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
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between mb-3">
            <h4 className="font-display text-sm font-bold text-[#0F172A]">
              Trending on Campus
            </h4>
            <Hash className="h-4 w-4 text-[#64748B]" />
          </div>
          <div className="space-y-2">
            {TRENDING_TOPICS.map((item) => (
              <button
                key={item.tag}
                type="button"
                onClick={() => onSearchTag(item.tag.replace('#', ''))}
                className="flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left hover:bg-[#F8FAFC] transition"
              >
                <div>
                  <p className="text-xs font-semibold text-[#0F172A]">{item.tag}</p>
                  <p className="text-[11px] text-[#64748B]">{item.posts} campus posts</p>
                </div>
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                    item.trend === 'hot'
                      ? 'bg-rose-50 text-rose-700'
                      : 'bg-[#EFF6FF] text-[#1E3A8A]'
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
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between mb-3">
            <h4 className="font-display text-sm font-bold text-[#0F172A]">
              Upcoming Events
            </h4>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-xs font-semibold text-[#1E3A8A] hover:underline"
            >
              Calendar
            </button>
          </div>
          <div className="space-y-2.5">
            {events.slice(0, 2).map((ev) => (
              <div
                key={ev.id}
                onClick={() => onNavigate('calendar')}
                className="cursor-pointer rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 hover:border-[#93C5FD] transition"
              >
                <div className="flex items-center justify-between text-[11px] font-semibold text-[#1E3A8A]">
                  <span>{ev.date} • {ev.time}</span>
                  <Calendar className="h-3.5 w-3.5" />
                </div>
                <p className="mt-1 text-xs font-semibold text-[#0F172A] line-clamp-1">
                  {ev.title}
                </p>
                <p className="text-[11px] text-[#64748B] mt-0.5">{ev.venue}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Suggested Communities / Study Groups */}
      {showCommunities && (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-center justify-between mb-3">
            <h4 className="font-display text-sm font-bold text-[#0F172A]">
              {activeSection === 'study-hub' ? 'Active Study Groups' : 'Campus Communities'}
            </h4>
            <Users className="h-4 w-4 text-[#64748B]" />
          </div>
          {activeSection === 'study-hub' ? (
            <div className="space-y-2">
              {studyGroups.slice(0, 3).map((g) => (
                <div
                  key={g.id}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5"
                >
                  <p className="text-xs font-semibold text-[#0F172A]">{g.name}</p>
                  <p className="text-[11px] text-[#64748B]">
                    {g.memberCount}/{g.maxMembers} members • {g.schedule}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              {communities.map((comm) => (
                <div
                  key={comm.id}
                  className="flex items-center justify-between gap-2 rounded-xl px-2 py-1.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-[#0F172A]">{comm.name}</p>
                    <p className="text-[11px] text-[#64748B]">{comm.memberCount} members</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleCommunity(comm.id)}
                    className={cn(
                      'shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition',
                      comm.isJoined
                        ? 'bg-[#EFF6FF] text-[#1E3A8A]'
                        : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#1E3A8A] hover:text-white'
                    )}
                  >
                    {comm.isJoined ? 'Joined' : 'Join'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Privacy Notice Card on Communities */}
      {activeSection === 'communities' && (
        <div className="rounded-2xl border border-[#E2E8F0] bg-[#0F172A] p-4 text-white">
          <div className="flex items-center gap-2 text-blue-200 text-xs font-semibold">
            <ShieldCheck className="h-4 w-4" />
            Anonymous Mode Promise
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-300">
            Anonymous posts and group messages hide your public profile from classmates while keeping authorized campus moderation active.
          </p>
        </div>
      )}
    </aside>
  );
};
