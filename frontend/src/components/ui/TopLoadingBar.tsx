import React, { useEffect, useRef, useState } from 'react';
import { loadingProgress } from '../../utils/loadingProgress';

interface TopLoadingBarProps {
  /** Additional external loading flags (e.g., checkingSession, backendLoading). */
  isLoading?: boolean;
}

/**
 * Minimal Reddit-style 2.5px top-edge loading progress bar.
 * Handles overlapping operations cleanly and avoids flickering on sub-100ms tasks.
 */
export const TopLoadingBar: React.FC<TopLoadingBarProps> = ({ isLoading = false }) => {
  const [trackedCount, setTrackedCount] = useState(0);
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);

  const active = isLoading || trackedCount > 0;
  const showDelayRef = useRef<number | null>(null);
  const hideDelayRef = useRef<number | null>(null);
  const trickleRef = useRef<number | null>(null);

  useEffect(() => {
    return loadingProgress.subscribe(setTrackedCount);
  }, []);

  useEffect(() => {
    // Remove initial HTML pre-hydration loader once React mounts
    const preloader = document.getElementById('dlink-initial-loader');
    if (preloader) {
      preloader.remove();
    }
  }, []);

  useEffect(() => {
    if (showDelayRef.current) window.clearTimeout(showDelayRef.current);
    if (hideDelayRef.current) window.clearTimeout(hideDelayRef.current);
    if (trickleRef.current) window.clearInterval(trickleRef.current);

    if (active) {
      showDelayRef.current = window.setTimeout(() => {
        setVisible(true);
        setProgress((p) => (p > 0.15 && p < 0.9 ? p : 0.22));
        trickleRef.current = window.setInterval(() => {
          setProgress((prev) => {
            if (prev >= 0.88) return prev;
            return Math.min(0.88, prev + (0.9 - prev) * 0.18);
          });
        }, 220);
      }, 90);
    } else if (visible) {
      setProgress(1);
      hideDelayRef.current = window.setTimeout(() => {
        setVisible(false);
        setProgress(0);
      }, 220);
    }

    return () => {
      if (showDelayRef.current) window.clearTimeout(showDelayRef.current);
      if (hideDelayRef.current) window.clearTimeout(hideDelayRef.current);
      if (trickleRef.current) window.clearInterval(trickleRef.current);
    };
  }, [active, visible]);

  if (!visible && progress === 0) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed top-0 left-0 right-0 z-[100] h-[2.5px] overflow-hidden"
    >
      <div
        className="h-full w-full origin-left bg-gradient-to-r from-[#3F4E42] via-[#526457] to-[#6366F1]"
        style={{
          transform: `scaleX(${progress})`,
          opacity: visible ? 1 : 0,
          transition:
            progress === 1
              ? 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease-out 80ms'
              : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease-out',
        }}
      />
    </div>
  );
};
