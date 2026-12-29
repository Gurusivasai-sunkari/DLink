export interface ReportQueueItem {
  id: string;
  status: string;
  resolutionAction?: string | null;
  resolutionReason?: string | null;
  resolvedAt?: string | null;
}

export interface ReportTransitionResult<T extends ReportQueueItem> {
  reports: T[];
  total: number;
  applied: boolean;
  needsRefresh: boolean;
}

export function isActiveReportFilter(statusFilter: string): boolean {
  return (
    statusFilter === 'ACTIVE' ||
    statusFilter === 'PENDING' ||
    statusFilter === 'ESCALATED' ||
    statusFilter === 'REVIEWED'
  );
}

export function isTerminalReportStatus(status: string): boolean {
  return status === 'Resolved' || status === 'Dismissed';
}

export function reportVersionKey(item: ReportQueueItem): string {
  return `${item.id}:${item.status}:${item.resolvedAt ?? ''}:${item.resolutionAction ?? ''}`;
}

export function applyReportQueueTransition<T extends ReportQueueItem>(
  reports: T[],
  total: number,
  incoming: ReportQueueItem,
  statusFilter: string,
  seenVersions: Set<string>
): ReportTransitionResult<T> {
  const versionKey = reportVersionKey(incoming);
  if (seenVersions.has(versionKey)) {
    return { reports, total, applied: false, needsRefresh: false };
  }
  seenVersions.add(versionKey);
  if (seenVersions.size > 500) {
    seenVersions.delete(seenVersions.values().next().value!);
  }

  const isTerminal = isTerminalReportStatus(incoming.status);
  const isActiveView = isActiveReportFilter(statusFilter);
  const wasPresent = reports.some((r) => r.id === incoming.id);

  if (isTerminal && isActiveView) {
    if (!wasPresent) {
      // Unrelated or off-page report: never guess total - 1.
      return { reports, total, applied: true, needsRefresh: true };
    }
    return {
      reports: reports.filter((r) => r.id !== incoming.id),
      total: Math.max(0, total - 1),
      applied: true,
      needsRefresh: false,
    };
  }

  if (isTerminal && statusFilter === 'HISTORY') {
    return { reports, total, applied: true, needsRefresh: true };
  }

  if (!wasPresent) {
    return { reports, total, applied: true, needsRefresh: false };
  }

  return {
    reports: reports.map((r) =>
      r.id === incoming.id
        ? {
            ...r,
            status: incoming.status,
            resolutionAction: incoming.resolutionAction ?? r.resolutionAction,
            resolutionReason: incoming.resolutionReason ?? r.resolutionReason,
            resolvedAt: incoming.resolvedAt ?? r.resolvedAt,
          }
        : r
    ),
    total,
    applied: true,
    needsRefresh: false,
  };
}
