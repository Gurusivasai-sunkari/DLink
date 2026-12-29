export function resolveExplicitSuspendState(
  explicitSuspend: boolean | undefined,
  directoryLookup: { isSuspended?: boolean } | undefined
): boolean {
  // A01: Prefer the explicit intended boolean from the confirmed row; never
  // silently default an absent suspended staff member to suspend=true.
  if (typeof explicitSuspend === 'boolean') {
    return explicitSuspend;
  }
  if (!directoryLookup) {
    throw new Error('Cannot determine target suspension state without explicit intent.');
  }
  return !directoryLookup.isSuspended;
}

export interface AnnouncementEventPayload {
  id: string;
  title?: string;
  content?: string;
  status: string;
  updatedAt?: string;
  communityId?: string | null;
}

export function shouldSurfaceAnnouncement(
  payload: AnnouncementEventPayload | null | undefined,
  isAdmin: boolean,
  seenKeys: Set<string>,
  limit = 200
): { show: boolean; reason: 'draft_restricted' | 'duplicate' | 'unpublished' | 'published' | 'admin_update' } {
  if (!payload?.id || !payload.status) {
    return { show: false, reason: 'unpublished' };
  }
  // Content-aware key so content-only edits (same title) are never suppressed.
  const key = `${payload.id}:${payload.status}:${payload.updatedAt ?? ''}:${payload.title ?? ''}:${payload.content ?? ''}`;
  if (seenKeys.has(key)) {
    return { show: false, reason: 'duplicate' };
  }
  if (payload.status !== 'PUBLISHED') {
    if (!isAdmin) {
      return { show: false, reason: 'draft_restricted' };
    }
    seenKeys.add(key);
    if (seenKeys.size > limit) seenKeys.delete(seenKeys.values().next().value!);
    return { show: true, reason: 'admin_update' };
  }
  seenKeys.add(key);
  if (seenKeys.size > limit) seenKeys.delete(seenKeys.values().next().value!);
  return { show: true, reason: 'published' };
}
