import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Search, ShieldAlert } from 'lucide-react';
import type { EnforcementStudent, PinkSlip } from '../types';
import { apiClient, isBackendConfigured } from '../services/api';
import { Modal } from './Modal';
import GlassSelect from './ui/GlassSelect';
import { cn } from '../utils/cn';

interface StudentEnforcementSectionProps {
  onSuspendTarget: (target: { id: string; displayName: string; isSuspended: boolean }) => void;
  onReverseSlip: (slip: PinkSlip) => void;
  refreshToken?: number;
}

export const StudentEnforcementSection: React.FC<StudentEnforcementSectionProps> = ({
  onSuspendTarget,
  onReverseSlip,
  refreshToken = 0,
}) => {
  const [students, setStudents] = useState<EnforcementStudent[]>([]);
  const [total, setTotal] = useState(0);
  const [highPriorityCount, setHighPriorityCount] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [searchQuery, setSearchQuery] = useState('');
  const [filterBy, setFilterBy] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyStudent, setHistoryStudent] = useState<EnforcementStudent | null>(null);

  const loadEnforcement = useCallback(async () => {
    if (!isBackendConfigured()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.listEnforcementStudents({
        q: searchQuery.trim() || undefined,
        filter: filterBy,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        page,
        pageSize,
      });
      setStudents(res.students);
      setTotal(res.total);
      setHighPriorityCount(res.highPriorityCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load student enforcement records.');
    } finally {
      setLoading(false);
    }
  }, [searchQuery, filterBy, dateFrom, dateTo, page, refreshToken]);

  useEffect(() => {
    void loadEnforcement();
  }, [loadEnforcement]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-lg font-bold text-[#20211F]">Student Enforcement Records</h1>
        <p className="text-xs text-[#77766F]">
          Review Pink Slip violation history, 3-slip escalations, appeals, and exercise exclusive Super Admin suspension/restoration authority.
        </p>
      </div>

      {highPriorityCount > 0 && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <ShieldAlert className="w-5 h-5 text-rose-700 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-bold text-rose-900">
                High-Priority Three-Pink-Slip Review ({highPriorityCount})
              </p>
              <p className="text-[11px] text-rose-800">
                {highPriorityCount} student{highPriorityCount === 1 ? ' has' : 's have'} reached 3 active Pink Slips and await your explicit suspension or restoration decision.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setFilterBy('PENDING_REVIEW');
              setPage(1);
            }}
            className="rounded-xl bg-rose-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-800"
          >
            Review Pending Escalations
          </button>
        </div>
      )}

      <div className="rounded-2xl border border-[#E7E3DC] bg-white p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#77766F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search student name, registration number, or ID..."
              className="w-full rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] pl-9 pr-3 py-2 text-xs text-[#20211F] placeholder:text-[#77766F] focus:outline-none focus:border-[#526457]"
            />
          </div>
          <GlassSelect
            size="sm"
            className="sm:w-56"
            value={filterBy}
            onValueChange={(v) => {
              setFilterBy(v);
              setPage(1);
            }}
            options={[
              { value: 'ALL', label: 'All Students' },
              { value: 'PENDING_REVIEW', label: 'Pending Super Admin Review (3+)' },
              { value: 'ACTIVE', label: 'Active Accounts' },
              { value: 'SUSPENDED', label: 'Suspended Accounts' },
              { value: 'STRIKES_1', label: '1 Active Pink Slip' },
              { value: 'STRIKES_2', label: '2 Active Pink Slips' },
              { value: 'STRIKES_3_PLUS', label: '3+ Active Pink Slips' },
              { value: 'APPEALED', label: 'Appealed Decisions' },
            ]}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[#77766F]">Slip Date Range:</span>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-2.5 py-1.5 text-xs"
          />
          <span className="text-[#77766F]">to</span>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-2.5 py-1.5 text-xs"
          />
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center text-xs text-[#77766F]">
          Loading enforcement records...
        </div>
      ) : students.length === 0 ? (
        <div className="rounded-2xl border border-[#E7E3DC] bg-white p-8 text-center text-xs text-[#77766F]">
          No student enforcement records match your filters.
        </div>
      ) : (
        <div className="space-y-2.5">
          {students.map((stu) => (
            <div
              key={stu.id}
              className={cn(
                'rounded-2xl border bg-white p-4 space-y-2.5',
                stu.requiresSuperAdminReview ? 'border-rose-300 bg-rose-50/20' : 'border-[#E7E3DC]'
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-bold text-[#20211F]">{stu.displayName}</p>
                    {stu.registrationNumber && (
                      <span className="font-mono text-[11px] text-[#77766F]">
                        {stu.registrationNumber}
                      </span>
                    )}
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[10px] font-bold',
                        stu.strikeCount >= 3
                          ? 'bg-rose-100 text-rose-800'
                          : stu.strikeCount > 0
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-600'
                      )}
                    >
                      Active Pink Slips: {stu.strikeCount}/3
                    </span>
                    {stu.requiresSuperAdminReview && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-rose-700 px-2 py-0.5 text-[10px] font-bold text-white">
                        <AlertTriangle className="w-3 h-3" />
                        3-Slip Review Required
                      </span>
                    )}
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-[10px] font-bold',
                        stu.isSuspended
                          ? 'bg-rose-50 text-rose-700 border border-rose-200'
                          : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      )}
                    >
                      {stu.isSuspended ? 'Suspended' : 'Active'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#77766F] mt-0.5">
                    @{stu.handle} • {stu.department} • Total Slips: {stu.pinkSlips.length} • Appeals: {stu.appeals.length}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setHistoryStudent(stu)}
                    className="rounded-lg border border-[#E7E3DC] bg-[#F5F2EC] px-3 py-1.5 text-xs font-semibold text-[#20211F] hover:bg-slate-100"
                  >
                    View Full History
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onSuspendTarget({
                        id: stu.id,
                        displayName: stu.displayName,
                        isSuspended: stu.isSuspended,
                      })
                    }
                    className={cn(
                      'rounded-lg px-3 py-1.5 text-xs font-semibold',
                      stu.isSuspended
                        ? 'border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        : 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                    )}
                  >
                    {stu.isSuspended ? 'Restore Account' : 'Suspend Account'}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {total > pageSize && (
        <div className="flex items-center justify-between rounded-2xl border border-[#E7E3DC] bg-white px-4 py-2.5 text-xs">
          <span className="text-[#77766F]">
            Page {page} of {totalPages} ({total} students)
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

      {historyStudent && (
        <Modal
          open={true}
          onClose={() => setHistoryStudent(null)}
          title={`Enforcement History — ${historyStudent.displayName}`}
        >
          <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto text-xs">
            <div className="rounded-xl border border-[#E7E3DC] bg-[#FAF9F6] p-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold text-[#20211F]">{historyStudent.displayName}</p>
                <p className="text-[11px] text-[#77766F]">
                  {historyStudent.registrationNumber || historyStudent.handle} • {historyStudent.department}
                </p>
              </div>
              <span className="rounded-full bg-[#EDF1EE] px-2.5 py-1 font-bold text-[#526457]">
                Active Pink Slips: {historyStudent.strikeCount}/3
              </span>
            </div>

            <div className="space-y-2">
              <h3 className="font-bold text-[#20211F]">Pink Slip Records ({historyStudent.pinkSlips.length})</h3>
              {historyStudent.pinkSlips.length === 0 ? (
                <p className="text-[#77766F]">No Pink Slips issued.</p>
              ) : (
                historyStudent.pinkSlips.map((slip) => (
                  <div key={slip.id} className="rounded-xl border border-[#E7E3DC] p-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold">Pink Slip #{slip.slipNumber}</span>
                      <span className="rounded-full bg-[#EDF1EE] px-2 py-0.5 text-[10px] font-bold text-[#526457]">
                        {slip.status}
                      </span>
                    </div>
                    <p className="text-[#55544E]">{slip.reason}</p>
                    <p className="text-[11px] text-[#77766F]">
                      Issued by {slip.issuedByName || 'Admin'} • {slip.createdAt}
                      {slip.reportId ? ` • Report #${slip.reportId.slice(0, 8)}` : ''}
                    </p>
                    {slip.reversedReason && (
                      <p className="text-[11px] text-emerald-700">
                        Overturned: {slip.reversedReason}
                      </p>
                    )}
                    {slip.status === 'ACTIVE' && (
                      <button
                        type="button"
                        onClick={() => {
                          setHistoryStudent(null);
                          onReverseSlip(slip);
                        }}
                        className="mt-1 rounded-lg border border-[#E7E3DC] px-2.5 py-1 text-[11px] font-semibold text-[#20211F]"
                      >
                        Overturn / Reverse Pink Slip
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="space-y-2">
              <h3 className="font-bold text-[#20211F]">Appeals ({historyStudent.appeals.length})</h3>
              {historyStudent.appeals.length === 0 ? (
                <p className="text-[#77766F]">No appeals submitted.</p>
              ) : (
                historyStudent.appeals.map((ap) => (
                  <div key={ap.id} className="rounded-xl border border-[#E7E3DC] p-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold">{ap.targetType || 'ACCOUNT_SUSPENSION'}</span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold">
                        {ap.status}
                      </span>
                    </div>
                    <p className="text-[#55544E]">{ap.reason}</p>
                    {ap.decisionReason && (
                      <p className="text-[11px] text-[#77766F]">Decision: {ap.decisionReason}</p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};
