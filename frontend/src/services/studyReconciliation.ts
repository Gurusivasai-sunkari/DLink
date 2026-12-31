import type { StudyExperience, StudyExperienceReply } from '../types';

/**
 * Shared production reconciliation helpers for Study Experiences & Replies (REVIEW-15 B02).
 * Both StudyHubPage.tsx and automated regression tests import these exact functions.
 */

/**
 * FINAL-HOTFIX-05 R01: Shared monotonic event & recovery-request coordinators used by
 * both App.tsx (recovery dispatch) and StudyHubPage.tsx (realtime & local mutation handlers).
 * Ensures `__startEventSeq` is captured BEFORE the initial recovery GET is sent and that
 * overlapping recoveries resolving out of order cannot overwrite newer state.
 */
let globalExperienceEventSeq = 0;
let globalExperienceRecoveryId = 0;

export function nextExperienceEventSeq(): number {
  globalExperienceEventSeq += 1;
  return globalExperienceEventSeq;
}

export function currentExperienceEventSeq(): number {
  return globalExperienceEventSeq;
}

export function nextExperienceRecoveryId(): number {
  globalExperienceRecoveryId += 1;
  return globalExperienceRecoveryId;
}

export function currentExperienceRecoveryId(): number {
  return globalExperienceRecoveryId;
}

export function resetExperienceCoordinatorsForTests(): void {
  globalExperienceEventSeq = 0;
  globalExperienceRecoveryId = 0;
}

export function mergeExperienceReply(
  list: StudyExperienceReply[],
  incoming: StudyExperienceReply,
): { replies: StudyExperienceReply[]; added: boolean } {
  const idx = list.findIndex((r) => r.id === incoming.id);
  if (idx >= 0) {
    const existing = list[idx];
    const mergedIsOwn = Boolean(existing.isOwn || incoming.isOwn);
    // Preserve authoritative ownership and avoid replacing an owned entry with public isOwn=false.
    if (existing.isOwn === mergedIsOwn && existing.content === incoming.content) {
      return { replies: list, added: false };
    }
    const next = list.slice();
    next[idx] = {
      ...existing,
      ...incoming,
      isOwn: mergedIsOwn,
      author: incoming.isAnonymous ? undefined : (incoming.author ?? existing.author),
    };
    return { replies: next, added: false };
  }
  return { replies: [...list, incoming], added: true };
}

export function applyExperienceReplyDelta(
  experiences: StudyExperience[] | null,
  experienceId: string,
  delta: 1 | -1,
): StudyExperience[] | null {
  if (!experiences) return experiences;
  return experiences.map((x) =>
    x.id === experienceId
      ? { ...x, replyCount: Math.max(0, (x.replyCount ?? 0) + delta) }
      : x,
  );
}

export function reconcileExperiencesWithVisibility(
  current: StudyExperience[],
  headIncoming: StudyExperience[],
  visibleDeepIds: Set<string> | null,
  replyCounts: Record<string, number> | undefined,
  viewerId: string,
): StudyExperience[] {
  const currentById = new Map(current.map((x) => [x.id, x]));
  const mergedHead = headIncoming.map((item) => {
    const cur = currentById.get(item.id);
    if (!cur) return item;
    const isOwn = Boolean(item.isOwn || cur.isOwn);
    return {
      ...item,
      isOwn,
      authorId: isOwn ? viewerId : undefined,
      replyCount:
        replyCounts && typeof replyCounts[item.id] === 'number'
          ? Math.max(0, replyCounts[item.id])
          : item.replyCount,
    };
  });
  const headIds = new Set(mergedHead.map((x) => x.id));
  for (const cur of current) {
    if (headIds.has(cur.id)) continue;
    // Only retain older deep-page items confirmed visible by backend (F02).
    if (visibleDeepIds !== null && !visibleDeepIds.has(cur.id)) continue;
    const nextReplyCount =
      replyCounts && typeof replyCounts[cur.id] === 'number'
        ? Math.max(0, replyCounts[cur.id])
        : cur.replyCount;
    mergedHead.push(
      nextReplyCount === cur.replyCount ? cur : { ...cur, replyCount: nextReplyCount },
    );
  }
  return mergedHead;
}

