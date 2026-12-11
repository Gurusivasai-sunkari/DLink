import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { animate, motion, useReducedMotion } from 'framer-motion';

interface BurstEmoji {
  id: number;
  emoji: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  age: number;
  bounced: boolean;
  el: HTMLSpanElement | null;
}

const MAX_ACTIVE_EMOJIS = 30;
const COOLDOWN_MS = 1200;
const MAX_LIFETIME_SEC = 1.8;
const FADE_START_SEC = 1.25;

export interface MobileHapticsProps {
  label?: string;
  paddingX?: number;
  paddingY?: number;
  radius?: number;
  shakeIntensity?: number;
  objectColor?: string;
  textColor?: string;
  border?: string;
  emojis?: string;
  burstCount?: number;
  power?: number;
  spread?: number;
  gravity?: number;
  autoBurst?: boolean;
  autoBurstInterval?: number;
  onClick?: () => void;
  hubRef?: React.RefObject<HTMLDivElement | null>;
  sectionRef?: React.RefObject<HTMLElement | null>;
}

export const MobileHaptics: React.FC<MobileHapticsProps> = ({
  label = "Let's Deal",
  paddingX = 36,
  paddingY = 16,
  radius = 20,
  shakeIntensity = 5,
  objectColor = '#161619',
  textColor = '#FFFFFF',
  border = '1px solid rgba(184, 255, 59, 0.45)',
  emojis = '🎓,🔥,✨,💬,🚀,⚡,🙌,💡,🎉',
  burstCount = 12,
  power = 13,
  spread = 65,
  gravity = 3.5,
  autoBurst = false,
  onClick,
  hubRef,
  sectionRef,
}) => {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const particlesRef = useRef<BurstEmoji[]>([]);
  const rafRef = useRef<number>(0);
  const lastBurstRef = useRef<number>(0);
  const nextIdRef = useRef<number>(1);
  const boundsRef = useRef<{ width: number; height: number }>({
    width: 1200,
    height: 780,
  });
  const prefersReducedMotion = useReducedMotion();
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [renderedList, setRenderedList] = useState<BurstEmoji[]>([]);

  useEffect(() => {
    const host = sectionRef?.current ?? null;
    setPortalTarget(host);
    if (!host) return;
    const syncBounds = () => {
      boundsRef.current = {
        width: host.clientWidth,
        height: host.clientHeight,
      };
    };
    syncBounds();
    const ro = new ResizeObserver(syncBounds);
    ro.observe(host);
    return () => ro.disconnect();
  }, [sectionRef]);

  const emojiList = useMemo(
    () =>
      emojis
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    [emojis]
  );

  const startLoop = useCallback(() => {
    if (rafRef.current) return;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.033, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const list = particlesRef.current;
      const { width, height } = boundsRef.current;
      const floorY = height - 34;
      const gravAccel = gravity * 320;
      let removedAny = false;

      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        p.age += dt;

        if (p.age >= MAX_LIFETIME_SEC) {
          list.splice(i, 1);
          removedAny = true;
          continue;
        }

        p.vy += gravAccel * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.vrot * dt;

        if (p.x < 16) {
          p.x = 16;
          p.vx = Math.abs(p.vx) * 0.5;
        } else if (p.x > width - 16) {
          p.x = width - 16;
          p.vx = -Math.abs(p.vx) * 0.5;
        }

        if (p.y >= floorY) {
          p.y = floorY;
          if (!p.bounced && Math.abs(p.vy) > 40) {
            p.bounced = true;
            p.vy = -p.vy * 0.32;
            p.vx *= 0.82;
            p.vrot *= 0.6;
          } else {
            p.vy = 0;
            p.vx *= 0.92;
            p.vrot = 0;
          }
        }

        if (p.el) {
          const opacity =
            p.age < FADE_START_SEC
              ? 1
              : Math.max(
                  0,
                  1 - (p.age - FADE_START_SEC) / (MAX_LIFETIME_SEC - FADE_START_SEC)
                );
          p.el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(
            1
          )}px, 0) rotate(${p.rot.toFixed(1)}deg)`;
          p.el.style.opacity = opacity.toFixed(2);
        }
      }

      if (removedAny) {
        setRenderedList([...list]);
      }

      if (list.length > 0) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = 0;
      }
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [gravity]);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const triggerBurst = useCallback(
    (force = false) => {
      if (prefersReducedMotion || emojiList.length === 0) return;

      const now = performance.now();
      if (!force && now - lastBurstRef.current < COOLDOWN_MS) return;
      lastBurstRef.current = now;

      if (buttonRef.current) {
        animate(
          buttonRef.current,
          {
            x: [
              0,
              -shakeIntensity,
              shakeIntensity,
              -shakeIntensity * 0.55,
              shakeIntensity * 0.55,
              0,
            ],
            rotate: [0, -1.2, 1.2, -0.5, 0],
          },
          { duration: 0.32, ease: 'easeOut' }
        );
      }

      const host = sectionRef?.current;
      const btn = buttonRef.current;
      if (!host || !btn) return;

      const hostRect = host.getBoundingClientRect();
      const btnRect = btn.getBoundingClientRect();
      boundsRef.current = { width: hostRect.width, height: hostRect.height };

      const originX = btnRect.left + btnRect.width / 2 - hostRect.left;
      const originY = btnRect.top + btnRect.height / 2 - hostRect.top;

      const count = Math.min(burstCount, 12);
      for (let i = 0; i < count; i++) {
        const angleDeg = -90 + (Math.random() - 0.5) * spread * 2;
        const angleRad = (angleDeg * Math.PI) / 180;
        const speed = power * (0.72 + Math.random() * 0.6) * 42;
        particlesRef.current.push({
          id: nextIdRef.current++,
          emoji: emojiList[Math.floor(Math.random() * emojiList.length)],
          x: originX + (Math.random() - 0.5) * 20,
          y: originY + (Math.random() - 0.5) * 6,
          vx: Math.cos(angleRad) * speed,
          vy: Math.sin(angleRad) * speed,
          rot: (Math.random() - 0.5) * 30,
          vrot: (Math.random() - 0.5) * 240,
          age: 0,
          bounced: false,
          el: null,
        });
      }

      if (particlesRef.current.length > MAX_ACTIVE_EMOJIS) {
        particlesRef.current.splice(
          0,
          particlesRef.current.length - MAX_ACTIVE_EMOJIS
        );
      }

      setRenderedList([...particlesRef.current]);
      startLoop();
    },
    [
      burstCount,
      emojiList,
      power,
      prefersReducedMotion,
      sectionRef,
      shakeIntensity,
      spread,
      startLoop,
    ]
  );

  // Respect autoBurst=false by default
  useEffect(() => {
    if (!autoBurst) return;
  }, [autoBurst]);

  return (
    <>
      {portalTarget &&
        renderedList.length > 0 &&
        createPortal(
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-30 overflow-hidden"
          >
            {renderedList.map((p) => (
              <span
                key={p.id}
                ref={(el) => {
                  p.el = el;
                }}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  transform: `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(
                    1
                  )}px, 0) rotate(${p.rot.toFixed(1)}deg)`,
                  willChange: 'transform, opacity',
                }}
                className="pointer-events-none select-none text-xl leading-none"
              >
                {p.emoji}
              </span>
            ))}
          </div>,
          portalTarget
        )}

      <motion.button
        ref={buttonRef}
        type="button"
        onMouseEnter={() => triggerBurst(false)}
        onPointerDown={() => triggerBurst(true)}
        onTouchStart={() => triggerBurst(true)}
        onClick={onClick}
        aria-label="Sign in to DLink"
        whileHover={prefersReducedMotion ? undefined : { scale: 1.04 }}
        whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
        className="pointer-events-auto cursor-pointer relative z-20 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B8FF3B]/75"
      >
        <div
          ref={hubRef}
          style={{
            paddingLeft: `${paddingX}px`,
            paddingRight: `${paddingX}px`,
            paddingTop: `${paddingY}px`,
            paddingBottom: `${paddingY}px`,
            borderRadius: `${radius}px`,
            backgroundColor: objectColor,
            color: textColor,
            border,
          }}
          className="inline-flex items-center justify-center font-semibold tracking-tight backdrop-blur-md shadow-[0_0_0_5px_rgba(184,255,59,0.07),0_14px_34px_-8px_rgba(184,255,59,0.35)] transition-shadow duration-200 hover:shadow-[0_0_0_6px_rgba(184,255,59,0.14),0_18px_42px_-6px_rgba(184,255,59,0.5)]"
        >
          <span className="text-base font-semibold">{label}</span>
        </div>
      </motion.button>
    </>
  );
};
