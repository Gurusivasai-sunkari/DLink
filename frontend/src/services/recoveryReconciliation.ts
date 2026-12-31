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
 * FINAL-HOTFIX-05 R03: Shared monotonic sequence for Daily Pulse reply events so
 * App.tsx (recovery dispatch) and FunZonePage.tsx (realtime, HTTP, visibility, Load More)
 * share a single comparable freshness boundary.
 */
let globalQotdReplyEventSeq = 0;

export function nextQotdReplyEventSeq(): number {
  globalQotdReplyEventSeq += 1;
  return globalQotdReplyEventSeq;
}

export function currentQotdReplyEventSeq(): number {
  return globalQotdReplyEventSeq;
}

export function resetQotdReplyEventSeqForTests(): void {
  globalQotdReplyEventSeq = 0;
}

export interface ReplyCountFreshnessOptions {
  refreshStartEventSeq?: number;
  replyCountRevMap?: Map<string, number>;
  replyCreatedSeqMap?: Map<string, number>;
}

/**
 * S03 / FINAL-HOTFIX-03 P03: Merge incoming preview replies with previously loaded replies.
 * - When `isAuthoritativeComplete` is true (server returned the entire eligible reply list),
 *   drop stale historical replies missing from `incoming` (offline deletions), retaining only
 *   replies created locally/via realtime AFTER `requestedAt` that are not in `deletedReplyIds`.
 * - When `isAuthoritativeComplete` is false (limited preview), preserve previously loaded
 *   deep replies outside the preview that are not in `deletedReplyIds`.
 */
function mergeRecoveredReplies(
  existing: Array<{ id: string; [key: string]: any }> | undefined,
  incoming: Array<{ id: string; [key: string]: any }> | undefined,
  deletedReplyIds: Set<string> | undefined,
  isAuthoritativeComplete: boolean,
  requestedAt: number,
  replyCreatedAtMap?: Map<string, number>,
): { replies: Array<{ id: string; [key: string]: any }>; retainedPostDispatchCount: number } {
  const safeDeleted = deletedReplyIds ?? new Set<string>();
  const existingById = new Map((existing ?? []).map((rep) => [rep.id, rep]));

  if (isAuthoritativeComplete) {
    const out: Array<{ id: string; [key: string]: any }> = [];
    const seen = new Set<string>();
    for (const rep of incoming ?? []) {
      if (!rep?.id || safeDeleted.has(rep.id) || seen.has(rep.id)) continue;
      seen.add(rep.id);
      const prev = existingById.get(rep.id);
      if (prev) {
        out.push({
          ...prev,
          ...rep,
          isOwn: Boolean(prev.isOwn || rep.isOwn),
          reactions: rep.reactions ?? prev.reactions,
          myReaction: rep.myReaction !== undefined ? rep.myReaction : prev.myReaction,
        });
      } else {
        out.push(rep);
      }
    }
    let retainedPostDispatchCount = 0;
    for (const rep of existing ?? []) {
      if (!rep?.id || safeDeleted.has(rep.id) || seen.has(rep.id)) continue;
      const createdAt = replyCreatedAtMap?.get(rep.id);
      if (createdAt !== undefined && createdAt > requestedAt) {
        seen.add(rep.id);
        out.push(rep);
        retainedPostDispatchCount += 1;
      }
    }
    return { replies: out, retainedPostDispatchCount };
  }

  const out: Array<{ id: string; [key: string]: any }> = [];
  const byId = new Map<string, { id: string; [key: string]: any }>();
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
        myReaction: rep.myReaction !== undefined ? rep.myReaction : prev.myReaction,
      };
      const idx = out.findIndex((x) => x.id === rep.id);
      if (idx >= 0) out[idx] = merged;
      byId.set(rep.id, merged);
    } else if (!byId.has(rep.id)) {
      byId.set(rep.id, rep);
      out.push(rep);
    }
  }
  return { replies: out, retainedPostDispatchCount: 0 };
}

