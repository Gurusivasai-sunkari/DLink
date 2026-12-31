/**
 * Shared production reconciliation helpers for Fun Zone Battles & Admin Report Queue (REVIEW-15.1 V03).
 * Both production components and permanent regression tests import and execute these exact functions.
 */

export interface ReconcilableBattle {
  id: string;
  totalVotes?: number;
  voted?: string;
  left?: { label?: string; votes?: number; percentage?: number };
  right?: { label?: string; votes?: number; percentage?: number };
}

export function reconcileBattlesRecovery<T extends ReconcilableBattle>(
  prev: T[],
  incomingBattles: T[],
  requestedAt: number,
  updatedAtMap: Map<string, number>,
  deletedAtMap: Map<string, number>,
): T[] {
  const battleTotal = (b: ReconcilableBattle) =>
    Number(b?.totalVotes ?? (Number(b?.left?.votes || 0) + Number(b?.right?.votes || 0)));
  const prevById = new Map(prev.map((x) => [x.id, x]));
  const filtered = incomingBattles.filter((b) => {
    const delAt = deletedAtMap.get(b.id);
    return delAt === undefined || requestedAt > delAt;
  });
  const incoming = filtered.map((b) => {
    const cur = prevById.get(b.id);
    if (!cur) return b;
    const localUpdatedAt = updatedAtMap.get(b.id) ?? 0;
    if (requestedAt < localUpdatedAt) return cur;
    if (battleTotal(b) < battleTotal(cur) && requestedAt <= localUpdatedAt) return cur;
    return {
      ...cur,
      ...b,
      voted: b.voted || cur.voted,
    };
  });
  const seen = new Set(incoming.map((x) => x.id));
  for (const cur of prev) {
    if (!seen.has(cur.id)) {
      const localUpdatedAt = updatedAtMap.get(cur.id) ?? 0;
      if (requestedAt <= localUpdatedAt) {
        incoming.unshift(cur);
      }
    }
  }
  return incoming;
}

export interface ReconcilableReport {
  id: string;
  status: string;
}

export function reconcileAdminReportsList<T extends ReconcilableReport>(
  incoming: T[],
  resolvedMap: Map<string, T['status']>,
  statusFilter: string | undefined,
): T[] {
  const filterUpper = String(statusFilter || '').toUpperCase();
  return incoming
    .filter((r) => {
      const known = resolvedMap.get(r.id);
      if (known && known !== 'Pending' && r.status === 'Pending' && filterUpper === 'PENDING') {
        return false;
      }
      return true;
    })
    .map((r) => {
      const known = resolvedMap.get(r.id);
      if (known && known !== 'Pending' && r.status === 'Pending') {
        return { ...r, status: known };
      }
      return r;
    });
}
