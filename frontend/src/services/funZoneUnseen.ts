import { sessionBoundary, writeBounded } from './sessionBoundary';

export type FunCategory = 'memes' | 'shots' | 'creativity';
export interface FunContent { key: string; categories: FunCategory[]; own?: boolean }

export function createFunZoneUnseen(limit = 512) {
  const records = new Map<string, FunContent>();
  const seen = new Map<string, true>();
  const removed = new Map<string, true>();
  const listeners = new Set<() => void>();
  let owner: AbortSignal | undefined;
  let viewer: string | undefined;
  let version = 0;
  let denied = false;
  let countedVersion = -1;
  let cachedCounts = { all: 0, memes: 0, shots: 0, creativity: 0 };
  const notify = () => { version++; listeners.forEach((listener) => listener()); };
  const storageKey = () => viewer ? `dlink:account:${encodeURIComponent(viewer)}:funzone-seen:v2` : null;
  function bind() {
    const session = sessionBoundary.capture();
    if (owner === session.signal && viewer === session.viewer) return;
    records.clear(); seen.clear(); removed.clear(); denied = false; owner = session.signal; viewer = session.viewer; version++;
    const key = storageKey();
    try {
      const values: unknown = key ? JSON.parse(window.localStorage.getItem(key) ?? '[]') : [];
      if (Array.isArray(values)) for (const id of values.slice(-limit)) {
        if (typeof id === 'string' && /^(meme|creative|shot):.{1,160}$/.test(id)) writeBounded(seen, id, true, limit);
      }
    } catch { /* A disabled store still permits session-local acknowledgement. */ }
    const signal = owner;
    signal.addEventListener('abort', () => {
      if (owner !== signal) return;
      records.clear(); seen.clear(); removed.clear(); notify();
    }, { once: true });
  }
  function persist() {
    const key = storageKey();
    try { if (key) window.localStorage.setItem(key, JSON.stringify([...seen.keys()])); } catch { /* session-only fallback */ }
  }
  function markOwned(keys: readonly string[]) {
    bind(); let changed = false;
    for (const key of keys) if (!seen.has(key)) { writeBounded(seen, key, true, limit); changed = true; }
    if (changed) { persist(); notify(); }
  }
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    snapshot() { bind(); return version; },
    publish(source: string, items: FunContent[]) {
      bind(); if (denied) return;
      let changed = false; let seenChanged = false;
      const current = new Set(items.map((item) => item.key));
      for (const key of records.keys()) if (key.startsWith(source + ':') && !current.has(key)) { records.delete(key); changed = true; }
      for (const item of items) {
        if (removed.has(item.key)) continue;
        if (item.own && !seen.has(item.key)) { writeBounded(seen, item.key, true, limit); changed = true; seenChanged = true; }
        const previous = records.get(item.key);
        if (!previous || Boolean(previous.own) !== Boolean(item.own) || previous.categories.join() !== item.categories.join()) {
          writeBounded(records, item.key, item, limit); changed = true;
        }
      }
      if (changed) { if (seenChanged) persist(); notify(); }
    },
    acknowledge(keys: readonly string[]) {
      bind(); if (denied) return;
      let changed = false;
      for (const key of keys) if (records.has(key) && !seen.has(key) && !removed.has(key)) {
        writeBounded(seen, key, true, limit); changed = true;
      }
      if (changed) { persist(); notify(); }
    },
    own(key: string) { markOwned([key]); },
    ownMany: markOwned,
    remove(key: string) { bind(); if (!records.has(key) && removed.has(key)) return; records.delete(key); writeBounded(removed, key, true, limit); notify(); },
    counts() {
      bind();
      if (countedVersion === version) return cachedCounts;
      const counts = { all: 0, memes: 0, shots: 0, creativity: 0 };
      for (const item of records.values()) {
        if (seen.has(item.key) || item.own || removed.has(item.key)) continue;
        counts.all++;
        for (const category of new Set(item.categories)) counts[category]++;
      }
      countedVersion = version;
      if (counts.all !== cachedCounts.all || counts.memes !== cachedCounts.memes ||
          counts.shots !== cachedCounts.shots || counts.creativity !== cachedCounts.creativity) cachedCounts = counts;
      return cachedCounts;
    },
    hasSeen(key: string) { bind(); return seen.has(key); },
    isRemoved(key: string) { bind(); return denied || removed.has(key); },
    deny() { bind(); if (denied) return; denied = true; records.clear(); notify(); },
    capture() { bind(); const signal = owner; return () => !denied && !signal?.aborted && signal === sessionBoundary.capture().signal; },
    sizes() { bind(); return { records: records.size, seen: seen.size, removed: removed.size }; },
  };
}

export const funZoneUnseen = createFunZoneUnseen();

export function createFunPresentation(acknowledge: (keys: readonly string[]) => void, current: () => boolean) {
  let active = true;
  const owns = () => active && current();
  return { owns, acknowledge(keys: readonly string[]) { if (owns()) acknowledge(keys); }, dispose() { active = false; } };
}

export function stableContentOrder<T extends { id: string }>(previous: readonly string[], items: T[]): T[] {
  const unique = new Map(items.map((item) => [item.id, item]));
  const result: T[] = [];
  for (const id of previous) { const item = unique.get(id); if (item) { result.push(item); unique.delete(id); } }
  return [...result, ...unique.values()];
}

export function isPresented(isIntersecting: boolean, visibleHeight: number, height: number, documentVisible: boolean) {
  return documentVisible && isIntersecting && height > 0 && visibleHeight >= Math.min(160, height * .25);
}
