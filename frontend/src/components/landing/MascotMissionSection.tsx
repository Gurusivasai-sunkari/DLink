import React, { useEffect, useRef, useState } from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';
import { DLinkMascot } from './DLinkMascot';

interface MascotMissionSectionProps {
  reducedMotion?: boolean;
  motionPaused?: boolean;
}

const StickerTile: React.FC<{
  label: string;
  tilt: number;
  children: React.ReactNode;
  className?: string;
}> = ({ label, tilt, children, className = '' }) => (
  <div className={`flex flex-col items-center select-none ${className}`}>
    <div
      className="flex items-center justify-center rounded-2xl border-[1.5px] border-[#03594E] bg-[#FAF8F4] w-[62px] h-[62px] lg:w-[68px] lg:h-[68px] 2xl:w-[82px] 2xl:h-[82px] p-1.5 2xl:p-2.5 shadow-[-3px_4px_0_#03594E]"
      style={{ transform: `rotate(${tilt}deg)` }}
    >
      {children}
    </div>
    <span className="dl-script mt-1 text-base lg:text-[17px] 2xl:text-xl leading-none whitespace-nowrap">
      {label}
    </span>
  </div>
);

const HostelKeyArt = () => (
  <svg viewBox="0 0 64 64" className="h-9 w-9 2xl:h-11 2xl:w-11" aria-hidden="true">
    <circle cx="22" cy="26" r="11" fill="#F5BBFC" stroke="#03594E" strokeWidth="3" />
    <circle cx="22" cy="26" r="4" fill="#FAF8F4" stroke="#03594E" strokeWidth="2.5" />
    <path d="M32 28 H52 V36 H46 V42 H40 V35 H32 Z" fill="#FFFF95" stroke="#03594E" strokeWidth="3" strokeLinejoin="round" />
  </svg>
);

const CupArt = () => (
  <svg viewBox="0 0 64 64" className="h-9 w-9 2xl:h-11 2xl:w-11" aria-hidden="true">
    <path d="M18 24 H44 L40 52 H22 Z" fill="#FDC067" stroke="#03594E" strokeWidth="3" strokeLinejoin="round" />
    <path d="M14 24 H48 L45 17 H17 Z" fill="#FAF8F4" stroke="#03594E" strokeWidth="3" strokeLinejoin="round" />
    <path d="M26 11 Q28 7 26 3 M36 11 Q38 7 36 3" stroke="#03594E" strokeWidth="2.5" strokeLinecap="round" fill="none" />
  </svg>
);

const BadmintonArt = () => (
  <svg viewBox="0 0 64 64" className="h-9 w-9 2xl:h-11 2xl:w-11" aria-hidden="true">
    <g transform="rotate(-30 30 34)">
      <ellipse cx="26" cy="22" rx="11" ry="14" fill="#82EDA7" stroke="#03594E" strokeWidth="3" />
      <line x1="26" y1="36" x2="26" y2="54" stroke="#03594E" strokeWidth="3.5" strokeLinecap="round" />
    </g>
    <path d="M44 38 L52 32 L54 42 Z" fill="#FAF8F4" stroke="#03594E" strokeWidth="2.5" strokeLinejoin="round" />
    <circle cx="44" cy="40" r="3.5" fill="#FDC067" stroke="#03594E" strokeWidth="2" />
  </svg>
);

const CameraArt = () => (
  <svg viewBox="0 0 64 64" className="h-9 w-9 2xl:h-11 2xl:w-11" aria-hidden="true">
    <rect x="10" y="20" width="44" height="30" rx="6" fill="#AEFBFE" stroke="#03594E" strokeWidth="3" />
    <path d="M22 20 L26 13 H38 L42 20 Z" fill="#FFFF95" stroke="#03594E" strokeWidth="3" strokeLinejoin="round" />
    <circle cx="32" cy="35" r="9" fill="#FAF8F4" stroke="#03594E" strokeWidth="3" />
    <circle cx="32" cy="35" r="4" fill="#03594E" />
  </svg>
);

const NotebookArt = () => (
  <svg viewBox="0 0 64 64" className="h-9 w-9 2xl:h-11 2xl:w-11" aria-hidden="true">
    <rect x="14" y="12" width="36" height="42" rx="5" fill="#FFFF95" stroke="#03594E" strokeWidth="3" />
    <line x1="21" y1="12" x2="21" y2="54" stroke="#03594E" strokeWidth="2.5" />
    <line x1="27" y1="24" x2="43" y2="24" stroke="#03594E" strokeWidth="3" strokeLinecap="round" />
    <line x1="27" y1="34" x2="41" y2="34" stroke="#03594E" strokeWidth="3" strokeLinecap="round" />
  </svg>
);

