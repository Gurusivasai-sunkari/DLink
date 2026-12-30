import { sleepWithAbort } from './uploadScheduler';

export const FEED_ERROR_CODES = {
  CURSOR_INVALID: 'FEED_CURSOR_INVALID',
  SESSION_EXPIRED: 'FEED_SESSION_EXPIRED',
  CAPACITY_BUSY: 'FEED_CAPACITY_BUSY',
} as const;

export type FeedErrorKind =
  | 'cursor_invalid'
  | 'session_expired'
  | 'capacity_busy'
  | 'other';

export interface ClassifiedFeedError {
  kind: FeedErrorKind;
  status: number;
  code?: string;
  retryAfterMs: number;
  message: string;
}

export const DEFAULT_BUSY_COOLDOWN_MS = 1500;
export const MIN_BUSY_COOLDOWN_MS = 500;
export const MAX_AUTO_RETRY_DELAY_MS = 5_000;
export const MAX_BUSY_COOLDOWN_MS = 300_000;
export const MAX_BUSY_JITTER_MS = 250;
export const MAX_BLOCKED_CURSORS = 64;

/**
 * Parses Retry-After (seconds or HTTP-date) without shrinking a long server
 * cooldown below the server-requested time. Adds modest jitter for spread.
 */
export function parseFeedRetryAfterMs(
  retryAfterHeader: string | null | undefined,
  jitterFn: () => number = Math.random,
  nowMs: () => number = Date.now,
): number {
  let baseMs = DEFAULT_BUSY_COOLDOWN_MS;
  if (typeof retryAfterHeader === 'string' && retryAfterHeader.trim().length > 0) {
    const trimmed = retryAfterHeader.trim();
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric) && numeric > 0) {
      baseMs = numeric * 1000;
    } else {
      const parsedDate = Date.parse(trimmed);
      if (Number.isFinite(parsedDate)) {
        const delta = parsedDate - nowMs();
        if (delta > 0) baseMs = delta;
      }
    }
  }
  const clamped = Math.min(Math.max(baseMs, MIN_BUSY_COOLDOWN_MS), MAX_BUSY_COOLDOWN_MS);
  const rawJitter = jitterFn();
  const safeJitter = Number.isFinite(rawJitter) ? Math.min(Math.max(rawJitter, 0), 1) : 0;
  return clamped + Math.floor(safeJitter * MAX_BUSY_JITTER_MS);
}

/**
 * Classifies an error strictly using the machine-readable X-DLink-Error-Code
 * exposed via ApiError.code so unrelated 400/409/503 responses are untouched.
 */
export function classifyFeedError(
  error: unknown,
  jitterFn: () => number = Math.random,
  nowMs: () => number = Date.now,
): ClassifiedFeedError {
  if (typeof error === 'object' && error !== null) {
    const candidate = error as {
      status?: unknown;
      code?: unknown;
      retryAfter?: unknown;
      message?: unknown;
    };
    const status = typeof candidate.status === 'number' ? candidate.status : 0;
    const code = typeof candidate.code === 'string' ? candidate.code.trim().toUpperCase() : undefined;
    const message =
      typeof candidate.message === 'string' && candidate.message.trim().length > 0
        ? candidate.message
        : 'Unable to load feed posts.';

    if (code === FEED_ERROR_CODES.CURSOR_INVALID) {
      return {
        kind: 'cursor_invalid',
        status,
        code: FEED_ERROR_CODES.CURSOR_INVALID,
        retryAfterMs: 0,
        message,
      };
    }
    if (code === FEED_ERROR_CODES.SESSION_EXPIRED) {
      return {
        kind: 'session_expired',
        status,
        code: FEED_ERROR_CODES.SESSION_EXPIRED,
        retryAfterMs: 0,
        message,
      };
    }
    if (code === FEED_ERROR_CODES.CAPACITY_BUSY) {
      const retryAfter =
        typeof candidate.retryAfter === 'string' ? candidate.retryAfter : null;
      return {
        kind: 'capacity_busy',
        status,
        code: FEED_ERROR_CODES.CAPACITY_BUSY,
        retryAfterMs: parseFeedRetryAfterMs(retryAfter, jitterFn, nowMs),
        message,
      };
    }
    return { kind: 'other', status, code, retryAfterMs: 0, message };
  }
  return {
    kind: 'other',
    status: 0,
    retryAfterMs: 0,
    message: error instanceof Error ? error.message : 'Unable to load feed posts.',
  };
}

