import React, { useState } from 'react';
import {
  BellRing,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import type { CampusEvent, UserProfile } from '../types';
import { isAdminRole } from '../features/auth/roleAccess';
import { Modal } from '../components/Modal';
import { cn } from '../utils/cn';

const EVENT_CATEGORIES: Array<'All' | CampusEvent['category']> = [
  'All',
  'Academic',
  'Workshop',
  'Competition',
  'Cultural',
  'Club Event',
  'Talk',
];

function getCountdownLabel(dateStr: string): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(target.getTime())) return 'Upcoming';
  const diffDays = Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  if (diffDays > 1) return `In ${diffDays} days`;
  return 'Past event';
}

interface CalendarPageProps {
  user: UserProfile;
  events: CampusEvent[];
  onToggleEventInterest: (eventId: string) => void;
  onToggleEventReminder: (eventId: string) => void;
  onAddEvent?: (event: CampusEvent) => void;
  onDeleteEvent?: (eventId: string) => void;
}

export const CalendarPage: React.FC<CalendarPageProps> = ({
  user,
  events,
  onToggleEventInterest,
  onToggleEventReminder,
  onAddEvent,
  onDeleteEvent,
}) => {
  const [currentMonth, setCurrentMonth] = useState(() => new Date(2026, 11, 1)); // Dec 2026
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [catFilter, setCatFilter] = useState<'All' | CampusEvent['category']>('All');
  const [createOpen, setCreateOpen] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState('2026-12-18');
  const [time, setTime] = useState('4:00 PM – 6:00 PM');
  const [venue, setVenue] = useState('Main Auditorium');
  const [category, setCategory] = useState<CampusEvent['category']>('Academic');

  const isStaff = isAdminRole(user.role);

  const year = currentMonth.getFullYear();
  const monthIdx = currentMonth.getMonth();
  const monthLabel = currentMonth.toLocaleString('en-US', {
    month: 'long',
    year: 'numeric',
  });

  const firstDayOfWeek = new Date(year, monthIdx, 1).getDay();
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();

  const eventsByDate = events.reduce<Record<string, CampusEvent[]>>((acc, ev) => {
    if (!acc[ev.date]) acc[ev.date] = [];
    acc[ev.date].push(ev);
    return acc;
  }, {});

  const filteredEvents = [...events]
    .filter((e) => (catFilter === 'All' ? true : e.category === catFilter))
    .filter((e) => (selectedDate ? e.date === selectedDate : true))
    .sort((a, b) => a.date.localeCompare(b.date));

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !onAddEvent) return;
    onAddEvent({
      id: `ev-${Date.now()}`,
      title: title.trim(),
      description: description.trim() || 'Official SRM AP campus event.',
      date,
      time: time.trim(),
      venue: venue.trim(),
      category,
      organizer: 'SRM AP Administration',
      interestedCount: 1,
    });
    setTitle('');
    setDescription('');
    setCreateOpen(false);
  };

  return (
    <div className="space-y-4">
      {/* Monthly Calendar Grid */}
      <section className="rounded-2xl border border-[#E5E9F0] bg-white p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2">
            <CalendarIcon className="h-4 w-4 text-[#1B3B82]" />
            <h2 className="font-display text-base font-bold text-[#0F172A]">
              {monthLabel}
            </h2>
          </div>

          <div className="flex items-center gap-1.5">
            {isStaff && onAddEvent && (
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex items-center gap-1 rounded-full bg-[#1B3B82] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#152E66]"
              >
                <Plus className="h-3.5 w-3.5" /> Add Event
              </button>
            )}
            <button
              type="button"
              onClick={() => setCurrentMonth(new Date(year, monthIdx - 1, 1))}
              className="rounded-lg border border-[#E5E9F0] p-1.5 text-[#475569] hover:bg-slate-50"
              aria-label="Previous month"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setCurrentMonth(new Date(year, monthIdx + 1, 1))}
              className="rounded-lg border border-[#E5E9F0] p-1.5 text-[#475569] hover:bg-slate-50"
              aria-label="Next month"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-[#64748B] mb-1.5">
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
            <div key={d} className="py-1">
              {d}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: firstDayOfWeek }).map((_, i) => (
            <div key={`empty-${i}`} className="h-11" />
          ))}
          {Array.from({ length: daysInMonth }).map((_, idx) => {
            const day = idx + 1;
            const dateStr = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const dayEvents = eventsByDate[dateStr] ?? [];
            const isSelected = selectedDate === dateStr;
            const hasEvents = dayEvents.length > 0;

            return (
              <button
                key={dateStr}
                type="button"
                onClick={() => setSelectedDate(isSelected ? null : dateStr)}
                className={cn(
                  'relative flex h-11 flex-col items-center justify-center rounded-xl text-xs font-medium transition',
                  isSelected
                    ? 'bg-[#1B3B82] text-white font-bold shadow-xs'
                    : hasEvents
                      ? 'bg-[#EEF3FF] text-[#1B3B82] font-bold hover:bg-blue-100'
                      : 'text-[#0F172A] hover:bg-[#F7F8FA]'
                )}
              >
                <span>{day}</span>
                {hasEvents && (
                  <span className="mt-0.5 flex gap-0.5">
                    {dayEvents.slice(0, 3).map((ev) => (
                      <span
                        key={ev.id}
                        className={cn(
                          'h-1 w-1 rounded-full',
                          isSelected ? 'bg-white' : 'bg-[#1B3B82]'
                        )}
                      />
                    ))}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {selectedDate && (
          <div className="mt-3 flex items-center justify-between rounded-xl bg-[#EEF3FF] px-3 py-2 text-xs text-[#1B3B82]">
            <span>
              Showing events for <strong>{selectedDate}</strong>
            </span>
            <button
              type="button"
              onClick={() => setSelectedDate(null)}
              className="font-semibold hover:underline"
            >
              Show all upcoming
            </button>
          </div>
        )}
      </section>

      {/* Category Filter Pills */}
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
        {EVENT_CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCatFilter(cat)}
            className={cn(
              'shrink-0 rounded-full border px-3 py-1 text-xs font-semibold transition',
              catFilter === cat
                ? 'border-[#1B3B82] bg-[#1B3B82] text-white'
                : 'border-[#E5E9F0] bg-white text-[#475569] hover:text-[#0F172A]'
            )}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Events List */}
      <div className="space-y-3">
        {filteredEvents.length === 0 ? (
          <div className="rounded-2xl border border-[#E5E9F0] bg-white p-8 text-center">
            <p className="text-sm font-semibold text-[#0F172A]">
              No events scheduled for this filter.
            </p>
          </div>
        ) : (
          filteredEvents.map((ev) => (
            <article
              key={ev.id}
              className="rounded-2xl border border-[#E5E9F0] bg-white p-4 sm:p-5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-[#EEF3FF] px-2.5 py-0.5 text-[10px] font-bold text-[#1B3B82]">
                    {ev.category}
                  </span>
                  <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-800">
                    {getCountdownLabel(ev.date)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-[#64748B]">
                    {ev.date}
                  </span>
                  {isStaff && onDeleteEvent && (
                    <button
                      type="button"
                      onClick={() => onDeleteEvent(ev.id)}
                      className="rounded-lg p-1 text-rose-600 hover:bg-rose-50"
                      aria-label="Delete event"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div>
                <h3 className="font-display text-base font-bold text-[#0F172A]">
                  {ev.title}
                </h3>
                <p className="mt-1 text-xs text-[#475569] leading-relaxed">
                  {ev.description}
                </p>
              </div>

              <div className="flex flex-wrap gap-3 text-xs text-[#475569]">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-[#1B3B82]" />
                  {ev.time}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-[#1B3B82]" />
                  {ev.venue}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
                  <Users className="h-3.5 w-3.5" />
                  {ev.interestedCount ?? 0} interested
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onToggleEventReminder(ev.id)}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold transition',
                      ev.reminderSet
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-[#E5E9F0] bg-[#F7F8FA] text-[#475569]'
                    )}
                  >
                    <BellRing className="h-3.5 w-3.5" />
                    {ev.reminderSet ? 'Reminder On' : 'Remind Me'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleEventInterest(ev.id)}
                    className={cn(
                      'rounded-full px-3.5 py-1.5 text-xs font-semibold transition',
                      ev.interested
                        ? 'border border-blue-200 bg-[#EEF3FF] text-[#1B3B82]'
                        : 'bg-[#1B3B82] text-white hover:bg-[#152E66]'
                    )}
                  >
                    {ev.interested ? '✓ Interested' : 'Interested'}
                  </button>
                </div>
              </div>
            </article>
          ))
        )}
      </div>

      {/* Admin Add Event Modal */}
      {isStaff && onAddEvent && (
        <Modal
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          title="Publish Campus Event"
          subtitle="Only authorized admins can create or modify calendar events."
        >
          <form onSubmit={handleCreate} className="space-y-3">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Event title"
              className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3.5 py-2 text-xs"
              required
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-2 text-xs"
                required
              />
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as CampusEvent['category'])}
                className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-2 text-xs"
              >
                {EVENT_CATEGORIES.filter((c) => c !== 'All').map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={time}
                onChange={(e) => setTime(e.target.value)}
                placeholder="Time"
                className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-2 text-xs"
                required
              />
              <input
                type="text"
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
                placeholder="Venue"
                className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-2 text-xs"
                required
              />
            </div>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Event details..."
              className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3.5 py-2 text-xs resize-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-xl border border-[#E5E9F0] px-4 py-2 text-xs font-semibold text-[#475569]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#1B3B82] px-4 py-2 text-xs font-semibold text-white"
              >
                Publish Event
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};
