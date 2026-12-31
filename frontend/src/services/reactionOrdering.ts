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

/**
 * FINAL-HOTFIX-04 F02: Distinguish definite pre-commit rejections from ambiguous outcomes.
 * Only explicit client/auth/not-found/validation HTTP statuses guarantee the write did NOT commit.
 * Network errors, aborts, timeouts, lost responses, and 5xx errors are AMBIGUOUS and must be
 * reconciled via a read-only authoritative GET — never blindly retried as a toggle.
 */
const DEFINITE_NON_COMMIT_STATUSES = new Set([400, 401, 403, 404, 409, 422, 429]);

export function isDefiniteReactionRejection(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const status = (err as { status?: unknown }).status;
  return typeof status === 'number' && DEFINITE_NON_COMMIT_STATUSES.has(status);
}

/**
 * FINAL-HOTFIX-04 F02: Resolve a rejected reaction mutation promise safely.
 * - Definite rejection: return rollback baseline without an extra GET.
 * - Ambiguous outcome: perform a single targeted read-only reconciliation GET.
 *   If reconciliation succeeds, return the authoritative server state (`status: 'reconciled'`).
 *   If reconciliation also fails, return `status: 'uncertain'` without falsely claiming rollback.
 */
export async function resolveReactionErrorOutcome<T>(
  err: unknown,
  reconcile: () => Promise<T>,
  fallbackBaseline: T,
): Promise<
  | { status: 'rolled_back'; state: T }
  | { status: 'reconciled'; state: T }
  | { status: 'uncertain' }
> {
  if (isDefiniteReactionRejection(err)) {
    return { status: 'rolled_back', state: fallbackBaseline };
  }
  try {
    const authoritative = await reconcile();
    return { status: 'reconciled', state: authoritative };
  } catch {
    return { status: 'uncertain' };
  }
}

/**
 * FINAL-HOTFIX-05 R02: Bounded tracker for targets whose server state is currently
 * uncertain after an ambiguous mutation failure AND a failed authoritative reconciliation GET.
 * Prevents a subsequent definite failure from falsely rolling back to a stale pre-commit baseline.
 */
export function createUncertainTargetTracker(maxEntries = 500) {
  const uncertain = new Set<string>();
  return {
    mark(targetKey: string): void {
      if (uncertain.has(targetKey)) return;
      if (uncertain.size >= maxEntries) {
        const oldest = uncertain.values().next().value;
        if (oldest !== undefined) uncertain.delete(oldest);
      }
      uncertain.add(targetKey);
    },
    has(targetKey: string): boolean {
      return uncertain.has(targetKey);
    },
    clear(targetKey: string): void {
      uncertain.delete(targetKey);
    },
    clearAll(): void {
      uncertain.clear();
    },
    size(): number {
      return uncertain.size;
    },
  };
}

export interface SerializedReactionParams<TState, TResult> {
  targetKey: string;
  op: ReactionOp;
  ownerEpoch: number;
  getCurrentEpoch: () => number;
  canDispatch: () => boolean;
  sequencer: ReturnType<typeof createReactionSequencer>;
  queue: ReturnType<typeof createSerializedTargetQueue>;
  baselineTracker: ReturnType<typeof createReactionBaselineTracker<TState>>;
  uncertainTracker?: ReturnType<typeof createUncertainTargetTracker>;
  fallbackBaseline: TState;
  mutate: () => Promise<TResult>;
  toConfirmedState: (result: TResult, currentBaseline: TState) => TState;
  reconcile: () => Promise<TState>;
  applyUi: (state: TState) => void;
  onRolledBack?: (err: unknown) => void;
  onUncertain?: (err: unknown) => void;
}

export type SerializedReactionOutcome<TState> =
  | { status: 'skipped' }
  | { status: 'confirmed'; state: TState; appliedToUi: boolean }
  | { status: 'reconciled'; state: TState; appliedToUi: boolean }
  | { status: 'rolled_back'; state: TState; appliedToUi: boolean }
  | { status: 'uncertain'; appliedToUi: boolean };

