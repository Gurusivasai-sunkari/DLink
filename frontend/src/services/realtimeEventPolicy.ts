export interface ArchiveRestorePlanInput {
  isArchived: boolean;
  alreadyPresent: boolean;
  alreadyPending: boolean;
  hasBackendAuth: boolean;
  activeSection: string;
  isHidden: boolean;
}

export type ArchiveRestoreAction =
  | { action: 'remove' }
  | { action: 'mark_restored_local' }
  | { action: 'fetch_post_no_view' }
  | { action: 'noop' };

/**
 * Pure decision function for `post:archived` events.
 * - Archive (removal) always runs immediately, even when hidden.
 * - Restore only schedules a view-less getPost() when the viewer is actively on
 *   Home, the tab is visible, and the post is neither live nor already queued.
 */
export function planArchiveEventAction(input: ArchiveRestorePlanInput): ArchiveRestoreAction {
  if (input.isArchived) {
    return { action: 'remove' };
  }
  if (!input.hasBackendAuth || input.alreadyPresent || input.alreadyPending) {
    return input.alreadyPresent ? { action: 'mark_restored_local' } : { action: 'noop' };
  }
  if (input.activeSection !== 'home' || input.isHidden) {
    return { action: 'noop' };
  }
  return { action: 'fetch_post_no_view' };
}

/**
 * Pure decision function for whether a background module fallback GET
 * (e.g. Fun Zone schedule update or Study note fallback) should execute now
 * or simply mark the module dirty/idle for lazy refresh on return.
 */
export function shouldRefreshModuleOnEvent(input: {
  isLoaded: boolean;
  isVisible: boolean;
  activeSection: string;
  relevantSections: readonly string[];
}): boolean {
  if (!input.isLoaded || !input.isVisible) return false;
  return input.relevantSections.includes(input.activeSection);
}

/**
 * Tracks per-post restore timers so duplicate events cancel/coalesce instead
 * of stacking timers, and disposal clears every pending timer cleanly.
 */
export function createKeyedTimerRegistry() {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  return {
    schedule(key: string, delayMs: number, work: () => void) {
      const existing = timers.get(key);
      if (existing !== undefined) {
        clearTimeout(existing);
      }
      const handle = setTimeout(() => {
        if (timers.get(key) === handle) {
          timers.delete(key);
        }
        work();
      }, Math.max(0, delayMs));
      timers.set(key, handle);
    },
    cancel(key: string) {
      const existing = timers.get(key);
      if (existing !== undefined) {
        clearTimeout(existing);
        timers.delete(key);
      }
    },
    dispose() {
      for (const handle of timers.values()) {
        clearTimeout(handle);
      }
      timers.clear();
    },
    size() {
      return timers.size;
    },
  };
}
