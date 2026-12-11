import React, { useEffect, useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';

interface GlassComposerPopoverProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  anchorRect?: DOMRect | null;
  children: React.ReactNode;
}

const COLS = 13;
const ROWS = 7;

/** 1 around the middle of the grid, falling to 0 at its edge. */
const fade = (col: number, row: number) => {
  const distance = Math.hypot(
    (col - (COLS - 1) / 2) / (COLS / 2),
    (row - (ROWS - 1) / 2) / (ROWS / 2)
  );
  return Math.min(1, Math.max(0, (1 - distance) / 0.45));
};

export const GlassComposerPopover: React.FC<GlassComposerPopoverProps> = ({
  open,
  onClose,
  title,
  subtitle,
  anchorRect,
  children,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const transformOrigin = useMemo(() => {
    if (!anchorRect || typeof window === 'undefined') return 'center center';
    const isMobile = window.innerWidth < 640;
    if (isMobile) return 'center center';
    const cx = anchorRect.left + anchorRect.width / 2;
    const cy = anchorRect.top + anchorRect.height / 2;
    const xOrigin = cx > window.innerWidth * 0.55 ? 'right' : cx < window.innerWidth * 0.45 ? 'left' : 'center';
    const yOrigin = cy < window.innerHeight * 0.45 ? 'top' : cy > window.innerHeight * 0.65 ? 'bottom' : 'center';
    return `${yOrigin} ${xOrigin}`;
  }, [anchorRect]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 backdrop-blur-[2px] p-3"
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <div className="relative isolate flex items-center justify-center">
            {/* 13 x 7 radial-faded fine hairline grid behind the open composer */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-1/2 -z-10 grid -translate-x-1/2 -translate-y-1/2 grid-cols-[repeat(13,40px)]"
            >
              {Array.from({ length: COLS * ROWS }, (_, i) => (
                <span
                  key={i}
                  className="relative size-10"
                  style={{ opacity: fade(i % COLS, Math.floor(i / COLS)) }}
                >
                  <span
                    className="absolute inset-x-0 top-0 h-px"
                    style={{ backgroundColor: 'rgba(0, 0, 0, 0.08)' }}
                  />
                  <span
                    className="absolute inset-y-0 left-0 w-px"
                    style={{ backgroundColor: 'rgba(0, 0, 0, 0.08)' }}
                  />
                </span>
              ))}
            </div>

            {/* Frosted liquid-glass unfolding composer card */}
            <motion.div
              initial={{ scale: 0.84, opacity: 0, borderRadius: 999 }}
              animate={{ scale: 1, opacity: 1, borderRadius: 26 }}
              exit={{ scale: 0.84, opacity: 0, borderRadius: 999 }}
              transition={{ type: 'spring', stiffness: 400, damping: 25, mass: 0.75 }}
              style={{ transformOrigin }}
              className="w-[calc(100vw-1.5rem)] max-w-[460px] max-h-[85dvh] overflow-y-auto rounded-[26px] bg-white/92 backdrop-blur-2xl border border-black/[0.09] shadow-[0_24px_60px_rgba(24,24,27,0.16),inset_0_1px_0_rgba(255,255,255,0.95)] p-5"
            >
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="min-w-0">
                  <h2 className="font-display text-base font-bold text-[#18181B] leading-snug">
                    {title}
                  </h2>
                  {subtitle && (
                    <p className="mt-0.5 text-xs text-[#71717A] leading-relaxed">
                      {subtitle}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close composer"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/[0.05] text-[#52525B] hover:bg-black/[0.1] hover:text-[#18181B] transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {children}
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default GlassComposerPopover;
