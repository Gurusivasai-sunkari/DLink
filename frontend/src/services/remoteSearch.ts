import { isCancelledRead } from './inFlightReads';
import { sessionBoundary } from './sessionBoundary';

export const normalizeSearchQuery = (query: string) => query.trim().toLowerCase();

export function createRemoteSearch<T>(
  load: (query: string, signal: AbortSignal) => Promise<T>,
  onResult: (query: string, result: T | null) => void,
  delay = 250,
) {
  const { signal: session } = sessionBoundary.capture();
  let current: { query: string; timer?: number; controller?: AbortController; failed?: boolean } | undefined;

  function cancel() {
    if (!current) return;
    window.clearTimeout(current.timer);
    current.controller?.abort();
    current = undefined;
  }

  function start(query: string, immediate = false) {
    if (session.aborted) return;
    if (!query || Array.from(query).length > 100) {
      cancel();
      return;
    }
    if (current?.query === query) {
      if (!immediate) return;
      if (current.timer === undefined && !current.failed) return;
    }
    cancel();
    const job: NonNullable<typeof current> = { query };
    current = job;
    const dispatch = () => {
      if (current !== job || session.aborted) return;
      job.timer = undefined;
      const controller = new AbortController();
      job.controller = controller;
      const ownsResult = () => current === job && !session.aborted && !controller.signal.aborted;
      void Promise.resolve().then(async () => {
        if (!ownsResult()) return;
        const result = await load(query, controller.signal);
        if (ownsResult()) onResult(query, result);
      }).catch((error: unknown) => {
        if (!ownsResult() || isCancelledRead(error)) return;
        job.failed = true;
        onResult(query, null);
      });
    };
    if (immediate) dispatch();
    else job.timer = window.setTimeout(dispatch, delay);
  }

  session.addEventListener('abort', cancel, { once: true });
  return {
    start,
    cancel,
    dispose() {
      cancel();
      session.removeEventListener('abort', cancel);
    },
  };
}
