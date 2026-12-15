import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  KeyRound,
  Megaphone,
  Plus,
  Shield,
  ShieldAlert,
  Trash2,
  Upload,
  UserCheck,
  Users,
} from 'lucide-react';
import type {
  AuditLog,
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
import { CommunityManagerSection } from '../components/CommunityManagerSection';
import { ReportModerationSection } from '../components/ReportModerationSection';
import GlassSelect from '../components/ui/GlassSelect';
import LabelInput from '../components/ui/LabelInput';
import { cn } from '../utils/cn';

interface AdminPageProps {
  currentUser: UserProfile;
  students: UserProfile[];
  posts: CommunityPost[];
  reports: ModerationReport[];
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
  onBroadcastAnnouncement: (title: string, content: string) => void;
  onCommunitiesChanged?: () => void;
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
  communities,
  keywords,
  auditLogs,
  appeals,
  onUpdateReportStatus: _onUpdateReportStatus,
  onModeratePost,
  onAddKeyword,
  onToggleKeyword,
  onRemoveKeyword,
  onImportKeywordsCsv,
  onChangeStudentRole,
  onToggleSuspendStudent,
  onResolveAppeal,
  onBroadcastAnnouncement,
  onCommunitiesChanged,
  onExitAdminMode,
}) => {
  const [adminTab, setAdminTab] = useState<
    | 'queue'
    | 'communities'
    | 'students'
    | 'dictionary'
    | 'appeals'
    | 'audit'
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

  // Announcements
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');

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
      <section className="rounded-2xl border border-slate-800 bg-[#20211F] p-5 text-white">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#526457] px-2.5 py-0.5 text-[11px] font-semibold text-blue-100">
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
          { id: 'queue' as const, label: `Moderation (${pendingReviewPosts.length + pendingCount})`, show: true },
          { id: 'communities' as const, label: `Communities (${communities.length})`, show: true },
          { id: 'students' as const, label: isSuperAdmin ? `Students & Roles (${students.length})` : `Students & Pink Slips (${students.length})`, show: true },
          { id: 'dictionary' as const, label: `Dictionary (${keywords.length})`, show: isSuperAdmin },
          { id: 'appeals' as const, label: `Appeals (${appeals.length})`, show: true },
          { id: 'audit' as const, label: `Audit Logs (${auditLogs.length})`, show: isSuperAdmin },
          { id: 'announcements' as const, label: 'Announcements', show: true },
        ]
          .filter((t) => t.show)
          .map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setAdminTab(t.id);
            }}
            className={cn(
              'shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition',
              adminTab === t.id
                ? 'border-[#526457] bg-[#526457] text-white'
                : 'border-[#E7E3DC] bg-white text-[#55544E] hover:text-[#20211F]'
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
                    <span className="font-semibold text-[#20211F]">
                      {p.isAnonymous ? 'Anonymous Post' : p.author?.name} •{' '}
                      <span className="font-mono text-[#526457]">
                        realAuthorId: {p.realAuthorId}
                      </span>
                    </span>
                    <span className="text-[#77766F]">{p.timestamp}</span>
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
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#77766F]">
              Student Reports & Unified Moderation
            </h2>
            <ReportModerationSection
              communities={communities}
              fallbackReports={reports}
              isSuperAdmin={isSuperAdmin}
            />
          </div>
        </div>
      )}

      {/* 2. STUDENT MANAGEMENT & ROLE PROMOTION */}
      {/* 1B. ADMIN-MANAGED COMMUNITIES */}
      {adminTab === 'communities' && (
        <CommunityManagerSection
          communities={communities}
          students={students}
          onCommunitiesChanged={onCommunitiesChanged}
        />
      )}

      {adminTab === 'students' && (
        <div className="space-y-4">
          <LabelInput
            size="sm"
            label="Search Students"
            value={studentQuery}
            onChange={setStudentQuery}
            background="#F3F1EC"
          />

          <div className="space-y-2.5">
            {filteredStudents.map((stu) => (
              <div
                key={stu.id}
                className="rounded-2xl border border-[#E7E3DC] bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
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
                      <p className="text-xs font-bold text-[#20211F] truncate">
                        {stu.displayName}
                      </p>
                      <span className="rounded-full bg-[#EDF1EE] px-2 py-0.5 text-[10px] font-semibold text-[#526457]">
                        {ROLE_LABELS[stu.role]}
                      </span>
                      {stu.isSuspended && (
                        <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                          Suspended
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#77766F] truncate">
                      {stu.registrationNumber || stu.handle} • {stu.department} • Strikes: {stu.strikeCount}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSelectedStudent(stu)}
                    className="rounded-lg border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-1.5 text-xs font-semibold text-[#20211F] hover:bg-slate-100"
                  >
                    {isSuperAdmin ? 'Manage' : 'Details'}
                  </button>
                  {isSuperAdmin && (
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
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. DICTIONARY MANAGEMENT (Aho-Corasick + CSV Import) */}
      {adminTab === 'dictionary' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-sm font-bold text-[#20211F]">
                  Restricted Words Dictionary ({keywords.length} entries)
                </h2>
                <p className="text-[11px] text-[#77766F]">
                  Supports 5,000–6,000+ patterns via Aho-Corasick Trie. Matches enter review queue automatically.
                </p>
              </div>
              <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-1.5 text-xs font-semibold text-[#526457] hover:bg-slate-100">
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
              <LabelInput
                size="sm"
                label="Keyword"
                value={newWord}
                onChange={setNewWord}
                className="sm:col-span-2"
                required
              />
              <GlassSelect
                size="md"
                className="w-full"
                value={newCategory}
                onValueChange={(v) => setNewCategory(v as ModerationKeyword['category'])}
                options={[
                  { value: 'harassment', label: 'Harassment' },
                  { value: 'hate_speech', label: 'Hate Speech' },
                  { value: 'profanity', label: 'Profanity' },
                  { value: 'doxxing', label: 'Doxxing' },
                  { value: 'spam', label: 'Spam' },
                  { value: 'other', label: 'Other' },
                ]}
              />
              <div className="flex gap-1.5">
                <GlassSelect
                  size="md"
                  className="flex-1"
                  value={newSeverity}
                  onValueChange={(v) => setNewSeverity(v as ModerationKeyword['severity'])}
                  options={[
                    { value: 'low', label: 'Low' },
                    { value: 'medium', label: 'Medium' },
                    { value: 'high', label: 'High' },
                  ]}
                />
                <button
                  type="submit"
                  className="rounded-xl bg-[#526457] px-3 py-2 text-xs font-semibold text-white"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </form>

            {/* Live Aho-Corasick Tester */}
            <div className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3 space-y-2">
              <p className="text-[11px] font-semibold text-[#20211F]">
                Test Aho-Corasick Matcher
              </p>
              <LabelInput
                size="sm"
                label="Test Sample"
                value={testInput}
                onChange={setTestInput}
                background="#F5F2EC"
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

          <LabelInput
            size="sm"
            label="Filter Dictionary"
            value={kwSearch}
            onChange={setKwSearch}
            background="#F3F1EC"
          />

          <div className="space-y-2">
            {filteredKeywords.slice(0, 100).map((kw) => (
              <div
                key={kw.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-[#20211F]">
                    {kw.word}
                  </span>
                  <span className="rounded-md bg-[#EDE8DF] px-2 py-0.5 text-[10px] font-semibold text-[#55544E]">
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
                    className="p-1 text-[#77766F] hover:text-rose-600"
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
            <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center text-xs text-[#77766F]">
              No suspension or strike appeals pending.
            </div>
          ) : (
            appeals.map((ap) => (
              <div
                key={ap.id}
                className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-[#20211F]">{ap.userName}</span>
                  <span className="text-[#77766F]">{ap.createdAt} • {ap.status}</span>
                </div>
                <p className="text-xs text-[#55544E]">{ap.reason}</p>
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
                      className="rounded-lg border border-[#E7E3DC] px-3 py-1.5 text-xs font-semibold text-rose-600"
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
              className="rounded-2xl border border-[#E7E3DC] bg-white p-4 flex items-start justify-between gap-3"
            >
              <div>
                <span className="rounded-md bg-[#EDF1EE] px-2 py-0.5 font-mono text-[10px] font-bold text-[#526457]">
                  {log.action}
                </span>
                <p className="mt-1.5 text-xs font-medium text-[#20211F]">{log.details}</p>
                <p className="mt-0.5 text-[11px] text-[#77766F]">
                  Actor: {log.adminName || log.adminId} • Target: {log.targetId}
                </p>
              </div>
              <span className="text-[11px] text-[#77766F] shrink-0">{log.timestamp}</span>
            </div>
          ))}
        </div>
      )}

      {/* 6. ANNOUNCEMENTS */}
      {adminTab === 'announcements' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!annTitle.trim() || !annBody.trim()) return;
            onBroadcastAnnouncement(annTitle.trim(), annBody.trim());
            setAnnTitle('');
            setAnnBody('');
          }}
          className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-3"
        >
          <h2 className="font-display text-sm font-bold text-[#20211F] flex items-center gap-2">
            <Megaphone className="h-4 w-4 text-[#526457]" /> Broadcast Campus Announcement
          </h2>
          <LabelInput
            size="sm"
            label="Headline"
            value={annTitle}
            onChange={setAnnTitle}
            required
          />
          <textarea
            rows={3}
            value={annBody}
            onChange={(e) => setAnnBody(e.target.value)}
            placeholder="Details for all SRM AP students..."
            className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs resize-none"
            required
          />
          <button
            type="submit"
            className="rounded-xl bg-[#526457] px-4 py-2 text-xs font-semibold text-white"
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
            <div className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3.5 text-xs space-y-1">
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
                <p className="text-xs font-semibold text-[#20211F] flex items-center gap-1.5">
                  <UserCheck className="h-4 w-4 text-[#526457]" />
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
                      className="rounded-xl border border-[#E7E3DC] bg-white px-3 py-2 text-xs font-semibold text-[#20211F] hover:border-[#526457] disabled:opacity-40 transition"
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
                className="rounded-xl border border-[#E7E3DC] px-4 py-2 text-xs font-semibold text-[#55544E]"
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
                className="rounded-xl bg-[#526457] px-4 py-2 text-xs font-semibold text-white"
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
