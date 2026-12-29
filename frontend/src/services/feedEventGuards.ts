export interface ArchiveVersionDecision {
  accept: boolean;
  version?: number;
}

export function acceptArchiveEventVersion(
  archiveVersions: Map<string, number>,
  postId: string,
  version: unknown,
  limit = 500
): ArchiveVersionDecision {
  const hasVersion = typeof version === 'number' && Number.isFinite(version);
  if (!hasVersion) {
    return { accept: true };
  }
  const prev = archiveVersions.get(postId) ?? 0;
  if (version < prev) {
    return { accept: false, version };
  }
  archiveVersions.delete(postId);
  archiveVersions.set(postId, version);
  if (archiveVersions.size > limit) {
    archiveVersions.delete(archiveVersions.keys().next().value!);
  }
  return { accept: true, version };
}

export function resolveRecoveryCursor(
  currentCursor: string | null,
  responseCursor: unknown,
  deferNewPosts: boolean
): string | null {
  // P06: During silent recovery when the user already has rendered pages (e.g. page 3),
  // never overwrite their continuation cursor with page 1's response cursor.
  if (deferNewPosts && currentCursor) {
    return currentCursor;
  }
  return typeof responseCursor === 'string' && responseCursor ? responseCursor : null;
}

export function recordPendingOwnedPost(
  pendingOwnedPostIds: Set<string>,
  postId: string,
  limit = 200
): void {
  pendingOwnedPostIds.delete(postId);
  pendingOwnedPostIds.add(postId);
  if (pendingOwnedPostIds.size > limit) {
    pendingOwnedPostIds.delete(pendingOwnedPostIds.values().next().value!);
  }
}

export function consumePendingOwnedPost(
  pendingOwnedPostIds: Set<string>,
  postId: string
): boolean {
  if (!pendingOwnedPostIds.has(postId)) return false;
  pendingOwnedPostIds.delete(postId);
  return true;
}

export function purgePostFromFeedCache<
  T extends { posts: Array<{ id: string }> }
>(cache: Map<string, T>, postId: string): void {
  for (const [key, entry] of cache.entries()) {
    if (entry.posts.some((p) => p.id === postId)) {
      cache.set(key, {
        ...entry,
        posts: entry.posts.filter((p) => p.id !== postId),
      });
    }
  }
}
