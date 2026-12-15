import { useEffect, useRef, useState } from 'react';

/**
 * Scroll-aware navigation visibility hook (Instagram-style auto-hide/reveal).
 * Uses requestAnimationFrame and a delta threshold so small accidental
 * movements never flicker, and only updates React state when visibility flips.
 */
export function useScrollNavVisibility(
  disabled: boolean,
  resetKey?: string
): boolean {
  const [visible, setVisible] = useState(true);
  const lastYRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    setVisible(true);
    lastYRef.current = typeof window !== 'undefined' ? window.scrollY : 0;
  }, [resetKey]);

  useEffect(() => {
    if (disabled) {
      setVisible(true);
      return undefined;
    }

    lastYRef.current = window.scrollY;

    const update = () => {
      rafRef.current = null;
      const currentY = Math.max(0, window.scrollY);
      const delta = currentY - lastYRef.current;

      if (currentY <= 24) {
        lastYRef.current = currentY;
        setVisible((prev) => (prev ? prev : true));
        return;
      }

      // Ignore small jitter (< 12px)
      if (Math.abs(delta) < 12) {
        return;
      }

      if (delta > 0 && currentY > 56) {
        setVisible((prev) => (prev ? false : prev));
      } else if (delta < 0) {
        setVisible((prev) => (prev ? prev : true));
      }

      lastYRef.current = currentY;
    };

    const onScroll = () => {
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(update);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, [disabled]);

  return visible;
}
