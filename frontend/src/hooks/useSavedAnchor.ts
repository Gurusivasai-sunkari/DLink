import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { createScrollAnchors } from '../services/scrollAnchors';
import { sessionBoundary } from '../services/sessionBoundary';

/** Preserve the visible anchor when a bounded Saved window drops rows above it. */
export function useSavedAnchor(ids: readonly string[]) {
  const pending = useRef<{ anchor?: string; offset?: number; owner: AbortSignal } | undefined>(undefined);
  const signature = ids.join('\u001f');
  useEffect(() => {
    const cancel = () => { pending.current = undefined; };
    window.addEventListener('wheel', cancel, { passive: true });
    window.addEventListener('touchstart', cancel, { passive: true });
    window.addEventListener('keydown', cancel);
    return () => {
      window.removeEventListener('wheel', cancel); window.removeEventListener('touchstart', cancel);
      window.removeEventListener('keydown', cancel);
    };
  }, []);
  useLayoutEffect(() => {
    const saved = pending.current;
    if (!saved || saved.owner.aborted || !saved.anchor) return;
    pending.current = undefined;
    const surface = document.querySelector<HTMLElement>('[data-navigation-surface]');
    if (!surface) return;
    const anchors = createScrollAnchors(surface);
    const node = anchors.find(saved.anchor);
    if (node) window.scrollTo({ top: window.scrollY + node.getBoundingClientRect().top - (saved.offset ?? 0), behavior: 'instant' });
    anchors.dispose();
  }, [signature]);
  return useCallback(() => {
    const surface = document.querySelector<HTMLElement>('[data-navigation-surface]');
    if (!surface) return;
    const anchors = createScrollAnchors(surface);
    pending.current = { ...anchors.visible(window.innerHeight), owner: sessionBoundary.capture().signal };
    anchors.dispose();
  }, []);
}
