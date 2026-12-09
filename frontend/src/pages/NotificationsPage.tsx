import React, { useState } from 'react';
import { Bell, CheckCheck, Trash2 } from 'lucide-react';
import type { AppNotification, NavSection } from '../types';
import { cn } from '../utils/cn';

interface NotificationsPageProps {
  notifications: AppNotification[];
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onClearAll: () => void;
  onNavigate: (section: NavSection) => void;
}

export const NotificationsPage: React.FC<NotificationsPageProps> = ({
  notifications,
  onMarkRead,
  onMarkAllRead,
  onClearAll,
  onNavigate,
}) => {
  const [catFilter, setCatFilter] = useState<'All' | AppNotification['category']>('All');

  const categories: Array<'All' | AppNotification['category']> = [
    'All',
    'Comments',
    'Polls',
    'Study',
    'Events',
    'Community',
    'Moderation',
  ];

  const filtered = notifications.filter((n) =>
    catFilter === 'All' ? true : n.category === catFilter
  );

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-[#E4E4EA] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-xl font-bold text-[#17171B] flex items-center gap-2">
              <Bell className="h-5 w-5 text-indigo-600" />
              Notifications
            </h1>
            <p className="text-xs text-[#525260] mt-0.5">
              Activity across your posts, doubts, polls, and events. Anonymous contributors remain unlinked.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onMarkAllRead}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-1.5 text-xs font-semibold text-[#17171B] hover:bg-slate-100"
            >
              <CheckCheck className="h-3.5 w-3.5" /> Mark all read
            </button>
            <button
              type="button"
              onClick={onClearAll}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4E4EA] px-3 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" /> Clear
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setCatFilter(c)}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-medium transition',
                catFilter === c
                  ? 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-[#E4E4EA] bg-[#F9F9FB] text-[#525260]'
              )}
            >
              {c}
            </button>
          ))}
        </div>
      </section>

      <div className="space-y-2.5">
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-[#E4E4EA] bg-white p-8 text-center text-xs text-[#7E7E8F]">
            You’re all caught up! No notifications in this category.
          </div>
        ) : (
          filtered.map((n) => (
            <div
              key={n.id}
              onClick={() => {
                onMarkRead(n.id);
                onNavigate(n.targetSection);
              }}
              className={cn(
                'cursor-pointer rounded-2xl border p-4 transition flex items-start justify-between gap-3',
                n.read
                  ? 'border-[#E4E4EA] bg-white'
                  : 'border-indigo-200 bg-indigo-50/40'
              )}
            >
              <div>
                <div className="flex items-center gap-2">
                  {!n.read && (
                    <span className="h-2 w-2 rounded-full bg-indigo-600 shrink-0" />
                  )}
                  <span className="rounded-md bg-white border border-[#E4E4EA] px-2 py-0.5 text-[10px] font-semibold text-[#525260]">
                    {n.category}
                  </span>
                  <span className="text-[11px] text-[#7E7E8F]">{n.timestamp}</span>
                </div>
                <p className="mt-1.5 text-sm font-semibold text-[#17171B]">{n.title}</p>
                <p className="mt-0.5 text-xs text-[#525260]">{n.body}</p>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onMarkRead(n.id);
                }}
                className="shrink-0 text-[11px] font-semibold text-indigo-600 hover:underline"
              >
                {n.read ? 'Read' : 'Mark read'}
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
