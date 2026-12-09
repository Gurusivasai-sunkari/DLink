import React, { useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ClipboardList,
  KeyRound,
  Megaphone,
  Plus,
  Shield,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  AuditLog,
  CampusEvent,
  CommunityPost,
  ModerationKeyword,
  ModerationReport,
  ModerationStatus,
} from '../types';
import { checkContentModeration } from '../utils/moderationEngine';
import { cn } from '../utils/cn';

interface AdminPageProps {
  posts: CommunityPost[];
  reports: ModerationReport[];
  events: CampusEvent[];
  keywords: ModerationKeyword[];
  auditLogs: AuditLog[];
  onUpdateReportStatus: (id: string, status: ModerationReport['status']) => void;
  onModeratePost: (postId: string, status: ModerationStatus) => void;
  onAddKeyword: (word: string, severity: ModerationKeyword['severity']) => void;
  onRemoveKeyword: (id: string) => void;
  onAddEvent: (event: CampusEvent) => void;
  onBroadcastAnnouncement: (title: string, content: string) => void;
  onExitAdminMode?: () => void;
}

export const AdminPage: React.FC<AdminPageProps> = ({
  posts,
  reports,
  events,
  keywords,
  auditLogs,
  onUpdateReportStatus,
  onModeratePost,
  onAddKeyword,
  onRemoveKeyword,
  onAddEvent,
  onBroadcastAnnouncement,
  onExitAdminMode,
}) => {
  const [adminTab, setAdminTab] = useState<
    'queue' | 'keywords' | 'audit' | 'posts' | 'events' | 'announcements'
  >('queue');
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [evTitle, setEvTitle] = useState('');
  const [evDate, setEvDate] = useState('2026-12-18');
  const [evTime, setEvTime] = useState('4:00 PM – 6:00 PM');
  const [evVenue, setEvVenue] = useState('Main Auditorium');

  const [newWord, setNewWord] = useState('');
  const [newSeverity, setNewSeverity] = useState<ModerationKeyword['severity']>('medium');
  const [testInput, setTestInput] = useState('');

  const pendingCount = reports.filter((r) => r.status === 'Pending').length;
  const pendingReviewPosts = posts.filter((p) => p.moderationStatus === 'pending_review');
  const testResult = testInput.trim()
    ? checkContentModeration(
        testInput,
        keywords.map((k) => k.word)
      )
    : null;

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
      description: 'Official campus event published via Admin Workspace.',
      date: evDate,
      time: evTime,
      venue: evVenue,
      category: 'Academic',
      organizer: 'Campus Administration',
      interestedCount: 1,
    });
    setEvTitle('');
  };

  const handleAddKeywordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWord.trim()) return;
    onAddKeyword(newWord.trim(), newSeverity);
    setNewWord('');
  };

  return (
    <div className="space-y-5">
      {/* Admin Header */}
      <section className="rounded-2xl border border-[#1E3A8A]/30 bg-[#0F172A] p-5 text-white">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#1E3A8A] px-2.5 py-0.5 text-[11px] font-semibold text-blue-100 border border-blue-400/30">
              <Shield className="h-3.5 w-3.5" /> Admin Workspace • University Governance
            </span>
            <h1 className="mt-1.5 font-display text-xl font-bold">
              DLink Admin & Safety Workspace
            </h1>
            <p className="text-xs text-slate-300 mt-0.5">
              Moderation queue, Aho-Corasick keyword filters, realAuthorId inspection, audit logs, and campus announcements.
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

        <div className="mt-4 grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          {[
            { label: 'Total Students', value: '3,480', icon: Users },
            { label: 'Active Today', value: '1,294', icon: CheckCircle2 },
            { label: 'Live Posts', value: String(posts.filter((p) => p.moderationStatus === 'published').length), icon: Megaphone },
            { label: 'Pending Review', value: String(pendingReviewPosts.length + pendingCount), icon: AlertTriangle },
            { label: 'Blocked Keywords', value: String(keywords.length), icon: KeyRound },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-xl border border-slate-800 bg-slate-800/70 p-3"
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
          { id: 'keywords' as const, label: `Blocked Keywords (${keywords.length})` },
          { id: 'audit' as const, label: `Audit Logs (${auditLogs.length})` },
          { id: 'posts' as const, label: `Manage Posts (${posts.length})` },
          { id: 'events' as const, label: `Calendar Events (${events.length})` },
          { id: 'announcements' as const, label: 'Announcements' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setAdminTab(t.id)}
            className={cn(
              'rounded-xl border px-3.5 py-2 text-xs font-semibold transition',
              adminTab === t.id
                ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#93C5FD]'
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
              className="rounded-2xl border border-[#E2E8F0] bg-white p-4 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-[#0F172A]">
                    {rep.targetType}
                  </span>
                  {rep.isAnonymousTarget && (
                    <span className="rounded-md bg-[#EFF6FF] px-2 py-0.5 text-[11px] font-semibold text-[#1E3A8A]">
                      Anonymous Content
                    </span>
                  )}
                  <span className="text-[11px] text-[#64748B]">{rep.reportedAt}</span>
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
              <p className="rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] p-3 text-xs text-[#334155]">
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
                  className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold text-[#475569] hover:bg-slate-50"
                >
                  Dismiss Report
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Blocked Keywords & Aho-Corasick Live Tester */}
      {adminTab === 'keywords' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddKeywordSubmit}
            className="rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-3"
          >
            <h2 className="font-display text-sm font-bold text-[#0F172A] flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-[#1E3A8A]" /> Add Blocked Moderation Keyword
            </h2>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newWord}
                onChange={(e) => setNewWord(e.target.value)}
                placeholder="Word or phrase to flag..."
                className="flex-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs"
                required
              />
              <select
                value={newSeverity}
                onChange={(e) =>
                  setNewSeverity(e.target.value as ModerationKeyword['severity'])
                }
                className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
              >
                <option value="low">Severity: Low</option>
                <option value="medium">Severity: Medium</option>
                <option value="high">Severity: High</option>
              </select>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1 rounded-xl bg-[#1E3A8A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF]"
              >
                <Plus className="h-3.5 w-3.5" /> Add Keyword
              </button>
            </div>
          </form>

          {/* Aho-Corasick Engine Tester */}
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-2.5">
            <h3 className="font-display text-sm font-bold text-[#0F172A] flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#1E3A8A]" />
              Aho-Corasick Moderation Engine Tester
            </h3>
            <input
              type="text"
              value={testInput}
              onChange={(e) => setTestInput(e.target.value)}
              placeholder="Type sample text to test against active blocked keywords..."
              className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs"
            />
            {testResult && (
              <div
                className={cn(
                  'rounded-xl border px-3.5 py-2 text-xs font-medium',
                  testResult.flagged
                    ? 'border-rose-200 bg-rose-50 text-rose-800'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                )}
              >
                {testResult.flagged
                  ? `Flagged! Matched: ${testResult.matchedWords.join(', ')}`
                  : 'Clean — no blocked keywords matched.'}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 space-y-2">
            {keywords.map((kw) => (
              <div
                key={kw.id}
                className="flex items-center justify-between rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5"
              >
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-xs font-semibold text-[#0F172A]">
                    {kw.word}
                  </span>
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                      kw.severity === 'high'
                        ? 'bg-rose-50 text-rose-700'
                        : kw.severity === 'medium'
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-slate-200 text-slate-700'
                    )}
                  >
                    {kw.severity}
                  </span>
                  <span className="text-[11px] text-[#64748B]">Added {kw.addedAt}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveKeyword(kw.id)}
                  className="text-xs font-semibold text-rose-600 hover:underline"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Audit Logs */}
      {adminTab === 'audit' && (
        <div className="space-y-2.5">
          {auditLogs.map((log) => (
            <div
              key={log.id}
              className="rounded-2xl border border-[#E2E8F0] bg-white p-4 flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <ClipboardList className="h-4 w-4 text-[#1E3A8A] mt-0.5 shrink-0" />
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#1E3A8A]">
                      {log.action}
                    </span>
                    <span className="font-mono text-[11px] text-[#64748B]">
                      target: {log.targetId}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#334155]">{log.details}</p>
                </div>
              </div>
              <span className="text-[11px] text-[#64748B] shrink-0">{log.timestamp}</span>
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
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4"
            >
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold text-[#1E3A8A]">
                  {p.category} • {p.isAnonymous ? 'Anonymous' : p.author?.name} • realAuthorId:{' '}
                  <span className="font-mono">{p.realAuthorId}</span> • [{p.moderationStatus}]
                </p>
                <p className="truncate text-xs font-bold text-[#0F172A] mt-0.5">
                  {p.title || p.content}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {p.moderationStatus !== 'published' && (
                  <button
                    type="button"
                    onClick={() => onModeratePost(p.id, 'published')}
                    className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    Publish
                  </button>
                )}
                {p.moderationStatus !== 'removed' && (
                  <button
                    type="button"
                    onClick={() => onModeratePost(p.id, 'removed')}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Manage Events */}
      {adminTab === 'events' && (
        <div className="space-y-4">
          <form
            onSubmit={handleCreateEvent}
            className="rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-3"
          >
            <h3 className="font-display text-sm font-bold text-[#0F172A] flex items-center gap-2">
              <Calendar className="h-4 w-4 text-[#1E3A8A]" /> Publish Calendar Event
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <input
                type="text"
                value={evTitle}
                onChange={(e) => setEvTitle(e.target.value)}
                placeholder="Event title..."
                className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
                required
              />
              <input
                type="date"
                value={evDate}
                onChange={(e) => setEvDate(e.target.value)}
                className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={evTime}
                onChange={(e) => setEvTime(e.target.value)}
                placeholder="Time"
                className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={evVenue}
                onChange={(e) => setEvVenue(e.target.value)}
                placeholder="Venue"
                className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
              />
            </div>
            <button
              type="submit"
              className="rounded-xl bg-[#1E3A8A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF]"
            >
              Add Event
            </button>
          </form>

          <div className="space-y-2">
            {events.map((ev) => (
              <div
                key={ev.id}
                className="rounded-xl border border-[#E2E8F0] bg-white p-3.5 flex items-center justify-between"
              >
                <div>
                  <p className="text-xs font-bold text-[#0F172A]">{ev.title}</p>
                  <p className="text-[11px] text-[#64748B]">
                    {ev.date} • {ev.time} • {ev.venue}
                  </p>
                </div>
                <span className="text-xs font-semibold text-[#1E3A8A]">
                  {ev.interestedCount ?? 0} interested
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
          className="rounded-2xl border border-[#E2E8F0] bg-white p-5 space-y-3"
        >
          <h3 className="font-display text-sm font-bold text-[#0F172A] flex items-center gap-2">
            <Megaphone className="h-4 w-4 text-[#1E3A8A]" /> Broadcast Campus Announcement
          </h3>
          <input
            type="text"
            value={annTitle}
            onChange={(e) => setAnnTitle(e.target.value)}
            placeholder="Announcement headline (e.g. Library Exam Hours Extended)"
            className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs"
            required
          />
          <textarea
            rows={3}
            value={annBody}
            onChange={(e) => setAnnBody(e.target.value)}
            placeholder="Details for all students..."
            className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs resize-none"
            required
          />
          <button
            type="submit"
            className="rounded-xl bg-[#1E3A8A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF]"
          >
            Broadcast to Campus Feed
          </button>
        </form>
      )}
    </div>
  );
};