/**
 * FINAL-HOTFIX-03 P01 (S01): Filter incoming recovery experiences against both
 * timestamped deletions AND monotonic deletion event sequence numbers recorded
 * while an async visibility check was in flight.
 */
export function filterExperiencesAgainstDeletions<T extends { id: string }>(
  incoming: T[],
  requestedAt: number,
  refreshStartEventSeq: number,
  deletedAtMap: Map<string, number>,
  deletedSeqMap: Map<string, number>,
): T[] {
  return incoming.filter((item) => {
    const delSeq = deletedSeqMap.get(item.id);
    if (delSeq !== undefined && delSeq > refreshStartEventSeq) return false;
    const delAt = deletedAtMap.get(item.id);
    if (delAt !== undefined && requestedAt <= delAt) return false;
    return true;
  });
}

/**
 * FINAL-HOTFIX-04 F01: Field-level freshness protection for delayed Study Experience
 * reconnect/visibility merges.
 *
 * If a realtime event or local mutation incremented an item's field revision AFTER
 * `refreshStartEventSeq`, preserve the newer local/realtime value instead of letting
 * a stale recovery head or visibility replyCounts map revert it.
 */
export interface ExperienceEngagementRevs {
  likesRev: Map<string, number>;
  likedByMeRev: Map<string, number>;
  replyCountRev: Map<string, number>;
}

export function mergeRecoveredExperienceEngagement(
  incoming: StudyExperience,
  current: StudyExperience | undefined,
  refreshStartEventSeq: number,
  revs: ExperienceEngagementRevs,
  visReplyCount: number | undefined,
  viewerId: string,
): StudyExperience {
  if (!current) {
    return typeof visReplyCount === 'number'
      ? { ...incoming, replyCount: Math.max(0, visReplyCount) }
      : incoming;
  }
  const isOwn = Boolean(incoming.isOwn || current.isOwn);
  const likeIsNewer = (revs.likesRev.get(incoming.id) ?? 0) > refreshStartEventSeq;
  const likedByMeIsNewer = (revs.likedByMeRev.get(incoming.id) ?? 0) > refreshStartEventSeq;
  const replyCountIsNewer = (revs.replyCountRev.get(incoming.id) ?? 0) > refreshStartEventSeq;

  const nextLikes = likeIsNewer ? current.likes : incoming.likes;
  const nextLikedByMe = likedByMeIsNewer ? Boolean(current.likedByMe) : Boolean(incoming.likedByMe);
  const candidateReplyCount =
    typeof visReplyCount === 'number' ? Math.max(0, visReplyCount) : incoming.replyCount;
  const nextReplyCount = replyCountIsNewer ? current.replyCount : candidateReplyCount;

  if (
    current.isOwn === isOwn &&
    current.likes === nextLikes &&
    Boolean(current.likedByMe) === nextLikedByMe &&
    current.replyCount === nextReplyCount &&
    current.title === incoming.title &&
    current.content === incoming.content
  ) {
    return current;
  }

  return {
    ...incoming,
    isOwn,
    authorId: isOwn ? viewerId : undefined,
    likes: nextLikes,
    likedByMe: nextLikedByMe,
    replyCount: nextReplyCount,
  };
}

export function captureLikeRollbackTarget(
  expId: string,
  list: StudyExperience[] | null,
  selected: StudyExperience | null,
): { likes: number; likedByMe: boolean } | null {
  if (selected && selected.id === expId) {
    return { likes: selected.likes, likedByMe: Boolean(selected.likedByMe) };
  }
  const found = list?.find((x) => x.id === expId);
  if (found) {
    return { likes: found.likes, likedByMe: Boolean(found.likedByMe) };
  }
  return null;
}

