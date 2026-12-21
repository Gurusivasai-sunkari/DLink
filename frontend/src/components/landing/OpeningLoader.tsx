import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

interface OpeningLoaderProps {
  onComplete: () => void;
  skip?: boolean;
}

const INTRO_SESSION_KEY = 'dlink_intro_seen_v1';

export function shouldSkipOpeningLoader(): boolean {
  try {
    if (typeof window === 'undefined') return true;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return true;
    if (window.location.hash && window.location.hash.length > 1) return true;
    const search = window.location.search;
    if (/[?&](code|error|state|id_token)=/i.test(search)) return true;
    const navEntries = performance.getEntriesByType?.('navigation') as
      | PerformanceNavigationTiming[]
      | undefined;
    if (navEntries?.[0]?.type === 'back_forward') return true;
    if (window.sessionStorage?.getItem(INTRO_SESSION_KEY) === '1') return true;
  } catch {
    return true;
  }
  return false;
}

export function markOpeningLoaderSeen(): void {
  try {
    window.sessionStorage?.setItem(INTRO_SESSION_KEY, '1');
  } catch {
    // Ignore storage errors
  }
}

const INK = '#03594E';
const CREAM = '#FAF8F4';

export const OpeningLoader: React.FC<OpeningLoaderProps> = ({ onComplete, skip = false }) => {
  const [visible, setVisible] = useState(!skip);
  const [mintSweep, setMintSweep] = useState(false);

  useEffect(() => {
    if (skip || !visible) {
      onComplete();
      return;
    }

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const finish = () => {
      markOpeningLoaderSeen();
      document.body.style.overflow = prevOverflow;
      setVisible(false);
      onComplete();
    };

    // Total ~1.45s: letters rise 0-0.65s, hold settled 0.65-1.05s, mint sweep 1.05-1.48s
    const tSweep = window.setTimeout(() => setMintSweep(true), 1020);
    const tDone = window.setTimeout(finish, 1480);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        window.clearTimeout(tSweep);
        window.clearTimeout(tDone);
        finish();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(tSweep);
      window.clearTimeout(tDone);
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [skip, visible, onComplete]);

  if (!visible) return null;

  const handleSkip = () => {
    markOpeningLoaderSeen();
    document.body.style.overflow = '';
    setVisible(false);
    onComplete();
  };

  return (
    <AnimatePresence>
      <motion.div
        key="dl-opening-loader"
        role="dialog"
        aria-label="DLink opening animation"
        onClick={handleSkip}
        initial={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[120] flex flex-col justify-end overflow-hidden select-none cursor-pointer"
        style={{
          backgroundColor: '#F5BBFC',
          paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
        }}
      >
        {/* Wordmark anchored at viewport bottom (~96vw), upper half lilac & empty */}
        <motion.div
          animate={mintSweep ? { y: '-22vh', opacity: 0 } : { y: 0, opacity: 1 }}
          transition={{ duration: 0.44, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto w-[96vw] pb-1 sm:pb-2"
        >
          <svg
            viewBox="0 0 1120 225"
            className="w-full h-auto block overflow-visible"
            aria-label="DEALINGS"
            role="img"
          >
            {/* D + peeking cream mascot + grip + emphasis marks */}
            <g transform="translate(8, 22)">
              <motion.g
                initial={{ scale: 0, opacity: 0 }}
                animate={{ scale: [0, 1.15, 1], opacity: 1 }}
                transition={{ duration: 0.25, delay: 0.08 }}
                style={{ transformOrigin: '36px 26px' }}
              >
                <line x1="18" y1="22" x2="29" y2="32" stroke={INK} strokeWidth="9" strokeLinecap="round" />
                <line x1="42" y1="10" x2="45" y2="25" stroke={INK} strokeWidth="9" strokeLinecap="round" />
              </motion.g>

              <motion.g
                initial={{ x: 26, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
              >
                <path
                  d="M92 52 C82 50 76 47 73 36 C71 27 62 30 57 38 C52 46 49 50 43 52 C20 59 10 82 12 108 C14 134 34 152 64 152 L92 152 Z"
                  fill={CREAM}
                  stroke={INK}
                  strokeWidth="8"
                  strokeLinejoin="round"
                />
                <motion.g
                  animate={{ scaleY: [1, 0.08, 1] }}
                  transition={{ duration: 0.18, delay: 0.34 }}
                  style={{ transformOrigin: '58px 97px' }}
                >
                  <ellipse cx="47" cy="100" rx="6.5" ry="10.5" transform="rotate(-14 47 100)" fill={INK} />
                  <ellipse cx="68" cy="91" rx="6.5" ry="10.5" transform="rotate(-14 68 91)" fill={INK} />
                </motion.g>
              </motion.g>

              <motion.path
                initial={{ y: 210 }}
                animate={{ y: [210, -8, 0] }}
                transition={{ duration: 0.42, delay: 0.04, ease: [0.22, 1, 0.36, 1] }}
                d="M88 22 H122 C164 22 192 52 192 98 C192 144 164 174 122 174 H88 V22 Z"
                fill={INK}
              />

              <motion.path
                initial={{ scale: 0.5, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ duration: 0.24, delay: 0.16 }}
                d="M90 112 C75 112 70 120 70 130 C70 136 72 140 76 142 C71 144 70 149 72 154 C74 159 80 162 88 162 C96 162 102 157 102 151 C102 147 98 145 93 145 H88 M90 127 H98 C102 127 103 132 99 134 M90 141 H98"
                fill={CREAM}
                stroke={INK}
                strokeWidth="7.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>

            {/* Staggered letters E A L I N G S (35-45ms offsets, ~8px lift overshoot, settle) */}
            {[
              { ch: 'E', x: 220, delay: 0.08 },
              { ch: 'A', x: 345, delay: 0.12 },
              { ch: 'L', x: 485, delay: 0.16 },
              { ch: 'I', x: 600, delay: 0.20 },
              { ch: 'N', x: 675, delay: 0.24 },
              { ch: 'G', x: 825, delay: 0.28 },
              { ch: 'S', x: 970, delay: 0.32 },
            ].map(({ ch, x, delay }) => (
              <g key={ch} clipPath="inset(-20px 0 0 0)">
                <motion.text
                  x={x}
                  y="196"
                  fill={INK}
                  fontFamily="'Archivo Black', 'Syne', system-ui, sans-serif"
                  fontWeight="900"
                  fontSize="182"
                  letterSpacing="-8"
                  initial={{ y: 230 }}
                  animate={{ y: [230, -8, 0] }}
                  transition={{
                    duration: 0.42,
                    delay,
                    times: [0, 0.72, 1],
                    ease: [0.22, 1, 0.36, 1],
                  }}
                >
                  {ch}
                </motion.text>
              </g>
            ))}
          </svg>
        </motion.div>

        {/* Mint upward sweep */}
        <motion.div
          aria-hidden="true"
          initial={{ y: '100%' }}
          animate={mintSweep ? { y: '0%' } : { y: '100%' }}
          transition={{ duration: 0.46, ease: [0.22, 1, 0.36, 1] }}
          className="absolute inset-0 z-10 pointer-events-none"
          style={{ backgroundColor: '#82EDA7' }}
        />
      </motion.div>
    </AnimatePresence>
  );
};
