import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookX,
  ClipboardList,
  FileWarning,
  Hash,
  LayoutDashboard,
  LogOut,
  Menu,
  Scale,
  Settings,
  Shield,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import type {
  AuditLog,
  Community,
  DisplayNameRequest,
  GovernanceOverview,
  ModerationKeyword,
  ModerationReport,
  OfficialHashtag,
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
import { CommunityManagerSection } from '../components/CommunityManagerSection';
import { ReportModerationSection } from '../components/ReportModerationSection';
import { StudentEnforcementSection } from '../components/StudentEnforcementSection';
import { realtimeClient } from '../services/realtime';
import GlassSelect from '../components/ui/GlassSelect';
import LabelInput from '../components/ui/LabelInput';
import { cn } from '../utils/cn';

type ConsoleModule =
  | 'overview'
  | 'reports'
  | 'communities'
  | 'fun-zone'
  | 'staff'
  | 'dictionary'
  | 'hashtags'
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
    category: ModerationKeyword['category'],
    language?: 'en' | 'te' | 'hi',
    classification?: 'SEVERE_ABUSE' | 'TARGETED_HARASSMENT' | 'MILD_PROFANITY'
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
  onCommunitiesChanged?: () => void;
  onSignOut?: () => void;
}

const NAV_ITEMS: { id: ConsoleModule; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'reports', label: 'Reports & Escalations', icon: FileWarning },
  { id: 'communities', label: 'Communities', icon: Users },
  { id: 'fun-zone', label: 'Fun Zone Queue', icon: Sparkles },
  { id: 'staff', label: 'Admin & Mod Management', icon: UserCog },
  { id: 'dictionary', label: 'Restricted Dictionary', icon: BookX },
  { id: 'hashtags', label: 'Official Hashtags', icon: Hash },
  { id: 'pink-slips', label: 'Student Enforcement Records', icon: AlertTriangle },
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
  onUpdateReportStatus: _onUpdateReportStatus,
  onAddKeyword,
  onToggleKeyword,
  onRemoveKeyword,
  onImportKeywordsCsv,
  onChangeStudentRole,
  onToggleSuspendStudent,
  onResolveAppeal,
  onCommunitiesChanged,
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
  const [governanceLoading, setGovernanceLoading] = useState(false);
  const [governanceFailures, setGovernanceFailures] = useState<string[]>([]);
  const governanceReqRef = useRef(0);
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [creatingHashtag, setCreatingHashtag] = useState(false);

  const setItemBusy = useCallback((id: string, busy: boolean) => {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  useEffect(() => {
    if (!feedback) return;
    const id = window.setTimeout(() => setFeedback(null), 3000);
    return () => window.clearTimeout(id);
  }, [feedback]);

  useEffect(() => {
    if (!errorMsg) return;
    const id = window.setTimeout(() => setErrorMsg(null), 5000);
    return () => window.clearTimeout(id);
  }, [errorMsg]);

  useEffect(() => {
    setFeedback(null);
    setErrorMsg(null);
  }, [activeModule]);

  // Filters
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

  // Dictionary (Optional Custom Rules)
  const [kwSearch, setKwSearch] = useState('');
  const [newWord, setNewWord] = useState('');
  const [newLanguage, setNewLanguage] = useState<'en' | 'te' | 'hi'>('en');
  const [newClassification, setNewClassification] = useState<'SEVERE_ABUSE' | 'TARGETED_HARASSMENT' | 'MILD_PROFANITY'>('TARGETED_HARASSMENT');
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

  // Fun Zone Queue (QOTD & Campus Battles)
  const [funZoneQotds, setFunZoneQotds] = useState<
    Array<{ id: string; prompt: string; isActive: boolean; responseCount: number; createdAt: string }>
  >([]);
  const [funZoneBattles, setFunZoneBattles] = useState<
    Array<{
      id: string;
      title: string;
      leftLabel: string;
      rightLabel: string;
      isActive: boolean;
      leftVotes: number;
      rightVotes: number;
      totalVotes: number;
      createdAt: string;
    }>
  >([]);
  const [funZoneLoading, setFunZoneLoading] = useState(false);

  // Official hashtags
  const [hashtagsList, setHashtagsList] = useState<OfficialHashtag[]>([]);
  const [newHashtagName, setNewHashtagName] = useState('');
  const [editingHashtagId, setEditingHashtagId] = useState<string | null>(null);
  const [editingHashtagName, setEditingHashtagName] = useState('');

  const loadGovernanceData = useCallback(async () => {
    if (!isBackendConfigured() || !authStorage.getToken()) return;
    const reqId = ++governanceReqRef.current;
    setGovernanceLoading(true);
    const results = await Promise.allSettled([
      apiClient.getGovernanceOverview(),
      apiClient.listStaffAccounts(),
      apiClient.listPinkSlips(),
      apiClient.listAdminDisplayNameRequests(),
      apiClient.getGovernanceSettings(),
      apiClient.listAdminHashtags(),
    ]);
    if (reqId !== governanceReqRef.current) return;

    const labels = [
      'Governance Overview',
      'Staff Accounts',
      'Pink Slips',
      'Display Name Requests',
      'Governance Settings',
      'Official Hashtags',
    ];
    const failed: string[] = [];
    const [ov, st, ps, dn, gs, ht] = results;

    if (ov.status === 'fulfilled') setOverview(ov.value);
    else failed.push(`${labels[0]} (${ov.reason instanceof Error ? ov.reason.message : 'failed'})`);

    if (st.status === 'fulfilled') setStaffAccounts(st.value.staff);
    else failed.push(`${labels[1]} (${st.reason instanceof Error ? st.reason.message : 'failed'})`);

    if (ps.status === 'fulfilled') setPinkSlips(ps.value.pinkSlips);
    else failed.push(`${labels[2]} (${ps.reason instanceof Error ? ps.reason.message : 'failed'})`);

    if (dn.status === 'fulfilled') setNameRequests(dn.value.requests);
    else failed.push(`${labels[3]} (${dn.reason instanceof Error ? dn.reason.message : 'failed'})`);

    if (gs.status === 'fulfilled') setGovSettings(gs.value.settings);
    else failed.push(`${labels[4]} (${gs.reason instanceof Error ? gs.reason.message : 'failed'})`);

    if (ht.status === 'fulfilled') setHashtagsList(ht.value.hashtags);
    else failed.push(`${labels[5]} (${ht.reason instanceof Error ? ht.reason.message : 'failed'})`);

    setGovernanceFailures(failed);
    setGovernanceLoading(false);
  }, []);

  const loadFunZoneQueue = useCallback(async () => {
    if (!isBackendConfigured() || !authStorage.getToken()) return;
    setFunZoneLoading(true);
    try {
      const res = await apiClient.getFunZoneQueue();
      setFunZoneQotds(res.qotds || []);
      setFunZoneBattles(res.battles || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load Fun Zone queue.');
    } finally {
      setFunZoneLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadGovernanceData();
    void loadFunZoneQueue();
  }, [loadGovernanceData, loadFunZoneQueue]);

  // Real-time cross-portal synchronization for Fun Zone Queue, Hashtags, and Governance
  useEffect(() => {
    const unsubs = [
      realtimeClient.subscribe<{ questionId: string; responseId: string }>(
        'fun_zone:response_pending',
        (ev) => {
          if (!ev.questionId || !ev.responseId) return;
          setFunZoneQotds((prev) => prev.map((q) =>
            q.id === ev.questionId ? { ...q, responseCount: q.responseCount + 1 } : q
          ));
        }
      ),
      realtimeClient.subscribe<{ questionId: string; response: { id: string } }>(
        'fun_zone:response_created',
        (ev) => {
          if (!ev.questionId || !ev.response?.id) return;
          setFunZoneQotds((prev) => prev.map((q) =>
            q.id === ev.questionId ? { ...q, responseCount: q.responseCount + 1 } : q
          ));
        }
      ),
      realtimeClient.subscribe<{ questionId: string; id: string }>(
        'fun_zone:response_deleted',
        (ev) => {
          if (!ev.questionId || !ev.id) return;
          setFunZoneQotds((prev) => prev.map((q) =>
            q.id === ev.questionId ? { ...q, responseCount: Math.max(0, q.responseCount - 1) } : q
          ));
        }
      ),
      realtimeClient.subscribe<{
        id: string; left: { votes: number }; right: { votes: number }; totalVotes: number;
      }>('fun_zone:battle_voted', (ev) => {
        if (!ev.id) return;
        setFunZoneBattles((prev) => prev.map((b) => b.id === ev.id
          ? { ...b, leftVotes: ev.left.votes, rightVotes: ev.right.votes, totalVotes: ev.totalVotes }
          : b
        ));
      }),
      realtimeClient.subscribe<{ kind: 'qotd' | 'battle'; item: any }>(
        'fun_zone:suggestion_created',
        (ev) => {
          if (ev.kind === 'qotd' && ev.item) {
            setFunZoneQotds((prev) =>
              prev.some((q) => q.id === ev.item.id) ? prev : [ev.item, ...prev]
            );
          } else if (ev.kind === 'battle' && ev.item) {
            setFunZoneBattles((prev) =>
              prev.some((b) => b.id === ev.item.id) ? prev : [ev.item, ...prev]
            );
          }
        }
      ),
      realtimeClient.subscribe<{ kind: 'qotd' | 'battle'; action: 'activated' | 'deleted'; id: string }>(
        'fun_zone:item_updated',
        (ev) => {
          if (ev.kind === 'qotd') {
            if (ev.action === 'activated') {
              setFunZoneQotds((prev) => prev.map((q) => ({ ...q, isActive: q.id === ev.id })));
            } else if (ev.action === 'deleted') {
              setFunZoneQotds((prev) => prev.filter((q) => q.id !== ev.id));
            }
          } else if (ev.kind === 'battle') {
            if (ev.action === 'activated') {
              setFunZoneBattles((prev) =>
                prev.map((b) => (b.id === ev.id ? { ...b, isActive: true } : b))
              );
            } else if (ev.action === 'deleted') {
              setFunZoneBattles((prev) => prev.filter((b) => b.id !== ev.id));
            }
          }
        }
      ),
      realtimeClient.subscribe<{ action: 'created' | 'updated'; hashtag: OfficialHashtag }>(
        'hashtag:updated',
        (ev) => {
          if (!ev.hashtag) return;
          setHashtagsList((prev) => {
            const exists = prev.some((h) => h.id === ev.hashtag.id);
            if (exists) return prev.map((h) => (h.id === ev.hashtag.id ? ev.hashtag : h));
            return [ev.hashtag, ...prev];
          });
        }
      ),
      realtimeClient.subscribe('admin:report_created', () => {
        void apiClient.getGovernanceOverview().then(setOverview).catch(() => undefined);
      }),
      realtimeClient.subscribe('moderation:report_updated', () => {
        void apiClient.getGovernanceOverview().then(setOverview).catch(() => undefined);
      }),
      realtimeClient.subscribe('moderation:enforcement_updated', () => {
        void apiClient.getGovernanceOverview().then(setOverview).catch(() => undefined);
      }),
    ];
    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, []);

  const formatQueueDate = (iso: string) => {
    try {
      return new Date(iso).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
    } catch {
      return iso;
    }
  };

  const handleActivateQotd = async (id: string) => {
    if (busyIds.has(id)) return;
    setItemBusy(id, true);
    try {
      await apiClient.activateFunZoneQotd(id);
      setFunZoneQotds((prev) => prev.map((q) => ({ ...q, isActive: q.id === id })));
      setFeedback('Question of the Day is now live in Fun Zone.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to activate QOTD.');
    } finally {
      setItemBusy(id, false);
    }
  };

  const handleDeleteQotd = async (id: string) => {
    if (busyIds.has(id)) return;
    setItemBusy(id, true);
    try {
      await apiClient.deleteFunZoneQotd(id);
      setFunZoneQotds((prev) => prev.filter((q) => q.id !== id));
      setFeedback('Deleted QOTD submission.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete QOTD.');
    } finally {
      setItemBusy(id, false);
    }
  };

  const handleActivateBattle = async (id: string) => {
    if (busyIds.has(id)) return;
    setItemBusy(id, true);
    try {
      await apiClient.activateFunZoneBattle(id);
      setFunZoneBattles((prev) =>
        prev.map((b) => (b.id === id ? { ...b, isActive: true } : b))
      );
      setFeedback('Campus Battle is now live in Fun Zone.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to activate Campus Battle.');
    } finally {
      setItemBusy(id, false);
    }
  };

  const handleDeleteBattle = async (id: string) => {
    if (busyIds.has(id)) return;
    setItemBusy(id, true);
    try {
      await apiClient.deleteFunZoneBattle(id);
      setFunZoneBattles((prev) => prev.filter((b) => b.id !== id));
      setFeedback('Deleted Campus Battle submission.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete Campus Battle.');
    } finally {
      setItemBusy(id, false);
    }
  };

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
    setTimeout(() => {
      void apiClient.listStaffAccounts().then((res) => setStaffAccounts(res.staff)).catch(() => undefined);
    }, 400);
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
      void apiClient.listStaffAccounts().then((res) => setStaffAccounts(res.staff)).catch(() => undefined);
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
    setTimeout(() => {
      void apiClient.getGovernanceOverview().then(setOverview).catch(() => undefined);
    }, 400);
  };

  const handleConfirmReverseSlip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseSlipTarget || reverseReason.trim().length < 5) return;
    const targetId = reverseSlipTarget.id;
    const reason = reverseReason.trim();
    try {
      await apiClient.reversePinkSlip(targetId, reason);
      setPinkSlips((prev) =>
        prev.map((s) => (s.id === targetId ? { ...s, status: 'REVERSED', reversedReason: reason } : s))
      );
      setFeedback(`Reversed Pink Slip for ${reverseSlipTarget.userName || reverseSlipTarget.userId}.`);
      setReverseSlipTarget(null);
      setReverseReason('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reverse Pink Slip.');
    }
  };

  const handleConfirmNameDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nameReviewTarget || nameDecisionReason.trim().length < 3) return;
    const reqId = nameReviewTarget.req.id;
    const decision = nameReviewTarget.decision;
    const reason = nameDecisionReason.trim();
    try {
      await apiClient.reviewDisplayNameRequest(reqId, decision, reason);
      setNameRequests((prev) =>
        prev.map((r) => (r.id === reqId ? { ...r, status: decision, decisionReason: reason } : r))
      );
      setFeedback(`Display name request ${decision.toLowerCase()}.`);
      setNameReviewTarget(null);
      setNameDecisionReason('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to review request.');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiClient.updateGovernanceSettings(govSettings);
      setFeedback('Governance settings saved.');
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
            <div
              role="status"
              aria-live="polite"
              className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900"
            >
              <span>{feedback}</span>
              <button type="button" onClick={() => setFeedback(null)} className="text-emerald-700" aria-label="Dismiss notice">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {errorMsg && (
            <div
              role="alert"
              aria-live="assertive"
              className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-900"
            >
              <span>{errorMsg}</span>
              <button type="button" onClick={() => setErrorMsg(null)} className="text-rose-700" aria-label="Dismiss error">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {governanceFailures.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              <div>
                <span className="font-semibold">Some governance sections failed to load: </span>
                <span>{governanceFailures.join(' • ')}</span>
              </div>
              <button
                type="button"
                disabled={governanceLoading}
                onClick={() => void loadGovernanceData()}
                className="rounded-lg border border-amber-300 bg-white px-3 py-1 font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
              >
                {governanceLoading ? 'Retrying...' : 'Retry'}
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
                  Unified moderation queue shared with Admin. Review reports, delete content, issue Pink Slips, or override decisions with audit trail.
                </p>
              </div>
              <ReportModerationSection
                communities={communities}
                fallbackReports={reports}
                isSuperAdmin={true}
                onOverrideReport={(reportId, status, reason) => {
                  void apiClient.overrideReport(reportId, status, reason).then(() => {
                    void apiClient.getGovernanceOverview().then(setOverview).catch(() => undefined);
                  });
                }}
              />
            </div>
          )}

          {/* FUN ZONE QUEUE (QOTD & CAMPUS BATTLES) */}
          {activeModule === 'fun-zone' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="font-display text-lg font-bold text-[#20211F]">Fun Zone Queue</h1>
                  <p className="text-xs text-[#77766F]">
                    Review student-submitted Questions of the Day and Campus Battles with dates, set them live, or remove them.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadFunZoneQueue()}
                  className="rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2 text-xs font-semibold text-[#20211F] hover:bg-[#F5F2EC]"
                >
                  {funZoneLoading ? 'Refreshing...' : 'Refresh Queue'}
                </button>
              </div>

              {/* Questions of the Day List */}
              <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-[#20211F]">
                    Questions of the Day ({funZoneQotds.length})
                  </h2>
                  <span className="text-[11px] text-[#77766F]">
                    Only 1 QOTD is active at a time
                  </span>
                </div>

                {funZoneQotds.length === 0 ? (
                  <p className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-4 text-center text-xs text-[#77766F]">
                    No QOTD submissions yet.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {funZoneQotds.map((q) => (
                      <div
                        key={q.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E7E3DC] p-3.5"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={cn(
                                'rounded-full px-2.5 py-0.5 text-[10px] font-bold',
                                q.isActive
                                  ? 'bg-[#EDF1EE] text-[#526457]'
                                  : 'bg-amber-50 text-amber-800'
                              )}
                            >
                              {q.isActive ? 'LIVE' : 'PENDING / ARCHIVED'}
                            </span>
                            <span className="rounded bg-[#F5F2EC] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#55544E]">
                              {formatQueueDate(q.createdAt)}
                            </span>
                            <span className="text-[11px] text-[#77766F]">
                              {q.responseCount} {q.responseCount === 1 ? 'response' : 'responses'}
                            </span>
                          </div>
                          <p className="text-xs font-semibold text-[#20211F]">{q.prompt}</p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {!q.isActive && (
                            <button
                              type="button"
                              onClick={() => void handleActivateQotd(q.id)}
                              className="rounded-lg bg-[#526457] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#425246]"
                            >
                              Approve & Set Live
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDeleteQotd(q.id)}
                            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Campus Battles List */}
              <section className="rounded-2xl border border-[#E7E3DC] bg-white p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-[#20211F]">
                    Campus Battles — This or That ({funZoneBattles.length})
                  </h2>
                  <span className="text-[11px] text-[#77766F]">
                    All submitted & active battles with dates
                  </span>
                </div>

                {funZoneBattles.length === 0 ? (
                  <p className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-4 text-center text-xs text-[#77766F]">
                    No Campus Battle submissions yet.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {funZoneBattles.map((b) => (
                      <div
                        key={b.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E7E3DC] p-3.5"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={cn(
                                'rounded-full px-2.5 py-0.5 text-[10px] font-bold',
                                b.isActive
                                  ? 'bg-[#EDF1EE] text-[#526457]'
                                  : 'bg-amber-50 text-amber-800'
                              )}
                            >
                              {b.isActive ? 'LIVE' : 'PENDING'}
                            </span>
                            <span className="rounded bg-[#F5F2EC] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#55544E]">
                              {formatQueueDate(b.createdAt)}
                            </span>
                            <span className="text-[11px] text-[#77766F]">
                              {b.totalVotes} total votes ({b.leftVotes} vs {b.rightVotes})
                            </span>
                          </div>
                          <p className="text-[11px] text-[#77766F]">{b.title}</p>
                          <p className="text-xs font-bold text-[#20211F]">
                            {b.leftLabel} <span className="text-[#77766F] font-normal">vs</span> {b.rightLabel}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {!b.isActive && (
                            <button
                              type="button"
                              onClick={() => void handleActivateBattle(b.id)}
                              className="rounded-lg bg-[#526457] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#425246]"
                            >
                              Approve & Set Live
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDeleteBattle(b.id)}
                            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* 2B. COMMUNITIES MANAGEMENT */}
          {activeModule === 'communities' && (
            <div className="space-y-5">
              <div>
                <h1 className="font-display text-lg font-bold text-[#20211F]">Communities Management</h1>
                <p className="text-xs text-[#77766F]">
                  Create, configure visual identities, edit, activate, or archive official SRM AP communities.
                </p>
              </div>
              <CommunityManagerSection
                communities={communities}
                students={students}
                onCommunitiesChanged={onCommunitiesChanged}
              />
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
                  <GlassSelect
                    size="md"
                    className="w-full"
                    placeholder="Select user..."
                    value={modAssignUserId}
                    onValueChange={setModAssignUserId}
                    options={[
                      { value: '', label: 'Select user...' },
                      ...students.map((s) => ({
                        value: s.id,
                        label: `${s.displayName} (${s.role})`,
                      })),
                    ]}
                  />
                  <GlassSelect
                    size="md"
                    className="w-full"
                    placeholder="Select community..."
                    value={modAssignCommunityId}
                    onValueChange={setModAssignCommunityId}
                    options={[
                      { value: '', label: 'Select community...' },
                      ...communities.map((c) => ({
                        value: c.id,
                        label: c.name,
                      })),
                    ]}
                  />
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
                <LabelInput
                  size="sm"
                  label="Search Users"
                  value={studentSearch}
                  onChange={setStudentSearch}
                />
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
                <h1 className="font-display text-lg font-bold text-[#20211F]">Optional Custom Moderation Rules</h1>
                <p className="text-xs text-[#77766F]">
                  Optional administrator-defined keyword signals for human review. Empty by default — moderation is human-led through reports and never auto-suspends.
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
                    onAddKeyword(newWord.trim(), newSeverity, newCategory, newLanguage, newClassification);
                    setNewWord('');
                  }}
                  className="grid grid-cols-1 sm:grid-cols-6 gap-2"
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
                    value={newLanguage}
                    onValueChange={(v) => setNewLanguage(v as 'en' | 'te' | 'hi')}
                    options={[
                      { value: 'en', label: 'English (EN)' },
                      { value: 'te', label: 'Telugu (TE)' },
                      { value: 'hi', label: 'Hindi (HI)' },
                    ]}
                  />
                  <GlassSelect
                    size="md"
                    className="w-full"
                    value={newClassification}
                    onValueChange={(v) => {
                      const next = v as 'SEVERE_ABUSE' | 'TARGETED_HARASSMENT' | 'MILD_PROFANITY';
                      setNewClassification(next);
                      setNewSeverity(next === 'SEVERE_ABUSE' ? 'high' : next === 'MILD_PROFANITY' ? 'low' : 'medium');
                    }}
                    options={[
                      { value: 'SEVERE_ABUSE', label: 'SEVERE_ABUSE' },
                      { value: 'TARGETED_HARASSMENT', label: 'TARGETED_HARASSMENT' },
                      { value: 'MILD_PROFANITY', label: 'MILD_PROFANITY' },
                    ]}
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
                  <button
                    type="submit"
                    className="rounded-xl bg-[#20211F] px-3.5 py-2 text-xs font-semibold text-white"
                  >
                    Add
                  </button>
                </form>

                <div className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3 space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#20211F]">Test Aho-Corasick Signal</p>
                  <LabelInput
                    size="sm"
                    label="Test Sample"
                    value={testInput}
                    onChange={setTestInput}
                    background="#F5F2EC"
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

              <LabelInput
                size="sm"
                label="Search Custom Rules"
                value={kwSearch}
                onChange={setKwSearch}
                background="#F3F1EC"
              />

              <div className="space-y-1.5">
                {filteredKeywords.length === 0 ? (
                  <div className="rounded-xl border border-[#E7E3DC] bg-white p-6 text-center text-xs text-[#77766F]">
                    No custom moderation rules configured.
                  </div>
                ) : (
                  filteredKeywords.slice(0, 120).map((kw) => (
                    <div
                      key={kw.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-[#E7E3DC] bg-white px-3.5 py-2"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-bold">{kw.word}</span>
                        <span className="rounded bg-[#F5F2EC] px-2 py-0.5 text-[10px]">{kw.category}</span>
                        <span className="rounded bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-800">
                          {kw.severity}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleKeyword(kw.id)}
                          className={cn(
                            'rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer',
                            kw.isEnabled ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                          )}
                        >
                          {kw.isEnabled ? 'Active' : 'Disabled'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveKeyword(kw.id)}
                          className="p-1 text-[#77766F] hover:text-rose-600 cursor-pointer"
                          aria-label="Delete keyword"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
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

          {/* 4B. OFFICIAL HASHTAGS MANAGEMENT */}
          {activeModule === 'hashtags' && (
            <div className="space-y-5">
              <div>
                <h1 className="font-display text-lg font-bold text-[#20211F]">Official Campus Hashtags</h1>
                <p className="text-xs text-[#77766F]">
                  Create, rename, activate, deactivate, or archive official hashtags. Active official hashtags appear as suggestions in the post composer.
                </p>
              </div>

              <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (creatingHashtag) return;
                    const cleaned = newHashtagName.trim().replace(/^#/, '');
                    if (!cleaned) return;
                    setCreatingHashtag(true);
                    setErrorMsg(null);
                    try {
                      const res = await apiClient.createOfficialHashtag(cleaned);
                      setHashtagsList((prev) => {
                        const without = prev.filter((h) => h.id !== res.hashtag.id);
                        return [res.hashtag, ...without];
                      });
                      setNewHashtagName('');
                      setFeedback(`Official hashtag #${res.hashtag.displayName} saved.`);
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : 'Failed to create official hashtag.');
                    } finally {
                      setCreatingHashtag(false);
                    }
                  }}
                  className="flex flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    maxLength={60}
                    value={newHashtagName}
                    onChange={(e) => setNewHashtagName(e.target.value)}
                    placeholder="e.g. Placements or CampusLife"
                    className="flex-1 min-w-[200px] rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-3.5 py-2 text-xs text-[#20211F] focus:border-[#20211F] focus:bg-white focus:outline-none"
                    required
                  />
                  <button
                    type="submit"
                    disabled={creatingHashtag}
                    className="rounded-xl bg-[#20211F] px-4 py-2 text-xs font-semibold text-white hover:bg-[#333532] disabled:opacity-50"
                  >
                    {creatingHashtag ? 'Creating...' : 'Create Official Hashtag'}
                  </button>
                </form>
              </section>

              <section className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-2.5">
                {hashtagsList.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#77766F]">
                    No hashtags recorded yet.
                  </p>
                ) : (
                  hashtagsList.map((tag) => {
                    const isEditing = editingHashtagId === tag.id;
                    return (
                      <div
                        key={tag.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC]/50 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          {isEditing ? (
                            <form
                              onSubmit={async (e) => {
                                e.preventDefault();
                                const cleaned = editingHashtagName.trim().replace(/^#/, '');
                                if (!cleaned) return;
                                try {
                                  const res = await apiClient.updateOfficialHashtag(tag.id, {
                                    displayName: cleaned,
                                  });
                                  setHashtagsList((prev) =>
                                    prev.map((h) => (h.id === tag.id ? res.hashtag : h))
                                  );
                                  setEditingHashtagId(null);
                                  setFeedback(`Updated hashtag to #${res.hashtag.displayName}.`);
                                } catch (err) {
                                  setErrorMsg(
                                    err instanceof Error ? err.message : 'Failed to rename hashtag.'
                                  );
                                }
                              }}
                              className="flex items-center gap-2"
                            >
                              <input
                                type="text"
                                maxLength={60}
                                value={editingHashtagName}
                                onChange={(e) => setEditingHashtagName(e.target.value)}
                                className="rounded-lg border border-[#E7E3DC] bg-white px-2.5 py-1 text-xs"
                                required
                              />
                              <button
                                type="submit"
                                className="rounded-lg bg-[#20211F] px-2.5 py-1 text-[11px] font-semibold text-white"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingHashtagId(null)}
                                className="rounded-lg border border-[#E7E3DC] bg-white px-2.5 py-1 text-[11px]"
                              >
                                Cancel
                              </button>
                            </form>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-[#20211F]">#{tag.displayName}</span>
                              <span className="text-[11px] text-[#77766F]">slug: {tag.slug}</span>
                              <span
                                className={cn(
                                  'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                                  tag.isOfficial
                                    ? 'bg-[#EEF2FF] text-[#4338CA]'
                                    : 'bg-slate-100 text-slate-600'
                                )}
                              >
                                {tag.isOfficial ? 'Official' : 'Custom'}
                              </span>
                              <span
                                className={cn(
                                  'rounded-full px-2 py-0.5 text-[10px] font-semibold',
                                  tag.status === 'ACTIVE'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : tag.status === 'INACTIVE'
                                      ? 'bg-amber-50 text-amber-700'
                                      : 'bg-slate-100 text-slate-600'
                                )}
                              >
                                {tag.status}
                              </span>
                              <span className="text-[11px] text-[#55544E]">
                                {tag.usageCount ?? 0} posts
                              </span>
                            </div>
                          )}
                        </div>

                        {!isEditing && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingHashtagId(tag.id);
                                setEditingHashtagName(tag.displayName);
                              }}
                              className="rounded-lg border border-[#E7E3DC] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#20211F] hover:bg-slate-50"
                            >
                              Edit Name
                            </button>
                            {tag.status !== 'ACTIVE' && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const res = await apiClient.updateOfficialHashtag(tag.id, {
                                      status: 'ACTIVE',
                                    });
                                    setHashtagsList((prev) =>
                                      prev.map((h) => (h.id === tag.id ? res.hashtag : h))
                                    );
                                    setFeedback(`Activated #${res.hashtag.displayName}.`);
                                  } catch (err) {
                                    setErrorMsg(
                                      err instanceof Error ? err.message : 'Failed to activate hashtag.'
                                    );
                                  }
                                }}
                                className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                              >
                                Activate
                              </button>
                            )}
                            {tag.status === 'ACTIVE' && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const res = await apiClient.updateOfficialHashtag(tag.id, {
                                      status: 'INACTIVE',
                                    });
                                    setHashtagsList((prev) =>
                                      prev.map((h) => (h.id === tag.id ? res.hashtag : h))
                                    );
                                    setFeedback(`Deactivated #${res.hashtag.displayName}.`);
                                  } catch (err) {
                                    setErrorMsg(
                                      err instanceof Error ? err.message : 'Failed to deactivate hashtag.'
                                    );
                                  }
                                }}
                                className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                              >
                                Deactivate
                              </button>
                            )}
                            {tag.status !== 'ARCHIVED' && (
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const res = await apiClient.updateOfficialHashtag(tag.id, {
                                      status: 'ARCHIVED',
                                    });
                                    setHashtagsList((prev) =>
                                      prev.map((h) => (h.id === tag.id ? res.hashtag : h))
                                    );
                                    setFeedback(`Archived #${res.hashtag.displayName}.`);
                                  } catch (err) {
                                    setErrorMsg(
                                      err instanceof Error ? err.message : 'Failed to archive hashtag.'
                                    );
                                  }
                                }}
                                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                              >
                                Archive
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </section>
            </div>
          )}

          {/* 5. STUDENT ENFORCEMENT RECORDS */}
          {activeModule === 'pink-slips' && (
            <StudentEnforcementSection
              onSuspendTarget={setSuspendTarget}
              onReverseSlip={setReverseSlipTarget}
            />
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
                <LabelInput
                  size="sm"
                  label="Filter Logs"
                  value={auditFilter}
                  onChange={setAuditFilter}
                  background="#F3F1EC"
                  className="w-64"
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
                        Actor: {log.adminName || 'Deleted User'} • Target: {log.targetOwnerName || log.targetId}
                        {log.reporterName ? ` • Reported by: ${log.reporterName}` : ''}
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
              <GlassSelect
                size="md"
                className="w-full"
                value={nextRoleChoice}
                onValueChange={(v) => setNextRoleChoice(v as UserRole)}
                options={[
                  { value: 'admin', label: 'Admin (Day-to-day Operator)' },
                  { value: 'moderator', label: 'Moderator (Assigned Community Chat Only)' },
                  { value: 'student', label: 'Student (Revoke Staff Access)' },
                ]}
              />
            </div>
            <LabelInput
              size="sm"
              label="Reason"
              value={roleReason}
              onChange={setRoleReason}
              required
            />
            {nextRoleChoice === 'admin' && (
              <LabelInput
                size="sm"
                label="Temp Password"
                kind="password"
                value={tempPassword}
                onChange={setTempPassword}
              />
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
