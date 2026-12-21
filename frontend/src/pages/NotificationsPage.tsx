import { useEffect, useRef, useState } from 'react';
import { BarChart3, Bell, BookOpen, CalendarDays, CheckCheck, Heart, MessageCircle, MoreHorizontal, ShieldCheck, Trash2, Users } from 'lucide-react';
import type { AppNotification, NavSection } from '../types';
import { UserAvatar } from '../components/UserAvatar';
import { getAvatarUrl } from '../constants/avatars';
import { NotificationEmpty } from './NotificationEmpty';
import { cn } from '../utils/cn';
import { useViewState } from '../hooks/useNavigationState';

interface NotificationsPageProps {
  notifications: AppNotification[];
  loadStatus?: 'loading' | 'ready' | 'error';
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => Promise<void>;
  onClearAll: () => Promise<void>;
  onNavigate: (section: NavSection) => void;
}

const categoryIcons = {
  Comments: MessageCircle, Replies: MessageCircle, Likes: Heart, Polls: BarChart3,
  Study: BookOpen, Events: CalendarDays, Community: Users, Moderation: ShieldCheck,
};
const categories = ['All', ...Object.keys(categoryIcons)];
const groupNames = ['Today', 'Yesterday', 'Earlier'] as const;

function notificationDate(value?: string) {
  if (!value) return null;
  // Older API timestamps are UTC even when serialized without an offset.
  const date = new Date(/^\d{4}-\d{2}-\d{2}T[\d:.]+$/.test(value) ? value + 'Z' : value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function timeLabel(date: Date, now: Date) {
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return minutes + 'm';
  if (minutes < 1440) return Math.floor(minutes / 60) + 'h';
  if (minutes < 2880) return '1d';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function NotificationsPage({
  notifications, loadStatus = 'ready', onMarkRead, onMarkAllRead, onClearAll, onNavigate,
}: NotificationsPageProps) {
  const [category, setCategory] = useViewState('notifications:category', 'All');
  const [busy, setBusy] = useState(false);
  const [day, setDay] = useState(() => new Date().toDateString());
  const overflow = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeOutside = (event: Event) => {
      const menu = overflow.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) {
        menu.open = false;
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
    };
  }, []);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const groups: Record<typeof groupNames[number], Array<{ item: AppNotification; date: Date | null }>> = {
    Today: [], Yesterday: [], Earlier: [],
  };

  useEffect(() => {
    const current = new Date();
    const midnight = new Date(current.getFullYear(), current.getMonth(), current.getDate() + 1);
    const timer = window.setTimeout(() => setDay(new Date().toDateString()), midnight.getTime() - current.getTime() + 50);
    return () => window.clearTimeout(timer);
  }, [day]);

  const filters = [...new Set([...categories, ...notifications.map(item => item.category)])];
  const visible = notifications.filter(item => category === 'All' || item.category === category)
    .map(item => ({ item, date: notificationDate(item.createdAt) }))
    .sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0));

  for (const entry of visible) {
    const date = entry.date;
    groups[date && date >= today ? 'Today' : date && date >= yesterday ? 'Yesterday' : 'Earlier'].push(entry);
  }

  async function runBulk(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="min-w-0">
      <div className={cn('rounded-t-2xl border border-[#E7E3DC] bg-white', !visible.length && 'rounded-b-2xl')}>
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 pt-3 sm:px-5 sm:pt-4">
          <h1 className="text-lg font-bold text-[#20211F] sm:text-[22px]">Notifications</h1>
          <div className="flex items-center gap-1">
            <button type="button" disabled={busy || !notifications.some(item => !item.read)}
              onClick={() => void runBulk(onMarkAllRead)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-[#E7E3DC] bg-[#F5F2EC] px-2.5 text-xs font-semibold sm:text-[13px] text-[#20211F] enabled:hover:bg-[#EDE8DF] disabled:opacity-50">
              <CheckCheck className="h-4 w-4" aria-hidden="true" /> Mark all read
            </button>
            <details ref={overflow} className="relative z-10"
              onKeyDown={event => {
                if (event.key === 'Escape' && event.currentTarget.open) {
                  event.currentTarget.open = false;
                  event.currentTarget.querySelector('summary')?.focus();
                }
              }}>
              <summary aria-label="Notification options"
                className="grid h-10 w-9 cursor-pointer list-none place-items-center rounded-lg text-[#20211F] hover:bg-[#F5F2EC] [&::-webkit-details-marker]:hidden">
                <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
              </summary>
              <div className="absolute right-0 top-full mt-1 w-52 max-w-[calc(100vw-2rem)] rounded-xl border border-[#E7E3DC] bg-white p-1 shadow-md">
                <button type="button" disabled={busy || !notifications.length}
                  onClick={() => {
                    if (overflow.current) {
                      overflow.current.open = false;
                      overflow.current.querySelector('summary')?.focus();
                    }
                    if (window.confirm('Clear all notifications from your inbox?')) void runBulk(onClearAll);
                  }}
                  className="flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-semibold text-rose-700 enabled:hover:bg-rose-50 disabled:text-[#77766F]">
                  <Trash2 className="h-4 w-4" aria-hidden="true" /> Clear notifications
                </button>
              </div>
            </details>
          </div>
        </div>

        <div role="group" aria-label="Filter notifications"
          className="mt-2 flex gap-1.5 overflow-x-auto px-3 pb-3 pt-1 [scrollbar-width:none] sm:px-5 sm:[scrollbar-width:thin]">
          {filters.map(filter => (
            <button key={filter} type="button" aria-pressed={category === filter}
              onClick={event => {
                setCategory(filter);
                event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              }}
              className={cn('min-h-8 shrink-0 rounded-full border px-3 text-xs sm:text-[13px] focus-visible:outline-offset-[-2px]',
                category === filter ? 'border-[#20211F] bg-[#20211F] font-semibold text-white'
                  : 'border-[#E7E3DC] bg-[#F5F2EC] text-[#55544E]')}>
              {filter}
            </button>
          ))}
        </div>

      </div>
      {!visible.length ? loadStatus !== 'ready' ? <p role="status" className="px-4 py-8 text-center text-sm text-[#55544E]">{loadStatus === 'loading' ? 'Loading notifications...' : 'Unable to load notifications. Please try again.'}</p> : <NotificationEmpty category={category} /> : (
        <div className="rounded-b-2xl border border-t-0 border-[#E7E3DC] bg-white">
          {groupNames.map(group => groups[group].length > 0 && (
            <section key={group} className="border-b border-[#E7E3DC] last:border-b-0">
              <h2 className="px-3 pb-2 pt-3 text-sm font-bold text-[#55544E] sm:px-5">{group}</h2>
              <ul className="divide-y divide-[#E7E3DC]">
                {groups[group].map(({ item, date }) => {
                  const Icon = categoryIcons[item.category] ?? Bell;
                  const actor = item.publicActor && getAvatarUrl(item.publicActor.avatarId) ? item.publicActor : undefined;
                  const target = item.targetSection === 'notifications' ? undefined : item.targetSection;
                  const row = <>
                    <span className="relative grid h-8 w-10 shrink-0 place-items-center text-[#55544E]">
                      {!item.read && <span aria-hidden="true" className="absolute left-0 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full bg-[#20211F]" />}
                      {actor ? <UserAvatar avatarId={actor.avatarId} initials={actor.initials}
                        avatarColor={actor.avatarColor} alt="" className="ml-2 h-8 w-8" />
                        : <Icon className="ml-2 h-[22px] w-[22px]" aria-hidden="true" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn('block break-words text-sm text-[#20211F]', item.read ? 'font-semibold' : 'font-bold')}>
                        {!item.read && <span className="sr-only">Unread. </span>}{item.title}
                      </span>
                      <span className="mt-0.5 block break-words text-sm text-[#55544E]">{item.body}</span>
                      {!target && !item.read && <span className="sr-only">Mark as read</span>}
                    </span>
                    <span className="shrink-0 text-xs text-[#55544E]">
                      {date ? <time dateTime={date.toISOString()} title={date.toLocaleString()}>{timeLabel(date, now)}</time>
                        : item.timestamp}
                    </span>
                  </>;
                  const layout = 'flex w-full items-start gap-2.5 px-3 py-3 text-left sm:px-5';
                  return <li key={item.id} data-scroll-anchor={'notification:' + item.id} className={cn(
                    'transition-colors motion-reduce:transition-none', !item.read && 'bg-[#F5F2EC]/75'
                  )}>
                    {target || !item.read ? <button type="button"
                      disabled={!target && busy}
                      onClick={() => {
                        if (!item.read && !busy) onMarkRead(item.id);
                        if (target) onNavigate(target);
                      }}
                      className={layout + ' enabled:hover:bg-[#F5F2EC] enabled:active:bg-[#EDE8DF] focus-visible:outline-offset-[-2px]'}>
                      {row}
                    </button> : <div className={layout}>{row}</div>}
                  </li>;
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
