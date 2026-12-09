import React, { useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ClipboardList,
  KeyRound,
  Megaphone,
  Plus,
  Search,
  Shield,
  ShieldAlert,
  Trash2,
  Upload,
  UserCheck,
  Users,
} from 'lucide-react';
import type {
  AuditLog,
  CampusEvent,
  Community,
  CommunityPost,
  ModerationKeyword,
  ModerationReport,
  ModerationStatus,
  UserAppeal,
  UserProfile,
  UserRole,
} from '../types';
import { isSuperAdminRole } from '../features/auth/roleAccess';
import { checkContentModeration } from '../utils/moderationEngine';
import { Modal } from '../components/Modal';
import { cn } from '../utils/cn';

interface AdminPageProps {
  currentUser: UserProfile;
  students: UserProfile[];
  posts: CommunityPost[];
  reports: ModerationReport[];
  events: CampusEvent[];
  communities: Community[];
  keywords: ModerationKeyword[];
  auditLogs: AuditLog[];
  appeals: UserAppeal[];
  onUpdateReportStatus: (id: string, status: ModerationReport['status']) => void;
  onModeratePost: (postId: string, status: ModerationStatus) => void;
  onAddKeyword: (
    word: string,
    severity: ModerationKeyword['severity'],
    category: ModerationKeyword['category']
  ) => void;
  onToggleKeyword: (id: string) => void;
  onRemoveKeyword: (id: string) => void;
  onImportKeywordsCsv: (csvText: string) => void;
  onChangeStudentRole: (studentId: string, nextRole: UserRole) => void;
  onToggleSuspendStudent: (studentId: string) => void;
  onResolveAppeal: (appealId: string, status: 'Approved' | 'Rejected') => void;
  onAddEvent: (event: CampusEvent) => void;
  onBroadcastAnnouncement: (title: string, content: string) => void;
  onExitAdminMode?: () => void;
}

const ROLE_LABELS: Record<UserRole, string> = {
  student: 'Student',
  community_moderator: 'Community Mod',
  moderator: 'Moderator',
  admin: 'Admin',
  super_admin: 'Super Admin',
};