const IdCardArt = () => (
  <svg viewBox="0 0 64 64" className="h-9 w-9 2xl:h-11 2xl:w-11" aria-hidden="true">
    <path d="M28 8 L32 18 L36 8" stroke="#03594E" strokeWidth="3" fill="none" strokeLinecap="round" />
    <rect x="14" y="18" width="36" height="34" rx="5" fill="#FDCDDD" stroke="#03594E" strokeWidth="3" />
    <circle cx="26" cy="31" r="4.5" fill="#FAF8F4" stroke="#03594E" strokeWidth="2.5" />
    <line x1="22" y1="43" x2="42" y2="43" stroke="#03594E" strokeWidth="3" strokeLinecap="round" />
  </svg>
);

export const MascotMissionSection: React.FC<MascotMissionSectionProps> = ({
  reducedMotion = false,
  motionPaused = false,
}) => {
  const sectionRef = useRef<HTMLElement>(null);
  const mascotRef = useRef<HTMLDivElement>(null);
  const h2Ref = useRef<HTMLHeadingElement>(null);
  const closerRef = useRef<HTMLButtonElement>(null);

  const [closerActive, setCloserActive] = useState(false);
  const [inView, setInView] = useState(false);
  const [eyeOffset, setEyeOffset] = useState({ x: 0, y: 0 });
  const [leadVisible, setLeadVisible] = useState(reducedMotion);
  const [titleVisible, setTitleVisible] = useState(reducedMotion);
  const [morphStage, setMorphStage] = useState<'hold' | 'morphing' | 'settled'>(() =>
    reducedMotion ? 'settled' : 'hold'
  );
  const morphTriggeredRef = useRef(reducedMotion);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start 95%', 'start 45%'],
  });

  const mascotRiseY = useTransform(scrollYProgress, [0, 1], reducedMotion ? [0, 0] : [20, 0]);

  useEffect(() => {
    if (!sectionRef.current) return;
    const obs = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting),
      { threshold: 0.05 }
    );
    obs.observe(sectionRef.current);
    return () => obs.disconnect();
  }, []);

  // Sequence: lead -> two title lines -> 0.95s EASIER hold -> 0.65s morph -> CLOSER
  useEffect(() => {
    if (reducedMotion || motionPaused) {
      morphTriggeredRef.current = true;
      setLeadVisible(true);
      setTitleVisible(true);
      setMorphStage('settled');
      return;
    }
    const h2 = h2Ref.current;
    if (!h2 || morphTriggeredRef.current) return;

    if (h2.getBoundingClientRect().bottom < 0) {
      morphTriggeredRef.current = true;
      setLeadVisible(true);
      setTitleVisible(true);
      setMorphStage('settled');
      return;
    }

    let tTitle: number | undefined;
    let tHold: number | undefined;
    let tMorph: number | undefined;

    const obs = new IntersectionObserver(
      ([entry]) => {
        if (morphTriggeredRef.current) return;
        if (entry.isIntersecting) {
          morphTriggeredRef.current = true;
          obs.disconnect();
          setLeadVisible(true);
          tTitle = window.setTimeout(() => setTitleVisible(true), 120);
          setMorphStage('hold');
          tHold = window.setTimeout(() => {
            setMorphStage('morphing');
            tMorph = window.setTimeout(() => {
              setMorphStage('settled');
            }, 650);
          }, 950);
        } else if (entry.boundingClientRect.bottom < 0) {
          morphTriggeredRef.current = true;
          obs.disconnect();
          setLeadVisible(true);
          setTitleVisible(true);
          setMorphStage('settled');
        }
      },
      { threshold: 0.35 }
    );

    obs.observe(h2);
    return () => {
      obs.disconnect();
      if (tTitle) window.clearTimeout(tTitle);
      if (tHold) window.clearTimeout(tHold);
      if (tMorph) window.clearTimeout(tMorph);
    };
  }, [reducedMotion, motionPaused]);

  useEffect(() => {
    if (!inView || reducedMotion || motionPaused) {
      setEyeOffset({ x: 0, y: 0 });
      return;
    }
    const fine = window.matchMedia?.('(pointer: fine)').matches;
    if (!fine) return;

    let raf = 0;
    let lastClient = { x: 0, y: 0 };

    const updateEye = () => {
      raf = 0;
      if (!mascotRef.current) return;
      const rect = mascotRef.current.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.45;
      const dx = (lastClient.x - cx) / Math.max(140, window.innerWidth * 0.25);
      const dy = (lastClient.y - cy) / Math.max(140, window.innerHeight * 0.25);
      setEyeOffset({
        x: Math.max(-2.5, Math.min(2.5, dx * 2.5)),
        y: Math.max(-2.2, Math.min(2.2, dy * 2.2)),
      });
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      lastClient = { x: e.clientX, y: e.clientY };
      if (!raf) raf = window.requestAnimationFrame(updateEye);
    };

    const onLeave = () => setEyeOffset({ x: 0, y: 0 });

    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('pointerleave', onLeave);
    };
  }, [inView, reducedMotion, motionPaused]);

  useEffect(() => {
    if (reducedMotion) {
      setCloserActive(true);
      return;
    }
    const isTouch = window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth < 768;
    if (!isTouch || !closerRef.current) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) setCloserActive(true);
      },
      { rootMargin: '-25% 0px -25% 0px', threshold: 0.2 }
    );
    obs.observe(closerRef.current);
    return () => obs.disconnect();
  }, [reducedMotion]);

  const isDesktop = typeof window !== 'undefined' ? window.innerWidth >= 768 : true;
  const morphBlur = isDesktop ? 7 : 4;

  return (
    <section
      id="why"
      ref={sectionRef}
      aria-label="Why DLink"
      className="dl-anchor relative overflow-x-clip pt-12 sm:pt-16"
      style={{ backgroundColor: '#82EDA7' }}
    >
      {/* Shallow Aqua Curve + Centered Cream DLink Mascot */}
      <div className="relative z-10 w-full pt-2 sm:pt-4">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-[-8vw] top-[42%] bottom-0 rounded-t-[100%] border-t-[1.5px] border-[#03594E] bg-[#AEFBFE]"
        />
        <motion.div
          ref={mascotRef}
          style={{ y: mascotRiseY }}
          className="relative z-20 mx-auto w-[166px] sm:w-[210px] md:w-[236px]"
        >
          <DLinkMascot
            pose="complete-reveal"
            blink={!reducedMotion && !motionPaused && inView}
            animate={!reducedMotion && !motionPaused}
            eyeOffset={eyeOffset}
            ariaLabel="DLink cream mascot"
            className="w-full h-auto"
          />
        </motion.div>
      </div>

      {/* Merged Aqua Field (#AEFBFE) with 6 stickers */}
      <div
        className="relative -mt-[1px] px-3 sm:px-[30px] pt-6 sm:pt-8 pb-24 sm:pb-36"
        style={{ backgroundColor: '#AEFBFE' }}
      >
        {/* Desktop & Laptop: 6 stickers in shallow side arcs */}
        <StickerTile label="room keys" tilt={-6} className="pointer-events-none hidden lg:flex absolute left-[16%] top-[22%] -translate-x-1/2 -translate-y-1/2">
          <HostelKeyArt />
        </StickerTile>
        <StickerTile label="chai break" tilt={-5} className="pointer-events-none hidden lg:flex absolute left-[7%] top-[50%] -translate-x-1/2 -translate-y-1/2">
          <CupArt />
        </StickerTile>
        <StickerTile label="after class?" tilt={5} className="pointer-events-none hidden lg:flex absolute left-[12%] top-[74%] -translate-x-1/2 -translate-y-1/2">
          <BadmintonArt />
        </StickerTile>

        <StickerTile label="photo walk" tilt={5} className="pointer-events-none hidden lg:flex absolute left-[84%] top-[22%] -translate-x-1/2 -translate-y-1/2">
          <CameraArt />
        </StickerTile>
        <StickerTile label="one set of notes" tilt={6} className="pointer-events-none hidden lg:flex absolute left-[93%] top-[50%] -translate-x-1/2 -translate-y-1/2">
          <NotebookArt />
        </StickerTile>
        <StickerTile label="ID card" tilt={-4} className="pointer-events-none hidden lg:flex absolute left-[88%] top-[74%] -translate-x-1/2 -translate-y-1/2">
          <IdCardArt />
        </StickerTile>

        {/* Central Column: Deliberate 2-line desktop lead + CAMPUS SHOULD / FEEL CLOSER. */}
        <div className="relative z-10 mx-auto max-w-[920px] text-center">
          <motion.p
            initial={reducedMotion ? false : { y: 14, opacity: 0 }}
            animate={leadVisible ? { y: 0, opacity: 1 } : { y: 14, opacity: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="mx-auto sm:min-w-[24em] max-w-[28em] text-[clamp(19px,1.65vw,32px)] font-extrabold leading-[1.18] text-[#03594E]"
          >
            <span className="sm:whitespace-nowrap">You shouldn’t need ten group chats to find</span>{' '}
            <span className="whitespace-nowrap sm:block">one set of notes.</span>
          </motion.p>

          <motion.h2
            ref={h2Ref}
            initial={reducedMotion ? false : { y: 18, opacity: 0 }}
            animate={titleVisible ? { y: 0, opacity: 1 } : { y: 18, opacity: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.5, ease: [0.22, 1, 0.36, 1] }}
            className="dl-display mt-8 sm:mt-11 text-[clamp(2.45rem,7.2vw,6.2rem)] leading-[0.92]"
          >
            <span className="sr-only">Campus should feel closer.</span>
            <span aria-hidden="true" className="block sm:whitespace-nowrap">CAMPUS SHOULD</span>
            <span aria-hidden="true" className="block mt-1 sm:whitespace-nowrap">
              FEEL{' '}
              <span className="inline-grid items-baseline align-baseline">
                {morphStage !== 'settled' && (
                  <motion.span
                    initial={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                    animate={
                      morphStage === 'morphing'
                        ? { opacity: 0, scale: 1.05, filter: `blur(${morphBlur}px)` }
                        : { opacity: 1, scale: 1, filter: 'blur(0px)' }
                    }
                    transition={{ duration: 0.65, ease: 'easeInOut' }}
                    className="col-start-1 row-start-1 inline-block dl-closer-word pointer-events-none"
                  >
                    EASIER
                  </motion.span>
                )}

                {morphStage === 'settled' ? (
                  <button
                    ref={closerRef}
                    type="button"
                    data-active={closerActive ? 'true' : 'false'}
                    onMouseEnter={() => setCloserActive(true)}
                    onMouseLeave={() => setCloserActive(false)}
                    onFocus={() => setCloserActive(true)}
                    onBlur={() => setCloserActive(false)}
                    onClick={() => setCloserActive((v) => !v)}
                    className="col-start-1 row-start-1 dl-display dl-closer-word inline-block bg-transparent border-0 p-0 text-[clamp(2.45rem,7.2vw,6.2rem)] leading-[0.92] cursor-pointer"
                    aria-label="Closer"
                    aria-pressed={closerActive}
                  >
                    CLOSER
                  </button>
                ) : (
                  <motion.span
                    initial={{ opacity: 0, scale: 0.95, filter: `blur(${morphBlur}px)` }}
                    animate={
                      morphStage === 'morphing'
                        ? { opacity: 1, scale: 1, filter: 'blur(0px)' }
                        : { opacity: 0, scale: 0.95, filter: `blur(${morphBlur}px)` }
                    }
                    transition={{ duration: 0.65, ease: 'easeInOut' }}
                    className="col-start-1 row-start-1 inline-block dl-closer-word pointer-events-none"
                  >
                    CLOSER
                  </motion.span>
                )}
              </span>
              <span>.</span>
            </span>
          </motion.h2>
        </div>

        {/* Mobile: compact 3-column, 2-row layout below heading */}
        <div className="mt-8 grid grid-cols-3 gap-x-2 gap-y-5 lg:hidden">
          <StickerTile label="room keys" tilt={-5}><HostelKeyArt /></StickerTile>
          <StickerTile label="chai break" tilt={4}><CupArt /></StickerTile>
          <StickerTile label="photo walk" tilt={-4}><CameraArt /></StickerTile>
          <StickerTile label="after class?" tilt={4}><BadmintonArt /></StickerTile>
          <StickerTile label="one set of notes" tilt={-3}><NotebookArt /></StickerTile>
          <StickerTile label="ID card" tilt={5}><IdCardArt /></StickerTile>
        </div>

        {/* Softly curved lower edge into Blush (#FDCDDD) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-[-8vw] bottom-0 h-[56px] sm:h-[88px] rounded-t-[100%] border-t-[1.5px] border-[#03594E] bg-[#FDCDDD]"
        />
      </div>
    </section>
  );
};
