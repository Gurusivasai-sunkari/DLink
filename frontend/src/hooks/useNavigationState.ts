import { useCallback, useLayoutEffect, useRef, useSyncExternalStore, type SetStateAction } from 'react';
import { createScrollRestoration, navigationState, restorationTop, type ScrollPosition } from '../services/navigationState';
import { sessionBoundary } from '../services/sessionBoundary';
import { createScrollAnchors } from '../services/scrollAnchors';

export function useViewState<T>(key: string, initial: T): [T, (next: SetStateAction<T>) => void] {
  const owner = useRef(sessionBoundary.capture().signal);
  const value = useSyncExternalStore(navigationState.subscribe, () => navigationState.get(key, initial));
  const set = useCallback((next: SetStateAction<T>) => {
    if (owner.current.aborted) return;
    const previous = navigationState.get(key, initial);
    navigationState.set(key, typeof next === 'function' ? (next as (value: T) => T)(previous) : next);
  }, [key, initial]);
  return [value, set];
}

export function useNavigationScroll(route: string | null, scope: string, ready: boolean) {
  const selection = useSyncExternalStore(navigationState.subscribe, () => navigationState.signature(scope));
  const key = route === null ? null : JSON.stringify([route, selection]);
  const controller = useRef(createScrollRestoration());
  const pending = useRef<(() => void) | null>(null);
  const readyRef = useRef(ready);
  readyRef.current = ready;
  useLayoutEffect(() => {
    if (key === null) return;
    const surface = document.querySelector<HTMLElement>('[data-navigation-surface]');
    if (!surface) return;
    const previousRestoration = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    const saved = navigationState.position(key);
    const anchors = createScrollAnchors(surface);
    const apply = controller.current.begin(navigationState.capture());
    let restoring = true;
    let frame = 0;
    let resizeAttempts = 0;
    let observer: ResizeObserver | undefined;
    const snapshot = () => {
      if (restoring) return;
      const top = window.scrollY;
      const position: ScrollPosition = { top, ...anchors.visible(window.innerHeight) };
      navigationState.save(key, position);
    };
    const finish = () => { restoring = false; pending.current = null; observer?.disconnect(); snapshot(); };
    const restore = () => {
      const target = saved ?? { top: 0 };
      const anchor = target.anchor ? anchors.find(target.anchor) : undefined;
      const top = restorationTop(target, anchor?.getBoundingClientRect().top, window.scrollY);
      if (!apply(() => window.scrollTo({ top, behavior: 'instant' }))) { finish(); return; }
      if (Math.abs(window.scrollY - top) < 2 && (!saved?.anchor || anchor || readyRef.current)) finish();
    };
    pending.current = () => { anchors.invalidate(); restore(); };
    restore(); // Layout effect runs before paint, including cached-page returns.
    if (restoring && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        if (!restoring) return;
        anchors.invalidate();
        restore();
        if (++resizeAttempts >= 4 && readyRef.current) finish();
      });
      observer.observe(surface);
    }
    const scroll = () => { if (!frame && !restoring) frame = requestAnimationFrame(() => { frame = 0; snapshot(); }); };
    const interrupt = (event: Event) => {
      if (event instanceof KeyboardEvent && !['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) { snapshot(); return; }
      controller.current.cancel(); finish();
    };
    const capture = () => snapshot();
    window.addEventListener('scroll', scroll, { passive: true });
    window.addEventListener('wheel', interrupt, { passive: true });
    window.addEventListener('touchstart', interrupt, { passive: true });
    window.addEventListener('keydown', interrupt);
    window.addEventListener('pointerdown', capture, true);
    return () => {
      controller.current.cancel(); pending.current = null; observer?.disconnect(); anchors.dispose(); cancelAnimationFrame(frame);
      window.removeEventListener('scroll', scroll); window.removeEventListener('wheel', interrupt);
      window.removeEventListener('touchstart', interrupt); window.removeEventListener('keydown', interrupt);
      window.removeEventListener('pointerdown', capture, true);
      window.history.scrollRestoration = previousRestoration;
    };
  }, [key]);
  useLayoutEffect(() => { pending.current?.(); }, [key, ready]);
}