export const AdminPage: React.FC<AdminPageProps> = ({
  currentUser,
  students,
  posts,
  reports,
  events,
  communities,
  keywords,
  auditLogs,
  appeals,
  onUpdateReportStatus,
  onModeratePost,
  onAddKeyword,
  onToggleKeyword,
  onRemoveKeyword,
  onImportKeywordsCsv,
  onChangeStudentRole,
  onToggleSuspendStudent,
  onResolveAppeal,
  onAddEvent,
  onBroadcastAnnouncement,
  onExitAdminMode,
}) => {
  const [adminTab, setAdminTab] = useState<
    | 'queue'
    | 'students'
    | 'dictionary'
    | 'appeals'
    | 'audit'
    | 'events'
    | 'announcements'
  >('queue');

  const isSuperAdmin = isSuperAdminRole(currentUser.role);

  // Student search + confirmation dialog
  const [studentQuery, setStudentQuery] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<UserProfile | null>(null);
  const [pendingRoleChange, setPendingRoleChange] = useState<{
    student: UserProfile;
    nextRole: UserRole;
  } | null>(null);

  // Dictionary state
  const [kwSearch, setKwSearch] = useState('');
  const [newWord, setNewWord] = useState('');
  const [newSeverity, setNewSeverity] = useState<ModerationKeyword['severity']>('medium');
  const [newCategory, setNewCategory] = useState<ModerationKeyword['category']>('harassment');
  const [testInput, setTestInput] = useState('');

  // Announcements & Events
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [evTitle, setEvTitle] = useState('');
  const [evDate, setEvDate] = useState('2026-12-22');
  const [evTime, setEvTime] = useState('4:00 PM – 6:00 PM');
  const [evVenue, setEvVenue] = useState('Main Auditorium');

  const pendingCount = reports.filter((r) => r.status === 'Pending').length;
  const pendingReviewPosts = posts.filter((p) => p.moderationStatus === 'pending_review');
  const enabledWords = keywords.filter((k) => k.isEnabled).map((k) => k.word);
  const testResult = testInput.trim()
    ? checkContentModeration(testInput, enabledWords)
    : null;

  const filteredStudents = students.filter((s) => {
    const q = studentQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      s.displayName.toLowerCase().includes(q) ||
      (s.email?.toLowerCase().includes(q) ?? false) ||
      (s.registrationNumber?.toLowerCase().includes(q) ?? false) ||
      s.department.toLowerCase().includes(q)
    );
  });

  const filteredKeywords = keywords.filter((k) => {
    const q = kwSearch.trim().toLowerCase();
    if (!q) return true;
    return k.word.toLowerCase().includes(q) || k.category.toLowerCase().includes(q);
  });

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onImportKeywordsCsv(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="rounded-2xl border border-slate-800 bg-[#0F172A] p-5 text-white">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#1B3B82] px-2.5 py-0.5 text-[11px] font-semibold text-blue-100">
              <Shield className="h-3.5 w-3.5" />
              {ROLE_LABELS[currentUser.role]} Workspace • SRM AP
            </span>
            <h1 className="mt-1.5 font-display text-xl font-bold">
              DLink Governance & Safety Console
            </h1>
            <p className="text-xs text-slate-300 mt-0.5">
              Reports, Aho-Corasick dictionary, RBAC role promotion, appeals, and audit logs.
            </p>
          </div>
          {onExitAdminMode && (
            <button
              type="button"
              onClick={onExitAdminMode}
              className="rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition"
            >
              Return to Student View
            </button>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          {[
            { label: 'Students', value: String(students.length), icon: Users },
            { label: 'Communities', value: String(communities.length), icon: CheckCircle2 },
            { label: 'Pending Review', value: String(pendingReviewPosts.length + pendingCount), icon: AlertTriangle },
            { label: 'Dictionary', value: String(keywords.length), icon: KeyRound },
            { label: 'Audit Events', value: String(auditLogs.length), icon: ClipboardList },
          ].map((stat) => (
            <div key={stat.label} className="rounded-xl border border-slate-800 bg-slate-800/70 p-3">
              <p className="text-[11px] text-slate-400">{stat.label}</p>
              <p className="mt-1 font-display text-lg font-bold text-white">{stat.value}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Admin Tabs */}
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {[
          { id: 'queue' as const, label: `Moderation (${pendingReviewPosts.length + pendingCount})` },
          { id: 'students' as const, label: `Students & Roles (${students.length})` },
          { id: 'dictionary' as const, label: `Dictionary (${keywords.length})` },
          { id: 'appeals' as const, label: `Appeals (${appeals.length})` },
          { id: 'audit' as const, label: `Audit Logs (${auditLogs.length})` },
          { id: 'events' as const, label: `Calendar (${events.length})` },
          { id: 'announcements' as const, label: 'Announcements' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setAdminTab(t.id)}
            className={cn(
              'shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition',
              adminTab === t.id
                ? 'border-[#1B3B82] bg-[#1B3B82] text-white'
                : 'border-[#E5E9F0] bg-white text-[#475569] hover:text-[#0F172A]'
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* 1. MODERATION QUEUE & FLAGGED POSTS */}
      {adminTab === 'queue' && (
        <div className="space-y-4">
          {pendingReviewPosts.length > 0 && (
            <div className="space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-amber-700">
                Held by Aho-Corasick Filter ({pendingReviewPosts.length})
              </h2>
              {pendingReviewPosts.map((p) => (
                <div
                  key={p.id}
                  className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[#0F172A]">
                      {p.isAnonymous ? 'Anonymous Post' : p.author?.name} •{' '}
                      <span className="font-mono text-[#1B3B82]">
                        realAuthorId: {p.realAuthorId}
                      </span>
                    </span>
                    <span className="text-[#64748B]">{p.timestamp}</span>
                  </div>
                  <p className="text-xs text-[#1E293B] bg-white rounded-xl border border-amber-200/70 p-3">
                    {p.title ? `${p.title} — ` : ''}
                    {p.content}
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => onModeratePost(p.id, 'published')}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      Approve & Publish
                    </button>
                    <button
                      type="button"
                      onClick={() => onModeratePost(p.id, 'removed')}
                      className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                    >
                      Reject & Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#64748B]">
              Student Reports ({reports.length})
            </h2>
            {reports.map((rep) => (
              <div
                key={rep.id}
                className="rounded-2xl border border-[#E5E9F0] bg-white p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-[#0F172A]">
                      {rep.targetType}
                    </span>
                    {rep.isAnonymousTarget && (
                      <span className="rounded-md bg-[#EEF3FF] px-2 py-0.5 text-[11px] font-semibold text-[#1B3B82]">
                        Anonymous Target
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
                <p className="rounded-xl bg-[#F7F8FA] border border-[#E5E9F0] p-3 text-xs text-[#1E293B]">
                  “{rep.targetSnippet}”
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdateReportStatus(rep.id, 'Resolved')}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    Remove & Resolve
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateReportStatus(rep.id, 'Dismissed')}
                    className="rounded-lg border border-[#E5E9F0] px-3 py-1.5 text-xs font-semibold text-[#475569] hover:bg-slate-50"
                  >
                    Restore / Dismiss
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. STUDENT MANAGEMENT & ROLE PROMOTION */}
      {adminTab === 'students' && (
        <div className="space-y-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#64748B]" />
            <input
              type="search"
              value={studentQuery}
              onChange={(e) => setStudentQuery(e.target.value)}
              placeholder="Search student by name, @srmapu.edu.in email, or registration number..."
              className="w-full rounded-xl border border-[#E5E9F0] bg-white py-2.5 pl-10 pr-4 text-xs focus:border-[#1B3B82] focus:outline-none"
            />
          </div>

          <div className="space-y-2.5">
            {filteredStudents.map((stu) => (
              <div
                key={stu.id}
                className="rounded-2xl border border-[#E5E9F0] bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={cn(
                      'flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                      stu.avatarColor
                    )}
                  >
                    {stu.initials}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-xs font-bold text-[#0F172A] truncate">
                        {stu.displayName}
                      </p>
                      <span className="rounded-full bg-[#EEF3FF] px-2 py-0.5 text-[10px] font-semibold text-[#1B3B82]">
                        {ROLE_LABELS[stu.role]}
                      </span>
                      {stu.isSuspended && (
                        <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                          Suspended
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#64748B] truncate">
                      {stu.registrationNumber || stu.handle} • {stu.department} • Strikes: {stu.strikeCount}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSelectedStudent(stu)}
                    className="rounded-lg border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-slate-100"
                  >
                    Manage
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleSuspendStudent(stu.id)}
                    className={cn(
                      'rounded-lg px-3 py-1.5 text-xs font-semibold',
                      stu.isSuspended
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                    )}
                  >
                    {stu.isSuspended ? 'Unsuspend' : 'Suspend'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. DICTIONARY MANAGEMENT (Aho-Corasick + CSV Import) */}
      {adminTab === 'dictionary' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#E5E9F0] bg-white p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-bold text-[#0F172A]">
                  Restricted Words Dictionary ({keywords.length} entries)
                </h2>
                <p className="text-[11px] text-[#64748B]">
                  Supports 5,000–6,000+ patterns via Aho-Corasick Trie. Matches enter review queue automatically.
                </p>
              </div>
              <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-1.5 text-xs font-semibold text-[#1B3B82] hover:bg-slate-100">
                <Upload className="h-3.5 w-3.5" /> Import CSV
                <input
                  type="file"
                  accept=".csv,.txt"
                  onChange={handleCsvUpload}
                  className="hidden"
                />
              </label>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newWord.trim()) return;
                onAddKeyword(newWord.trim(), newSeverity, newCategory);
                setNewWord('');
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2"
            >
              <input
                type="text"
                value={newWord}
                onChange={(e) => setNewWord(e.target.value)}
                placeholder="Add keyword or phrase..."
                className="sm:col-span-2 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-2 text-xs"
                required
              />
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as ModerationKeyword['category'])}
                className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-2.5 py-2 text-xs"
              >
                <option value="harassment">Harassment</option>
                <option value="hate_speech">Hate Speech</option>
                <option value="profanity">Profanity</option>
                <option value="doxxing">Doxxing</option>
                <option value="spam">Spam</option>
                <option value="other">Other</option>
              </select>
              <div className="flex gap-1.5">
                <select
                  value={newSeverity}
                  onChange={(e) => setNewSeverity(e.target.value as ModerationKeyword['severity'])}
                  className="flex-1 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-2 py-2 text-xs"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
                <button
                  type="submit"
                  className="rounded-xl bg-[#1B3B82] px-3 py-2 text-xs font-semibold text-white"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </form>

            {/* Live Aho-Corasick Tester */}
            <div className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] p-3 space-y-2">
              <p className="text-[11px] font-semibold text-[#0F172A]">
                Test Aho-Corasick Matcher
              </p>
              <input
                type="text"
                value={testInput}
                onChange={(e) => setTestInput(e.target.value)}
                placeholder="Type sample post text to test matching..."
                className="w-full rounded-lg border border-[#E5E9F0] bg-white px-3 py-1.5 text-xs"
              />
              {testResult && (
                <p
                  className={cn(
                    'text-[11px] font-semibold',
                    testResult.flagged ? 'text-amber-700' : 'text-emerald-700'
                  )}
                >
                  {testResult.flagged
                    ? `Flagged for review — matched: ${testResult.matchedWords.join(', ')}`
                    : 'Clean — would publish immediately'}
                </p>
              )}
            </div>
          </div>

          <input
            type="search"
            value={kwSearch}
            onChange={(e) => setKwSearch(e.target.value)}
            placeholder="Filter dictionary entries..."
            className="w-full rounded-xl border border-[#E5E9F0] bg-white px-3.5 py-2 text-xs"
          />

          <div className="space-y-2">
            {filteredKeywords.slice(0, 100).map((kw) => (
              <div
                key={kw.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#E5E9F0] bg-white px-3.5 py-2.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-[#0F172A]">
                    {kw.word}
                  </span>
                  <span className="rounded-md bg-[#F1F4F9] px-2 py-0.5 text-[10px] font-semibold text-[#475569]">
                    {kw.category}
                  </span>
                  <span
                    className={cn(
                      'rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase',
                      kw.severity === 'high'
                        ? 'bg-rose-50 text-rose-700'
                        : kw.severity === 'medium'
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-slate-100 text-slate-600'
                    )}
                  >
                    {kw.severity}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onToggleKeyword(kw.id)}
                    className={cn(
                      'rounded-lg px-2.5 py-1 text-[11px] font-semibold',
                      kw.isEnabled
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-slate-100 text-slate-500'
                    )}
                  >
                    {kw.isEnabled ? 'Enabled' : 'Disabled'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveKeyword(kw.id)}
                    className="p-1 text-[#64748B] hover:text-rose-600"
                    aria-label="Delete keyword"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. APPEALS */}
      {adminTab === 'appeals' && (
        <div className="space-y-3">
          {appeals.length === 0 ? (
            <div className="rounded-2xl border border-[#E5E9F0] bg-white p-8 text-center text-xs text-[#64748B]">
              No suspension or strike appeals pending.
            </div>
          ) : (
            appeals.map((ap) => (
              <div
                key={ap.id}
                className="rounded-2xl border border-[#E5E9F0] bg-white p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#0F172A]">{ap.userName}</span>
                  <span className="text-[#64748B]">{ap.createdAt} • {ap.status}</span>
                </div>
                <p className="text-xs text-[#475569]">{ap.reason}</p>
                {ap.status === 'Pending' && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => onResolveAppeal(ap.id, 'Approved')}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      Approve & Restore
                    </button>
                    <button
                      type="button"
                      onClick={() => onResolveAppeal(ap.id, 'Rejected')}
                      className="rounded-lg border border-[#E5E9F0] px-3 py-1.5 text-xs font-semibold text-rose-600"
                    >
                      Reject
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* 5. AUDIT LOGS */}
      {adminTab === 'audit' && (
        <div className="space-y-2.5">
          {auditLogs.map((log) => (
            <div
              key={log.id}
              className="rounded-2xl border border-[#E5E9F0] bg-white p-4 flex items-start justify-between gap-3"
            >
              <div>
                <span className="rounded-md bg-[#EEF3FF] px-2 py-0.5 font-mono text-[10px] font-bold text-[#1B3B82]">
                  {log.action}
                </span>
                <p className="mt-1.5 text-xs font-medium text-[#0F172A]">{log.details}</p>
                <p className="mt-0.5 text-[11px] text-[#64748B]">
                  Actor: {log.adminName || log.adminId} • Target: {log.targetId}
                </p>
              </div>
              <span className="text-[11px] text-[#64748B] shrink-0">{log.timestamp}</span>
            </div>
          ))}
        </div>
      )}

      {/* 6. CALENDAR MANAGEMENT */}
      {adminTab === 'events' && (
        <form
          onSubmit={(e) => {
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
              organizer: 'SRM AP Administration',
              interestedCount: 1,
            });
            setEvTitle('');
          }}
          className="rounded-2xl border border-[#E5E9F0] bg-white p-5 space-y-3"
        >
          <h2 className="font-display text-sm font-bold text-[#0F172A] flex items-center gap-2">
            <Calendar className="h-4 w-4 text-[#1B3B82]" /> Publish Calendar Event
          </h2>
          <input
            type="text"
            value={evTitle}
            onChange={(e) => setEvTitle(e.target.value)}
            placeholder="Event title..."
            className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-2 text-xs"
            required
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="date"
              value={evDate}
              onChange={(e) => setEvDate(e.target.value)}
              className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-2 text-xs"
            />
            <input
              type="text"
              value={evTime}
              onChange={(e) => setEvTime(e.target.value)}
              placeholder="Time"
              className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-2 text-xs"
            />
            <input
              type="text"
              value={evVenue}
              onChange={(e) => setEvVenue(e.target.value)}
              placeholder="Venue"
              className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3 py-2 text-xs"
            />
          </div>
          <button
            type="submit"
            className="rounded-xl bg-[#1B3B82] px-4 py-2 text-xs font-semibold text-white"
          >
            Publish to Discover Calendar
          </button>
        </form>
      )}

      {/* 7. ANNOUNCEMENTS */}
      {adminTab === 'announcements' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!annTitle.trim() || !annBody.trim()) return;
            onBroadcastAnnouncement(annTitle.trim(), annBody.trim());
            setAnnTitle('');
            setAnnBody('');
          }}
          className="rounded-2xl border border-[#E5E9F0] bg-white p-5 space-y-3"
        >
          <h2 className="font-display text-sm font-bold text-[#0F172A] flex items-center gap-2">
            <Megaphone className="h-4 w-4 text-[#1B3B82]" /> Broadcast Campus Announcement
          </h2>
          <input
            type="text"
            value={annTitle}
            onChange={(e) => setAnnTitle(e.target.value)}
            placeholder="Announcement headline..."
            className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3.5 py-2 text-xs"
            required
          />
          <textarea
            rows={3}
            value={annBody}
            onChange={(e) => setAnnBody(e.target.value)}
            placeholder="Details for all SRM AP students..."
            className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3.5 py-2 text-xs resize-none"
            required
          />
          <button
            type="submit"
            className="rounded-xl bg-[#1B3B82] px-4 py-2 text-xs font-semibold text-white"
          >
            Broadcast to Campus Feed
          </button>
        </form>
      )}

      {/* Student Role Management Modal */}
      <Modal
        open={Boolean(selectedStudent)}
        onClose={() => setSelectedStudent(null)}
        title={selectedStudent?.displayName ?? 'Student Permissions'}
        subtitle={
          selectedStudent
            ? `${selectedStudent.department} • ${selectedStudent.registrationNumber || selectedStudent.handle}`
            : ''
        }
      >
        {selectedStudent && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] p-3.5 text-xs space-y-1">
              <p>
                <strong>Current Role:</strong> {ROLE_LABELS[selectedStudent.role]}
              </p>
              <p>
                <strong>Strikes:</strong> {selectedStudent.strikeCount} •{' '}
                <strong>Status:</strong>{' '}
                {selectedStudent.isSuspended ? 'Suspended' : 'Active'}
              </p>
            </div>

            {isSuperAdmin ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#0F172A] flex items-center gap-1.5">
                  <UserCheck className="h-4 w-4 text-[#1B3B82]" />
                  Assign Role (Retains Student Account)
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { role: 'admin', label: 'Promote to Admin' },
                      { role: 'moderator', label: 'Assign Moderator' },
                      { role: 'community_moderator', label: 'Community Mod' },
                      { role: 'student', label: 'Demote to Student' },
                    ] as const
                  ).map((action) => (
                    <button
                      key={action.role}
                      type="button"
                      disabled={selectedStudent.role === action.role}
                      onClick={() =>
                        setPendingRoleChange({
                          student: selectedStudent,
                          nextRole: action.role,
                        })
                      }
                      className="rounded-xl border border-[#E5E9F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:border-[#1B3B82] disabled:opacity-40 transition"
                    >
                      {action.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                Only a <strong>Super Admin</strong> can promote or demote roles.
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Role Change Confirmation Dialog */}
      <Modal
        open={Boolean(pendingRoleChange)}
        onClose={() => setPendingRoleChange(null)}
        title="Confirm Role Change"
        subtitle="This action updates server-side permissions and will be recorded in the Audit Log."
      >
        {pendingRoleChange && (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 flex gap-2.5 text-xs text-amber-950">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
              <p>
                Change <strong>{pendingRoleChange.student.displayName}</strong> from{' '}
                <strong>{ROLE_LABELS[pendingRoleChange.student.role]}</strong> to{' '}
                <strong>{ROLE_LABELS[pendingRoleChange.nextRole]}</strong>?
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingRoleChange(null)}
                className="rounded-xl border border-[#E5E9F0] px-4 py-2 text-xs font-semibold text-[#475569]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  onChangeStudentRole(
                    pendingRoleChange.student.id,
                    pendingRoleChange.nextRole
                  );
                  setPendingRoleChange(null);
                  setSelectedStudent(null);
                }}
                className="rounded-xl bg-[#1B3B82] px-4 py-2 text-xs font-semibold text-white"
              >
                Confirm Change
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
