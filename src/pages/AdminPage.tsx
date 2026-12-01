import React, { useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Megaphone,
  Shield,
  Trash2,
  Users,
} from 'lucide-react';
import type { CampusEvent, CommunityPost, ModerationReport } from '../types';
import { cn } from '../utils/cn';

interface AdminPageProps {
  posts: CommunityPost[];
  reports: ModerationReport[];
  events: CampusEvent[];
  onUpdateReportStatus: (id: string, status: ModerationReport['status']) => void;
  onRemovePost: (postId: string) => void;
  onAddEvent: (event: CampusEvent) => void;
  onBroadcastAnnouncement: (title: string, content: string) => void;
  onExitAdminMode?: () => void;
}

export const AdminPage: React.FC<AdminPageProps> = ({
  posts,
  reports,
  events,
  onUpdateReportStatus,
  onRemovePost,
  onAddEvent,
  onBroadcastAnnouncement,
  onExitAdminMode,
}) => {
  const [adminTab, setAdminTab] = useState<'queue' | 'posts' | 'events' | 'announcements'>(
    'queue'
  );
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [evTitle, setEvTitle] = useState('');
  const [evDate, setEvDate] = useState('Sat, Dec 13 • 4:00 PM');
  const [evLoc, setEvLoc] = useState('Main Auditorium');

  const pendingCount = reports.filter((r) => r.status === 'Pending').length;

  const handlePublishAnnouncement = (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annBody.trim()) return;
    onBroadcastAnnouncement(annTitle.trim(), annBody.trim());
    setAnnTitle('');
    setAnnBody('');
  };

  const handleCreateEvent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!evTitle.trim()) return;
    onAddEvent({
      id: `ev-${Date.now()}`,
      title: evTitle.trim(),
      category: 'Club Event',
      dateLabel: evDate,
      countdown: 'Upcoming',
      location: evLoc,
      organizer: 'Campus Administration',
      description: 'Official campus event published via DLink Admin Console.',
      interestedCount: 1,
    });
    setEvTitle('');
  };

  return (
    <div className="space-y-5">
      {/* Admin Header */}
      <section className="rounded-2xl border border-slate-800 bg-slate-900 p-5 text-white">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-200 border border-indigo-400/30">
              <Shield className="h-3.5 w-3.5" /> Authorized Campus Moderation Console
            </span>
            <h1 className="mt-1.5 font-display text-xl font-bold">
              DLink Admin & Safety Dashboard
            </h1>
            <p className="text-xs text-slate-300 mt-0.5">
              Mock moderation queue, safety governance, events, and campus-wide announcements.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-xl bg-amber-500/20 border border-amber-400/30 px-3 py-1.5 text-xs font-semibold text-amber-200">
              {pendingCount} Pending Reports
            </span>
            {onExitAdminMode && (
              <button
                type="button"
                onClick={onExitAdminMode}
                className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition"
              >
                Exit Admin View
              </button>
            )}
          </div>
        </div>

        {/* Stats */}
        <div className="mt-4 grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          {[
            { label: 'Total Students', value: '3,480', icon: Users },
            { label: 'Active Today', value: '1,294', icon: CheckCircle2 },
            { label: 'Live Posts', value: String(posts.length), icon: Megaphone },
            { label: 'Total Reports', value: String(reports.length), icon: AlertTriangle },
            { label: 'Pending Queue', value: String(pendingCount), icon: Shield },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-slate-800 bg-slate-800/60 p-3"
            >
              <p className="text-[11px] text-slate-400">{stat.label}</p>
              <p className="mt-1 font-display text-lg font-bold text-white">{stat.value}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Admin Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'queue' as const, label: `Moderation Queue (${reports.length})` },
          { id: 'posts' as const, label: `Manage Posts (${posts.length})` },
          { id: 'events' as const, label: `Manage Events (${events.length})` },
          { id: 'announcements' as const, label: 'Announcements' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setAdminTab(t.id)}
            className={cn(
              'rounded-xl border px-3.5 py-2 text-xs font-semibold transition',
              adminTab === t.id
                ? 'border-indigo-600 bg-indigo-600 text-white'
                : 'border-[#E4E4EA] bg-white text-[#525260]'
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Moderation Queue */}
      {adminTab === 'queue' && (
        <div className="space-y-3">
          {reports.map((rep) => (
            <div
              key={rep.id}
              className="rounded-2xl border border-[#E4E4EA] bg-white p-4 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-[#17171B]">
                    {rep.targetType}
                  </span>
                  {rep.isAnonymousTarget && (
                    <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                      Anonymous Content
                    </span>
                  )}
                  <span className="text-[11px] text-[#7E7E8F]">{rep.reportedAt}</span>
                </div>
                <span
                  className={cn(
                    'rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                    rep.status === 'Pending'
                      ? 'bg-amber-50 text-amber-700'
                      : rep.status === 'Resolved'
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-slate-100 text-slate-600'
                  )}
                >
                  {rep.status}
                </span>
              </div>
              <p className="text-xs font-semibold text-rose-700">Reason: {rep.reason}</p>
              <p className="rounded-xl bg-[#F9F9FB] border border-[#EFEFF4] p-3 text-xs text-[#2F2F38]">
                “{rep.targetSnippet}”
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onUpdateReportStatus(rep.id, 'Resolved')}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  Mark Resolved
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateReportStatus(rep.id, 'Dismissed')}
                  className="rounded-lg border border-[#E4E4EA] px-3 py-1.5 text-xs font-semibold text-[#525260] hover:bg-slate-50"
                >
                  Dismiss Report
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Manage Posts */}
      {adminTab === 'posts' && (
        <div className="space-y-2.5">
          {posts.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between gap-3 rounded-2xl border border-[#E4E4EA] bg-white p-4"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-indigo-600">
                  {p.category} • {p.isAnonymous ? 'Anonymous Student' : p.author?.name} •{' '}
                  {p.timestamp}
                </p>
                <p className="truncate text-xs font-bold text-[#17171B] mt-0.5">
                  {p.title || p.content}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onRemovePost(p.id)}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
              >
                <Trash2 className="h-3.5 w-3.5" /> Remove
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Manage Events */}
      {adminTab === 'events' && (
        <div className="space-y-4">
          <form
            onSubmit={handleCreateEvent}
            className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-3"
          >
            <h3 className="font-display text-sm font-bold text-[#17171B] flex items-center gap-2">
              <Calendar className="h-4 w-4 text-indigo-600" /> Publish Campus Event
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                value={evTitle}
                onChange={(e) => setEvTitle(e.target.value)}
                placeholder="Event title..."
                className="rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-2 text-xs"
                required
              />
              <input
                type="text"
                value={evDate}
                onChange={(e) => setEvDate(e.target.value)}
                placeholder="Date & Time"
                className="rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={evLoc}
                onChange={(e) => setEvLoc(e.target.value)}
                placeholder="Location"
                className="rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3 py-2 text-xs"
              />
            </div>
            <button
              type="submit"
              className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
            >
              Add Event
            </button>
          </form>

          <div className="space-y-2">
            {events.map((ev) => (
              <div
                key={ev.id}
                className="rounded-xl border border-[#E4E4EA] bg-white p-3.5 flex items-center justify-between"
              >
                <div>
                  <p className="text-xs font-bold text-[#17171B]">{ev.title}</p>
                  <p className="text-[11px] text-[#7E7E8F]">
                    {ev.dateLabel} • {ev.location}
                  </p>
                </div>
                <span className="text-xs font-semibold text-indigo-600">
                  {ev.interestedCount} interested
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Announcements */}
      {adminTab === 'announcements' && (
        <form
          onSubmit={handlePublishAnnouncement}
          className="rounded-2xl border border-[#E4E4EA] bg-white p-5 space-y-3"
        >
          <h3 className="font-display text-sm font-bold text-[#17171B] flex items-center gap-2">
            <Megaphone className="h-4 w-4 text-indigo-600" /> Broadcast Campus Announcement
          </h3>
          <input
            type="text"
            value={annTitle}
            onChange={(e) => setAnnTitle(e.target.value)}
            placeholder="Announcement headline (e.g. Library Exam Hours Extended)"
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs"
            required
          />
          <textarea
            rows={3}
            value={annBody}
            onChange={(e) => setAnnBody(e.target.value)}
            placeholder="Details for all students..."
            className="w-full rounded-xl border border-[#E4E4EA] bg-[#F9F9FB] px-3.5 py-2 text-xs resize-none"
            required
          />
          <button
            type="submit"
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
          >
            Broadcast to Campus Feed
          </button>
        </form>
      )}
    </div>
  );
};
