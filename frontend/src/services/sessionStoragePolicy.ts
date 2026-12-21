import { sessionBoundary } from './sessionBoundary';

const legacyLocalKeys = [
  'dlink_user', 'dlink_v1_posts', 'dlink_v1_communities', 'dlink_v1_messages',
  'dlink_v1_keywords', 'dlink_v1_audit_logs', 'dlink_v1_students', 'dlink_v1_appeals',
  'dlink_v1_doubts', 'dlink_v1_notes', 'dlink_v1_open_mic', 'dlink_v1_notifications',
  'dlink_v1_reports', 'dlink_v1_blocked', 'dlink_v1_searches', 'dlink_v1_qotd',
  'dlink_v1_qotd_home', 'dlink_v1_qotd_suggestions', 'dlink_v1_battles',
  'dlink_v1_battle_suggestions', 'dlink_v1_memes', 'dlink_v1_campus_shots',
  'dlink_v1_study_experiences', 'dlink_funzone_seen_ids',
];

export function purgeLegacyUserStorage(storage: Pick<Storage, 'removeItem'>) {
  for (const key of legacyLocalKeys) {
    try {
      storage.removeItem(key);
    } catch {
      // Storage can be disabled, including in private browsing.
    }
  }
}

const collections = new Map<string, unknown>();
const collectionListeners = new Map<string, Set<() => void>>();
export function subscribeSessionCollection(key: string, listener: () => void) {
  let listeners = collectionListeners.get(key);
  if (!listeners) collectionListeners.set(key, listeners = new Set());
  listeners.add(listener);
  return () => { listeners.delete(listener); if (!listeners.size) collectionListeners.delete(key); };
}
let collectionsOwner: AbortSignal | undefined;

function useOwner(signal: AbortSignal) {
  if (collectionsOwner === signal) return;
  collections.clear();
  collectionsOwner = signal;
  signal.addEventListener('abort', () => {
    collections.clear();
    collectionsOwner = undefined;
  }, { once: true });
}

export function readSessionCollection(key: string): unknown {
  useOwner(sessionBoundary.capture().signal);
  return collections.get(key);
}

export function writeSessionCollection(key: string, value: unknown, signal = sessionBoundary.capture().signal) {
  if (signal.aborted) return;
  useOwner(signal);
  if (collections.get(key) === value) return;
  collections.set(key, value);
  collectionListeners.get(key)?.forEach((listener) => listener());
}

export function accountStorageKey(kind: 'study-experiences' | 'saved-note-ids', viewer?: string) {
  return viewer ? `dlink:account:${encodeURIComponent(viewer)}:${kind}` : null;
}

export function readSavedNoteIds() {
  const key = accountStorageKey('saved-note-ids', sessionBoundary.capture().viewer);
  if (!key) return [];
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function writeSavedNoteIds(ids: Set<string>) {
  const key = accountStorageKey('saved-note-ids', sessionBoundary.capture().viewer);
  if (!key) return;
  try {
    window.localStorage.setItem(key, JSON.stringify([...ids]));
  } catch {
    // Saving still works within the active session.
  }
}
