import React, { useState } from 'react';
import { Calendar, Compass, Gamepad2 } from 'lucide-react';
import type { CampusEvent, OpenMicEntry, UserProfile } from '../types';
import { CalendarPage } from './CalendarPage';
import { FunZonePage } from '../features/fun-zone/FunZonePage';
import { cn } from '../utils/cn';

type DiscoverTab = 'calendar' | 'fun-zone';

interface DiscoverPageProps {
  user: UserProfile;
  initialMode?: string;
  events: CampusEvent[];
  openMic: OpenMicEntry[];
  onToggleEventInterest: (eventId: string) => void;
  onToggleEventReminder: (eventId: string) => void;
  onAddEvent?: (event: CampusEvent) => void;
  onDeleteEvent?: (eventId: string) => void;
  onAddOpenMic: (entry: OpenMicEntry) => void;
  onToggleOpenMicLike: (entryId: string) => void;
  onNotify: (msg: string) => void;
}

export const DiscoverPage: React.FC<DiscoverPageProps> = ({
  user,
  initialMode,
  events,
  openMic,
  onToggleEventInterest,
  onToggleEventReminder,
  onAddEvent,
  onDeleteEvent,
  onAddOpenMic,
  onToggleOpenMicLike,
  onNotify,
}) => {
  const [tab, setTab] = useState<DiscoverTab>(
    initialMode === 'fun-zone' ? 'fun-zone' : 'calendar'
  );

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-[#E5E9F0] bg-white p-4 sm:p-5">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF3FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#1B3B82]">
          <Compass className="h-3.5 w-3.5" /> Discover SRM AP
        </span>
        <h1 className="mt-1.5 font-display text-lg sm:text-xl font-bold text-[#0F172A]">
          Campus Calendar & Fun Zone
        </h1>
        <p className="text-xs text-[#64748B] mt-0.5">
          Explore upcoming SRM AP events, battles, memes, and Creative Corner.
        </p>

        <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] p-1">
          {[
            { id: 'calendar' as const, label: 'Campus Calendar', icon: Calendar },
            { id: 'fun-zone' as const, label: 'Fun Zone', icon: Gamepad2 },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={cn(
                  'inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition',
                  tab === item.id
                    ? 'bg-white text-[#1B3B82] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </section>

      {tab === 'calendar' && (
        <CalendarPage
          user={user}
          events={events}
          onToggleEventInterest={onToggleEventInterest}
          onToggleEventReminder={onToggleEventReminder}
          onAddEvent={onAddEvent}
          onDeleteEvent={onDeleteEvent}
        />
      )}

      {tab === 'fun-zone' && (
        <FunZonePage
          user={user}
          openMic={openMic}
          onAddOpenMic={onAddOpenMic}
          onToggleOpenMicLike={onToggleOpenMicLike}
          onNotify={onNotify}
        />
      )}
    </div>
  );
};
