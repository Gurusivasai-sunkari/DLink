import { sessionBoundary, writeBounded } from './sessionBoundary';

export interface ScrollPosition { top: number; anchor?: string; offset?: number }

// Only UI selections and geometry live here. Content remains in the existing
// permission-aware collections, and nothing is serialized into browser storage.
export function createNavigationState(limit = 64) {
  const views = new Map<string, unknown>();
  const positions = new Map<string, ScrollPosition>();
  const listeners = new Set<() => void>();
  let owner: AbortSignal | undefined;
  let permission = 0;
  const notify = () => listeners.forEach((listener) => listener());
  function bind() {
    const signal = sessionBoundary.capture().signal;
    if (owner !== signal) {
      views.clear(); positions.clear(); owner = signal;
      signal.addEventListener('abort', () => {
        if (owner !== signal) return;
        views.clear(); positions.clear(); permission++; notify();
      }, { once: true });
    }
    return signal;
  }
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    get<T>(key: string, fallback: T): T { bind(); return views.has(key) ? views.get(key) as T : fallback; },
    set<T>(key: string, value: T) { bind(); writeBounded(views, key, value, limit); notify(); },
    signature(prefix: string) {
      bind(); return JSON.stringify([...views].filter(([key]) => key.startsWith(prefix) && !key.endsWith(':expanded')).sort(([a], [b]) => a.localeCompare(b)));
    },
    save(key: string, value: ScrollPosition) { bind(); writeBounded(positions, key, value, limit); },
    position(key: string) { bind(); return positions.get(key); },
    capture() { const signal = bind(); const version = permission; return () => !signal.aborted && version === permission; },
    revoke(id: string) {
      bind(); permission++;
      for (const [key, value] of positions) {
        if (value.anchor?.endsWith(':' + id) || key.includes(JSON.stringify(id))) positions.delete(key);
      }
    },
    sizes() { bind(); return { views: views.size, positions: positions.size }; },
  };
}

export const navigationState = createNavigationState();

export function restorationTop(position: ScrollPosition, anchorTop: number | undefined, currentTop: number) {
  return Math.max(0, anchorTop === undefined ? position.top : currentTop + anchorTop - (position.offset ?? 0));
}

// A single pending restoration can be retried when content becomes available.
// A newer navigation, a user gesture or an access change permanently cancels it.
export function createScrollRestoration() {
  let ticket = 0;
  return {
    begin(owns: () => boolean) {
      const current = ++ticket;
      return (apply: () => void) => { if (current !== ticket || !owns()) return false; apply(); return true; };
    },
    cancel() { ticket++; },
  };
}

export function contentPhase(hasContent: boolean, loading: boolean, error: boolean) {
  return hasContent ? 'content' : loading ? 'loading' : error ? 'error' : 'empty';
}
