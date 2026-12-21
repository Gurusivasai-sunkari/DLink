import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';
import { BookOpen, Camera, Coffee, KeyRound, MessageCircle, Ticket } from 'lucide-react';
import { DLinkMascot } from './DLinkMascot';
import pointingAvatarUrl from '../../assets/stickers/pointing-avatar.webp';

interface StoryBelongingTrailProps {
  reducedMotion?: boolean;
  motionPaused?: boolean;
}

interface TrailStamp {
  id: number;
  x: number;
  y: number;
  rot: number;
  driftY: number;
  kind: number;
}

const STAMP_COLORS = ['#F5BBFC', '#FFFF95', '#AEFBFE', '#82EDA7', '#FDC067', '#FAF8F4'];

const PINK_LINES = [
  'DLINK IS FOR',
  'EVERY STUDENT',
  'WHO HAS EVER',
  'FELT LOST,',
  'LEFT OUT,',
  'OR JUST CURIOUS.',
];

const TrailIcon: React.FC<{ kind: number }> = ({ kind }) => {
  switch (kind % 6) {
    case 0:
      return <KeyRound className="h-4 w-4 sm:h-5 sm:w-5 text-[#03594E]" strokeWidth={2.4} />;
    case 1:
      return <Coffee className="h-4 w-4 sm:h-5 sm:w-5 text-[#03594E]" strokeWidth={2.4} />;
    case 2:
      return <Camera className="h-4 w-4 sm:h-5 sm:w-5 text-[#03594E]" strokeWidth={2.4} />;
    case 3:
      return <Ticket className="h-4 w-4 sm:h-5 sm:w-5 text-[#03594E]" strokeWidth={2.4} />;
    case 4:
      return <BookOpen className="h-4 w-4 sm:h-5 sm:w-5 text-[#03594E]" strokeWidth={2.4} />;
    default:
      return <MessageCircle className="h-4 w-4 sm:h-5 sm:w-5 text-[#03594E]" strokeWidth={2.4} />;
  }
};