/**
 * Tracks invalidated or expired opaque cursors in memory without ever logging
 * cursor values. Prevents repeated requests with a rejected cursor.
 */
export function createFeedCursorGuard(limit = MAX_BLOCKED_CURSORS) {
  const blocked = new Set<string>();
  const makeKey = (scope: string, cursor: string) => `${scope}\u0000${cursor}`;

  return {
    block(scope: string, cursor: string | null | undefined) {
      if (!cursor) return;
      const key = makeKey(scope, cursor);
      blocked.delete(key);
      blocked.add(key);
      while (blocked.size > limit) {
        const oldest = blocked.values().next();
        if (oldest.done) break;
        blocked.delete(oldest.value);
      }
    },
    isBlocked(scope: string, cursor: string | null | undefined): boolean {
      if (!cursor) return false;
      return blocked.has(makeKey(scope, cursor));
    },
    resetScope(scope: string) {
      const prefix = `${scope}\u0000`;
      for (const key of blocked) {
        if (key.startsWith(prefix)) blocked.delete(key);
      }
    },
    clear() {
      blocked.clear();
    },
    size() {
      return blocked.size;
    },
  };
}

export interface BusyRetryOptions {
  signal: AbortSignal;
  isHidden?: () => boolean;
  jitterFn?: () => number;
  nowMs?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  allowAutoRetry?: boolean;
  onBusyCooldown?: (retryAfterMs: number, willAutoRetry: boolean) => void;
}

/**
 * Coordinates FEED_CAPACITY_BUSY cooldowns and at most ONE bounded automatic retry
 * per eligible GET attempt. Overlapping retries for the same key coalesce.
 */
export function createFeedRetryCoordinator() {
  const cooldownUntil = new Map<string, number>();
  const activeRetries = new Map<string, Promise<unknown>>();

  return {
    remainingCooldownMs(key: string, nowMs = Date.now()): number {
      const until = cooldownUntil.get(key) ?? 0;
      return Math.max(0, until - nowMs);
    },
    clearKey(key: string) {
      cooldownUntil.delete(key);
      activeRetries.delete(key);
    },
    clearAll() {
      cooldownUntil.clear();
      activeRetries.clear();
    },
    async run<T>(
      key: string,
      execute: () => Promise<T>,
      options: BusyRetryOptions,
    ): Promise<T> {
      const nowMs = options.nowMs ?? Date.now;
      const isHidden = options.isHidden ?? (() =>
        typeof document !== 'undefined' ? document.hidden : false);
      const sleep = options.sleep ?? sleepWithAbort;
      const allowAutoRetry = options.allowAutoRetry !== false;

      const existing = activeRetries.get(key);
      if (existing) {
        return existing as Promise<T>;
      }

      const attempt = (async () => {
        try {
          return await execute();
        } catch (err) {
          const classified = classifyFeedError(err, options.jitterFn, nowMs);
          if (classified.kind !== 'capacity_busy') {
            throw err;
          }
          const until = nowMs() + classified.retryAfterMs;
          cooldownUntil.set(key, until);

          const canAutoRetry =
            allowAutoRetry &&
            classified.retryAfterMs <= MAX_AUTO_RETRY_DELAY_MS &&
            !options.signal.aborted &&
            !isHidden();

          options.onBusyCooldown?.(classified.retryAfterMs, canAutoRetry);

          if (!canAutoRetry) {
            throw err;
          }

          await sleep(classified.retryAfterMs, options.signal);
          if (options.signal.aborted || isHidden()) {
            throw err;
          }

          // Exactly one bounded automatic retry.
          try {
            const result = await execute();
            cooldownUntil.delete(key);
            return result;
          } catch (retryErr) {
            const retryClassified = classifyFeedError(retryErr, options.jitterFn, nowMs);
            if (retryClassified.kind === 'capacity_busy') {
              cooldownUntil.set(key, nowMs() + retryClassified.retryAfterMs);
              options.onBusyCooldown?.(retryClassified.retryAfterMs, false);
            }
            throw retryErr;
          }
        }
      })().finally(() => {
        if (activeRetries.get(key) === attempt) {
          activeRetries.delete(key);
        }
      });

      activeRetries.set(key, attempt);
      return attempt;
    },
  };
}
