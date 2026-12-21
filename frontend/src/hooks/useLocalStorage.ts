import { useEffect, useState } from 'react';
import { sessionBoundary } from '../services/sessionBoundary';
import { accountStorageKey, readSessionCollection, writeSessionCollection, subscribeSessionCollection } from '../services/sessionStoragePolicy';

export function useLocalStorage<T>(key: string, initialValue: T) {
  const [owner] = useState(() => sessionBoundary.capture());
  // Experiences are locally authored and have no server-backed collection.
  const persistentKey = key === 'dlink_v1_study_experiences'
    ? accountStorageKey('study-experiences', owner.viewer)
    : null;
  const [value, setValue] = useState<T>(() => {
    try {
      if (persistentKey) {
        const raw = window.localStorage.getItem(persistentKey);
        const data: unknown = raw ? JSON.parse(raw) : undefined;
        return Array.isArray(data) ? data as T : initialValue;
      }
      return (readSessionCollection(key) as T | undefined) ?? initialValue;
    } catch {
      return initialValue;
    }
  });

  useEffect(() => {
    if (persistentKey) return;
    return subscribeSessionCollection(key, () => {
      if (!owner.signal.aborted) setValue((readSessionCollection(key) as T | undefined) ?? initialValue);
    });
  }, [key, owner, persistentKey]);

  useEffect(() => {
    if (owner.signal.aborted) return;
    if (!persistentKey) {
      writeSessionCollection(key, value, owner.signal);
      return;
    }
    try {
      window.localStorage.setItem(persistentKey, JSON.stringify(value));
    } catch {
      // Storage can be disabled.
    }
  }, [key, owner, persistentKey, value]);

  return [value, setValue] as const;
}
