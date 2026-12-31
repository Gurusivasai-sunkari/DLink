/**
 * Shared production reconciliation helpers for Fun Zone Battles, QOTD & Admin Report Queue (REVIEW-15.1 / REVIEW-16).
 * Both production components and permanent regression tests import and execute these exact functions.
 */
import { isActiveReportFilter, isTerminalReportStatus } from './reportQueue';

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
  const isActiveView = isActiveReportFilter(filterUpper);
  return incoming
    .filter((r) => {
      const known = resolvedMap.get(r.id);
      if (known && isTerminalReportStatus(known) && !isTerminalReportStatus(r.status) && isActiveView) {
        return false;
      }
      return true;
    })
    .map((r) => {
      const known = resolvedMap.get(r.id);
      if (known && isTerminalReportStatus(known) && !isTerminalReportStatus(r.status)) {
        return { ...r, status: known };
      }
      return r;
    });
}

export interface ReconcilableQotdAnswer {
  id: string;
  authorLabel: string;
  isAnonymous: boolean;
  isOwn?: boolean;
  text: string;
  timestamp: string;
  reactions: { like: number; fire: number; laugh: number };
  myReaction?: '' | 'like' | 'fire' | 'laugh';
  replyCount?: number;
  repliesHasMore?: boolean;
  replies?: Array<{ id: string; [key: string]: any }>;
}

/**
 * S03: Merge incoming preview replies with previously loaded deep replies on the same question.
 * A limited server preview is NOT proof that previously loaded replies outside the preview
 * were deleted. Confirmed deleted reply IDs are always excluded.
 */
function mergeRecoveredReplies(
  existing: Array<{ id: string; [key: string]: any }> | undefined,
  incoming: Array<{ id: string; [key: string]: any }> | undefined,
  deletedReplyIds?: Set<string>,
): Array<{ id: string; [key: string]: any }> {
  const safeDeleted = deletedReplyIds ?? new Set<string>();
  const out: Array<{ id: string; [key: string]: any }> = [];
  const byId = new Map<string, { id: string; [key: string]: any }>();
  const existingById = new Map((existing ?? []).map((rep) => [rep.id, rep]));

  for (const rep of existing ?? []) {
    if (!rep?.id || safeDeleted.has(rep.id)) continue;
    byId.set(rep.id, rep);
    out.push(rep);
  }
  for (const rep of incoming ?? []) {
    if (!rep?.id || safeDeleted.has(rep.id)) continue;
    const prev = existingById.get(rep.id);
    if (prev) {
      const merged = {
        ...prev,
        ...rep,
        isOwn: Boolean(prev.isOwn || rep.isOwn),
        reactions: rep.reactions ?? prev.reactions,
        myReaction: rep.myReaction ?? prev.myReaction,
      };
      const idx = out.findIndex((x) => x.id === rep.id);
      if (idx >= 0) out[idx] = merged;
      byId.set(rep.id, merged);
    } else if (!byId.has(rep.id)) {
      byId.set(rep.id, rep);
      out.push(rep);
    }
  }
  return out;
}

export function reconcileQotdRecovery<T extends ReconcilableQotdAnswer>(
  prev: T[],
  incomingRaw: any[],
  sameQuestion: boolean,
  requestedAt: number,
  answerUpdatedAtMap: Map<string, number>,
  deletedAnswerAtMap: Map<string, number>,
  deletedReplyIds?: Set<string>,
): T[] {
  const prevById = new Map(prev.map((x) => [x.id, x]));
  const incoming: T[] = [];
  for (const r of incomingRaw) {
    const delAt = deletedAnswerAtMap.get(r.id);
    // C02: Never resurrect an answer deleted after this recovery request started.
    if (delAt !== undefined && requestedAt <= delAt) {
      continue;
    }
    const existing = sameQuestion ? prevById.get(r.id) : undefined;
    const localUpdatedAt = answerUpdatedAtMap.get(r.id) ?? 0;
    if (existing && requestedAt < localUpdatedAt) {
      incoming.push(existing);
      continue;
    }
    const mergedReplies = sameQuestion
      ? mergeRecoveredReplies(existing?.replies, Array.isArray(r.replies) ? r.replies : undefined, deletedReplyIds)
      : (Array.isArray(r.replies) ? r.replies.filter((rep: any) => !deletedReplyIds?.has(rep.id)) : []);
    const incomingCount = typeof r.replyCount === 'number' ? r.replyCount : undefined;
    const resolvedReplyCount = incomingCount !== undefined
      ? Math.max(incomingCount, mergedReplies.length)
      : Math.max(existing?.replyCount ?? 0, mergedReplies.length);
    incoming.push({
      ...(existing ?? {}),
      id: r.id,
      authorLabel: r.authorLabel,
      isAnonymous: Boolean(r.isAnonymous),
      isOwn: Boolean(r.isOwn || existing?.isOwn),
      text: r.text,
      timestamp: existing?.timestamp || 'Today',
      reactions: r.reactions ?? existing?.reactions ?? { like: 0, fire: 0, laugh: 0 },
      myReaction: (r.myReaction ?? existing?.myReaction ?? '') as '' | 'like' | 'fire' | 'laugh',
      replyCount: resolvedReplyCount,
      repliesHasMore: Boolean(r.repliesHasMore) || resolvedReplyCount > mergedReplies.length,
      replies: mergedReplies,
    } as T);
  }
  if (sameQuestion) {
    const seen = new Set(incoming.map((x) => x.id));
    for (const item of prev) {
      if (seen.has(item.id)) continue;
      // C02: Only retain missing local items created/updated AFTER this GET started.
      // Historical items missing from an authoritative response were deleted offline.
      const localUpdatedAt = answerUpdatedAtMap.get(item.id) ?? 0;
      const delAt = deletedAnswerAtMap.get(item.id);
      if (delAt !== undefined && delAt >= localUpdatedAt) continue;
      if (localUpdatedAt > requestedAt) {
        incoming.unshift(item);
      }
    }
  }
  return incoming;
}
