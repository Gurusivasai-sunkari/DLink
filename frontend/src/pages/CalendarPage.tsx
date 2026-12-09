import React, { useState } from 'react';
import { Calendar as CalendarIcon, Clock, MapPin, Plus, Shield, Users } from 'lucide-react';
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

interface CalendarPageProps {
  user: UserProfile;
  events: CampusEvent[];
  onToggleEventInterest: (eventId: string) => void;
  onAddEvent?: (event: CampusEvent) => void;
}

export const CalendarPage: React.FC<CalendarPageProps> = ({
  user,
  events,
  onToggleEventInterest,
  onAddEvent,
}) => {
  const [catFilter, setCatFilter] = useState<'All' | CampusEvent['category']>('All');
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState('2026-12-18');
  const [time, setTime] = useState('4:00 PM – 6:00 PM');
  const [venue, setVenue] = useState('Main Auditorium');
  const [category, setCategory] = useState<CampusEvent['category']>('Academic');

  const isAdmin = isAdminRole(user.role);

  const filtered = [...events]
    .filter((e) => (catFilter === 'All' ? true : e.category === catFilter))
    .sort((a, b) => a.date.localeCompare(b.date));

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !onAddEvent) return;
    onAddEvent({
      id: `ev-${Date.now()}`,
      title: title.trim(),
      description: description.trim() || 'Official university calendar event.',
      date,
      time: time.trim(),
      venue: venue.trim(),
      category,
      organizer: 'Campus Administration',
      interestedCount: 1,
    });
    setTitle('');
    setDescription('');
    setCreateOpen(false);
  };

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EFF6FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E3A8A] border border-[#BFDBFE]">
              <CalendarIcon className="h-3.5 w-3.5" /> University Calendar
            </span>
            <h1 className="mt-1.5 font-display text-xl sm:text-2xl font-bold text-[#0F172A]">
              Campus Events & Academic Schedule
            </h1>
            <p className="text-xs sm:text-sm text-[#475569] mt-0.5">
              Track workshops, academic clinics, club fests, and competitions across campus venues.
            </p>
          </div>
          {isAdmin && onAddEvent && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#1E3A8A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] transition"
            >
              <Plus className="h-3.5 w-3.5" /> Add Event (Admin)
            </button>
          )}
        </div>

        <div className="mt-4 flex flex-wrap gap-1.5">
          {EVENT_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCatFilter(cat)}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-semibold transition',
                catFilter === cat
                  ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                  : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:border-[#93C5FD]'
              )}
            >
              {cat}
            </button>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filtered.map((ev) => (
          <article
            key={ev.id}
            className="rounded-2xl border border-[#E2E8F0] bg-white p-5 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full bg-[#EFF6FF] border border-[#BFDBFE] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E3A8A]">
                  {ev.category}
                </span>
                <span className="font-mono text-xs font-semibold text-[#475569]">
                  {ev.date}
                </span>
              </div>

              <h2 className="mt-2.5 font-display text-base font-bold text-[#0F172A]">
                {ev.title}
              </h2>
              <p className="mt-1.5 text-xs text-[#475569] leading-relaxed">
                {ev.description}
              </p>

              <div className="mt-3 space-y-1.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs text-[#334155]">
                <p className="flex items-center gap-2">
                  <Clock className="h-3.5 w-3.5 text-[#1E3A8A]" />
                  <span>{ev.time}</span>
                </p>
                <p className="flex items-center gap-2">
                  <MapPin className="h-3.5 w-3.5 text-[#1E3A8A]" />
                  <span>{ev.venue}</span>
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-[#F1F5F9] pt-3">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569]">
                <Users className="h-3.5 w-3.5 text-[#64748B]" />
                {ev.interestedCount ?? 0} attending
              </span>
              <button
                type="button"
                onClick={() => onToggleEventInterest(ev.id)}
                className={cn(
                  'rounded-xl px-3.5 py-1.5 text-xs font-semibold transition',
                  ev.interested
                    ? 'border border-[#BFDBFE] bg-[#EFF6FF] text-[#1E3A8A]'
                    : 'bg-[#1E3A8A] text-white hover:bg-[#1E40AF]'
                )}
              >
                {ev.interested ? '✓ Interested' : 'Interested'}
              </button>
            </div>
          </article>
        ))}
      </div>

      {/* Admin Add Event Modal */}
      {isAdmin && onAddEvent && (
        <Modal
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          title="Publish Campus Calendar Event"
          subtitle="Inline Admin action — immediately visible to all students."
        >
          <form onSubmit={handleCreate} className="space-y-3">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#1E3A8A]">
              <Shield className="h-3.5 w-3.5" /> Admin Calendar Control
            </div>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Event title"
              className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs"
              required
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
                required
              />
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as CampusEvent['category'])}
                className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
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
                placeholder="Time (e.g. 5:00 PM)"
                className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
                required
              />
              <input
                type="text"
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
                placeholder="Venue"
                className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
                required
              />
            </div>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Event details..."
              className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs resize-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-xl border border-[#E2E8F0] px-4 py-2 text-xs font-semibold text-[#475569]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#1E3A8A] px-4 py-2 text-xs font-semibold text-white"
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
