export interface FunZoneSchedulePayload {
  qotdChanged?: boolean;
  battleChanged?: boolean;
}

export interface FunZoneSchedulePlan {
  markIdle: boolean;
  refreshQotd: boolean;
  refreshBattles: boolean;
}

export function resolveFunZoneScheduleRefresh(
  payload: FunZoneSchedulePayload | undefined,
  isLoaded: boolean,
  isVisible: boolean
): FunZoneSchedulePlan {
  if (!isLoaded || !isVisible) {
    return { markIdle: true, refreshQotd: false, refreshBattles: false };
  }
  const hasFlags =
    typeof payload?.qotdChanged === 'boolean' || typeof payload?.battleChanged === 'boolean';
  if (!hasFlags) {
    return { markIdle: false, refreshQotd: true, refreshBattles: true };
  }
  return {
    markIdle: false,
    refreshQotd: Boolean(payload?.qotdChanged),
    refreshBattles: Boolean(payload?.battleChanged),
  };
}

export function applyBulkNotificationFallback<T extends { id: string; read?: boolean }>(
  current: T[],
  server: T[],
  baselineIds: ReadonlySet<string>,
  kind: 'read' | 'deleted'
): T[] {
  const serverIds = new Set(server.map((item) => item.id));
  const newArrivals = current.filter(
    (item) => !baselineIds.has(item.id) && !serverIds.has(item.id)
  );
  if (kind === 'deleted') {
    // Truncated clear-all: drop everything that existed when the bulk read started
    // (including items older than the newest 50), while preserving concurrent arrivals.
    return [...newArrivals, ...server];
  }
  // Truncated mark-all-read: mark all baseline items read without clobbering new arrivals.
  const merged = server.map((item) =>
    baselineIds.has(item.id) ? { ...item, read: true } : item
  );
  const olderRead = current
    .filter((item) => baselineIds.has(item.id) && !serverIds.has(item.id))
    .map((item) => ({ ...item, read: true }));
  return [...newArrivals, ...merged, ...olderRead];
}
