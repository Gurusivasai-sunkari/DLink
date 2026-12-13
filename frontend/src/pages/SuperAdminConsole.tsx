import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookX,
  CheckCircle2,
  ClipboardList,
  FileWarning,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Scale,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Trash2,
  Upload,
  UserCheck,
  UserCog,
  X,
} from 'lucide-react';
import type {
  AuditLog,
  Community,
  DisplayNameRequest,
  GovernanceOverview,
  ModerationKeyword,
  ModerationReport,
  PinkSlip,
  StaffAccount,
  UserAppeal,
  UserProfile,
  UserRole,
} from '../types';
import { apiClient, isBackendConfigured } from '../services/api';
import { authStorage } from '../features/auth/mockAuth';
import { checkContentModeration } from '../utils/moderationEngine';
import { Modal } from '../components/Modal';
import { cn } from '../utils/cn';

type ConsoleModule =
  | 'overview'
  | 'reports'
  | 'staff'
  | 'dictionary'
  | 'pink-slips'
  | 'appeals'
  | 'name-requests'
  | 'audit'
  | 'settings';

interface SuperAdminConsoleProps {
  currentUser: UserProfile;
  students: UserProfile[];
  reports: ModerationReport[];
  communities: Community[];
  keywords: ModerationKeyword[];
  auditLogs: AuditLog[];
  appeals: UserAppeal[];
  onUpdateReportStatus: (id: string, status: ModerationReport['status'], reason?: string) => void;
  onAddKeyword: (
    word: string,
    severity: ModerationKeyword['severity'],
    category: ModerationKeyword['category']
  ) => void;
  onToggleKeyword: (id: string) => void;
  onRemoveKeyword: (id: string) => void;
  onImportKeywordsCsv: (csvText: string) => void;
  onChangeStudentRole: (
    studentId: string,
    nextRole: UserRole,
    reason?: string,
    temporaryPassword?: string
  ) => void;
  onToggleSuspendStudent: (studentId: string, reason?: string) => void;
  onResolveAppeal: (appealId: string, status: 'Approved' | 'Rejected') => void;
  onSignOut?: () => void;
}

const NAV_ITEMS: { id: ConsoleModule; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'reports', label: 'Reports & Escalations', icon: FileWarning },
  { id: 'staff', label: 'Admin & Mod Management', icon: UserCog },
  { id: 'dictionary', label: 'Restricted Dictionary', icon: BookX },
  { id: 'pink-slips', label: 'Pink Slips & Suspensions', icon: AlertTriangle },
  { id: 'appeals', label: 'Appeals', icon: Scale },
  { id: 'name-requests', label: 'Display Name Requests', icon: UserCheck },
  { id: 'audit', label: 'Audit Logs', icon: ClipboardList },
  { id: 'settings', label: 'Governance Settings', icon: Settings },
];

