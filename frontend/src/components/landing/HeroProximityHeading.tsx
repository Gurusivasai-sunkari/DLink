import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';

interface HeroProximityHeadingProps {
  reducedMotion?: boolean;
  motionPaused?: boolean;
  entranceReady?: boolean;
}

interface GlyphNode {
  el: HTMLSpanElement;
  cx: number;
  cy: number;
  factor: number;
  lastWeight: number;
}

const REST_WEIGHT = 900;
const NEAR_WEIGHT = 720;

export const HeroProximityHeading: React.FC<HeroProximityHeadingProps> = ({
  reducedMotion = false,
  motionPaused = false,
  entranceReady = true,
}) => {
  const h1Ref = useRef<HTMLHeadingElement>(null);
  const glyphsRef = useRef<GlyphNode[]>([]);
  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });
  const radiusRef = useRef(130);
  const rafRef = useRef<number>(0);
  const lastTimeRef = useRef<number | null>(null);
  const [finePointer, setFinePointer] = useState(false);
  const [entranceSettled, setEntranceSettled] = useState(reducedMotion);

  const lines = useMemo(
    () => [
      { text: 'YOUR LIFE,', className: 'block' },
      { text: 'FROM FIRST CLASS', className: 'hidden sm:block' },
      { text: 'FROM FIRST', className: 'block sm:hidden' },
      { text: 'CLASS TO', className: 'block sm:hidden' },
      { text: 'TO ', className: 'hidden sm:inline' },
      { text: 'LAST CHAI.', className: 'inline' },
    ],
    []
  );

  useEffect(() => {
    const mq = window.matchMedia?.('(pointer: fine) and (hover: hover)');
    const sync = () => setFinePointer(Boolean(mq?.matches));
    sync();
    mq?.addEventListener?.('change', sync);
    return () => mq?.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => {
    if (reducedMotion) {
      setEntranceSettled(true);
      return;
    }
    if (!entranceReady) return;
    const t = window.setTimeout(() => setEntranceSettled(true), 780);
    return () => window.clearTimeout(t);
  }, [entranceReady, reducedMotion]);

  const trackingEnabled = finePointer && !reducedMotion && !motionPaused && entranceSettled;

  useEffect(() => {
    const h1 = h1Ref.current;
    if (!h1 || !trackingEnabled) {
      glyphsRef.current.forEach((g) => {
        g.factor = 0;
        g.lastWeight = REST_WEIGHT;
        g.el.style.fontVariationSettings = `"wght" ${REST_WEIGHT}`;
        g.el.style.fontWeight = String(REST_WEIGHT);
      });
      return;
    }

    let cachedH1Rect = h1.getBoundingClientRect();

    const cacheCenters = () => {
      cachedH1Rect = h1.getBoundingClientRect();
      const spans = Array.from(h1.querySelectorAll<HTMLSpanElement>('[data-prox-glyph="true"]'));
      const computedSize = parseFloat(getComputedStyle(h1).fontSize) || 100;
      radiusRef.current = Math.max(90, Math.min(170, computedSize * 1.2));

      // Lock natural width slots first so weight changes never reflow line widths
      const visible = spans.filter((el) => el.offsetParent !== null);
      visible.forEach((el) => {
        el.style.width = '';
        el.style.fontVariationSettings = `"wght" ${REST_WEIGHT}`;
        el.style.fontWeight = String(REST_WEIGHT);
      });

      const rects = visible.map((el) => el.getBoundingClientRect());
      glyphsRef.current = visible.map((el, idx) => {
        const r = rects[idx];
        el.style.width = `${r.width.toFixed(2)}px`;
        return {
          el,
          cx: r.left + r.width / 2,
          cy: r.top + r.height / 2,
          factor: 0,
          lastWeight: REST_WEIGHT,
        };
      });
    };

    document.fonts?.ready?.then(cacheCenters);
    cacheCenters();

    const startLoop = () => {
      if (rafRef.current) return;
      lastTimeRef.current = null;
      rafRef.current = window.requestAnimationFrame(tick);
    };

    const tick = (now: number) => {
      rafRef.current = 0;
      if (document.hidden) {
        lastTimeRef.current = null;
        return;
      }
      const h1Rect = cachedH1Rect;
      if (h1Rect.bottom < 0 || h1Rect.top > window.innerHeight) {
        pointerRef.current.active = false;
      }

      if (lastTimeRef.current === null) lastTimeRef.current = now;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTimeRef.current) / 1000));
      lastTimeRef.current = now;

      const { x: px, y: py, active } = pointerRef.current;
      const radius = radiusRef.current;
      let anyMoving = false;

      for (const g of glyphsRef.current) {
        const distance = Math.hypot(px - g.cx, py - g.cy);
        const p = active ? Math.max(0, 1 - distance / radius) : 0;
        const target = p * p * (3 - 2 * p);
        const tau = target > g.factor ? 0.07 : 0.14;
        const next = g.factor + (target - g.factor) * (1 - Math.exp(-dt / tau));
        g.factor = Math.abs(next - target) < 0.003 && target === 0 ? 0 : next;

        const weight = Math.round(REST_WEIGHT + (NEAR_WEIGHT - REST_WEIGHT) * g.factor);
        if (weight !== g.lastWeight) {
          g.lastWeight = weight;
          g.el.style.fontVariationSettings = `"wght" ${weight}`;
          g.el.style.fontWeight = String(weight);
        }
        if (g.factor > 0.003) anyMoving = true;
      }

      if (anyMoving || active) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        lastTimeRef.current = null;
      }
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const r = h1.getBoundingClientRect();
      const pad = radiusRef.current;
      const inside =
        e.clientX >= r.left - pad &&
        e.clientX <= r.right + pad &&
        e.clientY >= r.top - pad &&
        e.clientY <= r.bottom + pad;
      pointerRef.current = { x: e.clientX, y: e.clientY, active: inside };
      if (inside || glyphsRef.current.some((g) => g.factor > 0)) {
        startLoop();
      }
    };

    const onReset = () => {
      pointerRef.current.active = false;
      if (glyphsRef.current.some((g) => g.factor > 0)) {
        startLoop();
      }
    };

    const onViewportChange = () => {
      cacheCenters();
      onReset();
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('blur', onReset);
    window.addEventListener('scroll', onViewportChange, { passive: true });
    window.addEventListener('resize', onViewportChange, { passive: true });
    document.addEventListener('mouseleave', onReset);

    return () => {
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('blur', onReset);
      window.removeEventListener('scroll', onViewportChange);
      window.removeEventListener('resize', onViewportChange);
      document.removeEventListener('mouseleave', onReset);
    };
  }, [trackingEnabled]);

  const renderGlyphs = (text: string, prefix: string) =>
    Array.from(text).map((ch, idx) =>
      ch === ' ' ? (
        <span key={`${prefix}-${idx}`}> </span>
      ) : (
        <span
          key={`${prefix}-${idx}`}
          data-prox-glyph="true"
          className="inline-block text-center"
          style={{ fontVariationSettings: `"wght" ${REST_WEIGHT}`, fontWeight: REST_WEIGHT }}
        >
          {ch}
        </span>
      )
    );

  const renderLineMask = (children: React.ReactNode, delay: number, className = 'block') => (
    <span className={`${className} overflow-hidden py-[0.06em]`}>
      <motion.span
        className="block"
        initial={reducedMotion ? false : { y: '0.5em', opacity: 0 }}
        animate={entranceReady ? { y: 0, opacity: 1 } : { y: '0.5em', opacity: 0 }}
        transition={{ duration: reducedMotion ? 0 : 0.6, delay: reducedMotion ? 0 : delay, ease: [0.22, 1, 0.36, 1] }}
      >
        {children}
      </motion.span>
    </span>
  );

  return (
    <h1
      ref={h1Ref}
      className="dl-display mx-auto w-full max-w-[1380px] text-center text-[clamp(2.55rem,7.4vw,7.25rem)] leading-[0.91] tracking-[-0.035em]"
    >
      <span className="sr-only">Your life, from first class to last chai.</span>
      <span aria-hidden="true">
        {renderLineMask(renderGlyphs(lines[0].text, 'l0'), 0.0, lines[0].className)}
        {renderLineMask(renderGlyphs(lines[1].text, 'l1'), 0.08, lines[1].className)}
        {renderLineMask(renderGlyphs(lines[2].text, 'l2'), 0.08, lines[2].className)}
        {renderLineMask(renderGlyphs(lines[3].text, 'l3'), 0.16, lines[3].className)}
        {renderLineMask(
          <>
            <span className={lines[4].className}>{renderGlyphs(lines[4].text, 'l4')}</span>
            <span className={lines[5].className}>{renderGlyphs(lines[5].text, 'l5')}</span>
          </>,
          0.16,
          'block whitespace-nowrap'
        )}
      </span>
    </h1>
  );
};
