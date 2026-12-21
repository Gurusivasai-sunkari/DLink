import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

export interface FlickerTextHandle {
  playFlicker: () => void;
  cancelAndFill: () => void;
  resetFlicker: () => void;
}

interface FlickerTextProps {
  text: string;
  reducedMotion?: boolean;
  className?: string;
}

// Adapted from Originkit OutlineFillText (Flicker Text):
// - Controlled imperatively by MoreThanFeedSection's master timeline (no internal IntersectionObserver)
// - Letter stroke flicker only (1.8px #00584E, intensity 7, 1.25s duration), settling to solid filled
export const FlickerText = forwardRef<FlickerTextHandle, FlickerTextProps>(
  ({ text, reducedMotion = false, className = '' }, ref) => {
    const [flickerLetters, setFlickerLetters] = useState<Set<number>>(new Set());
    const timersRef = useRef<number[]>([]);
    const hasPlayedRef = useRef(false);

    const clearAllTimers = () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };

    useEffect(() => clearAllTimers, []);

    useEffect(() => {
      if (reducedMotion) {
        clearAllTimers();
        setFlickerLetters(new Set());
        hasPlayedRef.current = true;
      }
    }, [reducedMotion]);

    useImperativeHandle(
      ref,
      () => ({
        playFlicker: () => {
          if (reducedMotion || hasPlayedRef.current) return;
          hasPlayedRef.current = true;
          clearAllTimers();
          setFlickerLetters(new Set());

          const chars = text.split('');
          const nonSpaceIndices = chars.reduce<number[]>((acc, c, i) => {
            if (c.trim() !== '') acc.push(i);
            return acc;
          }, []);
          if (nonSpaceIndices.length === 0) return;

          const totalMs = 1250; // 1.25s
          const intensity = 7; // 6-8 range
          const cycleDuration = Math.round(1000 * Math.pow(50 / 1000, (intensity - 1) / 19));
          const sub1 = Math.round(cycleDuration / 3);
          const sub2 = Math.round((2 * cycleDuration) / 3);

          let cursor = 0;
          while (cursor < totalMs) {
            const t1 = cursor;
            const tFill = cursor + sub1;
            const t2 = cursor + sub2;
            const slot: { sel: Set<number> } = { sel: new Set() };

            timersRef.current.push(
              window.setTimeout(() => {
                const count = Math.min(nonSpaceIndices.length, Math.floor(Math.random() * 2) + 1);
                const shuffled = [...nonSpaceIndices].sort(() => Math.random() - 0.5);
                slot.sel = new Set(shuffled.slice(0, count));
                setFlickerLetters(slot.sel);
              }, t1)
            );

            if (tFill < totalMs) {
              timersRef.current.push(window.setTimeout(() => setFlickerLetters(new Set()), tFill));
            }
            if (t2 < totalMs) {
              timersRef.current.push(window.setTimeout(() => setFlickerLetters(slot.sel), t2));
            }

            cursor += cycleDuration;
          }

          timersRef.current.push(
            window.setTimeout(() => {
              setFlickerLetters(new Set());
            }, totalMs)
          );
        },
        cancelAndFill: () => {
          clearAllTimers();
          setFlickerLetters(new Set());
        },
        resetFlicker: () => {
          clearAllTimers();
          setFlickerLetters(new Set());
          hasPlayedRef.current = false;
        },
      }),
      [reducedMotion, text]
    );

    const chars = text.split('');

    return (
      <span
        className={className}
        data-flicker-active={flickerLetters.size > 0 ? 'true' : 'false'}
      >
        {chars.map((char, idx) => {
          const isFlickering = !reducedMotion && char.trim() !== '' && flickerLetters.has(idx);
          return (
            <span
              key={idx}
              style={
                isFlickering
                  ? {
                      color: 'transparent',
                      WebkitTextFillColor: 'transparent',
                      WebkitTextStroke: '1.8px #00584E',
                    }
                  : undefined
              }
            >
              {char}
            </span>
          );
        })}
      </span>
    );
  }
);

FlickerText.displayName = 'FlickerText';
