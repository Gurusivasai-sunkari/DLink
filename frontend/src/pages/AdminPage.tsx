import React, { useState } from 'react';
import {
  AlertTriangle,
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
  Community,
  CommunityMember,
  CommunityPost,
  ModerationKeyword,
  ModerationReport,
  ModerationStatus,
  UserAppeal,
  UserProfile,
  UserRole,
} from '../types';
import { isSuperAdminRole } from '../features/auth/roleAccess';
import { apiClient, isBackendConfigured } from '../services/api';
import { authStorage } from '../features/auth/mockAuth';
import { checkContentModeration } from '../utils/moderationEngine';
import { Modal } from '../components/Modal';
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
  onUpdateReportStatus,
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

  // Admin Community Management state
  const [adminCommunities, setAdminCommunities] = useState<Community[]>(communities);
  const [commBusy, setCommBusy] = useState(false);
  const [commFeedback, setCommFeedback] = useState<string | null>(null);
  const [commError, setCommError] = useState<string | null>(null);
  const [editingComm, setEditingComm] = useState<Community | null>(null);
  const [manageMembersComm, setManageMembersComm] = useState<Community | null>(null);
  const [commMembersList, setCommMembersList] = useState<CommunityMember[]>([]);
  const [assignUserId, setAssignUserId] = useState('');
  const [assignRole, setAssignRole] = useState<'COMMUNITY_OWNER' | 'COMMUNITY_MODERATOR' | 'MEMBER'>('COMMUNITY_OWNER');

  // Create Community Form state
  const [cName, setCName] = useState('');
  const [cDesc, setCDesc] = useState('');
  const [cCategory, setCCategory] = useState<Community['category']>('department');
  const [cVisibility, setCVisibility] = useState<'PUBLIC' | 'PRIVATE'>('PUBLIC');
  const [cPurpose, setCPurpose] = useState('');
  const [cRules, setCRules] = useState('Be respectful to all SRM AP peers.\nKeep discussions relevant and constructive.');
  const [cDept, setCDept] = useState('');
  const [cHostel, setCHostel] = useState('');
  const [cClubType, setCClubType] = useState('');
  const [cInterestTags, setCInterestTags] = useState('');
  const [cLogoUrl, setCLogoUrl] = useState('');
  const [cCoverUrl, setCCoverUrl] = useState('');

  const refreshAdminCommunities = async () => {
    if (isBackendConfigured() && authStorage.getToken()) {
      try {
        const res = await apiClient.listCommunities({ includeInactive: true });
        setAdminCommunities(res.communities);
        onCommunitiesChanged?.();
      } catch (err) {
        setCommError(err instanceof Error ? err.message : 'Failed to load communities.');
      }
    }
  };

  const handleCreateAdminCommunity = async (e: React.FormEvent) => {
    e.preventDefault();
    setCommError(null);
    setCommFeedback(null);
    const rules = cRules
      .split('\n')
      .map((r) => r.trim())
      .filter(Boolean);
    if (!cName.trim() || !cDesc.trim() || !cPurpose.trim() || rules.length === 0) {
      setCommError('Name, description, purpose, and at least one guideline are required.');
      return;
    }
    setCommBusy(true);
    try {
      const res = await apiClient.createCommunity({
        name: cName.trim(),
        description: cDesc.trim(),
        category: cCategory,
        visibility: cVisibility,
        purpose: cPurpose.trim(),
        rules,
        department: cCategory === 'department' ? cDept.trim() || undefined : undefined,
        hostel: cCategory === 'hostel' ? cHostel.trim() || undefined : undefined,
        clubType: cCategory === 'club' ? cClubType.trim() || undefined : undefined,
        interestTags:
          cCategory === 'interest'
            ? cInterestTags
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean)
            : [],
        logoUrl: cLogoUrl.trim() || undefined,
        coverUrl: cCoverUrl.trim() || undefined,
        isActive: true,
      });
      setCName('');
      setCDesc('');
      setCPurpose('');
      setCDept('');
      setCHostel('');
      setCClubType('');
      setCInterestTags('');
      setCLogoUrl('');
      setCCoverUrl('');
      setCommFeedback(`Created community "${res.community.name}".`);
      await refreshAdminCommunities();
    } catch (err) {
      setCommError(err instanceof Error ? err.message : 'Unable to create community.');
    } finally {
      setCommBusy(false);
    }
  };

  const openMemberManager = async (comm: Community) => {
    setManageMembersComm(comm);
    setCommMembersList(comm.members ?? []);
    if (isBackendConfigured() && authStorage.getToken()) {
      try {
        const res = await apiClient.listCommunityMembers(comm.id);
        setCommMembersList(res.members);
      } catch (err) {
        setCommError(err instanceof Error ? err.message : 'Unable to load members.');
      }
    }
  };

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
          { id: 'communities' as const, label: `Communities (${adminCommunities.length || communities.length})`, show: true },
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
              if (t.id === 'communities') {
                void refreshAdminCommunities();
              }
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
              Student Reports ({reports.length})
            </h2>
            {reports.map((rep) => (
              <div
                key={rep.id}
                className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-[#20211F]">
                      {rep.targetType}
                    </span>
                    {rep.isAnonymousTarget && (
                      <span className="rounded-md bg-[#EDF1EE] px-2 py-0.5 text-[11px] font-semibold text-[#526457]">
                        Anonymous Target
                      </span>
                    )}
                    <span className="text-[11px] text-[#77766F]">{rep.reportedAt}</span>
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
                <p className="rounded-xl bg-[#F5F2EC] border border-[#E7E3DC] p-3 text-xs text-[#1E293B]">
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
                    className="rounded-lg border border-[#E7E3DC] px-3 py-1.5 text-xs font-semibold text-[#55544E] hover:bg-slate-50"
                  >
                    Restore / Dismiss
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateReportStatus(rep.id, 'Escalated' as ModerationReport['status'])}
                    className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                  >
                    Escalate to Super Admin
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. STUDENT MANAGEMENT & ROLE PROMOTION */}
      {/* 1B. ADMIN-MANAGED COMMUNITIES */}
      {adminTab === 'communities' && (
        <div className="space-y-4">
          {commError && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
              {commError}
            </div>
          )}
          {commFeedback && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-700">
              {commFeedback}
            </div>
          )}

          {/* Create Community Form */}
          <form
            onSubmit={handleCreateAdminCommunity}
            className="rounded-2xl border border-[#E7E3DC] bg-white p-4 sm:p-5 space-y-3"
          >
            <h2 className="font-display text-sm font-bold text-[#20211F]">
              Create Official Community
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={cName}
                onChange={(e) => setCName(e.target.value)}
                placeholder="Community name (required)"
                className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
                required
              />
              <select
                value={cCategory}
                onChange={(e) => setCCategory(e.target.value as Community['category'])}
                className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
              >
                <option value="department">DEPARTMENT</option>
                <option value="hostel">HOSTEL</option>
                <option value="club">CLUB</option>
                <option value="interest">INTEREST</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <select
                value={cVisibility}
                onChange={(e) => setCVisibility(e.target.value as 'PUBLIC' | 'PRIVATE')}
                className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
              >
                <option value="PUBLIC">PUBLIC (Discoverable & Open Join)</option>
                <option value="PRIVATE">PRIVATE (Approved Members Only)</option>
              </select>

              {cCategory === 'department' && (
                <select
                  value={cDept}
                  onChange={(e) => setCDept(e.target.value)}
                  className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
                >
                  <option value="">Select department (optional)</option>
                  {Array.from(new Set(students.map((s) => s.department).filter(Boolean))).map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              )}
              {cCategory === 'hostel' && (
                <input
                  type="text"
                  value={cHostel}
                  onChange={(e) => setCHostel(e.target.value)}
                  placeholder="Hostel name (optional)"
                  className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
                />
              )}
              {cCategory === 'club' && (
                <input
                  type="text"
                  value={cClubType}
                  onChange={(e) => setCClubType(e.target.value)}
                  placeholder="Club classification (e.g. Technical, Cultural)"
                  className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
                />
              )}
              {cCategory === 'interest' && (
                <input
                  type="text"
                  value={cInterestTags}
                  onChange={(e) => setCInterestTags(e.target.value)}
                  placeholder="Interest tags, comma-separated (e.g. coding, music)"
                  className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
                />
              )}
            </div>

            <textarea
              rows={2}
              value={cDesc}
              onChange={(e) => setCDesc(e.target.value)}
              placeholder="Community description (required)"
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs resize-none"
              required
            />
            <textarea
              rows={2}
              value={cPurpose}
              onChange={(e) => setCPurpose(e.target.value)}
              placeholder="Community purpose (required)"
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs resize-none"
              required
            />
            <textarea
              rows={2}
              value={cRules}
              onChange={(e) => setCRules(e.target.value)}
              placeholder="Community guidelines (one per line, required)"
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs resize-none"
              required
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="url"
                value={cLogoUrl}
                onChange={(e) => setCLogoUrl(e.target.value)}
                placeholder="Logo URL (optional)"
                className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
              />
              <input
                type="url"
                value={cCoverUrl}
                onChange={(e) => setCCoverUrl(e.target.value)}
                placeholder="Cover image URL (optional)"
                className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={commBusy}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#3F4E42] px-4 py-2 text-xs font-semibold text-white hover:bg-[#324035] disabled:opacity-50 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                {commBusy ? 'Creating...' : 'Create & Publish Community'}
              </button>
            </div>
          </form>

          {/* Existing Communities List */}
          <div className="space-y-2.5">
            {(adminCommunities.length ? adminCommunities : communities).map((c) => (
              <div
                key={c.id}
                className="rounded-2xl border border-[#E7E3DC] bg-white p-4 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full bg-[#EDF1EE] px-2 py-0.5 text-[10px] font-bold uppercase text-[#3F4E42]">
                      {c.category}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-[#55544E]">
                      {c.visibility || 'PUBLIC'}
                    </span>
                    {c.isArchived ? (
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                        Archived
                      </span>
                    ) : c.isActive === false ? (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                        Inactive
                      </span>
                    ) : (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                        Active
                      </span>
                    )}
                    <span className="text-[11px] text-[#77766F]">
                      {c.memberCount} members
                    </span>
                  </div>
                  <p className="mt-1 font-display text-sm font-bold text-[#20211F]">{c.name}</p>
                  <p className="text-xs text-[#55544E] line-clamp-1">{c.description}</p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openMemberManager(c)}
                    className="rounded-lg border border-[#E7E3DC] px-2.5 py-1.5 text-[11px] font-semibold text-[#20211F] hover:bg-[#F5F2EC] cursor-pointer"
                  >
                    Members & Roles
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingComm(c)}
                    className="rounded-lg border border-[#E7E3DC] px-2.5 py-1.5 text-[11px] font-semibold text-[#20211F] hover:bg-[#F5F2EC] cursor-pointer"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiClient.updateCommunity(c.id, { isActive: !(c.isActive ?? true) });
                      await refreshAdminCommunities();
                    }}
                    className="rounded-lg border border-amber-200 px-2.5 py-1.5 text-[11px] font-semibold text-amber-700 hover:bg-amber-50 cursor-pointer"
                  >
                    {c.isActive === false ? 'Activate' : 'Deactivate'}
                  </button>
                  {!c.isArchived && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiClient.updateCommunity(c.id, { isArchived: true });
                        await refreshAdminCommunities();
                      }}
                      className="rounded-lg border border-rose-200 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                    >
                      Archive
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {adminTab === 'students' && (
        <div className="space-y-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#77766F]" />
            <input
              type="search"
              value={studentQuery}
              onChange={(e) => setStudentQuery(e.target.value)}
              placeholder="Search student by name, @srmap.edu.in email, or registration number..."
              className="w-full rounded-xl border border-[#E7E3DC] bg-white py-2.5 pl-10 pr-4 text-xs focus:border-[#526457] focus:outline-none"
            />
          </div>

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
                  {isSuperAdmin ? (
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
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        const reason = window.prompt(`Issue Pink Slip #1 warning to ${stu.displayName} — enter reason:`);
                        if (!reason || reason.trim().length < 5) return;
                        try {
                          await apiClient.issuePinkSlip(stu.id, 1, reason.trim());
                          window.alert(`Pink Slip #1 issued to ${stu.displayName}.`);
                        } catch (err) {
                          window.alert(err instanceof Error ? err.message : 'Unable to issue Pink Slip.');
                        }
                      }}
                      className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                    >
                      Issue Pink Slip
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
              <input
                type="text"
                value={newWord}
                onChange={(e) => setNewWord(e.target.value)}
                placeholder="Add keyword or phrase..."
                className="sm:col-span-2 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
                required
              />
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as ModerationKeyword['category'])}
                className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-2.5 py-2 text-xs"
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
                  className="flex-1 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-2 py-2 text-xs"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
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
              <input
                type="text"
                value={testInput}
                onChange={(e) => setTestInput(e.target.value)}
                placeholder="Type sample post text to test matching..."
                className="w-full rounded-lg border border-[#E7E3DC] bg-white px-3 py-1.5 text-xs"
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
            className="w-full rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2 text-xs"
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
          <input
            type="text"
            value={annTitle}
            onChange={(e) => setAnnTitle(e.target.value)}
            placeholder="Announcement headline..."
            className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs"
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

      {/* Edit Community Modal */}
      <Modal
        open={Boolean(editingComm)}
        onClose={() => setEditingComm(null)}
        title={`Edit ${editingComm?.name ?? 'Community'}`}
      >
        {editingComm && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await apiClient.updateCommunity(editingComm.id, {
                name: editingComm.name,
                description: editingComm.description,
                purpose: editingComm.purpose,
                visibility: editingComm.visibility || 'PUBLIC',
              });
              setEditingComm(null);
              await refreshAdminCommunities();
            }}
            className="space-y-3"
          >
            <input
              type="text"
              value={editingComm.name}
              onChange={(e) => setEditingComm({ ...editingComm, name: e.target.value })}
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
              required
            />
            <select
              value={editingComm.visibility || 'PUBLIC'}
              onChange={(e) =>
                setEditingComm({
                  ...editingComm,
                  visibility: e.target.value as 'PUBLIC' | 'PRIVATE',
                })
              }
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
            >
              <option value="PUBLIC">PUBLIC</option>
              <option value="PRIVATE">PRIVATE</option>
            </select>
            <textarea
              rows={2}
              value={editingComm.description}
              onChange={(e) =>
                setEditingComm({ ...editingComm, description: e.target.value })
              }
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs resize-none"
              required
            />
            <textarea
              rows={2}
              value={editingComm.purpose || ''}
              onChange={(e) =>
                setEditingComm({ ...editingComm, purpose: e.target.value })
              }
              placeholder="Purpose"
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs resize-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingComm(null)}
                className="rounded-xl border border-[#E7E3DC] px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#3F4E42] px-4 py-2 text-xs font-semibold text-white"
              >
                Save Changes
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Community Members & Roles Manager Modal */}
      <Modal
        open={Boolean(manageMembersComm)}
        onClose={() => setManageMembersComm(null)}
        title={`Manage Members — ${manageMembersComm?.name ?? ''}`}
      >
        {manageMembersComm && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <select
                value={assignUserId}
                onChange={(e) => setAssignUserId(e.target.value)}
                className="flex-1 min-w-[160px] rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
              >
                <option value="">Select user to add/assign role...</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.displayName} ({s.handle})
                  </option>
                ))}
              </select>
              <select
                value={assignRole}
                onChange={(e) => setAssignRole(e.target.value as any)}
                className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
              >
                <option value="COMMUNITY_OWNER">COMMUNITY_OWNER</option>
                <option value="COMMUNITY_MODERATOR">COMMUNITY_MODERATOR</option>
                <option value="MEMBER">MEMBER</option>
              </select>
              <button
                type="button"
                disabled={!assignUserId}
                onClick={async () => {
                  if (!assignUserId) return;
                  await apiClient.updateCommunityMember(manageMembersComm.id, assignUserId, {
                    role: assignRole,
                    status: 'JOINED',
                  });
                  await openMemberManager(manageMembersComm);
                  await refreshAdminCommunities();
                }}
                className="rounded-xl bg-[#3F4E42] px-3 py-2 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
              >
                Assign
              </button>
            </div>

            <div className="space-y-2 max-h-72 overflow-y-auto">
              {commMembersList.length === 0 ? (
                <p className="text-xs text-[#77766F]">No members yet.</p>
              ) : (
                commMembersList.map((m) => (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-2.5"
                  >
                    <div>
                      <p className="text-xs font-bold text-[#20211F]">
                        {m.displayName || m.name}
                      </p>
                      <p className="text-[11px] text-[#77766F]">
                        {m.role} • {m.status || 'JOINED'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {m.status === 'PENDING' && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiClient.updateCommunityMember(manageMembersComm.id, m.id, {
                              status: 'JOINED',
                            });
                            await openMemberManager(manageMembersComm);
                            await refreshAdminCommunities();
                          }}
                          className="rounded-lg bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white cursor-pointer"
                        >
                          Approve
                        </button>
                      )}
                      <select
                        value={m.role}
                        onChange={async (e) => {
                          await apiClient.updateCommunityMember(manageMembersComm.id, m.id, {
                            role: e.target.value as any,
                          });
                          await openMemberManager(manageMembersComm);
                          await refreshAdminCommunities();
                        }}
                        className="rounded-lg border border-[#E7E3DC] bg-white px-2 py-1 text-[10px]"
                      >
                        <option value="COMMUNITY_OWNER">COMMUNITY_OWNER</option>
                        <option value="COMMUNITY_MODERATOR">COMMUNITY_MODERATOR</option>
                        <option value="MEMBER">MEMBER</option>
                      </select>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiClient.removeCommunityMember(manageMembersComm.id, m.id);
                          await openMemberManager(manageMembersComm);
                          await refreshAdminCommunities();
                        }}
                        className="rounded-lg border border-rose-200 px-2 py-1 text-[10px] font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
