export function createSessionBoundary() {
  let generation = 0;
  let viewer: string | undefined;
  let controller = new AbortController();
  return {
    capture: () => ({ generation, viewer, signal: controller.signal }),
    identify(id: string) {
      if (viewer && viewer !== id) this.invalidate();
      viewer = id;
    },
    invalidate() {
      const previous = controller;
      controller = new AbortController();
      viewer = undefined;
      generation += 1;
      previous.abort();
    },
  };
}

export const sessionBoundary = createSessionBoundary();

export function requireCurrentSession(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException('Session ended.', 'AbortError');
}

export function ownerKey(session: ReturnType<typeof sessionBoundary.capture>, resource: string) {
  return JSON.stringify([session.generation, session.viewer ?? null, resource]);
}

export function denialStatus(status: number) {
  return status === 403 || status === 404;
}

export function writeBounded<K, V>(cache: Map<K, V>, key: K, value: V, limit: number) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > limit) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
}

export function scheduleSessionWork(work: () => void, delay: number) {
  const { signal } = sessionBoundary.capture();
  const cancel = () => window.clearTimeout(timer);
  const timer = window.setTimeout(() => {
    signal.removeEventListener('abort', cancel);
    if (!signal.aborted) work();
  }, delay);
  signal.addEventListener('abort', cancel, { once: true });
}

export function createViewerCache<V>(limit: number) {
  const values = new Map<string, V>();
  let owner: AbortSignal | undefined;
  function bind() {
    const session = sessionBoundary.capture();
    if (owner !== session.signal) {
      values.clear();
      owner = session.signal;
      session.signal.addEventListener('abort', () => values.clear(), { once: true });
    }
    return session;
  }
  return {
    key(resource: string) { return ownerKey(bind(), resource); },
    get(key: string) { bind(); return values.get(key); },
    set(key: string, value: V) { bind(); writeBounded(values, key, value, limit); },
    delete(key: string) { bind(); values.delete(key); },
    entries() { bind(); return values.entries(); },
  };
}
