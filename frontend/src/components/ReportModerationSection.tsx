import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Search, ShieldAlert, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { Community, ModerationReport } from '../types';
import { apiClient, isBackendConfigured } from '../services/api';
import { mapBackendReport } from '../services/mappers';
import { realtimeClient } from '../services/realtime';
import { applyReportQueueTransition, isActiveReportFilter } from '../services/reportQueue';
import { reconcileAdminReportsList } from '../services/recoveryReconciliation';
import { Modal } from './Modal';
import GlassSelect from './ui/GlassSelect';
import LabelInput from './ui/LabelInput';
import { cn } from '../utils/cn';

type ModerationActionType = 'DISMISS' | 'DELETE_CONTENT' | 'DELETE_AND_PINK_SLIP' | 'ISSUE_PINK_SLIP';

interface ReportModerationSectionProps {
  communities: Community[];
  fallbackReports: ModerationReport[];
  isSuperAdmin: boolean;
  variant?: 'default' | 'governance';
  onReportUpdated?: () => void;
  onOverrideReport?: (reportId: string, status: 'REVIEWED' | 'RESOLVED' | 'DISMISSED', reason: string) => void;
}

const ORDINALS = ['1st', '2nd', '3rd'] as const;

export const ReportModerationSection: React.FC<ReportModerationSectionProps> = ({
  communities,
  fallbackReports,
  isSuperAdmin,
  variant = 'default',
  onReportUpdated,
  onOverrideReport,
}) => {
  const [reports, setReports] = useState<ModerationReport[]>(fallbackReports);
  const [total, setTotal] = useState<number>(fallbackReports.length);
  const reportsRef = useRef<ModerationReport[]>(fallbackReports);
  const totalRef = useRef<number>(fallbackReports.length);
  const resolvedReportsRef = useRef<Map<string, ModerationReport['status']>>(new Map());
  const fallbackReportsRef = useRef<ModerationReport[]>(fallbackReports);
  const loadSeqRef = useRef<number>(0);
  const seenReportVersionsRef = useRef<Set<string>>(new Set());
  reportsRef.current = reports;
  totalRef.current = total;
  fallbackReportsRef.current = fallbackReports;
  const [page, setPage] = useState<number>(1);
  const pageSize = 15;

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ACTIVE');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [communityFilter, setCommunityFilter] = useState('ALL');
  const [pinkSlipFilter, setPinkSlipFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(variant !== 'governance');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [actionModal, setActionModal] = useState<{
    report: ModerationReport;
    action: ModerationActionType;
    title: string;
    requiresReason: boolean;
  } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [overrideTarget, setOverrideTarget] = useState<ModerationReport | null>(null);
  const [overrideStatus, setOverrideStatus] = useState<'REVIEWED' | 'RESOLVED' | 'DISMISSED'>('RESOLVED');
  const [overrideReason, setOverrideReason] = useState('');

  type MlLogItem = Awaited<ReturnType<typeof apiClient.listMlModerationLogs>>['logs'][number];
  const [mlLogs, setMlLogs] = useState<MlLogItem[]>([]);
  const [mlBusyId, setMlBusyId] = useState<string | null>(null);
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Record<string, boolean>>({});

  const loadMlLogs = useCallback(async () => {
    if (!isBackendConfigured()) {
      setMlLogs([]);
      return;
    }
    try {
      const res = await apiClient.listMlModerationLogs({
        status: 'pending',
        minScore: variant === 'governance' ? 0.8 : 0,
      });
      setMlLogs(res.logs ?? []);
    } catch {
      // Keep reports view usable if ML queue endpoint is unavailable
    }
  }, [variant]);

  useEffect(() => {
    void loadMlLogs();
  }, [loadMlLogs]);

  const handleMlDecision = async (logId: string, decision: 'approved' | 'removed_strike') => {
    setMlBusyId(logId);
    setError(null);
    try {
      await apiClient.decideMlModerationLog(logId, { decision });
      setMlLogs((prev) => prev.filter((item) => item.id !== logId));
      onReportUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to apply moderation decision.');
    } finally {
      setMlBusyId(null);
    }
  };

  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState(searchQuery);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setDebouncedSearchQuery('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedSearchQuery(searchQuery), 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const loadReports = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    if (!isBackendConfigured()) {
      setReports(fallbackReportsRef.current);
      setTotal(fallbackReportsRef.current.length);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.listReports({
        q: debouncedSearchQuery.trim() || undefined,
        status: statusFilter,
        targetType: typeFilter,
        severity: severityFilter,
        communityId: communityFilter,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        hasPinkSlips:
          pinkSlipFilter === 'WITH_SLIPS' ? true : pinkSlipFilter === 'NO_SLIPS' ? false : undefined,
        page,
        pageSize,
      });
      if (seq !== loadSeqRef.current) return;
      const incoming = res.reports.map(mapBackendReport);
      // F06: Never resurrect reports already transitioned to non-Pending via realtime/local action.
      setReports(reconcileAdminReportsList(incoming, resolvedReportsRef.current, statusFilter));
      setTotal(res.total);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load moderation reports.');
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [
    debouncedSearchQuery,
    statusFilter,
    typeFilter,
    severityFilter,
    communityFilter,
    pinkSlipFilter,
    dateFrom,
    dateTo,
    page,
  ]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  useEffect(() => {
    const unsubUpdated = realtimeClient.subscribe<{ report: any }>(
      'moderation:report_updated',
      (ev) => {
        if (!ev?.report?.id) return;
        const mapped = mapBackendReport(ev.report);
        if (mapped.status !== 'Pending') {
          if (resolvedReportsRef.current.size >= 500) {
            const oldest = resolvedReportsRef.current.keys().next().value;
            if (oldest !== undefined) resolvedReportsRef.current.delete(oldest);
          }
          resolvedReportsRef.current.set(mapped.id, mapped.status);
        }
        const result = applyReportQueueTransition(
          reportsRef.current,
          totalRef.current,
          mapped,
          statusFilter,
          seenReportVersionsRef.current
        );
        if (!result.applied) return;
        if (result.reports !== reportsRef.current) {
          reportsRef.current = result.reports;
          setReports(result.reports);
        }
        if (result.total !== totalRef.current) {
          totalRef.current = result.total;
          setTotal(result.total);
        }
        if (result.needsRefresh) {
          void loadReports();
        }
      }
    );
    const unsubCreated = realtimeClient.subscribe('admin:report_created', () => {
      if (page === 1) {
        void loadReports();
      }
    });
    return () => {
      unsubUpdated();
      unsubCreated();
    };
  }, [page, statusFilter, loadReports]);

  const handleExecuteAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal) return;
    const trimmed = actionReason.trim();
    if (actionModal.requiresReason && trimmed.length < 5) {
      setActionError('Please enter a documented reason (at least 5 characters).');
      return;
    }
    setSubmitting(true);
    setActionError(null);
    try {
      const res = await apiClient.moderateReport(
        actionModal.report.id,
        actionModal.action,
        trimmed || undefined
      );
      setActionModal(null);
      setActionReason('');
      if (isActiveReportFilter(statusFilter) && res.report) {
        const mapped = mapBackendReport(res.report);
        const result = applyReportQueueTransition(
          reportsRef.current,
          totalRef.current,
          mapped,
          statusFilter,
          seenReportVersionsRef.current
        );
        if (result.applied) {
          reportsRef.current = result.reports;
          totalRef.current = result.total;
          setReports(result.reports);
          setTotal(result.total);
          if (result.needsRefresh) {
            await loadReports();
          }
        }
      } else {
        await loadReports();
      }
      onReportUpdated?.();
      if (res.escalatedToSuperAdmin) {
        window.alert(
          'Pink Slip #3 issued. This student has been escalated to Super Admin for suspension review (not auto-suspended).'
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Moderation action failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4">
      {isSuperAdmin && (
        <div className="flex flex-wrap items-center gap-2">
          {variant === 'governance' ? (
            <>
              {[
                { key: 'ACTIVE', label: 'Pending', match: statusFilter !== 'ESCALATED' && statusFilter !== 'HISTORY' && statusFilter !== 'RESOLVED' && statusFilter !== 'DISMISSED' && statusFilter !== 'ML_FLAGGED' },
                { key: 'ML_FLAGGED', label: `ML Flagged (${mlLogs.length})`, match: statusFilter === 'ML_FLAGGED' },
                { key: 'ESCALATED', label: 'Escalated', match: statusFilter === 'ESCALATED' },
                { key: 'HISTORY', label: 'Resolved', match: statusFilter === 'HISTORY' || statusFilter === 'RESOLVED' || statusFilter === 'DISMISSED' },
              ].map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => {
                    setStatusFilter(t.key);
                    setPage(1);
                  }}
                  className={cn(
                    'rounded-full px-4 py-2 text-[13px] font-bold transition cursor-pointer',
                    t.match
                      ? 'sa-ink-btn'
                      : 'border border-[#CFDBD6] bg-white text-[#103E38] hover:bg-[#E1FAEC]'
                  )}
                >
                  {t.label}
                </button>
              ))}
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('ACTIVE');
                  setPage(1);
                }}
                className={cn(
                  'rounded-xl px-3.5 py-2 text-xs font-semibold transition cursor-pointer',
                  statusFilter !== 'HISTORY' && statusFilter !== 'RESOLVED' && statusFilter !== 'DISMISSED'
                    ? 'bg-[#3F4E42] text-white'
                    : 'border border-[#E7E3DC] bg-white text-[#55544E] hover:bg-[#FAF9F6]'
                )}
              >
                Pending Reports
              </button>
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('HISTORY');
                  setPage(1);
                }}
                className={cn(
                  'rounded-xl px-3.5 py-2 text-xs font-semibold transition cursor-pointer',
                  statusFilter === 'HISTORY' || statusFilter === 'RESOLVED' || statusFilter === 'DISMISSED'
                    ? 'bg-[#3F4E42] text-white'
                    : 'border border-[#E7E3DC] bg-white text-[#55544E] hover:bg-[#FAF9F6]'
                )}
              >
                Resolved Reports
              </button>
            </>
          )}
        </div>
      )}

      <div className={variant === 'governance' ? 'sa-panel p-5 space-y-3' : 'rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-3'}>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-[#5B726E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search by student, registration number, report ID or keyword"
              className={
                variant === 'governance'
                  ? 'w-full rounded-xl border border-[#CFDBD6] bg-white pl-10 pr-3 py-2.5 text-[14px] text-[#103E38] placeholder:text-[#5B726E] focus:outline-none focus:border-[#00564C]'
                  : 'w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] pl-9 pr-3 py-2 text-xs text-[#20211F] placeholder:text-[#77766F] focus:outline-none focus:border-[#526457]'
              }
            />
          </div>
          {variant === 'governance' && (
            <>
              <button
                type="button"
                onClick={() => setFiltersOpen((v) => !v)}
                aria-expanded={filtersOpen}
                className="inline-flex items-center gap-2 rounded-xl border border-[#CFDBD6] bg-white px-4 py-2.5 text-[14px] font-bold text-[#103E38] hover:bg-[#E1FAEC] transition cursor-pointer"
              >
                <SlidersHorizontal className="h-4 w-4" />
                Filters
              </button>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('ACTIVE');
                  setTypeFilter('ALL');
                  setSeverityFilter('ALL');
                  setCommunityFilter('ALL');
                  setPinkSlipFilter('ALL');
                  setDateFrom('');
                  setDateTo('');
                  setPage(1);
                }}
                className="px-2 py-2 text-[14px] font-bold text-[#00564C] hover:underline cursor-pointer"
              >
                Reset
              </button>
            </>
          )}
          {variant !== 'governance' && (
            <div className="flex gap-2">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
                aria-label="Date from"
                className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-2.5 py-2 text-xs text-[#20211F]"
              />
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
                aria-label="Date to"
                className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-2.5 py-2 text-xs text-[#20211F]"
              />
            </div>
          )}
        </div>

        {(variant !== 'governance' || filtersOpen) && (
          <div className="space-y-2.5 pt-1">
            {variant === 'governance' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => {
                    setDateFrom(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Date from"
                  className="rounded-xl border border-[#CFDBD6] bg-white px-3 py-2 text-[13px] text-[#103E38]"
                />
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => {
                    setDateTo(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Date to"
                  className="rounded-xl border border-[#CFDBD6] bg-white px-3 py-2 text-[13px] text-[#103E38]"
                />
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          <GlassSelect
            size="sm"
            value={statusFilter}
            onValueChange={(v) => {
              setStatusFilter(v);
              setPage(1);
            }}
            options={[
              { value: 'ACTIVE', label: 'Active Queue' },
              { value: 'ML_FLAGGED', label: `ML Flagged (${mlLogs.length})` },
              { value: 'PENDING', label: 'Pending' },
              { value: 'REVIEWED', label: 'In Review' },
              { value: 'ESCALATED', label: 'Escalated' },
              ...(isSuperAdmin
                ? [
                    { value: 'HISTORY', label: 'Resolved Reports (All)' },
                    { value: 'RESOLVED', label: 'Resolved' },
                    { value: 'DISMISSED', label: 'Dismissed' },
                    { value: 'ALL', label: 'All History' },
                  ]
                : []),
            ]}
          />
          <GlassSelect
            size="sm"
            value={typeFilter}
            onValueChange={(v) => {
              setTypeFilter(v);
              setPage(1);
            }}
            options={[
              { value: 'ALL', label: 'All Content Types' },
              { value: 'Post', label: 'Post' },
              { value: 'Comment', label: 'Comment' },
              { value: 'CommunityMessage', label: 'Community Message' },
              { value: 'User', label: 'User' },
            ]}
          />
          <GlassSelect
            size="sm"
            value={severityFilter}
            onValueChange={(v) => {
              setSeverityFilter(v);
              setPage(1);
            }}
            options={[
              { value: 'ALL', label: 'All Severities' },
              { value: 'HIGH', label: 'High Severity' },
              { value: 'MEDIUM', label: 'Medium Severity' },
              { value: 'LOW', label: 'Low Severity' },
            ]}
          />
          <GlassSelect
            size="sm"
            value={communityFilter}
            onValueChange={(v) => {
              setCommunityFilter(v);
              setPage(1);
            }}
            options={[
              { value: 'ALL', label: 'All Communities' },
              ...communities.map((c) => ({ value: c.id, label: c.name })),
            ]}
          />
          <GlassSelect
            size="sm"
            value={pinkSlipFilter}
            onValueChange={(v) => {
              setPinkSlipFilter(v);
              setPage(1);
            }}
            options={[
              { value: 'ALL', label: 'All Violation Histories' },
              { value: 'WITH_SLIPS', label: 'Has Active Pink Slips' },
              { value: 'NO_SLIPS', label: 'No Active Pink Slips' },
            ]}
          />
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* Hybrid ML & Trie Flagged Queue */}
      {mlLogs.length > 0 &&
        (statusFilter === 'ML_FLAGGED' ||
          statusFilter === 'ACTIVE' ||
          statusFilter === 'PENDING' ||
          statusFilter === 'ALL') && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-wider text-rose-700">
                {variant === 'governance'
                  ? `High-Risk ML Flagged (${mlLogs.length})`
                  : `ML Flagged for Review (${mlLogs.length})`}
              </p>
            </div>
            {mlLogs
              .filter((item) => {
                const q = searchQuery.trim().toLowerCase();
                if (!q) return true;
                return (
                  item.rawText.toLowerCase().includes(q) ||
                  item.authorName.toLowerCase().includes(q) ||
                  item.matchedTerms.some((t) => t.toLowerCase().includes(q))
                );
              })
              .map((item) => {
                const pct = Math.round(Math.max(0, Math.min(1, item.mlScore)) * 100);
                const histOpen = Boolean(expandedHistoryIds[item.id]);
                const isBusy = mlBusyId === item.id;
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-rose-200/80 bg-rose-50/40 p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2.5 py-0.5 text-[10px] font-bold text-white">
                          <AlertTriangle className="h-3 w-3" />
                          ML Flagged • ML: {pct}%
                        </span>
                        <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                          {item.source} • {item.contentType}
                        </span>
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-[10px] font-bold',
                            item.authorRejectionCount > 0
                              ? 'bg-amber-100 text-amber-800 border border-amber-300'
                              : 'bg-slate-100 text-slate-600'
                          )}
                        >
                          {item.authorRejectionCount} prior removal
                          {item.authorRejectionCount === 1 ? '' : 's'}
                        </span>
                      </div>
                      <span className="text-[11px] font-medium text-slate-600">
                        Author: <strong className="text-slate-900">{item.authorName}</strong>
                      </span>
                    </div>

                    <p className="rounded-xl border border-rose-100 bg-white px-3 py-2 text-xs text-slate-800 whitespace-pre-wrap break-words">
                      {item.rawText}
                    </p>

                    {item.matchedTerms.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[10px] font-semibold uppercase text-slate-500 mr-1">
                          Matched terms:
                        </span>
                        {item.matchedTerms.map((term) => (
                          <span
                            key={term}
                            className="rounded-md border border-rose-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-rose-700"
                          >
                            {term}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div>
                        {item.authorRejectedHistory.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedHistoryIds((prev) => ({
                                ...prev,
                                [item.id]: !prev[item.id],
                              }))
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            {histOpen ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                            Rejected history ({item.authorRejectedHistory.length})
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleMlDecision(item.id, 'approved')}
                          className="inline-flex items-center gap-1 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Approve / Keep
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleMlDecision(item.id, 'removed_strike')}
                          className="inline-flex items-center gap-1 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remove + Strike
                        </button>
                      </div>
                    </div>

                    {histOpen && item.authorRejectedHistory.length > 0 && (
                      <div className="mt-2 space-y-1.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-amber-900">
                          Previously Rejected Content
                        </p>
                        {item.authorRejectedHistory.map((h) => (
                          <div
                            key={h.id}
                            className="rounded-lg border border-amber-200/80 bg-white px-2.5 py-2 text-[11px] space-y-1"
                          >
                            <p className="text-slate-800 break-words">{h.rawText}</p>
                            <p className="text-[10px] text-slate-500">
                              ML: {Math.round(h.mlScore * 100)}% • Reviewed by{' '}
                              {h.reviewedByName ?? h.reviewedBy ?? 'Admin'}
                              {h.reviewedAt ? ` • ${new Date(h.reviewedAt).toLocaleString()}` : ''}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        )}

      {statusFilter === 'ML_FLAGGED' ? (
        mlLogs.length === 0 ? (
          <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center text-xs text-[#77766F]">
            No pending ML-flagged items.
          </div>
        ) : null
      ) : loading ? (
        <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center text-xs text-[#77766F]">
          Loading moderation reports...
        </div>
      ) : reports.length === 0 ? (
        <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center text-xs text-[#77766F]">
          No reports match your current filters.
        </div>
      ) : (
        <div className="space-y-3">
          {reports.map((rep) => {
            const activeSlips = rep.reportedUser?.activePinkSlipCount ?? 0;
            const nextSlipIndex = Math.min(2, activeSlips);
            const nextOrdinal = ORDINALS[nextSlipIndex];
            const atEscalationLimit = activeSlips >= 3;

            return (
              <div
                key={rep.id}
                className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono text-[11px] text-[#77766F]">#{rep.id.slice(0, 8)}</span>
                    <span className="rounded bg-[#F5F2EC] px-2 py-0.5 font-semibold text-[#20211F]">
                      {rep.targetType}
                    </span>
                    <span
                      className={cn(
                        'rounded px-2 py-0.5 text-[11px] font-semibold',
                        rep.severity === 'HIGH'
                          ? 'bg-rose-50 text-rose-700'
                          : 'bg-amber-50 text-amber-800'
                      )}
                    >
                      {rep.severity || 'MEDIUM'}
                    </span>
                    {rep.communityName && (
                      <span className="rounded bg-[#EDF1EE] px-2 py-0.5 text-[11px] font-medium text-[#526457]">
                        {rep.communityName}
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

                {rep.reportedUser && (
                  <div className="rounded-xl border border-[#E7E3DC] bg-[#FAF9F6] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-bold text-[#20211F]">{rep.reportedUser.displayName}</span>
                      {rep.reportedUser.registrationNumber && (
                        <span className="ml-2 font-mono text-[11px] text-[#77766F]">
                          {rep.reportedUser.registrationNumber}
                        </span>
                      )}
                      {rep.reportedUser.isSuspended && (
                        <span className="ml-2 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                          Suspended
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-[11px] font-bold',
                          atEscalationLimit
                            ? 'bg-rose-100 text-rose-800'
                            : activeSlips > 0
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-100 text-slate-700'
                        )}
                      >
                        Active Pink Slips: {activeSlips}/3
                      </span>
                    </div>
                  </div>
                )}

                {rep.reportedUser && rep.reportedUser.pinkSlips.length > 0 && (
                  <div className="rounded-xl border border-amber-200/70 bg-amber-50/40 px-3 py-2 space-y-1">
                    <p className="text-[11px] font-bold text-amber-900">
                      Previous Violation History ({rep.reportedUser.pinkSlips.length})
                    </p>
                    {rep.reportedUser.pinkSlips.slice(0, 3).map((s) => (
                      <p key={s.id} className="text-[11px] text-[#55544E]">
                        <span className="font-semibold">
                          Slip #{s.slipNumber} ({s.status}):
                        </span>{' '}
                        {s.reason}
                      </p>
                    ))}
                  </div>
                )}

                <p className="text-xs font-semibold text-rose-700">Report Reason: {rep.reason}</p>
                <p className="rounded-xl bg-[#F5F2EC] border border-[#E7E3DC] p-3 text-xs text-[#1E293B]">
                  “{rep.targetSnippet}”
                </p>

                {rep.resolutionReason && (
                  <p className="text-[11px] text-[#55544E]">
                    Resolution ({rep.resolutionAction || rep.status}): {rep.resolutionReason}
                  </p>
                )}

                {rep.reporterName && (
                  <p className="text-[11px] text-[#77766F]">
                    Reported by: <span className="font-semibold text-[#20211F]">{rep.reporterName}</span>
                  </p>
                )}

                {(rep.status === 'Resolved' || rep.status === 'Dismissed') ? (
                  <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/50 px-3 py-2 text-xs text-[#20211F] space-y-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span>
                        Resolution: <span className="font-semibold">{rep.status}</span>
                        {rep.resolutionAction ? ` (${rep.resolutionAction})` : ''}
                      </span>
                      {rep.resolvedByName && (
                        <span>
                          Resolved by: <span className="font-semibold">{rep.resolvedByName}</span>
                        </span>
                      )}
                      {rep.resolvedAt && (
                        <span className="text-[#77766F]">
                          {new Date(rep.resolvedAt).toLocaleString()}
                        </span>
                      )}
                    </div>
                    {rep.resolutionReason && (
                      <p className="text-[11px] text-[#55544E]">Reason: {rep.resolutionReason}</p>
                    )}
                  </div>
                ) : (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setActionReason('');
                      setActionError(null);
                      setActionModal({
                        report: rep,
                        action: 'DISMISS',
                        title: 'Dismiss Report & Keep Content',
                        requiresReason: false,
                      });
                    }}
                    className="rounded-lg border border-[#E7E3DC] px-3 py-1.5 text-xs font-semibold text-[#55544E] hover:bg-slate-50"
                  >
                    Dismiss Report
                  </button>

                  {rep.targetType !== 'User' && (
                    <button
                      type="button"
                      onClick={() => {
                        setActionReason('');
                        setActionError(null);
                        setActionModal({
                          report: rep,
                          action: 'DELETE_CONTENT',
                          title: 'Delete Content Only',
                          requiresReason: false,
                        });
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Content
                    </button>
                  )}

                  {atEscalationLimit ? (
                    <span className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      3 Active Slips — Escalated to Super Admin Review
                    </span>
                  ) : (
                    <>
                      {rep.targetType !== 'User' && (
                        <button
                          type="button"
                          onClick={() => {
                            setActionReason('');
                            setActionError(null);
                            setActionModal({
                              report: rep,
                              action: 'DELETE_AND_PINK_SLIP',
                              title: `Delete Content + Issue ${nextOrdinal} Pink Slip`,
                              requiresReason: true,
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                        >
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Delete Content + Issue {nextOrdinal} Pink Slip
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setActionReason('');
                          setActionError(null);
                          setActionModal({
                            report: rep,
                            action: 'ISSUE_PINK_SLIP',
                            title: `Issue ${nextOrdinal} Pink Slip (Keep Content)`,
                            requiresReason: true,
                          });
                        }}
                        className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                      >
                        Issue {nextOrdinal} Pink Slip
                      </button>
                    </>
                  )}
                </div>
                )}

                {isSuperAdmin && onOverrideReport && (rep.status === 'Resolved' || rep.status === 'Dismissed') && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setOverrideTarget(rep);
                        setOverrideStatus('RESOLVED');
                        setOverrideReason('');
                      }}
                      className="rounded-lg border border-[#3F4E42] px-3 py-1.5 text-xs font-semibold text-[#3F4E42] hover:bg-[#EDF1EE]"
                    >
                      Override Decision
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {total > pageSize && (
        <div className="flex items-center justify-between rounded-2xl border border-[#E7E3DC] bg-white px-4 py-2.5 text-xs">
          <span className="text-[#77766F]">
            Page {page} of {totalPages} ({total} reports)
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E7E3DC] px-2.5 py-1 font-semibold disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E7E3DC] px-2.5 py-1 font-semibold disabled:opacity-40"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {actionModal && (
        <Modal open={true} onClose={() => setActionModal(null)} title={actionModal.title}>
          <form onSubmit={handleExecuteAction} className="p-5 space-y-4">
            <p className="text-xs text-[#55544E]">
              Report #{actionModal.report.id.slice(0, 8)} • {actionModal.report.targetType}
            </p>
            <LabelInput
              label={actionModal.requiresReason ? 'Documented Violation Reason (Required)' : 'Moderator Note (Optional)'}
              value={actionReason}
              onChange={setActionReason}
              background="#F3F1EC"
              required={actionModal.requiresReason}
            />
            {actionError && <p className="text-xs text-rose-600">{actionError}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="rounded-xl border border-[#E7E3DC] px-4 py-2 text-xs font-semibold text-[#55544E]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-[#3F4E42] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {submitting ? 'Saving...' : 'Confirm Decision'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {overrideTarget && onOverrideReport && (
        <Modal open={true} onClose={() => setOverrideTarget(null)} title="Override Moderation Decision">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!overrideReason.trim()) return;
              onOverrideReport(overrideTarget.id, overrideStatus, overrideReason.trim());
              setOverrideTarget(null);
            }}
            className="p-5 space-y-4"
          >
            <GlassSelect
              label="New Report Status"
              value={overrideStatus}
              onValueChange={(v) => setOverrideStatus(v as 'REVIEWED' | 'RESOLVED' | 'DISMISSED')}
              options={[
                { value: 'RESOLVED', label: 'Resolved' },
                { value: 'DISMISSED', label: 'Dismissed' },
                { value: 'REVIEWED', label: 'In Review' },
              ]}
            />
            <LabelInput
              label="Override Reason"
              value={overrideReason}
              onChange={setOverrideReason}
              background="#F3F1EC"
              required
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOverrideTarget(null)}
                className="rounded-xl border border-[#E7E3DC] px-4 py-2 text-xs font-semibold text-[#55544E]"
              >
                Cancel
              </button>
              <button type="submit" className="rounded-xl bg-[#3F4E42] px-4 py-2 text-xs font-semibold text-white">
                Save Override
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};
