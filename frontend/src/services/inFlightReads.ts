import { ownerKey, requireCurrentSession, sessionBoundary } from './sessionBoundary';

let clock = 0;
export const markReadBoundary = () => ++clock;
export const isCancelledRead = (error: unknown) =>
  error instanceof DOMException && error.name === 'AbortError';

export interface ReadOptions {
  after?: number;
  group?: string;
  signal?: AbortSignal;
}

interface Pending<T> {
  started: number;
  promise: Promise<T>;
  controller: AbortController;
  group?: string;
}

export function createInFlightReads<T>() {
  const pending = new Map<string, Pending<T>>();
  let owner: AbortSignal | undefined;

  function read(id: string, load: (signal: AbortSignal) => Promise<T>, options: ReadOptions = {}): Promise<T> {
    const session = sessionBoundary.capture();
    if (owner !== session.signal) {
      owner = session.signal;
      pending.clear();
      session.signal.addEventListener('abort', () => {
        if (owner === session.signal) pending.clear();
      }, { once: true });
    }
    const key = ownerKey(session, id);
    const previous = pending.get(key);
    if (previous && previous.started < (options.after ?? 0)) {
      const signal = AbortSignal.any([previous.controller.signal, session.signal,
        ...(options.signal ? [options.signal] : [])]);
      return consume(previous.promise.then(() => {}, () => {}), signal).then(() => {
        requireCurrentSession(signal);
        return read(id, load, options);
      });
    }
    if (options.signal?.aborted) return Promise.reject(options.signal.reason);
    if (previous) return consume(previous.promise, options.signal);

    const controller = new AbortController();
    const signal = AbortSignal.any([session.signal, controller.signal]);
    const entry: Pending<T> = {
      started: Infinity,
      controller,
      group: options.group,
      promise: Promise.resolve().then(() => {
        requireCurrentSession(signal);
        entry.started = ++clock;
        return load(signal);
      }).then((result) => {
        requireCurrentSession(signal);
        return result;
      }).finally(() => {
        if (pending.get(key) === entry) pending.delete(key);
      }),
    };
    pending.set(key, entry);
    return consume(entry.promise, options.signal);
  }

  function invalidate(group: string) {
    for (const [key, entry] of pending) {
      if (entry.group !== group) continue;
      pending.delete(key);
      entry.controller.abort();
    }
  }
  return { read, invalidate };
}

function consume<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export function createRecoveryCycle(
  run: (boundary: number) => Promise<void>,
  schedule: (work: () => void) => () => void,
) {
  let latest = 0;
  let running = false;
  let cancel: (() => void) | undefined;
  let disposed = false;
  const { signal } = sessionBoundary.capture();

  function queue() {
    if (disposed || signal.aborted || running || cancel) return;
    cancel = schedule(() => {
      cancel = undefined;
      if (disposed || signal.aborted) return;
      running = true;
      const boundary = latest;
      void Promise.resolve().then(() => {
        if (!disposed && !signal.aborted) return run(boundary);
      }).catch(() => {}).finally(() => {
        running = false;
        if (latest > boundary) queue();
      });
    });
  }
  function dispose() {
    disposed = true;
    cancel?.();
    cancel = undefined;
    signal.removeEventListener('abort', dispose);
  }
  signal.addEventListener('abort', dispose, { once: true });
  return {
    reconnect() {
      latest = markReadBoundary();
      queue();
    },
    dispose,
  };
}
