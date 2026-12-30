import { createViewerCache } from './sessionBoundary';

export const PORTAL_CACHE_TTL_MS = 30_000;

export interface GenerationCache<V> {
  key(resource: string): string;
  get(key: string, nowMs?: number): V | undefined;
  captureGeneration(): number;
  setIfCurrent(key: string, value: V, generation: number): boolean;
  invalidate(predicate?: (value: V) => boolean): void;
  delete(key: string): void;
  entries(): IterableIterator<[string, V]>;
}

/**
 * Viewer-scoped, TTL-bounded cache with generation guard so late in-flight
 * responses from before an invalidation can never repopulate stale data.
 */
export function createGenerationCache<V extends { cachedAt: number }>(
  limit: number,
  ttlMs = PORTAL_CACHE_TTL_MS,
): GenerationCache<V> {
  const store = createViewerCache<V>(limit);
  let generation = 0;

  return {
    key(resource: string) {
      return store.key(resource);
    },
    get(key: string, nowMs = Date.now()) {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (nowMs - entry.cachedAt >= ttlMs) {
        store.delete(key);
        return undefined;
      }
      return entry;
    },
    captureGeneration() {
      return generation;
    },
    setIfCurrent(key: string, value: V, capturedGeneration: number) {
      if (capturedGeneration !== generation) return false;
      store.set(key, value);
      return true;
    },
    invalidate(predicate?: (value: V) => boolean) {
      generation += 1;
      for (const [k, v] of [...store.entries()]) {
        if (!predicate || predicate(v)) {
          store.delete(k);
        }
      }
    },
    delete(key: string) {
      store.delete(key);
    },
    entries() {
      return store.entries();
    },
  };
}

export const ownProfilePortalCache = createGenerationCache<{
  stats: any;
  posts: any[];
  hasMore: boolean;
  page: number;
  cachedAt: number;
}>(4);

export const communityDetailPortalCache = createGenerationCache<{
  community: any;
  version: number;
  cachedAt: number;
}>(24);
