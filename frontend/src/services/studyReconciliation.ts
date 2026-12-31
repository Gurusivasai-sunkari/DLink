import type { StudyExperience, StudyExperienceReply } from '../types';

/**
 * Shared production reconciliation helpers for Study Experiences & Replies (REVIEW-15 B02).
 * Both StudyHubPage.tsx and automated regression tests import these exact functions.
 */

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