export function reconcileQotdRecovery<T extends ReconcilableQotdAnswer>(
  prev: T[],
  incomingRaw: any[],
  sameQuestion: boolean,
  requestedAt: number,
  answerUpdatedAtMap: Map<string, number>,
  deletedAnswerAtMap: Map<string, number>,
  deletedReplyIds?: Set<string>,
  replyCreatedAtMap?: Map<string, number>,
  freshness?: ReplyCountFreshnessOptions,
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
    const incomingReplies = Array.isArray(r.replies) ? r.replies : undefined;
    const incomingCount = typeof r.replyCount === 'number' ? r.replyCount : undefined;
    const isAuthoritativeComplete =
      !Boolean(r.repliesHasMore) &&
      incomingCount !== undefined &&
      incomingReplies !== undefined &&
      incomingCount === incomingReplies.length;
    let mergedReplies: Array<{ id: string; [key: string]: any }>;
    let retainedPostDispatchCount = 0;
    if (sameQuestion) {
      const merged = mergeRecoveredReplies(
        existing?.replies,
        incomingReplies,
        deletedReplyIds,
        isAuthoritativeComplete,
        requestedAt,
        replyCreatedAtMap,
      );
      mergedReplies = merged.replies;
      retainedPostDispatchCount = merged.retainedPostDispatchCount;
    } else {
      mergedReplies = incomingReplies ? incomingReplies.filter((rep: any) => !deletedReplyIds?.has(rep.id)) : [];
    }
    const rev = freshness?.replyCountRevMap?.get(r.id) ?? 0;
    const hasNewerLocalReplyEvent =
      sameQuestion &&
      existing !== undefined &&
      freshness?.refreshStartEventSeq !== undefined &&
      rev > freshness.refreshStartEventSeq;
    const resolvedReplyCount = hasNewerLocalReplyEvent && typeof existing?.replyCount === 'number'
      ? Math.max(existing.replyCount, mergedReplies.length)
      : isAuthoritativeComplete
        ? incomingCount! + retainedPostDispatchCount
        : incomingCount !== undefined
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
      myReaction: (r.myReaction !== undefined ? r.myReaction : (existing?.myReaction ?? '')) as '' | 'like' | 'fire' | 'laugh',
      replyCount: resolvedReplyCount,
      repliesHasMore:
        hasNewerLocalReplyEvent
          ? resolvedReplyCount > mergedReplies.length
          : isAuthoritativeComplete
            ? false
            : Boolean(r.repliesHasMore) || resolvedReplyCount > mergedReplies.length,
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

/**
 * FINAL-HOTFIX-04 F03 / FINAL-HOTFIX-05 R03: Apply batched authoritative deep reply visibility results.
 * - Removes ONLY replies explicitly in `checkedIds` AND `removedIds` (unless recreated after dispatch).
 * - Never removes unchecked replies (e.g. failed middle batch or post-dispatch realtime arrivals).
 * - Protects per-answer `replyCount` freshness: if a realtime/HTTP reply create or delete incremented
 *   the answer's monotonic revision after `freshness.refreshStartEventSeq`, preserves the newer local
 *   count instead of letting a stale visibility response revert it.
 * - Still accepts genuinely lower authoritative server counts when no newer local event exists.
 */
export function applyQotdReplyVisibilityResults<T extends ReconcilableQotdAnswer>(
  answers: T[],
  checkedIds: Set<string>,
  removedIds: Set<string>,
  replyCounts: Record<string, number>,
  requestedAt: number,
  replyCreatedAtMap?: Map<string, number>,
  freshness?: ReplyCountFreshnessOptions,
): T[] {
  if (checkedIds.size === 0 && Object.keys(replyCounts).length === 0) {
    return answers;
  }
  const startSeq = freshness?.refreshStartEventSeq;
  const revMap = freshness?.replyCountRevMap;
  const createdSeqMap = freshness?.replyCreatedSeqMap;
  let changed = false;
  const next = answers.map((ans) => {
    const currentReplies = ans.replies ?? [];
    let removedAny = false;
    const kept = currentReplies.filter((rep) => {
      if (!rep?.id || !checkedIds.has(rep.id) || !removedIds.has(rep.id)) {
        return true;
      }
      const createdSeq = createdSeqMap?.get(rep.id);
      if (startSeq !== undefined && createdSeq !== undefined && createdSeq > startSeq) {
        return true;
      }
      const createdAt = replyCreatedAtMap?.get(rep.id);
      if (createdAt !== undefined && createdAt > requestedAt) {
        return true;
      }
      removedAny = true;
      return false;
    });
    const serverCount =
      typeof replyCounts[ans.id] === 'number' ? Math.max(0, replyCounts[ans.id]) : undefined;
    const answerRev = revMap?.get(ans.id) ?? 0;
    const isStaleServerCount = startSeq !== undefined && answerRev > startSeq;
    const nextCount = isStaleServerCount
      ? ans.replyCount
      : serverCount !== undefined
        ? serverCount
        : ans.replyCount;
    const nextHasMore =
      nextCount !== undefined ? nextCount > kept.length : Boolean(ans.repliesHasMore);
    if (!removedAny && nextCount === ans.replyCount && nextHasMore === Boolean(ans.repliesHasMore)) {
      return ans;
    }
    changed = true;
    return {
      ...ans,
      replies: removedAny ? kept : currentReplies,
      replyCount: nextCount,
      repliesHasMore: nextHasMore,
    };
  });
  return changed ? next : answers;
}