/**
 * FINAL-HOTFIX-05 R02: Full-lifecycle serialized reaction mutation coordinator.
 *
 * Separates:
 * 1. Ownership of visible optimistic UI (`sequencer.isCurrent`).
 * 2. Ownership of authoritative server-state reconciliation (always runs inside the
 *    per-target serialized queue on ambiguous outcomes while the session remains valid,
 *    even when a newer UI intention has already superseded `op`).
 *
 * Dependent same-target mutations therefore cannot proceed against a stale baseline
 * until required authoritative reconciliation completes.
 */
export function executeSerializedReaction<TState, TResult>(
  params: SerializedReactionParams<TState, TResult>,
): Promise<SerializedReactionOutcome<TState>> {
  const {
    targetKey,
    op,
    ownerEpoch,
    getCurrentEpoch,
    canDispatch,
    sequencer,
    queue,
    baselineTracker,
    uncertainTracker,
    fallbackBaseline,
    mutate,
    toConfirmedState,
    reconcile,
    applyUi,
    onRolledBack,
    onUncertain,
  } = params;

  const isSameSession = () => getCurrentEpoch() === ownerEpoch;

  return queue.enqueue(targetKey, async (): Promise<SerializedReactionOutcome<TState>> => {
    if (!isSameSession() || !canDispatch()) {
      if (isSameSession() && sequencer.isCurrent(targetKey, op, getCurrentEpoch())) {
        sequencer.settle(targetKey, op);
        baselineTracker.delete(targetKey);
      }
      return { status: 'skipped' };
    }

    try {
      const res = await mutate();
      if (!isSameSession()) {
        return { status: 'skipped' };
      }
      const currentBase = baselineTracker.get(targetKey) ?? fallbackBaseline;
      const confirmed = toConfirmedState(res, currentBase);
      uncertainTracker?.clear(targetKey);
      baselineTracker.confirm(targetKey, confirmed);

      if (sequencer.isCurrent(targetKey, op, getCurrentEpoch())) {
        sequencer.settle(targetKey, op);
        baselineTracker.delete(targetKey);
        applyUi(confirmed);
        return { status: 'confirmed', state: confirmed, appliedToUi: true };
      }
      return { status: 'confirmed', state: confirmed, appliedToUi: false };
    } catch (err) {
      if (!isSameSession()) {
        return { status: 'skipped' };
      }

      if (isDefiniteReactionRejection(err)) {
        const isCurrent = sequencer.isCurrent(targetKey, op, getCurrentEpoch());
        // If an earlier ambiguous mutation left this target uncertain and reconciliation
        // failed, do NOT revert to a potentially stale pre-commit baseline.
        if (uncertainTracker?.has(targetKey)) {
          if (isCurrent) {
            sequencer.settle(targetKey, op);
            onUncertain?.(err);
          }
          return { status: 'uncertain', appliedToUi: false };
        }
        const baseline = baselineTracker.get(targetKey) ?? fallbackBaseline;
        if (isCurrent) {
          sequencer.settle(targetKey, op);
          baselineTracker.delete(targetKey);
          applyUi(baseline);
          onRolledBack?.(err);
          return { status: 'rolled_back', state: baseline, appliedToUi: true };
        }
        return { status: 'rolled_back', state: baseline, appliedToUi: false };
      }

      // Ambiguous outcome (lost response, timeout, abort, network error, 5xx):
      // Reconcile inside the serialized queue even if a newer UI intention exists.
      try {
        const authoritative = await reconcile();
        if (!isSameSession()) {
          return { status: 'skipped' };
        }
        uncertainTracker?.clear(targetKey);
        baselineTracker.confirm(targetKey, authoritative);
        if (sequencer.isCurrent(targetKey, op, getCurrentEpoch())) {
          sequencer.settle(targetKey, op);
          baselineTracker.delete(targetKey);
          applyUi(authoritative);
          return { status: 'reconciled', state: authoritative, appliedToUi: true };
        }
        return { status: 'reconciled', state: authoritative, appliedToUi: false };
      } catch (reconcileErr) {
        if (!isSameSession()) {
          return { status: 'skipped' };
        }
        uncertainTracker?.mark(targetKey);
        if (sequencer.isCurrent(targetKey, op, getCurrentEpoch())) {
          sequencer.settle(targetKey, op);
          onUncertain?.(reconcileErr ?? err);
        }
        return { status: 'uncertain', appliedToUi: false };
      }
    }
  });
}