export const SuperAdminConsole: React.FC<SuperAdminConsoleProps> = ({
  currentUser,
  students,
  reports,
  communities,
  keywords,
  auditLogs,
  appeals,
  onUpdateReportStatus,
  onAddKeyword,
  onToggleKeyword,
  onRemoveKeyword,
  onImportKeywordsCsv,
  onChangeStudentRole,
  onToggleSuspendStudent,
  onResolveAppeal,
  onSignOut,
}) => {
  const [activeModule, setActiveModule] = useState<ConsoleModule>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Live governance data
  const [overview, setOverview] = useState<GovernanceOverview | null>(null);
  const [staffAccounts, setStaffAccounts] = useState<StaffAccount[]>([]);
  const [pinkSlips, setPinkSlips] = useState<PinkSlip[]>([]);
  const [nameRequests, setNameRequests] = useState<DisplayNameRequest[]>([]);
  const [govSettings, setGovSettings] = useState<Record<string, unknown>>({
    freeDisplayNameChanges: 3,
    requireReasonForModeration: true,
    notifyAdminsOnNewReport: true,
    notifySuperAdminsOnNewReport: true,
    dictionaryAutoHoldOnly: true,
  });
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Filters
  const [reportStatusFilter, setReportStatusFilter] = useState<string>('ALL');
  const [reportTypeFilter, setReportTypeFilter] = useState<string>('ALL');
  const [reportSeverityFilter, setReportSeverityFilter] = useState<string>('ALL');
  const [selectedReport, setSelectedReport] = useState<ModerationReport | null>(null);
  const [overrideReason, setOverrideReason] = useState('');

  // Staff / Role Modal
  const [studentSearch, setStudentSearch] = useState('');
  const [roleModalUser, setRoleModalUser] = useState<{
    id: string;
    displayName: string;
    role: UserRole;
    registrationNumber?: string | null;
  } | null>(null);
  const [nextRoleChoice, setNextRoleChoice] = useState<UserRole>('admin');
  const [roleReason, setRoleReason] = useState('');
  const [tempPassword, setTempPassword] = useState('');

  // Community Moderator Assignment
  const [modAssignUserId, setModAssignUserId] = useState('');
  const [modAssignCommunityId, setModAssignCommunityId] = useState('');

  // Suspension Modal
  const [suspendTarget, setSuspendTarget] = useState<{
    id: string;
    displayName: string;
    isSuspended: boolean;
  } | null>(null);
  const [suspendReason, setSuspendReason] = useState('');

  // Pink slip reversal
  const [reverseSlipTarget, setReverseSlipTarget] = useState<PinkSlip | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  // Dictionary
  const [kwSearch, setKwSearch] = useState('');
  const [newWord, setNewWord] = useState('');
  const [newCategory, setNewCategory] = useState<ModerationKeyword['category']>('harassment');
  const [newSeverity, setNewSeverity] = useState<ModerationKeyword['severity']>('medium');
  const [testInput, setTestInput] = useState('');

  // Display name review
  const [nameReviewTarget, setNameReviewTarget] = useState<{
    req: DisplayNameRequest;
    decision: 'APPROVED' | 'REJECTED';
  } | null>(null);
  const [nameDecisionReason, setNameDecisionReason] = useState('');

  // Audit filter
  const [auditFilter, setAuditFilter] = useState('');

  const loadGovernanceData = useCallback(async () => {
    if (!isBackendConfigured() || !authStorage.getToken()) return;
    try {
      const [ov, st, ps, dn, gs] = await Promise.all([
        apiClient.getGovernanceOverview(),
        apiClient.listStaffAccounts(),
        apiClient.listPinkSlips(),
        apiClient.listAdminDisplayNameRequests(),
        apiClient.getGovernanceSettings(),
      ]);
      setOverview(ov);
      setStaffAccounts(st.staff);
      setPinkSlips(ps.pinkSlips);
      setNameRequests(dn.requests);
      setGovSettings(gs.settings);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load governance data.');
    }
  }, []);

  useEffect(() => {
    void loadGovernanceData();
  }, [loadGovernanceData]);

  const filteredReports = reports.filter((r) => {
    if (reportStatusFilter !== 'ALL' && r.status.toUpperCase() !== reportStatusFilter) return false;
    if (reportTypeFilter !== 'ALL' && r.targetType !== reportTypeFilter) return false;
    if (reportSeverityFilter !== 'ALL' && (r.severity || 'MEDIUM') !== reportSeverityFilter) return false;
    return true;
  });

  const filteredKeywords = keywords.filter((k) => {
    const q = kwSearch.trim().toLowerCase();
    return !q || k.word.toLowerCase().includes(q) || k.category.toLowerCase().includes(q);
  });

  const enabledWords = keywords.filter((k) => k.isEnabled).map((k) => k.word);
  const testResult = testInput.trim() ? checkContentModeration(testInput, enabledWords) : null;

  const dictionaryLogs = auditLogs.filter((l) =>
    ['KEYWORD_ADDED', 'KEYWORD_UPDATED', 'KEYWORD_REMOVED', 'DICTIONARY_CSV_IMPORT'].includes(l.action)
  );

  const filteredLogs = auditLogs.filter((l) => {
    const q = auditFilter.trim().toLowerCase();
    return !q || l.action.toLowerCase().includes(q) || l.details.toLowerCase().includes(q);
  });

  const filteredStudents = students.filter((s) => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      s.displayName.toLowerCase().includes(q) ||
      (s.registrationNumber?.toLowerCase().includes(q) ?? false) ||
      s.handle.toLowerCase().includes(q)
    );
  });

  const handleConfirmRoleChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleModalUser || roleReason.trim().length < 3) return;
    setErrorMsg(null);
    onChangeStudentRole(
      roleModalUser.id,
      nextRoleChoice,
      roleReason.trim(),
      tempPassword.trim() || undefined
    );
    setFeedback(`Updated role for ${roleModalUser.displayName} to ${nextRoleChoice}.`);
    setRoleModalUser(null);
    setRoleReason('');
    setTempPassword('');
    setTimeout(() => void loadGovernanceData(), 400);
  };

  const handleAssignCommunityMod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modAssignUserId || !modAssignCommunityId) return;
    setErrorMsg(null);
    try {
      await apiClient.updateCommunityMember(modAssignCommunityId, modAssignUserId, {
        role: 'COMMUNITY_MODERATOR',
        status: 'JOINED',
      });
      setFeedback('Assigned community moderator.');
      setModAssignUserId('');
      setModAssignCommunityId('');
      await loadGovernanceData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to assign community moderator.');
    }
  };

  const handleConfirmSuspend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendTarget || suspendReason.trim().length < 3) return;
    onToggleSuspendStudent(suspendTarget.id, suspendReason.trim());
    setFeedback(
      `${suspendTarget.isSuspended ? 'Lifted suspension for' : 'Suspended'} ${suspendTarget.displayName}.`
    );
    setSuspendTarget(null);
    setSuspendReason('');
    setTimeout(() => void loadGovernanceData(), 400);
  };

  const handleConfirmReverseSlip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseSlipTarget || reverseReason.trim().length < 5) return;
    try {
      await apiClient.reversePinkSlip(reverseSlipTarget.id, reverseReason.trim());
      setFeedback(`Reversed Pink Slip for ${reverseSlipTarget.userName || reverseSlipTarget.userId}.`);
      setReverseSlipTarget(null);
      setReverseReason('');
      await loadGovernanceData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reverse Pink Slip.');
    }
  };

  const handleConfirmNameDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameReviewTarget || nameDecisionReason.trim().length < 3) return;
    try {
      await apiClient.reviewDisplayNameRequest(
        nameReviewTarget.req.id,
        nameReviewTarget.decision,
        nameDecisionReason.trim()
      );
      setFeedback(`Display name request ${nameReviewTarget.decision.toLowerCase()}.`);
      setNameReviewTarget(null);
      setNameDecisionReason('');
      await loadGovernanceData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to review request.');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiClient.updateGovernanceSettings(govSettings);
      setFeedback('Governance settings saved.');
      await loadGovernanceData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save governance settings.');
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F2EC] text-[#20211F] flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#20211F] text-white">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              className="lg:hidden flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800"
              aria-label="Toggle governance navigation"
            >
              {mobileNavOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#526457]">
                <Shield className="h-4 w-4 text-white" />
              </div>
              <div>
                <p className="font-display text-sm font-bold leading-tight">
                  DLink Governance Console
                </p>
                <p className="text-[10px] text-slate-400">Super Admin Authority • SRM AP</p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden sm:block text-right">
              <p className="text-xs font-semibold text-white">{currentUser.displayName}</p>
              <p className="text-[10px] text-slate-400">{currentUser.registrationNumber || 'SUPER_ADMIN'}</p>
            </div>
            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-700 transition"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-7xl flex-1 gap-6 px-4 py-6">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block w-64 shrink-0">
          <nav className="sticky top-20 space-y-1 rounded-2xl border border-[#E7E3DC] bg-white p-2.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeModule === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveModule(item.id)}
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold transition text-left',
                    active
                      ? 'bg-[#20211F] text-white'
                      : 'text-[#55544E] hover:bg-[#F5F2EC] hover:text-[#20211F]'
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Mobile Drawer */}
        {mobileNavOpen && (
          <div className="fixed inset-0 z-40 lg:hidden bg-black/40" onClick={() => setMobileNavOpen(false)}>
            <nav
              className="h-full w-72 bg-white p-4 space-y-1 overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <p className="px-2 pb-2 text-[11px] font-bold uppercase tracking-wider text-[#77766F]">
                Governance Modules
              </p>
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveModule(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={cn(
                      'flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold transition text-left',
                      active ? 'bg-[#20211F] text-white' : 'text-[#55544E] hover:bg-[#F5F2EC]'
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        )}

        {/* Main Content Area */}
        <main className="min-w-0 flex-1 space-y-5">
          {feedback && (
            <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
              <span>{feedback}</span>
              <button type="button" onClick={() => setFeedback(null)} className="text-emerald-700">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {errorMsg && (
            <div className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-900">
              <span>{errorMsg}</span>
              <button type="button" onClick={() => setErrorMsg(null)} className="text-rose-700">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* 1. OVERVIEW */}
          {activeModule === 'overview' && (
            <div className="space-y-5">
              <div>
                <h1 className="font-display text-lg font-bold text-[#20211F]">Governance Overview</h1>
                <p className="text-xs text-[#77766F]">
                  Live database metrics and recent platform governance activity.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  {
                    label: 'Pending Reports',
                    value: overview?.pendingReports ?? reports.filter((r) => r.status === 'Pending').length,
                    target: 'reports' as const,
                  },
                  {
                    label: 'Escalated Reports',
                    value: overview?.escalatedReports ?? reports.filter((r) => r.status === 'Escalated').length,
                    target: 'reports' as const,
                  },
                  {
                    label: 'Resolved Reports',
                    value: overview?.resolvedReports ?? reports.filter((r) => r.status === 'Resolved').length,
                    target: 'reports' as const,
                  },
                  {
                    label: 'Active Admins',
                    value: overview?.activeAdmins ?? staffAccounts.filter((s) => s.role === 'ADMIN' && !s.isSuspended).length,
                    target: 'staff' as const,
                  },
                  {
                    label: 'Active Moderators',
                    value:
                      overview?.activeModerators ??
                      staffAccounts.filter((s) => ['MODERATOR', 'COMMUNITY_MODERATOR'].includes(s.role)).length,
                    target: 'staff' as const,
                  },
                  {
                    label: 'Name Requests',
                    value: overview?.pendingDisplayNameRequests ?? nameRequests.filter((n) => n.status === 'PENDING').length,
                    target: 'name-requests' as const,
                  },
                  {
                    label: 'Active Pink Slips',
                    value: overview?.activePinkSlips ?? pinkSlips.filter((p) => p.status === 'ACTIVE').length,
                    target: 'pink-slips' as const,
                  },
                  {
                    label: 'Pending Appeals',
                    value: overview?.pendingAppeals ?? appeals.filter((a) => a.status === 'Pending').length,
                    target: 'appeals' as const,
                  },
                ].map((card) => (
                  <button
                    key={card.label}
                    type="button"
                    onClick={() => setActiveModule(card.target)}
                    className="rounded-2xl border border-[#E7E3DC] bg-white p-4 text-left hover:border-[#526457] transition"
                  >
                    <p className="text-[11px] font-medium text-[#77766F]">{card.label}</p>
                    <p className="mt-1.5 font-display text-2xl font-bold text-[#20211F]">{card.value}</p>
                  </button>
                ))}
              </div>

              <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-[#20211F]">Recent Governance Actions</h2>
                  <button
                    type="button"
                    onClick={() => setActiveModule('audit')}
                    className="text-xs font-semibold text-[#526457] hover:underline"
                  >
                    View all logs
                  </button>
                </div>
                <div className="divide-y divide-[#EFECE6]">
                  {(overview?.recentActions || auditLogs.slice(0, 6)).map((item) => (
                    <div key={item.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                      <div>
                        <span className="rounded bg-[#EDF1EE] px-2 py-0.5 font-mono text-[10px] font-bold text-[#526457]">
                          {item.action}
                        </span>
                        <p className="mt-1 text-[#20211F]">{item.details}</p>
                        <p className="text-[11px] text-[#77766F]">By {item.adminName || 'Admin'}</p>
                      </div>
                      <span className="text-[11px] text-[#77766F] shrink-0">
                        {'createdAt' in item ? item.createdAt : item.timestamp}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* 2. REPORTS & ESCALATIONS */}
          {activeModule === 'reports' && (
            <div className="space-y-4">
              <div>
                <h1 className="font-display text-lg font-bold text-[#20211F]">Reports & Escalations</h1>
                <p className="text-xs text-[#77766F]">
                  Review pending, escalated, and Admin-resolved reports. Override decisions with audit trail.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-2xl border border-[#E7E3DC] bg-white p-3.5">
                <select
                  value={reportStatusFilter}
                  onChange={(e) => setReportStatusFilter(e.target.value)}
                  className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PENDING">Pending</option>
                  <option value="REVIEWED">In Review</option>
                  <option value="ESCALATED">Escalated</option>
                  <option value="RESOLVED">Resolved</option>
                  <option value="DISMISSED">Dismissed</option>
                </select>
                <select
                  value={reportTypeFilter}
                  onChange={(e) => setReportTypeFilter(e.target.value)}
                  className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
                >
                  <option value="ALL">All Types</option>
                  <option value="Post">Post</option>
                  <option value="Comment">Comment</option>
                  <option value="CommunityMessage">Community Message</option>
                  <option value="User">User</option>
                </select>
                <select
                  value={reportSeverityFilter}
                  onChange={(e) => setReportSeverityFilter(e.target.value)}
                  className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
                >
                  <option value="ALL">All Severities</option>
                  <option value="HIGH">High</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="LOW">Low</option>
                </select>
              </div>

              <div className="space-y-2.5">
                {filteredReports.length === 0 ? (
                  <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center text-xs text-[#77766F]">
                    No reports match the selected filters.
                  </div>
                ) : (
                  filteredReports.map((rep) => (
                    <div
                      key={rep.id}
                      className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono text-[11px] text-[#77766F]">#{rep.id.slice(0, 8)}</span>
                          <span className="rounded bg-[#F5F2EC] px-2 py-0.5 font-semibold">{rep.targetType}</span>
                          <span className="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                            {rep.severity || 'MEDIUM'}
                          </span>
                          <span className="text-[11px] text-[#77766F]">{rep.reportedAt}</span>
                        </div>
                        <span className="rounded-full bg-[#EDF1EE] px-2.5 py-0.5 text-[11px] font-bold text-[#526457]">
                          {rep.status}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-[#20211F]">Reason: {rep.reason}</p>
                      <p className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-2.5 text-xs text-[#55544E]">
                        {rep.targetSnippet}
                      </p>
                      {rep.resolutionReason && (
                        <p className="text-[11px] text-[#77766F]">
                          Resolution note: {rep.resolutionReason}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => onUpdateReportStatus(rep.id, 'Reviewed')}
                          className="rounded-lg border border-[#E7E3DC] px-3 py-1.5 text-xs font-semibold text-[#20211F] hover:bg-[#F5F2EC]"
                        >
                          Mark In Review
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateReportStatus(rep.id, 'Resolved', 'Resolved by Super Admin')}
                          className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                        >
                          Resolve & Remove
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateReportStatus(rep.id, 'Dismissed', 'Dismissed by Super Admin')}
                          className="rounded-lg border border-[#E7E3DC] px-3 py-1.5 text-xs font-semibold text-[#55544E]"
                        >
                          Dismiss
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedReport(rep)}
                          className="rounded-lg border border-[#526457] px-3 py-1.5 text-xs font-semibold text-[#526457]"
                        >
                          Override Decision
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 3. ADMIN & MODERATOR MANAGEMENT */}
          {activeModule === 'staff' && (
            <div className="space-y-5">
              <div>
                <h1 className="font-display text-lg font-bold text-[#20211F]">Admin & Moderator Management</h1>
                <p className="text-xs text-[#77766F]">
                  Only Super Admin can grant or revoke Admin access, assign Moderators, and provision Admin Portal credentials.
                </p>
              </div>

              {/* Current Staff */}
              <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-3">
                <h2 className="font-display text-sm font-bold text-[#20211F]">
                  Active Admins & Moderators ({staffAccounts.length})
                </h2>
                <div className="space-y-2">
                  {staffAccounts.map((st) => (
                    <div
                      key={st.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E7E3DC] p-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-[#20211F]">{st.displayName}</span>
                          <span className="rounded-full bg-[#EDF1EE] px-2 py-0.5 text-[10px] font-bold text-[#526457]">
                            {st.role}
                          </span>
                          {st.isSuspended && (
                            <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                              Suspended
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#77766F]">
                          {st.registrationNumber || 'No Reg No'} • {st.department} • Portal Password:{' '}
                          {st.hasPortalPassword ? 'Provisioned' : 'Not set'}
                        </p>
                        {st.assignedCommunities.length > 0 && (
                          <p className="text-[11px] text-[#526457] mt-0.5">
                            Assigned communities:{' '}
                            {st.assignedCommunities.map((c) => c.communityName).join(', ')}
                          </p>
                        )}
                      </div>
                      {st.role !== 'SUPER_ADMIN' && (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setRoleModalUser({
                                id: st.id,
                                displayName: st.displayName,
                                role: st.role.toLowerCase() as UserRole,
                                registrationNumber: st.registrationNumber,
                              });
                              setNextRoleChoice(st.role === 'ADMIN' ? 'student' : 'admin');
                            }}
                            className="rounded-lg border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-1.5 text-xs font-semibold text-[#20211F]"
                          >
                            Change Role
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setSuspendTarget({
                                id: st.id,
                                displayName: st.displayName,
                                isSuspended: st.isSuspended,
                              })
                            }
                            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700"
                          >
                            {st.isSuspended ? 'Restore' : 'Suspend'}
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>

              {/* Assign Community Moderator */}
              <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-3">
                <h2 className="font-display text-sm font-bold text-[#20211F]">
                  Assign Community Moderator Scope
                </h2>
                <form onSubmit={handleAssignCommunityMod} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <select
                    value={modAssignUserId}
                    onChange={(e) => setModAssignUserId(e.target.value)}
                    className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
                    required
                  >
                    <option value="">Select user...</option>
                    {students.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.displayName} ({s.role})
                      </option>
                    ))}
                  </select>
                  <select
                    value={modAssignCommunityId}
                    onChange={(e) => setModAssignCommunityId(e.target.value)}
                    className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2 text-xs"
                    required
                  >
                    <option value="">Select community...</option>
                    {communities.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="rounded-xl bg-[#20211F] px-4 py-2 text-xs font-semibold text-white hover:bg-black"
                  >
                    Assign Community Moderator
                  </button>
                </form>
              </section>

              {/* Promote Student */}
              <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-3">
                <h2 className="font-display text-sm font-bold text-[#20211F]">
                  Promote or Manage User Role
                </h2>
                <div className="relative">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#77766F]" />
                  <input
                    type="search"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="Search student by name, registration number, or handle..."
                    className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] pl-9 pr-3 py-2 text-xs"
                  />
                </div>
                <div className="max-h-72 overflow-y-auto space-y-2">
                  {filteredStudents.slice(0, 30).map((stu) => (
                    <div
                      key={stu.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-[#E7E3DC] px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#20211F] truncate">{stu.displayName}</p>
                        <p className="text-[11px] text-[#77766F] truncate">
                          {stu.registrationNumber || stu.handle} • {stu.role}
                        </p>
                      </div>
                      {stu.role !== 'super_admin' && (
                        <button
                          type="button"
                          onClick={() => {
                            setRoleModalUser({
                              id: stu.id,
                              displayName: stu.displayName,
                              role: stu.role,
                              registrationNumber: stu.registrationNumber,
                            });
                            setNextRoleChoice(stu.role === 'student' ? 'admin' : 'student');
                          }}
                          className="rounded-lg bg-[#526457] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#425246]"
                        >
                          Assign Role
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {/* 4. RESTRICTED DICTIONARY */}
          {activeModule === 'dictionary' && (
            <div className="space-y-4">
              <div>
                <h1 className="font-display text-lg font-bold text-[#20211F]">Restricted Moderation Dictionary</h1>
                <p className="text-xs text-[#77766F]">
                  Super Admin-only Aho-Corasick dictionary. Word matches act as moderation signals for human review — never automatic Pink Slips or suspensions.
                </p>
              </div>

              <div className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#20211F]">Add Entry ({keywords.length} total)</span>
                  <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-1.5 text-xs font-semibold text-[#526457]">
                    <Upload className="h-3.5 w-3.5" /> Import CSV
                    <input
                      type="file"
                      accept=".csv,.txt"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = () => {
                          if (typeof reader.result === 'string') onImportKeywordsCsv(reader.result);
                        };
                        reader.readAsText(file);
                        e.target.value = '';
                      }}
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
                    placeholder="Word or phrase..."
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
                  <div className="flex gap-2">
                    <select
                      value={newSeverity}
                      onChange={(e) => setNewSeverity(e.target.value as ModerationKeyword['severity'])}
                      className="flex-1 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-2.5 py-2 text-xs"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                    <button
                      type="submit"
                      className="rounded-xl bg-[#20211F] px-3.5 py-2 text-xs font-semibold text-white"
                    >
                      Add
                    </button>
                  </div>
                </form>

                <div className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3 space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#20211F]">Test Aho-Corasick Signal</p>
                  <input
                    type="text"
                    value={testInput}
                    onChange={(e) => setTestInput(e.target.value)}
                    placeholder="Type candidate text..."
                    className="w-full rounded-lg border border-[#E7E3DC] bg-white px-3 py-1.5 text-xs"
                  />
                  {testResult && (
                    <p className={cn('text-[11px] font-semibold', testResult.flagged ? 'text-amber-700' : 'text-emerald-700')}>
                      {testResult.flagged
                        ? `Held for human review — matched: ${testResult.matchedWords.join(', ')}`
                        : 'Clean — no dictionary match'}
                    </p>
                  )}
                </div>
              </div>

              <input
                type="search"
                value={kwSearch}
                onChange={(e) => setKwSearch(e.target.value)}
                placeholder="Search dictionary..."
                className="w-full rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2 text-xs"
              />

              <div className="space-y-1.5">
                {filteredKeywords.slice(0, 100).map((kw) => (
                  <div
                    key={kw.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold">{kw.word}</span>
                      <span className="rounded bg-[#F5F2EC] px-2 py-0.5 text-[10px]">{kw.category}</span>
                      <span className="rounded bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-800">
                        {kw.severity}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleKeyword(kw.id)}
                        className={cn(
                          'rounded-lg px-2.5 py-1 text-[11px] font-semibold',
                          kw.isEnabled ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                        )}
                      >
                        {kw.isEnabled ? 'Active' : 'Disabled'}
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

              {dictionaryLogs.length > 0 && (
                <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-2">
                  <h3 className="text-xs font-bold text-[#20211F]">Dictionary Change History</h3>
                  {dictionaryLogs.slice(0, 10).map((log) => (
                    <div key={log.id} className="text-[11px] text-[#55544E] flex justify-between gap-2">
                      <span>{log.details} ({log.adminName || 'Super Admin'})</span>
                      <span className="text-[#77766F] shrink-0">{log.timestamp}</span>
                    </div>
                  ))}
                </section>
              )}
            </div>
          )}

          {/* 5. PINK SLIPS & EXCLUSIVE STUDENT SUSPENSION */}
          {activeModule === 'pink-slips' && (
            <div className="space-y-5">
              <div>
                <h1 className="font-display text-lg font-bold text-[#20211F]">Pink Slips & Student Suspensions</h1>
                <p className="text-xs text-[#77766F]">
                  Only Super Admin can suspend or restore student accounts and reverse Pink Slips.
                </p>
              </div>

              <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-3">
                <h2 className="font-display text-sm font-bold text-[#20211F]">
                  Suspend / Restore Student Account
                </h2>
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {students.filter((s) => s.role !== 'super_admin').slice(0, 25).map((stu) => (
                    <div
                      key={stu.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-[#E7E3DC] px-3.5 py-2.5"
                    >
                      <div>
                        <p className="text-xs font-bold text-[#20211F]">{stu.displayName}</p>
                        <p className="text-[11px] text-[#77766F]">
                          {stu.registrationNumber || stu.handle} • Strikes: {stu.strikeCount} •{' '}
                          {stu.isSuspended ? 'Suspended' : 'Active'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setSuspendTarget({
                            id: stu.id,
                            displayName: stu.displayName,
                            isSuspended: stu.isSuspended,
                          })
                        }
                        className={cn(
                          'rounded-lg px-3 py-1.5 text-xs font-semibold',
                          stu.isSuspended
                            ? 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border border-rose-200 bg-rose-50 text-rose-700'
                        )}
                      >
                        {stu.isSuspended ? 'Lift Suspension' : 'Suspend Student'}
                      </button>
                    </div>
                  ))}
                </div>
              </section>

              <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-3">
                <h2 className="font-display text-sm font-bold text-[#20211F]">
                  Pink Slip History ({pinkSlips.length})
                </h2>
                {pinkSlips.length === 0 ? (
                  <p className="text-xs text-[#77766F]">No Pink Slips issued yet.</p>
                ) : (
                  <div className="space-y-2">
                    {pinkSlips.map((slip) => (
                      <div key={slip.id} className="rounded-xl border border-[#E7E3DC] p-3 text-xs space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-bold">
                            {slip.userName || slip.userId} — Pink Slip #{slip.slipNumber}
                          </span>
                          <span className="rounded-full bg-[#EDF1EE] px-2 py-0.5 text-[10px] font-bold text-[#526457]">
                            {slip.status}
                          </span>
                        </div>
                        <p className="text-[#55544E]">{slip.reason}</p>
                        <p className="text-[11px] text-[#77766F]">
                          Issued by {slip.issuedByName || 'Admin'} • {slip.createdAt}
                        </p>
                        {slip.status === 'ACTIVE' && (
                          <button
                            type="button"
                            onClick={() => setReverseSlipTarget(slip)}
                            className="mt-1 rounded-lg border border-[#E7E3DC] px-2.5 py-1 text-[11px] font-semibold text-[#20211F]"
                          >
                            Reverse Pink Slip
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* 6. APPEALS */}
          {activeModule === 'appeals' && (
            <div className="space-y-3">
              <h1 className="font-display text-lg font-bold text-[#20211F]">Appeals</h1>
              {appeals.length === 0 ? (
                <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center text-xs text-[#77766F]">
                  No appeals submitted.
                </div>
              ) : (
                appeals.map((ap) => (
                  <div key={ap.id} className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold">{ap.userName}</span>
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

          {/* 7. DISPLAY NAME REQUESTS */}
          {activeModule === 'name-requests' && (
            <div className="space-y-3">
              <div>
                <h1 className="font-display text-lg font-bold text-[#20211F]">Display Name Change Requests</h1>
                <p className="text-xs text-[#77766F]">
                  Requests submitted by students after exhausting their 3 free display-name changes.
                </p>
              </div>
              {nameRequests.length === 0 ? (
                <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center text-xs text-[#77766F]">
                  No display name requests pending.
                </div>
              ) : (
                nameRequests.map((req) => (
                  <div key={req.id} className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold">
                        {req.previousName} → {req.requestedName}
                      </span>
                      <span className="rounded-full bg-[#EDF1EE] px-2.5 py-0.5 text-[10px] font-bold text-[#526457]">
                        {req.status}
                      </span>
                    </div>
                    <p className="text-[#55544E]">Reason: {req.reason}</p>
                    <p className="text-[11px] text-[#77766F]">
                      {req.userHandle || req.userId} • {req.registrationNumber || 'Student'}
                    </p>
                    {req.status === 'PENDING' && (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setNameReviewTarget({ req, decision: 'APPROVED' })}
                          className="rounded-lg bg-[#526457] px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => setNameReviewTarget({ req, decision: 'REJECTED' })}
                          className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700"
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

          {/* 8. AUDIT LOGS */}
          {activeModule === 'audit' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h1 className="font-display text-lg font-bold text-[#20211F]">Audit Logs</h1>
                <input
                  type="search"
                  value={auditFilter}
                  onChange={(e) => setAuditFilter(e.target.value)}
                  placeholder="Filter by action or details..."
                  className="rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2 text-xs w-64"
                />
              </div>
              <div className="space-y-2">
                {filteredLogs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-2xl border border-[#E7E3DC] bg-white p-4 flex items-start justify-between gap-3"
                  >
                    <div>
                      <span className="rounded bg-[#EDF1EE] px-2 py-0.5 font-mono text-[10px] font-bold text-[#526457]">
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
            </div>
          )}

          {/* 9. GOVERNANCE SETTINGS */}
          {activeModule === 'settings' && (
            <form onSubmit={handleSaveSettings} className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-4">
              <div>
                <h1 className="font-display text-lg font-bold text-[#20211F]">Governance Settings</h1>
                <p className="text-xs text-[#77766F]">
                  Platform-wide security and moderation policy controls.
                </p>
              </div>
              <div className="space-y-3 text-xs">
                <label className="flex items-center justify-between gap-4 rounded-xl border border-[#E7E3DC] p-3">
                  <span>Free display name changes before Admin review</span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={Number(govSettings.freeDisplayNameChanges ?? 3)}
                    onChange={(e) =>
                      setGovSettings((s) => ({ ...s, freeDisplayNameChanges: Number(e.target.value) }))
                    }
                    className="w-20 rounded-lg border border-[#E7E3DC] px-2.5 py-1 text-xs"
                  />
                </label>
                {[
                  { key: 'requireReasonForModeration', label: 'Require reason for moderation and suspension actions' },
                  { key: 'notifyAdminsOnNewReport', label: 'Notify Admins on new reports' },
                  { key: 'notifySuperAdminsOnNewReport', label: 'Notify Super Admins on new reports' },
                  { key: 'dictionaryAutoHoldOnly', label: 'Dictionary matches hold for human review only (never auto-suspend)' },
                ].map((item) => (
                  <label key={item.key} className="flex items-center justify-between gap-4 rounded-xl border border-[#E7E3DC] p-3">
                    <span>{item.label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(govSettings[item.key])}
                      onChange={(e) => setGovSettings((s) => ({ ...s, [item.key]: e.target.checked }))}
                    />
                  </label>
                ))}
              </div>
              <button
                type="submit"
                className="rounded-xl bg-[#20211F] px-4 py-2 text-xs font-semibold text-white hover:bg-black"
              >
                Save Governance Settings
              </button>
            </form>
          )}
        </main>
      </div>

      {/* Role Change Modal */}
      <Modal
        open={Boolean(roleModalUser)}
        onClose={() => setRoleModalUser(null)}
        title={`Manage Role: ${roleModalUser?.displayName ?? ''}`}
        subtitle="Super Admin authorization required. All role grants are logged."
      >
        {roleModalUser && (
          <form onSubmit={handleConfirmRoleChange} className="space-y-3 text-xs">
            <div>
              <label className="block font-semibold mb-1">Target Role</label>
              <select
                value={nextRoleChoice}
                onChange={(e) => setNextRoleChoice(e.target.value as UserRole)}
                className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2"
              >
                <option value="admin">Admin (Day-to-day Operator)</option>
                <option value="moderator">Moderator (Assigned Community Chat Only)</option>
                <option value="student">Student (Revoke Staff Access)</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Mandatory Reason</label>
              <input
                type="text"
                value={roleReason}
                onChange={(e) => setRoleReason(e.target.value)}
                placeholder="Reason for granting or revoking role..."
                className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2"
                required
                minLength={3}
              />
            </div>
            {nextRoleChoice === 'admin' && (
              <div>
                <label className="block font-semibold mb-1">
                  Optional Temporary Admin Portal Password (min 10 chars)
                </label>
                <input
                  type="password"
                  value={tempPassword}
                  onChange={(e) => setTempPassword(e.target.value)}
                  placeholder="Leave blank to keep existing credentials"
                  className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-2"
                  minLength={10}
                />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRoleModalUser(null)}
                className="rounded-xl border border-[#E7E3DC] px-4 py-2 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#20211F] px-4 py-2 font-semibold text-white"
              >
                Confirm Role Change
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Suspend Confirmation Modal */}
      <Modal
        open={Boolean(suspendTarget)}
        onClose={() => setSuspendTarget(null)}
        title={suspendTarget?.isSuspended ? 'Lift Suspension' : 'Suspend Student Account'}
        subtitle="Exclusive Super Admin action. Mandatory reason is recorded in Audit Log."
      >
        {suspendTarget && (
          <form onSubmit={handleConfirmSuspend} className="space-y-3 text-xs">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 flex gap-2 text-amber-950">
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                {suspendTarget.isSuspended ? 'Restore' : 'Suspend'} account{' '}
                <strong>{suspendTarget.displayName}</strong>?
              </span>
            </div>
            <textarea
              rows={3}
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="Mandatory reason for suspension/restoration..."
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3"
              required
              minLength={3}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                className="rounded-xl border border-[#E7E3DC] px-4 py-2 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-rose-600 px-4 py-2 font-semibold text-white"
              >
                Confirm
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Report Override Modal */}
      <Modal
        open={Boolean(selectedReport)}
        onClose={() => setSelectedReport(null)}
        title="Override Report Decision"
        subtitle="Super Admin override is logged in the governance audit trail."
      >
        {selectedReport && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (overrideReason.trim().length < 3) return;
              try {
                await apiClient.overrideReport(selectedReport.id, 'RESOLVED', overrideReason.trim());
                setFeedback('Report decision overridden.');
                setSelectedReport(null);
                setOverrideReason('');
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : 'Override failed.');
              }
            }}
            className="space-y-3 text-xs"
          >
            <textarea
              rows={3}
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="Reason for overriding Admin decision..."
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3"
              required
              minLength={3}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSelectedReport(null)}
                className="rounded-xl border border-[#E7E3DC] px-4 py-2 font-semibold"
              >
                Cancel
              </button>
              <button type="submit" className="rounded-xl bg-[#20211F] px-4 py-2 font-semibold text-white">
                Override & Resolve
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Reverse Pink Slip Modal */}
      <Modal
        open={Boolean(reverseSlipTarget)}
        onClose={() => setReverseSlipTarget(null)}
        title="Reverse Pink Slip"
      >
        {reverseSlipTarget && (
          <form onSubmit={handleConfirmReverseSlip} className="space-y-3 text-xs">
            <textarea
              rows={3}
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              placeholder="Reason for reversing this Pink Slip..."
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3"
              required
              minLength={5}
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReverseSlipTarget(null)} className="rounded-xl border border-[#E7E3DC] px-4 py-2 font-semibold">
                Cancel
              </button>
              <button type="submit" className="rounded-xl bg-[#20211F] px-4 py-2 font-semibold text-white">
                Reverse Slip
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Display Name Review Modal */}
      <Modal
        open={Boolean(nameReviewTarget)}
        onClose={() => setNameReviewTarget(null)}
        title={`${nameReviewTarget?.decision === 'APPROVED' ? 'Approve' : 'Reject'} Display Name Request`}
      >
        {nameReviewTarget && (
          <form onSubmit={handleConfirmNameDecision} className="space-y-3 text-xs">
            <p>
              Change <strong>{nameReviewTarget.req.previousName}</strong> →{' '}
              <strong>{nameReviewTarget.req.requestedName}</strong>
            </p>
            <textarea
              rows={3}
              value={nameDecisionReason}
              onChange={(e) => setNameDecisionReason(e.target.value)}
              placeholder="Decision reason..."
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3"
              required
              minLength={3}
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setNameReviewTarget(null)} className="rounded-xl border border-[#E7E3DC] px-4 py-2 font-semibold">
                Cancel
              </button>
              <button type="submit" className="rounded-xl bg-[#20211F] px-4 py-2 font-semibold text-white">
                Confirm
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
