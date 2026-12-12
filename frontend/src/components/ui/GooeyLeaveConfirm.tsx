import React, { useEffect, useId, useRef, useState } from 'react';
import { motion } from 'framer-motion';

export interface GooeyLeaveConfirmProps {
  communityName: string;
  onConfirmLeave: () => Promise<void> | void;
  size?: number;
  expandMs?: number;
  collapseMs?: number;
  pillColor?: string;
  topColor?: string;
  edgeColor?: string;
  accent?: string;
  cancelColor?: string;
  cancelHoverColor?: string;
  confirmText?: string;
  cancelText?: string;
}

export const GooeyLeaveConfirm: React.FC<GooeyLeaveConfirmProps> = ({
  communityName,
  onConfirmLeave,
  size = 38,
  expandMs = 480,
  collapseMs = 420,
  pillColor = '#FFFFFF',
  topColor = '#FFFFFF',
  edgeColor = 'rgba(24,24,27,0.12)',
  accent = '#DC2626',
  cancelColor = '#18181B',
  cancelHoverColor = '#ECE9E2',
  confirmText = 'Leave',
  cancelText = 'Cancel',
}) => {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [cancelHovered, setCancelHovered] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isNarrow, setIsNarrow] = useState(
    typeof window !== 'undefined' ? window.innerWidth < 420 : false
  );

  const rootRef = useRef<HTMLDivElement | null>(null);
  const filterId = `goo-${useId().replace(/:/g, '')}`;

  useEffect(() => {
    const onResize = () => setIsNarrow(window.innerWidth < 420);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node) && !leaving) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !leaving) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, leaving]);

  const containerW = isNarrow ? 172 : 196;
  const containerH = isNarrow ? 44 : 48;
  const pillH = size;
  const pillW = isNarrow ? 76 : 86;
  const gap = isNarrow ? 8 : 10;
  const durationSec = (open ? expandMs : collapseMs) / 1000;

  const handleConfirm = async () => {
    if (leaving) return;
    setLeaving(true);
    setError(null);
    try {
      await onConfirmLeave();
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to leave community.');
    } finally {
      setLeaving(false);
    }
  };

  return (
    <div
      ref={rootRef}
      className="relative select-none"
      style={{ width: containerW, height: containerH }}
    >
      {/* Hidden SVG Gooey Metaball Filter */}
      <svg width="0" height="0" className="absolute pointer-events-none" aria-hidden="true">
        <defs>
          <filter id={filterId} colorInterpolationFilters="sRGB">
            <feGaussianBlur in="SourceGraphic" stdDeviation="5.5" result="blur" />
            <feColorMatrix
              in="blur"
              mode="matrix"
              values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -10"
              result="goo"
            />
            <feComposite in="SourceGraphic" in2="goo" operator="atop" />
          </filter>
        </defs>
      </svg>

      {/* Gooey metaball background layer */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ filter: `url(#${filterId})` }}
      >
        {/* Left Pill (Leave) — slides left out of the right-anchored circle */}
        <motion.div
          initial={false}
          animate={{
            x: open ? containerW - (pillW * 2 + gap) : containerW - size,
            width: open ? pillW : size,
            opacity: open ? 1 : 0.96,
          }}
          transition={{
            duration: durationSec,
            ease: open ? [0.22, 1.18, 0.36, 1] : [0.4, 0, 0.2, 1],
          }}
          style={{
            position: 'absolute',
            top: (containerH - pillH) / 2,
            height: pillH,
            borderRadius: 999,
            backgroundColor: pillColor,
            boxShadow: `0 0 0 1px ${edgeColor}`,
          }}
        />

        {/* Right Pill (Cancel / Closed Circle) */}
        <motion.div
          initial={false}
          animate={{
            x: open ? containerW - pillW : containerW - size,
            width: open ? pillW : size,
          }}
          transition={{
            duration: durationSec,
            ease: open ? [0.22, 1.18, 0.36, 1] : [0.4, 0, 0.2, 1],
          }}
          style={{
            position: 'absolute',
            top: (containerH - pillH) / 2,
            height: pillH,
            borderRadius: 999,
            backgroundColor: open && cancelHovered ? cancelHoverColor : topColor,
            boxShadow: `0 0 0 1px ${edgeColor}`,
          }}
        />
      </div>

      {/* Crisp interactive layer (never blurred by the SVG goo filter) */}
      {!open ? (
        <button
          type="button"
          onClick={() => {
            setError(null);
            setOpen(true);
          }}
          aria-label={`Leave ${communityName}`}
          aria-expanded={false}
          title="Leave community"
          style={{
            position: 'absolute',
            right: 0,
            top: (containerH - size) / 2,
            width: size,
            height: size,
            color: accent,
          }}
          className="flex items-center justify-center rounded-full shadow-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40 cursor-pointer"
        >
          {/* Door-with-exit-arrow icon */}
          <svg
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
            <polyline points="16 17 21 12 16 7" />
            <line x1="21" y1="12" x2="9" y2="12" />
          </svg>
        </button>
      ) : (
        <div
          className="absolute inset-0 flex items-center justify-end"
          style={{ gap }}
        >
          <motion.button
            type="button"
            disabled={leaving}
            onClick={handleConfirm}
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.2, delay: 0.14 }}
            style={{
              width: pillW,
              height: pillH,
              color: accent,
            }}
            className="flex items-center justify-center rounded-full text-xs font-bold hover:bg-rose-50/70 disabled:opacity-60 transition-colors cursor-pointer"
          >
            {leaving ? '...' : confirmText}
          </motion.button>

          <motion.button
            type="button"
            disabled={leaving}
            onMouseEnter={() => setCancelHovered(true)}
            onMouseLeave={() => setCancelHovered(false)}
            onClick={() => {
              setError(null);
              setCancelHovered(false);
              setOpen(false);
            }}
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.2, delay: 0.14 }}
            style={{
              width: pillW,
              height: pillH,
              color: cancelColor,
            }}
            className="flex items-center justify-center rounded-full text-xs font-semibold disabled:opacity-60 transition-colors cursor-pointer"
          >
            {cancelText}
          </motion.button>
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="absolute right-0 top-full mt-1.5 whitespace-nowrap rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 shadow-xs"
        >
          {error}
        </p>
      )}
    </div>
  );
};

export default GooeyLeaveConfirm;
