import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  FileWarning,
  RefreshCw,
  Scale,
  Shield,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import '../styles/superadmin-governance.css';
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
import { GovernanceHeader } from '../components/superadmin/GovernanceHeader';
import { GovernanceSidebar, type ConsoleModule } from '../components/superadmin/GovernanceSidebar';
import { MetricCard } from '../components/superadmin/MetricCard';
import { StatusBadge } from '../components/superadmin/StatusBadge';
import {
  ActivityTimeline,
  mapAuditLogToActivity,
  type ActivityEntry,
} from '../components/superadmin/ActivityTimeline';
import {
  EmptyState,
  GovernancePanel,
  LoadingSkeleton,
  SectionHeader,
  SettingsToggle,
  formatLocalDateTime,
  humanizeActionLabel,
} from '../components/superadmin/GovernancePrimitives';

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
  onToggleSuspendStudent: (studentId: string, reason?: string, suspend?: boolean) => Promise<void> | void;
  onResolveAppeal: (appealId: string, status: 'Approved' | 'Rejected') => void;
  onCommunitiesChanged?: () => void;
  onSignOut?: () => void;
}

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
  const [openCreateCommSignal, setOpenCreateCommSignal] = useState(0);
  const [assignModModalOpen, setAssignModModalOpen] = useState(false);
  const [selectedActivity, setSelectedActivity] = useState<ActivityEntry | null>(null);
  const [settingsDirty, setSettingsDirty] = useState(false);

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
  const [directoryRows, setDirectoryRows] = useState<UserProfile[] | null>(null);
  const [directoryTotal, setDirectoryTotal] = useState<number | null>(null);
  const [directoryPage, setDirectoryPage] = useState(1);
  const [directoryHasMore, setDirectoryHasMore] = useState(false);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const directorySeqRef = useRef(0);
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
  const [suspendBusy, setSuspendBusy] = useState(false);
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
  type FunZoneStatus = 'pending' | 'scheduled' | 'live' | 'past';
  const [funZoneStatusFilter, setFunZoneStatusFilter] = useState<'all' | FunZoneStatus>('all');
  const [funZoneQotds, setFunZoneQotds] = useState<
    Array<{
      id: string;
      prompt: string;
      isActive: boolean;
      status: FunZoneStatus;
      scheduledAt: string | null;
      wentLiveAt: string | null;
      endedAt: string | null;
      responseCount: number;
      createdAt: string;
    }>
  >([]);
  const [funZoneBattles, setFunZoneBattles] = useState<
    Array<{
      id: string;
      title: string;
      leftLabel: string;
      rightLabel: string;
      isActive: boolean;
      status: FunZoneStatus;
      scheduledAt: string | null;
      wentLiveAt: string | null;
      endedAt: string | null;
      leftVotes: number;
      rightVotes: number;
      totalVotes: number;
      createdAt: string;
    }>
  >([]);
  const [funZoneLoading, setFunZoneLoading] = useState(false);
  const [scheduleTarget, setScheduleTarget] = useState<{
    kind: 'qotd' | 'battle';
    id: string;
    label: string;
  } | null>(null);
  const [scheduleDateTime, setScheduleDateTime] = useState('');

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
  }, [loadGovernanceData]);

  // REVIEW-11B.1 Item 08: Lazy-load Fun Zone queue only when the Fun Zone module is opened.
  useEffect(() => {
    if (activeModule === 'fun-zone') {
      void loadFunZoneQueue();
    }
  }, [activeModule, loadFunZoneQueue]);

  // Real-time cross-portal synchronization for Fun Zone Queue, Hashtags, and Governance
  useEffect(() => {
    let overviewTimer: number | null = null;
    let overviewSeq = 0;
    let disposed = false;
    const scheduleOverviewRefresh = () => {
      if (overviewTimer !== null) return;
      overviewTimer = window.setTimeout(() => {
        overviewTimer = null;
        if (disposed) return;
        const seq = ++overviewSeq;
        void apiClient
          .getGovernanceOverview()
          .then((data) => {
            if (!disposed && seq === overviewSeq) setOverview(data);
          })
          .catch(() => undefined);
      }, 250);
    };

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
      realtimeClient.subscribe('admin:report_created', scheduleOverviewRefresh),
      realtimeClient.subscribe('moderation:report_updated', scheduleOverviewRefresh),
      realtimeClient.subscribe('moderation:enforcement_updated', scheduleOverviewRefresh),
    ];
    return () => {
      disposed = true;
      if (overviewTimer !== null) {
        window.clearTimeout(overviewTimer);
        overviewTimer = null;
      }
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

  const formatQueueDateTime = (iso: string | null | undefined) => {
    if (!iso) return '';
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  };

  const handleActivateQotd = async (id: string) => {
    if (busyIds.has(id)) return;
    setItemBusy(id, true);
    try {
      const res = await apiClient.activateFunZoneQotd(id);
      const nowIso = res.question.wentLiveAt ?? new Date().toISOString();
      setFunZoneQotds((prev) =>
        prev.map((q) => {
          if (q.id === id) {
            return { ...q, isActive: true, status: 'live', wentLiveAt: nowIso, endedAt: null };
          }
          if (q.isActive || q.status === 'live') {
            return { ...q, isActive: false, status: 'past', endedAt: nowIso };
          }
          return q;
        })
      );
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
      const res = await apiClient.activateFunZoneBattle(id);
      const nowIso = res.battle.wentLiveAt ?? new Date().toISOString();
      setFunZoneBattles((prev) =>
        prev.map((b) => {
          if (b.id === id) {
            return { ...b, isActive: true, status: 'live', wentLiveAt: nowIso, endedAt: null };
          }
          if (b.isActive || b.status === 'live') {
            return { ...b, isActive: false, status: 'past', endedAt: nowIso };
          }
          return b;
        })
      );
      setFeedback('Campus Battle is now live in Fun Zone.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to activate Campus Battle.');
    } finally {
      setItemBusy(id, false);
    }
  };

  const handleScheduleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scheduleTarget || !scheduleDateTime) return;
    const { kind, id } = scheduleTarget;
    if (busyIds.has(id)) return;
    setItemBusy(id, true);
    try {
      const iso = new Date(scheduleDateTime).toISOString();
      if (kind === 'qotd') {
        await apiClient.scheduleFunZoneQotd(id, iso);
        setFunZoneQotds((prev) =>
          prev.map((q) =>
            q.id === id
              ? { ...q, isActive: false, status: 'scheduled', scheduledAt: iso, endedAt: null }
              : q
          )
        );
        setFeedback('Scheduled Question of the Day.');
      } else {
        await apiClient.scheduleFunZoneBattle(id, iso);
        setFunZoneBattles((prev) =>
          prev.map((b) =>
            b.id === id
              ? { ...b, isActive: false, status: 'scheduled', scheduledAt: iso, endedAt: null }
              : b
          )
        );
        setFeedback('Scheduled Campus Battle.');
      }
      setScheduleTarget(null);
      setScheduleDateTime('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to schedule item.');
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

  useEffect(() => {
    const q = studentSearch.trim();
    // REVIEW-11B.1 Item 08 & REVIEW-12B.1B.2 P05: Only fetch directory rows
    // while a module needing Student Directory is active (even when q is non-empty).
    if (activeModule !== 'staff' && activeModule !== 'communities') {
      setDirectoryLoading(false);
      return;
    }
    const seq = ++directorySeqRef.current;
    setDirectoryLoading(true);
    const timer = window.setTimeout(() => {
      void apiClient
        .listStudents(q || undefined, { page: directoryPage, pageSize: 50 })
        .then((res) => {
          if (seq !== directorySeqRef.current) return;
          const mapped = (res.students || []).map((s: any) => ({
            ...s,
            initials: (s.displayName || 'ST').split(/\s+/).map((w: string) => w[0]).join('').slice(0, 2).toUpperCase(),
            role: String(s.role || 'student').toLowerCase() as UserRole,
          })) as UserProfile[];
          setDirectoryRows(mapped);
          setDirectoryTotal(typeof res.total === 'number' ? res.total : mapped.length);
          setDirectoryHasMore(Boolean(res.hasMore));
        })
        .catch(() => {
          if (seq === directorySeqRef.current) setDirectoryHasMore(false);
        })
        .finally(() => {
          if (seq === directorySeqRef.current) setDirectoryLoading(false);
        });
    }, q ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [activeModule, studentSearch, directoryPage]);

  const filteredStudents = directoryRows !== null
    ? directoryRows
    : students.filter((s) => {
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
      setAssignModModalOpen(false);
      void apiClient.listStaffAccounts().then((res) => setStaffAccounts(res.staff)).catch(() => undefined);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to assign community moderator.');
    }
  };

  const handleConfirmSuspend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!suspendTarget || suspendBusy || suspendReason.trim().length < 3) return;
    const target = suspendTarget;
    const reason = suspendReason.trim();
    const nextSuspend = !target.isSuspended;
    setSuspendBusy(true);
    setErrorMsg(null);
    try {
      await onToggleSuspendStudent(target.id, reason, nextSuspend);
      setStaffAccounts((prev) =>
        prev.map((s) => (s.id === target.id ? { ...s, isSuspended: nextSuspend } : s))
      );
      setDirectoryRows((prev) =>
        prev ? prev.map((s) => (s.id === target.id ? { ...s, isSuspended: nextSuspend } : s)) : prev
      );
      setFeedback(
        `${nextSuspend ? 'Suspended' : 'Lifted suspension for'} ${target.displayName}.`
      );
      setSuspendTarget(null);
      setSuspendReason('');
      void apiClient.getGovernanceOverview().then(setOverview).catch(() => undefined);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update account suspension status.');
    } finally {
      setSuspendBusy(false);
    }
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
      setSettingsDirty(false);
      setFeedback('Governance settings saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save governance settings.');
    }
  };

  const todayFormatted = new Date().toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const recentActivityItems: ActivityEntry[] = (
    overview?.recentActions || auditLogs.slice(0, 6)
  ).map((item) => ({
    id: item.id,
    action: item.action,
    details: item.details,
    adminName: item.adminName,
    targetOwnerName: 'targetOwnerName' in item ? item.targetOwnerName : undefined,
    targetId: 'targetId' in item ? item.targetId : undefined,
    reporterName: 'reporterName' in item ? item.reporterName : undefined,
    timestamp: 'createdAt' in item ? item.createdAt : item.timestamp,
  }));

  const pendingReportsCount =
    overview?.pendingReports ?? reports.filter((r) => r.status === 'Pending').length;
  const escalatedReportsCount =
    overview?.escalatedReports ?? reports.filter((r) => r.status === 'Escalated').length;
  const pendingAppealsCount =
    overview?.pendingAppeals ?? appeals.filter((a) => a.status === 'Pending').length;
  const resolvedReportsCount =
    overview?.resolvedReports ?? reports.filter((r) => r.status === 'Resolved').length;
  const activeAdminsCount =
    overview?.activeAdmins ?? staffAccounts.filter((s) => s.role === 'ADMIN' && !s.isSuspended).length;
  const activeModeratorsCount =
    overview?.activeModerators ??
    staffAccounts.filter((s) => ['MODERATOR', 'COMMUNITY_MODERATOR'].includes(s.role)).length;
  const pendingNameReqCount =
    overview?.pendingDisplayNameRequests ??
    nameRequests.filter((n) => n.status === 'PENDING').length;
  const activePinkSlipsCount =
    overview?.activePinkSlips ?? pinkSlips.filter((p) => p.status === 'ACTIVE').length;

  return (
    <div className="sa-console min-h-screen flex flex-col">
      <GovernanceHeader
        currentUser={currentUser}
        activeModule={activeModule}
        mobileNavOpen={mobileNavOpen}
        onToggleMobileNav={() => setMobileNavOpen((v) => !v)}
        onSignOut={onSignOut}
      />

      <div className="mx-auto grid w-full max-w-[1670px] flex-1 grid-cols-1 lg:grid-cols-[272px_minmax(0,1fr)] gap-6 lg:gap-8 px-4 md:px-[3%] py-6 md:py-8">
        <GovernanceSidebar
          activeModule={activeModule}
          mobileOpen={mobileNavOpen}
          onSelect={(id) => setActiveModule(id)}
          onCloseMobile={() => setMobileNavOpen(false)}
        />

        {/* Main Content Area */}
        <main key={activeModule} className="sa-module-enter min-w-0 space-y-6">
          {feedback && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center justify-between rounded-2xl border border-[#83EBAA] bg-[#DDF8E7] px-4 py-3 text-[13px] font-semibold text-[#00564C]"
            >
              <span>{feedback}</span>
              <button type="button" onClick={() => setFeedback(null)} className="text-[#00564C] cursor-pointer" aria-label="Dismiss notice">
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
          {errorMsg && (
            <div
              role="alert"
              aria-live="assertive"
              className="flex items-center justify-between rounded-2xl border border-[#F4A6BE] bg-[#FFD0DF] px-4 py-3 text-[13px] font-semibold text-[#7D1D34]"
            >
              <span>{errorMsg}</span>
              <button type="button" onClick={() => setErrorMsg(null)} className="text-[#7D1D34] cursor-pointer" aria-label="Dismiss error">
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
          {governanceFailures.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E5E56B] bg-[#FFFF9C]/70 px-4 py-3 text-[13px] text-[#00564C]">
              <div>
                <span className="font-bold">Some governance sections failed to load: </span>
                <span>{governanceFailures.join(' • ')}</span>
              </div>
              <button
                type="button"
                disabled={governanceLoading}
                onClick={() => void loadGovernanceData()}
                className="sa-pill-btn px-3.5 py-1.5 text-[12px] font-bold disabled:opacity-50 cursor-pointer"
              >
                {governanceLoading ? 'Retrying...' : 'Retry'}
              </button>
            </div>
          )}

          {/* 1. OVERVIEW */}
          {activeModule === 'overview' && (
            <div className="space-y-6">
              <SectionHeader
                title="Governance overview"
                subtitle={`SRM AP • ${todayFormatted}`}
                action={
                  <button
                    type="button"
                    onClick={() => setActiveModule('reports')}
                    className="sa-primary-btn inline-flex items-center gap-1.5 px-5 py-2.5 text-[14px] font-bold cursor-pointer"
                  >
                    <span>Review reports</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                }
              />

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <MetricCard
                  label="Pending reports"
                  value={pendingReportsCount}
                  tone="sun"
                  icon={FileWarning}
                  onClick={() => setActiveModule('reports')}
                />
                <MetricCard
                  label="Escalated reports"
                  value={escalatedReportsCount}
                  tone="rose"
                  icon={AlertTriangle}
                  onClick={() => setActiveModule('reports')}
                />
                <MetricCard
                  label="Pending appeals"
                  value={pendingAppealsCount}
                  tone="sky"
                  icon={Scale}
                  onClick={() => setActiveModule('appeals')}
                />
                <MetricCard
                  label="Resolved reports"
                  value={resolvedReportsCount}
                  tone="mint"
                  icon={CheckCircle2}
                  onClick={() => setActiveModule('reports')}
                />
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.85fr)_minmax(280px,1fr)] gap-5">
                <GovernancePanel
                  title="Recent activity"
                  headerAction={
                    <button
                      type="button"
                      onClick={() => setActiveModule('audit')}
                      className="inline-flex items-center gap-1 text-[13px] font-bold text-[#00564C] hover:underline cursor-pointer"
                    >
                      <span>View logs</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  }
                >
                  {governanceLoading && recentActivityItems.length === 0 ? (
                    <LoadingSkeleton rows={4} />
                  ) : recentActivityItems.length === 0 ? (
                    <EmptyState
                      icon={ClipboardList}
                      title="No recent governance activity"
                      description="Actions taken across moderation, roles, communities, and Fun Zone will appear here."
                    />
                  ) : (
                    <ActivityTimeline
                      items={recentActivityItems}
                      onInspect={(entry) => setSelectedActivity(entry)}
                    />
                  )}
                </GovernancePanel>

                <div className="space-y-5">
                  <GovernancePanel title="Campus access">
                    <div className="divide-y divide-[#DDE4DE]">
                      {[
                        { label: 'Active admins', count: activeAdminsCount, icon: Shield, target: 'staff' as const },
                        { label: 'Active moderators', count: activeModeratorsCount, icon: Users, target: 'staff' as const },
                        { label: 'Name requests', count: pendingNameReqCount, icon: UserCheck, target: 'name-requests' as const },
                        { label: 'Active pink slips', count: activePinkSlipsCount, icon: AlertTriangle, target: 'pink-slips' as const },
                      ].map((row) => {
                        const RowIcon = row.icon;
                        return (
                          <button
                            key={row.label}
                            type="button"
                            onClick={() => setActiveModule(row.target)}
                            className="flex w-full items-center gap-3 py-3 text-left text-[14px] font-semibold text-[#103E38] hover:text-[#00564C] transition cursor-pointer"
                          >
                            <RowIcon className="h-[18px] w-[18px] shrink-0 text-[#00564C]" />
                            <span>{row.label}</span>
                            <span className="ml-auto text-[18px] font-extrabold text-[#00564C]">
                              {row.count}
                            </span>
                            <span className="text-[#5B726E] font-bold">›</span>
                          </button>
                        );
                      })}
                    </div>
                  </GovernancePanel>

                  <GovernancePanel title="Quick actions">
                    <div className="flex flex-col items-start gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveModule('communities');
                          setOpenCreateCommSignal((n) => n + 1);
                        }}
                        className="inline-flex items-center gap-1.5 text-[14px] font-bold text-[#00564C] hover:underline cursor-pointer"
                      >
                        <span>+ Create community</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveModule('staff')}
                        className="inline-flex items-center gap-1.5 text-[14px] font-bold text-[#00564C] hover:underline cursor-pointer"
                      >
                        <span>Manage roles</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveModule('fun-zone')}
                        className="inline-flex items-center gap-1.5 text-[14px] font-bold text-[#00564C] hover:underline cursor-pointer"
                      >
                        <span>Review Fun Zone</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </GovernancePanel>
                </div>
              </div>
            </div>
          )}

          {/* 2. REPORTS & ESCALATIONS */}
          {activeModule === 'reports' && (
            <div className="space-y-5">
              <SectionHeader
                title="Reports & escalations"
                subtitle="Review reported content and moderation decisions."
              />
              <ReportModerationSection
                variant="governance"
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

          {/* 3. FUN ZONE QUEUE */}
          {activeModule === 'fun-zone' && (() => {
            const visibleQotds =
              funZoneStatusFilter === 'all'
                ? funZoneQotds
                : funZoneQotds.filter((q) => q.status === funZoneStatusFilter);
            const visibleBattles =
              funZoneStatusFilter === 'all'
                ? funZoneBattles
                : funZoneBattles.filter((b) => b.status === funZoneStatusFilter);

            const statusBadge = (status: FunZoneStatus) => {
              if (status === 'live') return { label: 'Live', tone: 'mint' as const };
              if (status === 'scheduled') return { label: 'Scheduled', tone: 'sun' as const };
              if (status === 'past') return { label: 'Past', tone: 'neutral' as const };
              return { label: 'Pending', tone: 'sun' as const };
            };

            const defaultLocalSchedule = () => {
              const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
              d.setMinutes(0, 0, 0);
              const pad = (n: number) => String(n).padStart(2, '0');
              return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
            };

            return (
            <div className="space-y-5">
              <SectionHeader
                title="Fun Zone queue"
                subtitle="Manage single-live activities and schedule upcoming QOTDs & Campus Battles."
                action={
                  <button
                    type="button"
                    onClick={() => void loadFunZoneQueue()}
                    className="sa-pill-btn inline-flex items-center gap-2 px-4 py-2 text-[13px] font-bold cursor-pointer"
                  >
                    <RefreshCw className={cn('h-4 w-4', funZoneLoading && 'animate-spin')} />
                    <span>{funZoneLoading ? 'Refreshing...' : 'Refresh queue'}</span>
                  </button>
                }
              />

              {/* Status Filter Pills: All | Live | Scheduled | Pending | Past */}
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'live', label: 'Live' },
                    { id: 'scheduled', label: 'Scheduled' },
                    { id: 'pending', label: 'Pending' },
                    { id: 'past', label: 'Past' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFunZoneStatusFilter(tab.id)}
                    className={cn(
                      'rounded-full px-3.5 py-1.5 text-[12px] font-bold transition cursor-pointer',
                      funZoneStatusFilter === tab.id
                        ? 'sa-ink-btn'
                        : 'border border-[#CFDBD6] bg-white text-[#103E38] hover:bg-[#E1FAEC]'
                    )}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {scheduleTarget && (
                <form
                  onSubmit={(e) => void handleScheduleConfirm(e)}
                  className="sa-panel p-4 flex flex-wrap items-end justify-between gap-3 border border-[#00564C]/30 bg-[#E1FAEC]/40"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#00564C]">
                      Schedule {scheduleTarget.kind === 'qotd' ? 'Question of the Day' : 'Campus Battle'}
                    </p>
                    <p className="text-[13px] font-bold text-[#103E38] truncate">
                      {scheduleTarget.label}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="datetime-local"
                      value={scheduleDateTime}
                      onChange={(e) => setScheduleDateTime(e.target.value)}
                      required
                      className="rounded-xl border border-[#CFDBD6] bg-white px-3 py-2 text-[12px] font-semibold text-[#103E38]"
                    />
                    <button
                      type="submit"
                      disabled={!scheduleDateTime || busyIds.has(scheduleTarget.id)}
                      className="sa-ink-btn px-3.5 py-2 text-[12px] font-bold cursor-pointer disabled:opacity-50"
                    >
                      Save schedule
                    </button>
                    <button
                      type="button"
                      onClick={() => setScheduleTarget(null)}
                      className="rounded-xl border border-[#CFDBD6] bg-white px-3 py-2 text-[12px] font-bold text-[#5B726E] cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}

              <GovernancePanel
                title="Question of the day"
                headerAction={
                  <span className="text-[12px] font-semibold text-[#5B726E]">
                    One live question at a time
                  </span>
                }
              >
                {funZoneLoading && visibleQotds.length === 0 ? (
                  <LoadingSkeleton rows={2} />
                ) : visibleQotds.length === 0 ? (
                  <EmptyState
                    icon={Sparkles}
                    title="No QOTD items"
                    description="No Questions of the Day match the selected status filter."
                  />
                ) : (
                  <div className="divide-y divide-[#DDE4DE]">
                    {visibleQotds.map((q) => {
                      const badge = statusBadge(q.status);
                      const dateMeta =
                        q.status === 'live'
                          ? `Live since ${formatQueueDate(q.wentLiveAt ?? q.createdAt)}`
                          : q.status === 'scheduled'
                            ? `Scheduled for ${formatQueueDateTime(q.scheduledAt)}`
                            : q.status === 'past'
                              ? `Past • ${formatQueueDate(q.endedAt ?? q.createdAt)}`
                              : formatQueueDate(q.createdAt);
                      return (
                      <div key={q.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-1 last:pb-1">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge label={badge.label} tone={badge.tone} />
                            <span className="text-[12px] text-[#5B726E]">
                              {dateMeta} • {q.responseCount} {q.responseCount === 1 ? 'response' : 'responses'}
                            </span>
                          </div>
                          <p className="text-[14px] font-bold text-[#103E38]">{q.prompt}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {q.status !== 'live' && (
                            <>
                              <button
                                type="button"
                                disabled={busyIds.has(q.id)}
                                onClick={() => void handleActivateQotd(q.id)}
                                className="sa-ink-btn px-3.5 py-2 text-[12px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                Set Live
                              </button>
                              <button
                                type="button"
                                disabled={busyIds.has(q.id)}
                                onClick={() => {
                                  setScheduleTarget({ kind: 'qotd', id: q.id, label: q.prompt });
                                  setScheduleDateTime(defaultLocalSchedule());
                                }}
                                className="rounded-xl border border-[#CFDBD6] bg-white px-3.5 py-2 text-[12px] font-bold text-[#103E38] hover:bg-[#E1FAEC] transition cursor-pointer disabled:opacity-50"
                              >
                                Schedule
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={busyIds.has(q.id)}
                            onClick={() => void handleDeleteQotd(q.id)}
                            className="rounded-xl border border-[#CFDBD6] bg-white px-3.5 py-2 text-[12px] font-bold text-[#A83746] hover:bg-[#FFD0DF]/40 transition cursor-pointer disabled:opacity-50"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                )}
              </GovernancePanel>

              <GovernancePanel
                title="Campus battles"
                headerAction={
                  <StatusBadge
                    label={`${funZoneBattles.filter((b) => b.status === 'live').length} live`}
                    tone="mint"
                  />
                }
              >
                {funZoneLoading && visibleBattles.length === 0 ? (
                  <LoadingSkeleton rows={2} />
                ) : visibleBattles.length === 0 ? (
                  <EmptyState
                    icon={Sparkles}
                    title="No Campus Battles"
                    description="No Campus Battles match the selected status filter."
                  />
                ) : (
                  <div className="divide-y divide-[#DDE4DE]">
                    {visibleBattles.map((b) => {
                      const badge = statusBadge(b.status);
                      const dateMeta =
                        b.status === 'live'
                          ? `Live since ${formatQueueDate(b.wentLiveAt ?? b.createdAt)}`
                          : b.status === 'scheduled'
                            ? `Scheduled for ${formatQueueDateTime(b.scheduledAt)}`
                            : b.status === 'past'
                              ? `Past • ${formatQueueDate(b.endedAt ?? b.createdAt)}`
                              : formatQueueDate(b.createdAt);
                      return (
                      <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-1 last:pb-1">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div
                            style={{ backgroundColor: b.status === 'live' ? '#FFFF9C' : '#F1BBFC' }}
                            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[#00564C]"
                          >
                            <Sparkles className="h-[18px] w-[18px]" />
                          </div>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <StatusBadge label={badge.label} tone={badge.tone} />
                              <span className="text-[12px] text-[#5B726E]">
                                {dateMeta} • {b.totalVotes} votes ({b.leftVotes} vs {b.rightVotes})
                              </span>
                            </div>
                            <p className="text-[14px] font-bold text-[#103E38]">
                              {b.leftLabel} <span className="font-normal text-[#5B726E]">vs</span> {b.rightLabel}
                            </p>
                            <p className="text-[12px] text-[#5B726E]">{b.title}</p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {b.status !== 'live' && (
                            <>
                              <button
                                type="button"
                                disabled={busyIds.has(b.id)}
                                onClick={() => void handleActivateBattle(b.id)}
                                className="sa-ink-btn px-3.5 py-2 text-[12px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                Set Live
                              </button>
                              <button
                                type="button"
                                disabled={busyIds.has(b.id)}
                                onClick={() => {
                                  setScheduleTarget({
                                    kind: 'battle',
                                    id: b.id,
                                    label: `${b.leftLabel} vs ${b.rightLabel}`,
                                  });
                                  setScheduleDateTime(defaultLocalSchedule());
                                }}
                                className="rounded-xl border border-[#CFDBD6] bg-white px-3.5 py-2 text-[12px] font-bold text-[#103E38] hover:bg-[#E1FAEC] transition cursor-pointer disabled:opacity-50"
                              >
                                Schedule
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={busyIds.has(b.id)}
                            onClick={() => void handleDeleteBattle(b.id)}
                            className="rounded-xl border border-[#CFDBD6] bg-white px-3.5 py-2 text-[12px] font-bold text-[#A83746] hover:bg-[#FFD0DF]/40 transition cursor-pointer disabled:opacity-50"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                )}
              </GovernancePanel>
            </div>
            );
          })()}

          {/* 4. COMMUNITIES MANAGEMENT */}
          {activeModule === 'communities' && (
            <div className="space-y-5">
              <SectionHeader
                title="Communities"
                subtitle="Manage official campus groups and membership."
              />
              <CommunityManagerSection
                variant="governance"
                openCreateSignal={openCreateCommSignal}
                communities={communities}
                students={students}
                onCommunitiesChanged={onCommunitiesChanged}
              />
            </div>
          )}

          {/* 5. ADMIN & MODERATOR MANAGEMENT */}
          {activeModule === 'staff' && (
            <div className="space-y-5">
              <SectionHeader
                title="Admins & moderators"
                subtitle="Review access and scope community roles."
                action={
                  <button
                    type="button"
                    onClick={() => setAssignModModalOpen(true)}
                    className="sa-primary-btn inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-bold cursor-pointer"
                  >
                    <UserPlus className="h-4 w-4" />
                    <span>Assign moderator</span>
                  </button>
                }
              />

              <GovernancePanel title={`Active team (${staffAccounts.length})`}>
                {governanceLoading && staffAccounts.length === 0 ? (
                  <LoadingSkeleton rows={3} />
                ) : staffAccounts.length === 0 ? (
                  <EmptyState icon={Shield} title="No staff accounts found" />
                ) : (
                  <div className="divide-y divide-[#DDE4DE]">
                    {staffAccounts.map((st) => (
                      <div key={st.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-1 last:pb-1">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#83EBAA] text-[#00564C]">
                            <Shield className="h-[18px] w-[18px]" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[14px] font-bold text-[#103E38]">{st.displayName}</span>
                              <StatusBadge
                                label={st.role}
                                tone={st.role === 'SUPER_ADMIN' ? 'lilac' : st.role === 'ADMIN' ? 'mint' : 'sky'}
                              />
                              {st.isSuspended && <StatusBadge label="Suspended" tone="rose" />}
                            </div>
                            <p className="text-[13px] text-[#5B726E]">
                              {st.registrationNumber || 'No Reg No'} • {st.department} • Portal access:{' '}
                              {st.hasPortalPassword ? 'Provisioned' : 'Not set'}
                            </p>
                            {st.assignedCommunities.length > 0 && (
                              <p className="text-[12px] font-semibold text-[#00564C] mt-0.5">
                                Assigned communities: {st.assignedCommunities.map((c) => c.communityName).join(', ')}
                              </p>
                            )}
                          </div>
                        </div>
                        {st.role !== 'SUPER_ADMIN' && (
                          <div className="flex flex-wrap gap-2">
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
                              className="rounded-xl border border-[#CFDBD6] bg-white px-3.5 py-2 text-[13px] font-bold text-[#103E38] hover:bg-[#E1FAEC] transition cursor-pointer"
                            >
                              Manage role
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
                              className="rounded-xl border border-[#F4A6BE] bg-[#FFD0DF]/60 px-3.5 py-2 text-[13px] font-bold text-[#7D1D34] hover:bg-[#FFD0DF] transition cursor-pointer"
                            >
                              {st.isSuspended ? 'Restore' : 'Suspend'}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </GovernancePanel>

              <GovernancePanel title="User directory">
                <div className="mb-3">
                  <LabelInput
                    size="sm"
                    label="Search users"
                    value={studentSearch}
                    onChange={(val) => {
                      setStudentSearch(val);
                      setDirectoryPage(1);
                    }}
                  />
                </div>
                {directoryLoading && (
                  <p className="mb-2 text-[12px] text-[#5B726E]">Searching directory...</p>
                )}
                {filteredStudents.length === 0 ? (
                  <EmptyState icon={Users} title="No matching users" description="Try another name, handle, or registration number." />
                ) : (
                  <div className="divide-y divide-[#DDE4DE] max-h-96 overflow-y-auto">
                    {filteredStudents.map((stu) => (
                      <div key={stu.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <p className="text-[14px] font-bold text-[#103E38] truncate">{stu.displayName}</p>
                          <p className="text-[13px] text-[#5B726E] truncate">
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
                            className="rounded-xl border border-[#CFDBD6] bg-white px-3.5 py-2 text-[13px] font-bold text-[#103E38] hover:bg-[#E1FAEC] transition cursor-pointer"
                          >
                            Manage role
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {(directoryPage > 1 || directoryHasMore || (directoryTotal !== null && directoryTotal > 50)) && (
                  <div className="mt-3 flex items-center justify-between gap-2 text-[12px] text-[#5B726E]">
                    <span>
                      Page {directoryPage}
                      {directoryTotal !== null ? ` • ${directoryTotal.toLocaleString()} total` : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={directoryPage <= 1 || directoryLoading}
                        onClick={() => setDirectoryPage((p) => Math.max(1, p - 1))}
                        className="rounded-xl border border-[#CFDBD6] bg-white px-3 py-1.5 text-[12px] font-bold text-[#103E38] hover:bg-[#E1FAEC] disabled:opacity-50 cursor-pointer"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={!directoryHasMore || directoryLoading}
                        onClick={() => setDirectoryPage((p) => p + 1)}
                        className="rounded-xl border border-[#CFDBD6] bg-white px-3 py-1.5 text-[12px] font-bold text-[#103E38] hover:bg-[#E1FAEC] disabled:opacity-50 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </GovernancePanel>
            </div>
          )}

          {/* 6. RESTRICTED DICTIONARY */}
          {activeModule === 'dictionary' && (
            <div className="space-y-5">
              <SectionHeader
                title="Restricted dictionary"
                subtitle="Optional keyword signals that hold content for human review. Never auto-suspends."
                action={
                  <label className="inline-flex items-center gap-2 rounded-xl border border-[#CFDBD6] bg-white px-4 py-2 text-[13px] font-bold text-[#103E38] hover:bg-[#E1FAEC] transition cursor-pointer">
                    <Upload className="h-4 w-4 text-[#00564C]" />
                    <span>Import CSV</span>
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
                }
              />

              <GovernancePanel
                title={`Add keyword (${keywords.length} total)`}
                subtitle="Configure language, classification, and moderation category."
              >
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newWord.trim()) return;
                    onAddKeyword(newWord.trim(), newSeverity, newCategory, newLanguage, newClassification);
                    setNewWord('');
                  }}
                  className="grid grid-cols-1 sm:grid-cols-6 gap-2.5"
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
                    className="sa-primary-btn px-4 py-2 text-[13px] font-bold cursor-pointer"
                  >
                    Add rule
                  </button>
                </form>

                <div className="mt-4 rounded-xl border border-[#D3DED8] bg-[#F8F8F2] p-3.5 space-y-2">
                  <p className="text-[12px] font-bold uppercase tracking-wider text-[#5B726E]">Test Aho-Corasick signal</p>
                  <LabelInput
                    size="sm"
                    label="Test Sample"
                    value={testInput}
                    onChange={setTestInput}
                    background="#FFFFFF"
                  />
                  {testResult && (
                    <div className="pt-1">
                      <StatusBadge
                        label={
                          testResult.flagged
                            ? `Held for human review — matched: ${testResult.matchedWords.join(', ')}`
                            : 'Clean — no dictionary match'
                        }
                        tone={testResult.flagged ? 'sun' : 'mint'}
                      />
                    </div>
                  )}
                </div>
              </GovernancePanel>

              <GovernancePanel
                title={`Configured rules (${filteredKeywords.length})`}
                headerAction={
                  <div className="w-full sm:w-64">
                    <LabelInput
                      size="sm"
                      label="Search Custom Rules"
                      value={kwSearch}
                      onChange={setKwSearch}
                      background="#FFFFFF"
                    />
                  </div>
                }
              >
                {filteredKeywords.length === 0 ? (
                  <EmptyState
                    icon={Shield}
                    title="No custom moderation rules"
                    description="Add a keyword above or import a CSV file to hold matching content for human review."
                  />
                ) : (
                  <div className="divide-y divide-[#DDE4DE]">
                    {filteredKeywords.slice(0, 120).map((kw) => (
                      <div key={kw.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="font-mono text-[13px] font-bold text-[#103E38]">{kw.word}</span>
                          <StatusBadge label={kw.category} tone="neutral" />
                          <StatusBadge
                            label={kw.severity}
                            tone={kw.severity === 'high' ? 'rose' : kw.severity === 'low' ? 'sky' : 'sun'}
                          />
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => onToggleKeyword(kw.id)}
                            className={cn(
                              'rounded-lg border px-3 py-1 text-[12px] font-bold transition cursor-pointer',
                              kw.isEnabled
                                ? 'border-[#54BC7F] bg-[#83EBAA]/60 text-[#00564C]'
                                : 'border-[#CFDBD6] bg-[#F4F7F5] text-[#5B726E]'
                            )}
                          >
                            {kw.isEnabled ? 'Active' : 'Disabled'}
                          </button>
                          <button
                            type="button"
                            onClick={() => onRemoveKeyword(kw.id)}
                            className="rounded-lg border border-transparent p-1.5 text-[#5B726E] hover:border-[#F4A6BE] hover:bg-[#FFD0DF]/50 hover:text-[#7D1D34] transition cursor-pointer"
                            aria-label="Delete keyword"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {(directoryPage > 1 || directoryHasMore || (directoryTotal !== null && directoryTotal > 50)) && (
                  <div className="mt-3 flex items-center justify-between gap-2 text-[12px] text-[#5B726E]">
                    <span>
                      Page {directoryPage}
                      {directoryTotal !== null ? ` • ${directoryTotal.toLocaleString()} total` : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={directoryPage <= 1 || directoryLoading}
                        onClick={() => setDirectoryPage((p) => Math.max(1, p - 1))}
                        className="rounded-xl border border-[#CFDBD6] bg-white px-3 py-1.5 text-[12px] font-bold text-[#103E38] hover:bg-[#E1FAEC] disabled:opacity-50 cursor-pointer"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={!directoryHasMore || directoryLoading}
                        onClick={() => setDirectoryPage((p) => p + 1)}
                        className="rounded-xl border border-[#CFDBD6] bg-white px-3 py-1.5 text-[12px] font-bold text-[#103E38] hover:bg-[#E1FAEC] disabled:opacity-50 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </GovernancePanel>

              {dictionaryLogs.length > 0 && (
                <GovernancePanel title="Dictionary change history">
                  <div className="divide-y divide-[#DDE4DE]">
                    {dictionaryLogs.slice(0, 10).map((log) => (
                      <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]">
                        <span className="text-[#103E38]">
                          {log.details} <span className="text-[#5B726E]">({log.adminName || 'Super Admin'})</span>
                        </span>
                        <span className="text-[12px] font-medium text-[#5B726E] shrink-0">
                          {formatLocalDateTime(log.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                </GovernancePanel>
              )}
            </div>
          )}

          {/* 7. OFFICIAL HASHTAGS MANAGEMENT */}
          {activeModule === 'hashtags' && (
            <div className="space-y-5">
              <SectionHeader
                title="Official hashtags"
                subtitle="Create, rename, activate, or archive official campus hashtags shown in post suggestions."
              />

              <GovernancePanel title="Create official hashtag">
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
                  className="flex flex-wrap items-center gap-2.5"
                >
                  <input
                    type="text"
                    maxLength={60}
                    value={newHashtagName}
                    onChange={(e) => setNewHashtagName(e.target.value)}
                    placeholder="e.g. Placements or CampusLife"
                    className="flex-1 min-w-[220px] rounded-xl border border-[#CFDBD6] bg-[#F8F8F2] px-3.5 py-2.5 text-[14px] text-[#103E38] focus:border-[#00564C] focus:bg-white focus:outline-none"
                    required
                  />
                  <button
                    type="submit"
                    disabled={creatingHashtag}
                    className="sa-primary-btn px-4 py-2.5 text-[14px] font-bold disabled:opacity-50 cursor-pointer"
                  >
                    {creatingHashtag ? 'Creating...' : 'Create hashtag'}
                  </button>
                </form>
              </GovernancePanel>

              <GovernancePanel title={`Registered hashtags (${hashtagsList.length})`}>
                {hashtagsList.length === 0 ? (
                  <EmptyState
                    icon={Shield}
                    title="No hashtags recorded yet"
                    description="Create an official hashtag above to feature it in the post composer."
                  />
                ) : (
                  <div className="divide-y divide-[#DDE4DE]">
                    {hashtagsList.map((tag) => {
                      const isEditing = editingHashtagId === tag.id;
                      return (
                        <div key={tag.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1">
                          <div className="min-w-0 flex-1">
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
                                className="flex flex-wrap items-center gap-2"
                              >
                                <input
                                  type="text"
                                  maxLength={60}
                                  value={editingHashtagName}
                                  onChange={(e) => setEditingHashtagName(e.target.value)}
                                  className="rounded-xl border border-[#CFDBD6] bg-white px-3 py-1.5 text-[14px] text-[#103E38] focus:border-[#00564C] focus:outline-none"
                                  required
                                />
                                <button
                                  type="submit"
                                  className="sa-primary-btn px-3 py-1.5 text-[12px] font-bold cursor-pointer"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingHashtagId(null)}
                                  className="rounded-xl border border-[#CFDBD6] bg-white px-3 py-1.5 text-[12px] font-bold text-[#103E38] cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </form>
                            ) : (
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[14px] font-bold text-[#103E38]">#{tag.displayName}</span>
                                <span className="text-[12px] text-[#5B726E]">slug: {tag.slug}</span>
                                <StatusBadge label={tag.isOfficial ? 'Official' : 'Custom'} tone={tag.isOfficial ? 'lilac' : 'neutral'} />
                                <StatusBadge
                                  label={tag.status}
                                  tone={tag.status === 'ACTIVE' ? 'mint' : tag.status === 'INACTIVE' ? 'sun' : 'neutral'}
                                />
                                <span className="text-[12px] font-semibold text-[#5B726E]">{tag.usageCount ?? 0} posts</span>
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
                                className="rounded-xl border border-[#CFDBD6] bg-white px-3 py-1.5 text-[12px] font-bold text-[#103E38] hover:bg-[#E1FAEC] transition cursor-pointer"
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
                                  className="rounded-xl border border-[#54BC7F] bg-[#83EBAA] px-3 py-1.5 text-[12px] font-bold text-[#00564C] hover:brightness-95 transition cursor-pointer"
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
                                  className="rounded-xl border border-[#E5D352] bg-[#FFFF9C] px-3 py-1.5 text-[12px] font-bold text-[#5C4900] hover:brightness-95 transition cursor-pointer"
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
                                  className="rounded-xl border border-[#CFDBD6] bg-[#F4F7F5] px-3 py-1.5 text-[12px] font-bold text-[#5B726E] hover:bg-white transition cursor-pointer"
                                >
                                  Archive
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </GovernancePanel>
            </div>
          )}

          {/* 8. STUDENT ENFORCEMENT RECORDS */}
          {activeModule === 'pink-slips' && (
            <div className="space-y-5">
              <SectionHeader
                title="Enforcement records"
                subtitle="Warnings, pink slips, restrictions, and account suspensions."
              />
              <StudentEnforcementSection
                onSuspendTarget={setSuspendTarget}
                onReverseSlip={setReverseSlipTarget}
              />
            </div>
          )}

          {/* 9. APPEALS */}
          {activeModule === 'appeals' && (
            <div className="space-y-5">
              <SectionHeader
                title="Appeals"
                subtitle="Review student suspension appeals and restore eligible accounts."
              />
              <GovernancePanel title={`Submitted appeals (${appeals.length})`}>
                {appeals.length === 0 ? (
                  <EmptyState
                    icon={ShieldAlert}
                    title="No appeals submitted"
                    description="Student suspension appeals will appear here for Super Admin review."
                  />
                ) : (
                  <div className="divide-y divide-[#DDE4DE]">
                    {appeals.map((ap) => (
                      <div key={ap.id} className="py-3.5 first:pt-1 last:pb-1 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[14px] font-bold text-[#103E38]">{ap.userName}</span>
                          <div className="flex items-center gap-2">
                            <span className="text-[12px] text-[#5B726E]">{formatLocalDateTime(ap.createdAt)}</span>
                            <StatusBadge
                              label={ap.status}
                              tone={ap.status === 'Pending' ? 'sun' : ap.status === 'Approved' ? 'mint' : 'rose'}
                            />
                          </div>
                        </div>
                        <p className="text-[13px] text-[#5B726E] leading-relaxed">{ap.reason}</p>
                        {ap.status === 'Pending' && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => onResolveAppeal(ap.id, 'Approved')}
                              className="sa-primary-btn px-3.5 py-2 text-[13px] font-bold cursor-pointer"
                            >
                              Approve & Restore
                            </button>
                            <button
                              type="button"
                              onClick={() => onResolveAppeal(ap.id, 'Rejected')}
                              className="rounded-xl border border-[#F4A6BE] bg-[#FFD0DF]/60 px-3.5 py-2 text-[13px] font-bold text-[#7D1D34] hover:bg-[#FFD0DF] transition cursor-pointer"
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {(directoryPage > 1 || directoryHasMore || (directoryTotal !== null && directoryTotal > 50)) && (
                  <div className="mt-3 flex items-center justify-between gap-2 text-[12px] text-[#5B726E]">
                    <span>
                      Page {directoryPage}
                      {directoryTotal !== null ? ` • ${directoryTotal.toLocaleString()} total` : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={directoryPage <= 1 || directoryLoading}
                        onClick={() => setDirectoryPage((p) => Math.max(1, p - 1))}
                        className="rounded-xl border border-[#CFDBD6] bg-white px-3 py-1.5 text-[12px] font-bold text-[#103E38] hover:bg-[#E1FAEC] disabled:opacity-50 cursor-pointer"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={!directoryHasMore || directoryLoading}
                        onClick={() => setDirectoryPage((p) => p + 1)}
                        className="rounded-xl border border-[#CFDBD6] bg-white px-3 py-1.5 text-[12px] font-bold text-[#103E38] hover:bg-[#E1FAEC] disabled:opacity-50 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </GovernancePanel>
            </div>
          )}

          {/* 10. DISPLAY NAME REQUESTS */}
          {activeModule === 'name-requests' && (
            <div className="space-y-5">
              <SectionHeader
                title="Display name requests"
                subtitle="Requests submitted by students after using their free display-name changes."
              />
              <GovernancePanel title={`Requests (${nameRequests.length})`}>
                {nameRequests.length === 0 ? (
                  <EmptyState
                    icon={Users}
                    title="No display name requests"
                    description="Students who exceed their free name changes will submit requests here."
                  />
                ) : (
                  <div className="divide-y divide-[#DDE4DE]">
                    {nameRequests.map((req) => (
                      <div key={req.id} className="py-3.5 first:pt-1 last:pb-1 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[14px] font-bold text-[#103E38]">
                            {req.previousName} → {req.requestedName}
                          </span>
                          <StatusBadge
                            label={req.status}
                            tone={req.status === 'PENDING' ? 'sun' : req.status === 'APPROVED' ? 'mint' : 'rose'}
                          />
                        </div>
                        <p className="text-[13px] text-[#5B726E]">Reason: {req.reason}</p>
                        <p className="text-[12px] text-[#5B726E]">
                          {req.userHandle || req.userId} • {req.registrationNumber || 'Student'}
                        </p>
                        {req.status === 'PENDING' && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setNameReviewTarget({ req, decision: 'APPROVED' })}
                              className="sa-primary-btn px-3.5 py-2 text-[13px] font-bold cursor-pointer"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => setNameReviewTarget({ req, decision: 'REJECTED' })}
                              className="rounded-xl border border-[#F4A6BE] bg-[#FFD0DF]/60 px-3.5 py-2 text-[13px] font-bold text-[#7D1D34] hover:bg-[#FFD0DF] transition cursor-pointer"
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {(directoryPage > 1 || directoryHasMore || (directoryTotal !== null && directoryTotal > 50)) && (
                  <div className="mt-3 flex items-center justify-between gap-2 text-[12px] text-[#5B726E]">
                    <span>
                      Page {directoryPage}
                      {directoryTotal !== null ? ` • ${directoryTotal.toLocaleString()} total` : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={directoryPage <= 1 || directoryLoading}
                        onClick={() => setDirectoryPage((p) => Math.max(1, p - 1))}
                        className="rounded-xl border border-[#CFDBD6] bg-white px-3 py-1.5 text-[12px] font-bold text-[#103E38] hover:bg-[#E1FAEC] disabled:opacity-50 cursor-pointer"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={!directoryHasMore || directoryLoading}
                        onClick={() => setDirectoryPage((p) => p + 1)}
                        className="rounded-xl border border-[#CFDBD6] bg-white px-3 py-1.5 text-[12px] font-bold text-[#103E38] hover:bg-[#E1FAEC] disabled:opacity-50 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </GovernancePanel>
            </div>
          )}

          {/* 11. AUDIT LOGS */}
          {activeModule === 'audit' && (
            <div className="space-y-5">
              <SectionHeader
                title="Audit logs"
                subtitle="Human-readable governance history. Select any event to inspect its raw action details."
                action={
                  <div className="w-full sm:w-64">
                    <LabelInput
                      size="sm"
                      label="Filter Logs"
                      value={auditFilter}
                      onChange={setAuditFilter}
                      background="#FFFFFF"
                    />
                  </div>
                }
              />
              <GovernancePanel title={`Recorded events (${filteredLogs.length})`}>
                <ActivityTimeline
                  items={filteredLogs.map(mapAuditLogToActivity)}
                  onInspect={(entry) => {
                    const found = filteredLogs.find((l) => l.id === entry.id);
                    if (found) setSelectedActivity(found);
                  }}
                />
              </GovernancePanel>
            </div>
          )}

          {/* 12. GOVERNANCE SETTINGS */}
          {activeModule === 'settings' && (
            <form onSubmit={handleSaveSettings} className="space-y-5">
              <SectionHeader
                title="Governance settings"
                subtitle="Platform-wide security and moderation policy controls."
                action={
                  <div className="flex items-center gap-3">
                    {settingsDirty && <StatusBadge label="Unsaved changes" tone="sun" />}
                    <button
                      type="submit"
                      className="sa-primary-btn px-4 py-2.5 text-[14px] font-bold cursor-pointer"
                    >
                      Save settings
                    </button>
                  </div>
                }
              />

              <GovernancePanel title="Policy rules">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#D3DED8] bg-[#F8F8F2] p-4">
                    <div>
                      <p className="text-[14px] font-bold text-[#103E38]">Free display name changes before Admin review</p>
                      <p className="text-[13px] text-[#5B726E]">Students can update their display name up to this limit without approval.</p>
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={Number(govSettings.freeDisplayNameChanges ?? 3)}
                      onChange={(e) => {
                        setSettingsDirty(true);
                        setGovSettings((s) => ({ ...s, freeDisplayNameChanges: Number(e.target.value) }));
                      }}
                      className="w-20 rounded-xl border border-[#CFDBD6] bg-white px-3 py-2 text-[14px] font-bold text-[#103E38] focus:border-[#00564C] focus:outline-none"
                    />
                  </div>
                  {[
                    {
                      key: 'requireReasonForModeration',
                      label: 'Require reason for moderation and suspension actions',
                      description: 'Enforces a written audit reason before submitting suspensions, overrides, or role changes.',
                    },
                    {
                      key: 'notifyAdminsOnNewReport',
                      label: 'Notify Admins on new reports',
                      description: 'Sends real-time alerts to Admin operators when new reports arrive.',
                    },
                    {
                      key: 'notifySuperAdminsOnNewReport',
                      label: 'Notify Super Admins on new reports',
                      description: 'Sends real-time alerts to Super Admins for incoming reports.',
                    },
                    {
                      key: 'dictionaryAutoHoldOnly',
                      label: 'Dictionary matches hold for human review only (never auto-suspend)',
                      description: 'Keeps keyword matches strictly human-reviewed without automated penalties.',
                    },
                  ].map((item) => (
                    <SettingsToggle
                      key={item.key}
                      checked={Boolean(govSettings[item.key])}
                      label={item.label}
                      description={item.description}
                      onChange={(next) => {
                        setSettingsDirty(true);
                        setGovSettings((s) => ({ ...s, [item.key]: next }));
                      }}
                    />
                  ))}
                </div>
              </GovernancePanel>
            </form>
          )}
        </main>
      </div>

      {/* Assign Community Moderator Modal */}
      <Modal
        open={assignModModalOpen}
        onClose={() => setAssignModModalOpen(false)}
        title="Assign community moderator"
        subtitle="Scope a student or moderator to manage chat in one official community."
      >
        <form onSubmit={handleAssignCommunityMod} className="space-y-4 text-[13px]">
          <div>
            <label className="block font-bold text-[#103E38] mb-1.5">Student / Moderator</label>
            <GlassSelect
              size="md"
              className="w-full"
              value={modAssignUserId}
              onValueChange={setModAssignUserId}
              options={[
                { value: '', label: 'Select user...' },
                ...students
                  .filter((s) => s.role !== 'super_admin')
                  .map((s) => ({
                    value: s.id,
                    label: `${s.displayName} (${s.registrationNumber || s.handle})`,
                  })),
              ]}
            />
          </div>
          <div>
            <label className="block font-bold text-[#103E38] mb-1.5">Official Community</label>
            <GlassSelect
              size="md"
              className="w-full"
              value={modAssignCommunityId}
              onValueChange={setModAssignCommunityId}
              options={[
                { value: '', label: 'Select community...' },
                ...communities.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAssignModModalOpen(false)}
              className="rounded-xl border border-[#CFDBD6] bg-white px-4 py-2 font-bold text-[#103E38] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="sa-primary-btn px-4 py-2 font-bold cursor-pointer"
            >
              Assign moderator
            </button>
          </div>
        </form>
      </Modal>

      {/* Activity Details Modal */}
      <Modal
        open={Boolean(selectedActivity)}
        onClose={() => setSelectedActivity(null)}
        title={selectedActivity ? humanizeActionLabel(selectedActivity.action) : 'Audit event'}
        subtitle="Verified governance audit record."
      >
        {selectedActivity && (
          <div className="space-y-3 text-[13px]">
            <div className="rounded-xl border border-[#D3DED8] bg-[#F8F8F2] p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#5B726E]">Event type</span>
                <code className="rounded-md border border-[#D3DED8] bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-[#00564C]">
                  {selectedActivity.action}
                </code>
              </div>
              <p className="text-[#103E38] font-medium leading-relaxed">{selectedActivity.details}</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[12px]">
              <div className="rounded-xl border border-[#E6ECE9] bg-white p-3">
                <p className="font-bold uppercase tracking-wider text-[#5B726E] text-[10px]">Actor</p>
                <p className="mt-0.5 font-bold text-[#103E38]">{selectedActivity.adminName || 'Deleted User'}</p>
              </div>
              <div className="rounded-xl border border-[#E6ECE9] bg-white p-3">
                <p className="font-bold uppercase tracking-wider text-[#5B726E] text-[10px]">Target</p>
                <p className="mt-0.5 font-bold text-[#103E38] break-all">
                  {selectedActivity.targetOwnerName || selectedActivity.targetId}
                </p>
              </div>
              <div className="rounded-xl border border-[#E6ECE9] bg-white p-3 sm:col-span-2">
                <p className="font-bold uppercase tracking-wider text-[#5B726E] text-[10px]">Timestamp</p>
                <p className="mt-0.5 font-semibold text-[#103E38]">{formatLocalDateTime(selectedActivity.timestamp)}</p>
              </div>
            </div>
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setSelectedActivity(null)}
                className="sa-primary-btn px-4 py-2 text-[13px] font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Role Change Modal */}
      <Modal
        open={Boolean(roleModalUser)}
        onClose={() => setRoleModalUser(null)}
        title={`Manage Role: ${roleModalUser?.displayName ?? ''}`}
        subtitle="Super Admin authorization required. All role grants are logged."
      >
        {roleModalUser && (
          <form onSubmit={handleConfirmRoleChange} className="space-y-3 text-[13px]">
            <div>
              <label className="block font-bold text-[#103E38] mb-1">Target Role</label>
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
                className="rounded-xl border border-[#CFDBD6] bg-white px-4 py-2 font-bold text-[#103E38] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="sa-primary-btn px-4 py-2 font-bold cursor-pointer"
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
          <form onSubmit={handleConfirmSuspend} className="space-y-3 text-[13px]">
            <div className="rounded-xl border border-[#F4A6BE] bg-[#FFD0DF]/45 p-3 flex gap-2 text-[#7D1D34]">
              <ShieldAlert className="h-4 w-4 shrink-0 text-[#9B2240]" />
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
              className="w-full rounded-xl border border-[#CFDBD6] bg-[#F8F8F2] p-3 text-[#103E38] focus:border-[#00564C] focus:bg-white focus:outline-none"
              required
              minLength={3}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                className="rounded-xl border border-[#CFDBD6] bg-white px-4 py-2 font-bold text-[#103E38] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl border border-[#7D1D34] bg-[#9B2240] px-4 py-2 font-bold text-white hover:brightness-110 cursor-pointer"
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
            className="space-y-3 text-[13px]"
          >
            <textarea
              rows={3}
              value={overrideReason}
              onChange={(e) => setOverrideReason(e.target.value)}
              placeholder="Reason for overriding Admin decision..."
              className="w-full rounded-xl border border-[#CFDBD6] bg-[#F8F8F2] p-3 text-[#103E38] focus:border-[#00564C] focus:bg-white focus:outline-none"
              required
              minLength={3}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSelectedReport(null)}
                className="rounded-xl border border-[#CFDBD6] bg-white px-4 py-2 font-bold text-[#103E38] cursor-pointer"
              >
                Cancel
              </button>
              <button type="submit" className="sa-primary-btn px-4 py-2 font-bold cursor-pointer">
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
          <form onSubmit={handleConfirmReverseSlip} className="space-y-3 text-[13px]">
            <textarea
              rows={3}
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
              placeholder="Reason for reversing this Pink Slip..."
              className="w-full rounded-xl border border-[#CFDBD6] bg-[#F8F8F2] p-3 text-[#103E38] focus:border-[#00564C] focus:bg-white focus:outline-none"
              required
              minLength={5}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReverseSlipTarget(null)}
                className="rounded-xl border border-[#CFDBD6] bg-white px-4 py-2 font-bold text-[#103E38] cursor-pointer"
              >
                Cancel
              </button>
              <button type="submit" className="sa-primary-btn px-4 py-2 font-bold cursor-pointer">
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
          <form onSubmit={handleConfirmNameDecision} className="space-y-3 text-[13px]">
            <p className="text-[#103E38]">
              Change <strong>{nameReviewTarget.req.previousName}</strong> →{' '}
              <strong>{nameReviewTarget.req.requestedName}</strong>
            </p>
            <textarea
              rows={3}
              value={nameDecisionReason}
              onChange={(e) => setNameDecisionReason(e.target.value)}
              placeholder="Decision reason..."
              className="w-full rounded-xl border border-[#CFDBD6] bg-[#F8F8F2] p-3 text-[#103E38] focus:border-[#00564C] focus:bg-white focus:outline-none"
              required
              minLength={3}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setNameReviewTarget(null)}
                className="rounded-xl border border-[#CFDBD6] bg-white px-4 py-2 font-bold text-[#103E38] cursor-pointer"
              >
                Cancel
              </button>
              <button type="submit" className="sa-primary-btn px-4 py-2 font-bold cursor-pointer">
                Confirm
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