/**
 * B02: Split deduplicated visibility IDs into bounded 250-ID chunks.
 */
export function chunkVisibilityIds(ids: string[], batchSize = 250): string[][] {
  const unique = Array.from(new Set(ids.map((x) => x.trim()).filter(Boolean)));
  const out: string[][] = [];
  for (let i = 0; i < unique.length; i += batchSize) {
    out.push(unique.slice(i, i + batchSize));
  }
  return out;
}

/**
 * B02: Remove ONLY IDs that were explicitly checked AND confirmed unavailable.
 * Unchecked items (new realtime arrivals, deep-page items, or items in a failed batch)
 * and the currently selected item if outside the checked set are ALWAYS preserved.
 */
export function reconcileVisibleExperiencesScoped(
  current: StudyExperience[],
  checkedIds: Set<string>,
  confirmedRemovedIds: Set<string>,
  replyCounts?: Record<string, number>,
): StudyExperience[] {
  return current
    .filter((item) => {
      if (!checkedIds.has(item.id)) return true;
      return !confirmedRemovedIds.has(item.id);
    })
    .map((item) => {
      if (replyCounts && typeof replyCounts[item.id] === 'number') {
        const nextCount = Math.max(0, replyCounts[item.id]);
        if (nextCount !== item.replyCount) {
          return { ...item, replyCount: nextCount };
        }
      }
      return item;
    });
}

/**
 * B04: Monotonic non-reusable per-experience request token tracker.
 * Deleting finished entries never resets the global counter, preventing sequence reuse.
 */
export function createExperienceLikeSequencer() {
  let globalCounter = 0;
  const latestTokenByExp = new Map<string, number>();
  const pendingCountByExp = new Map<string, number>();
  return {
    next(expId: string): number {
      globalCounter += 1;
      latestTokenByExp.set(expId, globalCounter);
      pendingCountByExp.set(expId, (pendingCountByExp.get(expId) ?? 0) + 1);
      return globalCounter;
    },
    settle(expId: string, token?: number): void {
      const nextCount = (pendingCountByExp.get(expId) ?? 1) - 1;
      if (nextCount <= 0) {
        pendingCountByExp.delete(expId);
        // F09: Release settled tracking entry only if no newer token owns it.
        if (token === undefined || latestTokenByExp.get(expId) === token) {
          latestTokenByExp.delete(expId);
        }
      } else {
        pendingCountByExp.set(expId, nextCount);
      }
    },
    hasPending(expId: string): boolean {
      return (pendingCountByExp.get(expId) ?? 0) > 0;
    },
    isLatest(expId: string, token: number): boolean {
      return latestTokenByExp.get(expId) === token;
    },
    trackingSize(): number {
      return latestTokenByExp.size + pendingCountByExp.size;
    },
    clearAll(): void {
      latestTokenByExp.clear();
      pendingCountByExp.clear();
    },
  };
}

/**
 * B05: Merge a delayed reply GET payload with newer realtime replies already in state,
 * preserving authoritative ownership and never resurrecting deleted replies.
 */
export function mergeExperienceReplyList(
  current: StudyExperienceReply[],
  incoming: StudyExperienceReply[],
  deletedIds: Set<string>,
): StudyExperienceReply[] {
  const byId = new Map<string, StudyExperienceReply>();
  const ordered: StudyExperienceReply[] = [];
  for (const r of incoming) {
    if (deletedIds.has(r.id)) continue;
    const existing = current.find((x) => x.id === r.id);
    const merged = existing
      ? {
          ...existing,
          ...r,
          isOwn: Boolean(existing.isOwn || r.isOwn),
          author: r.isAnonymous ? undefined : (r.author ?? existing.author),
        }
      : r;
    byId.set(r.id, merged);
    ordered.push(merged);
  }
  for (const cur of current) {
    if (deletedIds.has(cur.id) || byId.has(cur.id)) continue;
    ordered.push(cur);
  }
  return ordered;
}
