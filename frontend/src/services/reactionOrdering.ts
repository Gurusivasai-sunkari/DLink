/**
 * FINAL-HOTFIX-01 shared production helpers for:
 * - H01: Bounded monotonic per-target reaction operation ownership.
 * - H02: Independent historical pagination cursor preservation across realtime arrivals.
 * - H04: Draft & nested reply target ownership (protects identical text & target switches).
 * - H05: Session-bound queued mutation dispatch guard.
 *
 * Both UI components and permanent regression tests import these exact functions.
 */

export interface ReactionOp {
  token: number;
  sessionEpoch: number;
}

export function createReactionSequencer() {
  let counter = 0;
  let activeSessionEpoch = 0;
  const latestByTarget = new Map<string, number>();

  return {
    next(targetKey: string, sessionEpoch: number = activeSessionEpoch): ReactionOp {
      counter += 1;
      latestByTarget.set(targetKey, counter);
      return { token: counter, sessionEpoch };
    },
    isCurrent(
      targetKey: string,
      op: ReactionOp,
      currentSessionEpoch: number = activeSessionEpoch,
    ): boolean {
      return (
        currentSessionEpoch === op.sessionEpoch &&
        latestByTarget.get(targetKey) === op.token
      );
    },
    settle(targetKey: string, op: ReactionOp): void {
      if (latestByTarget.get(targetKey) === op.token) {
        latestByTarget.delete(targetKey);
      }
    },
    advanceSession(nextEpoch?: number): number {
      activeSessionEpoch = nextEpoch !== undefined ? nextEpoch : activeSessionEpoch + 1;
      latestByTarget.clear();
      return activeSessionEpoch;
    },
    getSessionEpoch(): number {
      return activeSessionEpoch;
    },
    trackingSize(): number {
      return latestByTarget.size;
    },
  };
}

export interface ReplyPaginationCursor {
  afterCreatedAt: string;
  afterId: string;
}

/**
 * H02: Compute the initial historical continuation cursor from a server preview payload.
 * Never derived from newly appended realtime replies.
 */
export function cursorFromHistoricalPreview(
  previewReplies: Array<{ id?: string; createdAt?: string }>,
): ReplyPaginationCursor | null {
  if (!Array.isArray(previewReplies) || previewReplies.length === 0) return null;
  const last = previewReplies[previewReplies.length - 1];
  if (!last?.id || !last?.createdAt) return null;
  return { afterCreatedAt: last.createdAt, afterId: last.id };
}

/**
 * H02: Determine whether a Daily Pulse answer should expose its "Load more replies" control.
 * Supports zero-initial-preview answers where replies.length === 0 but replyCount > 0.
 */
export function shouldShowLoadMoreReplies(
  loadedCount: number,
  replyCount?: number,
  repliesHasMore?: boolean,
): boolean {
  if (repliesHasMore) return true;
  if (typeof replyCount === 'number' && replyCount > loadedCount) return true;
  return false;
}

export interface QotdDraftSnapshot {
  accountId: string;
  questionId: string | null;
  answerId: string;
  targetId: string;
  draftRevision: number;
}

export interface QotdDraftState {
  accountId: string;
  questionId: string | null;
  target: { answerId: string; targetId: string } | null;
  draftRevision: number;
}

/**
 * H04: Decide whether a completed reply submission may clear the current draft text
 * and/or reply target. Protects identical text across different answers and target
 * switches (e.g. A1 -> A2) within the same answer.
 */
export function resolveQotdDraftClear(
  submitted: QotdDraftSnapshot,
  current: QotdDraftState,
): { clearText: boolean; clearTarget: boolean } {
  const sameSessionAndQuestion =
    current.accountId === submitted.accountId &&
    current.questionId === submitted.questionId;
  if (!sameSessionAndQuestion) {
    return { clearText: false, clearTarget: false };
  }
  const sameTarget =
    current.target !== null &&
    current.target.answerId === submitted.answerId &&
    current.target.targetId === submitted.targetId;
  // S06: Never clear target or close composer when a newer draft exists on the same target.
  const sameRevision = current.draftRevision === submitted.draftRevision;
  return {
    clearText: sameTarget && sameRevision,
    clearTarget: sameTarget && sameRevision,
  };
}

/**
 * S02: Per-target serialized async queue with bounded cleanup.
 * Ensures toggle mutations for the same target commit on the server in exact
 * user-intention order while independent targets run concurrently.
 */
export function createSerializedTargetQueue() {
  const chains = new Map<string, Promise<void>>();
  return {
    enqueue<T>(targetKey: string, task: () => Promise<T>): Promise<T> {
      const prev = chains.get(targetKey) ?? Promise.resolve();
      const resultPromise = prev.then(() => task());
      const settled = resultPromise.then(
        () => undefined,
        () => undefined,
      );
      chains.set(targetKey, settled);
      void settled.finally(() => {
        if (chains.get(targetKey) === settled) {
          chains.delete(targetKey);
        }
      });
      return resultPromise;
    },
    size(): number {
      return chains.size;
    },
    clearAll(): void {
      chains.clear();
    },
  };
}

/**
 * H05: Guard queued mutation dispatch so work queued under an earlier session/account
 * cannot execute after logout or account switching.
 */
export function canDispatchQueuedMutation(
  ownerAccountId: string,
  ownerSessionEpoch: number,
  currentAccountId: string,
  currentSessionEpoch: number,
): boolean {
  return (
    Boolean(ownerAccountId) &&
    ownerAccountId === currentAccountId &&
    ownerSessionEpoch === currentSessionEpoch
  );
}

/**
 * FINAL-HOTFIX-03 P02 (S02): Bounded per-target confirmed server baseline tracker.
 * Prevents consecutive failed optimistic reactions (e.g. Like fail -> Fire fail) from
 * rolling back to an unconfirmed optimistic snapshot instead of the last server-confirmed state.
 */
export function createReactionBaselineTracker<T>(maxEntries = 500) {
  const baselines = new Map<string, T>();
  return {
    has(targetKey: string): boolean {
      return baselines.has(targetKey);
    },
    get(targetKey: string): T | undefined {
      return baselines.get(targetKey);
    },
    ensure(targetKey: string, initial: T): T {
      if (baselines.has(targetKey)) {
        return baselines.get(targetKey)!;
      }
      if (baselines.size >= maxEntries) {
        const oldest = baselines.keys().next().value;
        if (oldest !== undefined) baselines.delete(oldest);
      }
      baselines.set(targetKey, initial);
      return initial;
    },
    confirm(targetKey: string, confirmed: T): void {
      if (baselines.has(targetKey)) {
        baselines.delete(targetKey);
      } else if (baselines.size >= maxEntries) {
        const oldest = baselines.keys().next().value;
        if (oldest !== undefined) baselines.delete(oldest);
      }
      baselines.set(targetKey, confirmed);
    },
    update(targetKey: string, updater: (current: T) => T): void {
      const cur = baselines.get(targetKey);
      if (cur !== undefined) {
        baselines.set(targetKey, updater(cur));
      }
    },
    delete(targetKey: string): void {
      baselines.delete(targetKey);
    },
    clear(): void {
      baselines.clear();
    },
    size(): number {
      return baselines.size;
    },
  };
}