export const StoryBelongingTrail: React.FC<StoryBelongingTrailProps> = ({
  reducedMotion = false,
  motionPaused = false,
}) => {
  const sectionRef = useRef<HTMLElement>(null);
  const fanRef = useRef<HTMLDivElement>(null);
  const logoRef = useRef<HTMLDivElement>(null);
  const quoteRef = useRef<HTMLHeadingElement>(null);
  const [eyeOffset, setEyeOffset] = useState({ x: 0, y: 0 });
  const rafEyeRef = useRef<number>(0);
  const targetEyeRef = useRef({ x: 0, y: 0 });
  const [quoteVisible, setQuoteVisible] = useState(reducedMotion);
  const [ctaHovered, setCtaHovered] = useState(false);

  const lastPosRef = useRef<{ x: number; y: number } | null>(null);
  const stampCountRef = useRef(0);
  const rectRef = useRef<DOMRect | null>(null);
  const [stamps, setStamps] = useState<TrailStamp[]>([]);

  const { scrollYProgress: fanProgress } = useScroll({
    target: fanRef,
    offset: ['start 88%', 'start 42%'],
  });

  const outerLeftX = useTransform(fanProgress, [0, 1], reducedMotion ? [-124, -124] : [0, -124]);
  const outerLeftRot = useTransform(fanProgress, [0, 1], reducedMotion ? [-22, -22] : [0, -22]);
  const innerLeftX = useTransform(fanProgress, [0, 1], reducedMotion ? [-58, -58] : [0, -58]);
  const innerLeftY = useTransform(fanProgress, [0, 1], reducedMotion ? [-58, -58] : [0, -58]);
  const innerLeftRot = useTransform(fanProgress, [0, 1], reducedMotion ? [-10, -10] : [0, -10]);

  const innerRightX = useTransform(fanProgress, [0, 1], reducedMotion ? [58, 58] : [0, 58]);
  const innerRightY = useTransform(fanProgress, [0, 1], reducedMotion ? [-58, -58] : [0, -58]);
  const innerRightRot = useTransform(fanProgress, [0, 1], reducedMotion ? [10, 10] : [0, 10]);
  const outerRightX = useTransform(fanProgress, [0, 1], reducedMotion ? [124, 124] : [0, 124]);
  const outerRightRot = useTransform(fanProgress, [0, 1], reducedMotion ? [22, 22] : [0, 22]);

  useEffect(() => {
    if (reducedMotion || quoteVisible) return;
    const el = quoteRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting || entry.boundingClientRect.top < window.innerHeight * 0.85) {
          setQuoteVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: '0px 0px -15% 0px', threshold: 0.01 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [reducedMotion, quoteVisible]);

  const refreshRect = useCallback(() => {
    if (sectionRef.current) {
      rectRef.current = sectionRef.current.getBoundingClientRect();
    }
  }, []);

  const clearTrail = useCallback(() => {
    lastPosRef.current = null;
    setStamps([]);
  }, []);

  useEffect(() => {
    refreshRect();
    const onViewportChange = () => {
      refreshRect();
      lastPosRef.current = null;
    };
    window.addEventListener('scroll', onViewportChange, { passive: true });
    window.addEventListener('resize', onViewportChange, { passive: true });
    return () => {
      window.removeEventListener('scroll', onViewportChange);
      window.removeEventListener('resize', onViewportChange);
    };
  }, [refreshRect]);

  useEffect(() => {
    if (reducedMotion || motionPaused) {
      setEyeOffset({ x: 0, y: 0 });
      clearTrail();
      return;
    }
    const fine = window.matchMedia?.('(pointer: fine)').matches;
    if (!fine) return;

    const scheduleUpdate = () => {
      if (rafEyeRef.current) return;
      rafEyeRef.current = window.requestAnimationFrame(() => {
        rafEyeRef.current = 0;
        setEyeOffset({ ...targetEyeRef.current });
      });
    };

    const onMove = (e: PointerEvent) => {
      if (!logoRef.current) return;
      const rect = logoRef.current.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.38;
      const cy = rect.top + rect.height * 0.5;
      const dx = (e.clientX - cx) / Math.max(120, window.innerWidth * 0.25);
      const dy = (e.clientY - cy) / Math.max(120, window.innerHeight * 0.25);
      const maxTravel = 2.4;
      targetEyeRef.current = {
        x: Math.max(-maxTravel, Math.min(maxTravel, dx * maxTravel)),
        y: Math.max(-maxTravel, Math.min(maxTravel, dy * maxTravel)),
      };
      scheduleUpdate();
    };

    const onLeave = () => {
      targetEyeRef.current = { x: 0, y: 0 };
      scheduleUpdate();
      clearTrail();
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('mouseleave', onLeave);
    return () => {
      if (rafEyeRef.current) window.cancelAnimationFrame(rafEyeRef.current);
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, [reducedMotion, motionPaused, clearTrail]);

  const spawnStamp = (clientX: number, clientY: number, isTouch = false) => {
    if (reducedMotion || motionPaused || !sectionRef.current) return;
    const rect = rectRef.current ?? sectionRef.current.getBoundingClientRect();
    rectRef.current = rect;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
      clearTrail();
      return;
    }
    if (lastPosRef.current && Math.hypot(x - lastPosRef.current.x, y - lastPosRef.current.y) < 56) {
      return;
    }
    lastPosRef.current = { x, y };
    stampCountRef.current += 1;
    const id = stampCountRef.current;
    const rot = ((id * 11) % 25) - 12;
    const driftY = -(8 + (id % 7));
    const maxPool = isTouch || window.innerWidth < 768 ? 4 : 10;
    setStamps((prev) => [...prev.slice(-(maxPool - 1)), { id, x, y, rot, driftY, kind: id - 1 }]);
  };

  const scrollToCrowd = () => {
    document
      .getElementById('closing-crowd')
      ?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  };

  return (
    <section
      ref={sectionRef}
      aria-label="Belonging on DLink"
      onPointerEnter={() => {
        refreshRect();
        lastPosRef.current = null;
      }}
      onPointerMove={(e) => {
        if (e.pointerType === 'mouse') spawnStamp(e.clientX, e.clientY, false);
      }}
      onPointerLeave={clearTrail}
      onTouchStart={() => {
        refreshRect();
        lastPosRef.current = null;
      }}
      onTouchMove={(e) => {
        const t = e.touches[0];
        if (t) spawnStamp(t.clientX, t.clientY, true);
      }}
      onTouchEnd={clearTrail}
      onTouchCancel={clearTrail}
      className="relative overflow-hidden pt-2 sm:pt-4 pb-20 sm:pb-28"
      style={{ backgroundColor: '#FDCDDD', touchAction: 'pan-y pinch-zoom' }}
    >
      {/* Full-section pointer sticker trail layer */}
      <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" aria-hidden="true">
        {stamps.map((st) => (
          <motion.div
            key={st.id}
            initial={{ scale: 0.6, opacity: 0.95, rotate: st.rot, y: 0 }}
            animate={{ scale: 1, opacity: 0, y: st.driftY }}
            transition={{ duration: 0.9, ease: 'easeOut' }}
            style={{
              left: st.x - 19,
              top: st.y - 19,
              backgroundColor: STAMP_COLORS[st.kind % STAMP_COLORS.length],
            }}
            className="absolute h-9 w-9 sm:h-10 sm:w-10 rounded-xl border border-[#03594E] shadow-[-2px_2px_0_#03594E] flex items-center justify-center"
          >
            <TrailIcon kind={st.kind} />
          </motion.div>
        ))}
      </div>

      <div ref={fanRef} className="relative z-10 mx-auto max-w-[1320px] px-4 text-center">
        {/* Central D logo + 4 fanned illustrated tiles */}
        <div className="relative mx-auto h-[200px] sm:h-[236px] w-[240px] sm:w-[280px] flex items-end justify-center">
          <motion.div
            style={{ x: outerLeftX, rotate: outerLeftRot, transformOrigin: '50% 100%' }}
            className="absolute bottom-4 h-[94px] w-[94px] sm:h-[114px] sm:w-[114px] rounded-[22px] border-[1.5px] border-[#03594E] bg-[#FDC067] shadow-[-3px_4px_0_#03594E] flex flex-col items-center justify-center gap-1"
            aria-hidden="true"
          >
            <Camera className="h-7 w-7 text-[#03594E]" />
            <span className="text-[9.5px] font-black uppercase text-[#03594E]">Shots</span>
          </motion.div>

          <motion.div
            style={{ x: innerLeftX, y: innerLeftY, rotate: innerLeftRot, transformOrigin: '50% 100%' }}
            className="absolute bottom-4 h-[94px] w-[94px] sm:h-[114px] sm:w-[114px] rounded-[22px] border-[1.5px] border-[#03594E] bg-[#F5BBFC] shadow-[-3px_4px_0_#03594E] flex flex-col items-center justify-center gap-1"
            aria-hidden="true"
          >
            <BookOpen className="h-7 w-7 text-[#03594E]" />
            <span className="text-[9.5px] font-black uppercase text-[#03594E]">Study</span>
          </motion.div>

          <motion.div
            style={{ x: innerRightX, y: innerRightY, rotate: innerRightRot, transformOrigin: '50% 100%' }}
            className="absolute bottom-4 h-[94px] w-[94px] sm:h-[114px] sm:w-[114px] rounded-[22px] border-[1.5px] border-[#03594E] bg-[#FFFF95] shadow-[-3px_4px_0_#03594E] flex flex-col items-center justify-center gap-1"
            aria-hidden="true"
          >
            <Ticket className="h-7 w-7 text-[#03594E]" />
            <span className="text-[9.5px] font-black uppercase text-[#03594E]">Events</span>
          </motion.div>

          <motion.div
            style={{ x: outerRightX, rotate: outerRightRot, transformOrigin: '50% 100%' }}
            className="absolute bottom-4 h-[94px] w-[94px] sm:h-[114px] sm:w-[114px] rounded-[22px] border-[1.5px] border-[#03594E] bg-[#82EDA7] shadow-[-3px_4px_0_#03594E] flex flex-col items-center justify-center gap-1"
            aria-hidden="true"
          >
            <MessageCircle className="h-7 w-7 text-[#03594E]" />
            <span className="text-[9.5px] font-black uppercase text-[#03594E]">Chats</span>
          </motion.div>

          <div
            ref={logoRef}
            onClick={() => {
              if (!reducedMotion && window.matchMedia?.('(pointer: coarse)').matches) {
                setEyeOffset({ x: 2, y: -1 });
                window.setTimeout(() => setEyeOffset({ x: 0, y: 0 }), 450);
              }
            }}
            className="relative z-20 h-[146px] w-[146px] sm:h-[178px] sm:w-[178px] rounded-[32px] sm:rounded-[40px] border-[1.5px] border-[#03594E] bg-[#FDCDDD] shadow-[-5px_6px_0_#03594E] flex items-center justify-center p-4 sm:p-5"
          >
            <DLinkMascot
              pose="peeking"
              blink={!reducedMotion}
              animate={!reducedMotion}
              eyeOffset={eyeOffset}
              className="w-full h-full"
            />
          </div>
        </div>

        {/* Exact 6-line Pink.webp invitation in heavy Archivo face */}
        <h2
          ref={quoteRef}
          className="dl-display mx-auto mt-[54px] sm:mt-[64px] max-w-[1160px] text-[clamp(2.1rem,5.15vw,98px)] leading-[0.98] tracking-[-0.035em]"
        >
          <span className="sr-only">
            DLink is for every student who has ever felt lost, left out, or just curious.
          </span>
          <span aria-hidden="true">
            {PINK_LINES.map((line, idx) => (
              <span
                key={line}
                className="block"
                style={{
                  transform: quoteVisible || reducedMotion ? 'translate3d(0, 0, 0)' : 'translate3d(0, 20px, 0)',
                  opacity: quoteVisible || reducedMotion ? 1 : 0,
                  transition: reducedMotion
                    ? 'none'
                    : `transform 520ms cubic-bezier(0.22, 1, 0.36, 1) ${idx * 65}ms, opacity 440ms ease-out ${idx * 65}ms`,
                }}
              >
                {idx === 0 ? (
                  <>
                    <span
                      className="inline-block normal-case font-normal tracking-normal text-[#03594E] pr-1"
                      style={{
                        fontFamily: "'Pacifico', 'Caveat', cursive",
                        fontSize: '0.96em',
                        lineHeight: 0.94,
                      }}
                    >
                      DLink
                    </span>{' '}
                    IS FOR
                  </>
                ) : (
                  line
                )}
              </span>
            ))}
          </span>
        </h2>

        {/* Handwritten signature */}
        <p
          className="dl-script mt-8 sm:mt-11 text-2xl sm:text-[34px] leading-none"
          style={{
            transform: quoteVisible || reducedMotion ? 'translate3d(0, 0, 0)' : 'translate3d(0, 14px, 0)',
            opacity: quoteVisible || reducedMotion ? 1 : 0,
            transition: reducedMotion
              ? 'none'
              : 'transform 480ms cubic-bezier(0.22, 1, 0.36, 1) 400ms, opacity 420ms ease-out 400ms',
          }}
        >
          there’s a place for you here.
        </p>

        {/* FIND YOUR PLACE CTA: button perfectly centered, Pointing Avatar peeking to the right */}
        <div
          className="relative z-30 mt-6 sm:mt-8 flex justify-center"
          style={{
            transform: quoteVisible || reducedMotion ? 'translate3d(0, 0, 0)' : 'translate3d(0, 14px, 0)',
            opacity: quoteVisible || reducedMotion ? 1 : 0,
            transition: reducedMotion
              ? 'none'
              : 'transform 480ms cubic-bezier(0.22, 1, 0.36, 1) 460ms, opacity 420ms ease-out 460ms',
          }}
        >
          <div className="relative inline-flex items-center justify-center">
            <button
              type="button"
              onClick={scrollToCrowd}
              onMouseEnter={() => setCtaHovered(true)}
              onMouseLeave={() => setCtaHovered(false)}
              onFocus={() => setCtaHovered(true)}
              onBlur={() => setCtaHovered(false)}
              className="group dl-pill dl-display inline-flex min-h-[50px] items-center justify-center rounded-full bg-[#FFFF95] px-8 py-3 text-base sm:text-lg cursor-pointer"
            >
              <span className="inline-block transition-transform duration-200 ease-out group-hover:translate-x-1">
                FIND YOUR PLACE
              </span>
            </button>

            {/* Pointing Avatar easter egg (16-24px clear of button, moves 4px toward button on hover) */}
            <motion.div
              aria-hidden="true"
              initial={reducedMotion ? false : { y: 16, rotate: 6, opacity: 0 }}
              animate={
                reducedMotion
                  ? { y: 0, rotate: 2, x: 0, scale: 1, opacity: 1 }
                  : quoteVisible
                  ? {
                      y: 0,
                      rotate: 2,
                      x: ctaHovered ? -4 : 0,
                      scale: ctaHovered ? 1.04 : 1,
                      opacity: 1,
                    }
                  : { y: 16, rotate: 6, opacity: 0 }
              }
              transition={{
                duration: reducedMotion ? 0 : 0.45,
                delay: reducedMotion || ctaHovered ? 0 : 0.52,
                ease: [0.22, 1, 0.36, 1],
              }}
              className="pointer-events-none absolute left-[calc(100%+14px)] sm:left-[calc(100%+22px)] -bottom-2 sm:-bottom-3 w-[54px] sm:w-[90px] xl:w-[108px] select-none"
            >
              <img
                src={pointingAvatarUrl}
                alt=""
                draggable={false}
                className="w-full h-auto block drop-shadow-[-2px_3px_0_rgba(3,89,78,0.2)]"
              />
            </motion.div>
          </div>
        </div>
      </div>
    </section>
  );
};
