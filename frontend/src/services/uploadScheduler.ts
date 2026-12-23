import { sessionBoundary } from './sessionBoundary';

export const DEFAULT_MAX_CONCURRENT_IMAGE_COMPLETIONS = 2;
export const IMAGE_PROCESSING_BUSY_CODE = 'IMAGE_PROCESSING_BUSY';
export const MAX_COMPLETION_RETRIES = 2;
export const COMPLETION_DEADLINE_MS = 25_000;

interface QueuedTask<T> {
  task: () => Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
  signal?: AbortSignal;
  cleanupAbort: () => void;
}

export interface CompletionScheduler {
  schedule<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T>;
  stats(): { active: number; queued: number; maxConcurrent: number };
}

/**
 * Bounded FIFO scheduler for image /complete requests, scoped per active session.
 * Prevents 4+ simultaneous image uploads from saturating the backend's 3-slot
 * image processing gate while leaving document uploads unthrottled.
 */
export function createCompletionScheduler(
  maxConcurrent = DEFAULT_MAX_CONCURRENT_IMAGE_COMPLETIONS
): CompletionScheduler {
  const limit = Math.max(1, Math.floor(maxConcurrent));
  let active = 0;
  let ownerSignal: AbortSignal | undefined;
  const queue: QueuedTask<any>[] = [];

  const resetForNewSession = (nextSignal: AbortSignal) => {
    while (queue.length > 0) {
      const entry = queue.shift()!;
      entry.cleanupAbort();
      entry.reject(new DOMException('Session changed.', 'AbortError'));
    }
    ownerSignal = nextSignal;
    nextSignal.addEventListener(
      'abort',
      () => {
        while (queue.length > 0) {
          const entry = queue.shift()!;
          entry.cleanupAbort();
          entry.reject(new DOMException('Session invalidated.', 'AbortError'));
        }
      },
      { once: true }
    );
  };

  const pump = () => {
    while (active < limit && queue.length > 0) {
      const next = queue.shift()!;
      next.cleanupAbort();
      if (next.signal?.aborted) {
        next.reject(new DOMException('Upload cancelled.', 'AbortError'));
        continue;
      }
      active += 1;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        active = Math.max(0, active - 1);
        pump();
      };
      Promise.resolve()
        .then(() => next.task())
        .then(
          (val) => {
            release();
            next.resolve(val);
          },
          (err) => {
            release();
            next.reject(err);
          }
        );
    }
  };

  return {
    schedule<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
      const session = sessionBoundary.capture();
      if (session.signal.aborted) {
        return Promise.reject(new DOMException('Session invalidated.', 'AbortError'));
      }
      if (ownerSignal !== session.signal) {
        resetForNewSession(session.signal);
      }
      if (signal?.aborted) {
        return Promise.reject(new DOMException('Upload cancelled.', 'AbortError'));
      }

      return new Promise<T>((resolve, reject) => {
        const entry: QueuedTask<T> = {
          task,
          resolve,
          reject,
          signal,
          cleanupAbort: () => {},
        };
        if (signal) {
          const onAbort = () => {
            const idx = queue.indexOf(entry);
            if (idx !== -1) {
              queue.splice(idx, 1);
              entry.cleanupAbort();
              reject(new DOMException('Upload cancelled.', 'AbortError'));
            }
          };
          signal.addEventListener('abort', onAbort, { once: true });
          entry.cleanupAbort = () => signal.removeEventListener('abort', onAbort);
        }
        queue.push(entry);
        pump();
      });
    },
    stats() {
      return { active, queued: queue.length, maxConcurrent: limit };
    },
  };
}

export const sharedImageCompletionScheduler = createCompletionScheduler(
  DEFAULT_MAX_CONCURRENT_IMAGE_COMPLETIONS
);

export function isRetryableImageCompletionError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { status?: unknown; code?: unknown };
  return e.status === 503 && e.code === IMAGE_PROCESSING_BUSY_CODE;
}

export function parseRetryAfterMs(
  retryAfterHeader: string | null | undefined,
  attempt: number,
  jitterFn: () => number = Math.random
): number {
  let baseMs = 1500 * Math.pow(2, attempt);
  if (retryAfterHeader) {
    const trimmed = retryAfterHeader.trim();
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds > 0) {
      baseMs = seconds * 1000;
    }
  }
  const clamped = Math.min(Math.max(baseMs, 500), 10_000);
  const jitter = Math.floor(Math.max(0, Math.min(1, jitterFn())) * 250);
  return clamped + jitter;
}

export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Upload cancelled.', 'AbortError'));
  }
  return new Promise<void>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      cleanup();
      reject(new DOMException('Upload cancelled.', 'AbortError'));
    };
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
