import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Heart, MessageCircle, Bookmark } from 'lucide-react';
import { DLinkMascot } from './DLinkMascot';
import cameraAvatarUrl from '../../assets/stickers/camera-avatar.webp';
import funzoneAvatarUrl from '../../assets/stickers/funzone-avatar.webp';
import mobileAvatarUrl from '../../assets/stickers/mobile-avatar.webp';
import studyAvatarUrl from '../../assets/stickers/study-avatar.webp';

interface SlideSpec {
  id: string;
  bg: string;
  caption: string;
  center: React.ReactNode;
  leftSupport: React.ReactNode;
  rightSupport: React.ReactNode;
}

const SLIDES: SlideSpec[] = [
  {
    id: 'feed',
    bg: '#FDCDDD',
    caption: 'SEE WHAT’S HAPPENING ON CAMPUS.',
    center: (
      <div className="w-full h-full rounded-[22px] border-[1.5px] border-[#03594E] bg-[#FAF8F4] p-3.5 sm:p-4 shadow-[-4px_5px_0_#03594E] flex flex-col justify-between text-left">
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex gap-1 text-[9px] font-extrabold">
              <span className="rounded-full bg-[#03594E] px-2.5 py-0.5 text-[#FAF8F4]">For You</span>
              <span className="rounded-full border border-[#03594E] bg-white px-2 py-0.5">Latest</span>
            </div>
            <span className="rounded-full border border-[#03594E] bg-[#FFFF95] px-2 py-0.5 text-[8.5px] font-extrabold">
              Campus Voice
            </span>
          </div>
          <p className="mt-2.5 text-xs sm:text-sm font-extrabold leading-snug text-[#03594E]">
            Caught the last bit of sun from Library Terrace. Who’s joining tomorrow’s photo walk?
          </p>
          <p className="mt-1 text-[10.5px] text-[#03594E]/75">Aadi • CSE 2nd Year</p>
        </div>
        <div className="mt-3 flex items-center justify-between border-t border-[#03594E]/20 pt-2 text-[10px] font-bold text-[#03594E]">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1"><Heart className="h-3 w-3" /> 24</span>
            <span className="inline-flex items-center gap-1"><MessageCircle className="h-3 w-3" /> 7</span>
          </div>
          <Bookmark className="h-3 w-3" />
        </div>
      </div>
    ),
    leftSupport: (
      <div className="w-full h-full rounded-[16px] border-[1.5px] border-[#03594E] bg-[#FFFF95] p-2.5 shadow-[-3px_4px_0_#03594E] flex flex-col justify-center text-left">
        <p className="text-[8.5px] font-black uppercase">Opinions &amp; Confessions</p>
        <p className="text-[10.5px] font-bold leading-tight mt-0.5">
          “3rd floor quiet zone is undefeated before exams.”
        </p>
      </div>
    ),
    rightSupport: (
      <div className="w-full h-full rounded-[16px] border-[1.5px] border-[#03594E] bg-[#AEFBFE] overflow-hidden shadow-[-3px_4px_0_#03594E] flex flex-col justify-between">
        <svg viewBox="0 0 140 80" className="h-16 w-full" aria-hidden="true">
          <rect width="140" height="80" fill="#FDC067" />
          <circle cx="105" cy="28" r="14" fill="#FFFF95" />
          <path d="M0 54 Q55 44 140 54 V80 H0 Z" fill="#03594E" />
        </svg>
        <p className="px-2 py-1 text-[9px] font-black uppercase bg-[#FAF8F4] border-t border-[#03594E]">
          Terrace Photo
        </p>
      </div>
    ),
  },
  {
    id: 'communities',
    bg: '#FDC067',
    caption: 'FIND YOUR HOSTEL, CLUB OR CREW.',
    center: (
      <div className="w-full h-full rounded-[22px] border-[1.5px] border-[#03594E] bg-[#FAF8F4] p-3.5 sm:p-4 shadow-[-4px_5px_0_#03594E] flex flex-col justify-between text-left">
        <div>
          <div className="flex items-center justify-between">
            <span className="rounded-full border border-[#03594E] bg-[#AEFBFE] px-2.5 py-0.5 text-[9.5px] font-extrabold uppercase">
              Joined &amp; Discover
            </span>
            <span className="text-[9.5px] font-extrabold text-[#03594E]">6 Joined</span>
          </div>
          <div className="mt-2 space-y-1.5 text-[10.5px] font-bold">
            <div className="flex items-center justify-between rounded-xl border border-[#03594E] bg-white px-2.5 py-1.5">
              <span>CS • CSE</span>
              <span className="text-[9px] text-[#03594E]/75">Active</span>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-[#03594E] bg-white px-2.5 py-1.5">
              <span>GH • Ganga Hostel</span>
              <span className="text-[9px] text-[#03594E]/75">Joined</span>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-[#03594E] bg-[#82EDA7]/45 px-2.5 py-1.5">
              <span>VH • Vedhavati Hostel</span>
              <span className="text-[9px] font-black">Discover</span>
            </div>
          </div>
        </div>
      </div>
    ),
    leftSupport: (
      <div className="w-full h-full rounded-[16px] border-[1.5px] border-[#03594E] bg-[#F5BBFC] p-2.5 shadow-[-3px_4px_0_#03594E] flex flex-col justify-between text-left">
        <span className="inline-block w-fit rounded-full border border-[#03594E] bg-[#FFFF95] px-2 py-0.5 text-[8px] font-black uppercase">
          Calendar • Today 6 PM
        </span>
        <p className="text-[10.5px] font-bold leading-tight">
          Coding Club: Graph Algorithms Jam in Block B
        </p>
      </div>
    ),
    rightSupport: (
      <div className="w-full h-full rounded-[16px] border-[1.5px] border-[#03594E] bg-[#FDCDDD] p-2.5 shadow-[-3px_4px_0_#03594E] flex flex-col justify-between text-left">
        <p className="text-[8.5px] font-black uppercase">Dance Crew</p>
        <p className="text-[10.5px] font-bold leading-tight">
          Rehearsal clips &amp; fest stage lineup
        </p>
      </div>
    ),
  },
  {
    id: 'study',
    bg: '#F5BBFC',
    caption: 'ASK A DOUBT. FIND THE NOTES.',
    center: (
      <div className="w-full h-full rounded-[22px] border-[1.5px] border-[#03594E] bg-[#FAF8F4] p-3.5 sm:p-4 shadow-[-4px_5px_0_#03594E] flex flex-col justify-between text-left">
        <div>
          <span className="inline-block rounded-full border border-[#03594E] bg-[#82EDA7] px-2.5 py-0.5 text-[9.5px] font-extrabold uppercase">
            Doubt Hub
          </span>
          <p className="mt-2 text-xs sm:text-sm font-extrabold text-[#03594E]">
            Graph traversal: when should I pick BFS over DFS?
          </p>
        </div>
        <div className="mt-2 rounded-xl border border-[#03594E] bg-[#FFFF95] p-2.5">
          <p className="text-[9px] font-black uppercase">Top Answer</p>
          <p className="text-[10.5px] font-semibold">
            Use BFS for shortest unweighted paths; DFS for cycle checks &amp; topological sort.
          </p>
        </div>
      </div>
    ),
    leftSupport: (
      <div className="w-full h-full rounded-[16px] border-[1.5px] border-[#03594E] bg-[#AEFBFE] p-2.5 shadow-[-3px_4px_0_#03594E] flex flex-col justify-center text-left">
        <p className="text-[8.5px] font-black uppercase">Notes Library</p>
        <p className="text-[10.5px] font-bold leading-tight mt-0.5">DBMS Unit 3 &amp; OS Viva Sheet PDF</p>
      </div>
    ),
    rightSupport: (
      <div className="w-full h-full rounded-[16px] border-[1.5px] border-[#03594E] bg-[#FFFF95] p-2 shadow-[-3px_4px_0_#03594E] flex flex-col items-center justify-center">
        <DLinkMascot pose="reading" animate={false} className="w-16 h-14" />
        <p className="text-[8.5px] font-black uppercase">Annotated Notes</p>
      </div>
    ),
  },
  {
    id: 'fun-zone',
    bg: '#FFFF95',
    caption: 'PICK A SIDE. SHARE A MOMENT.',
    center: (
      <div className="w-full h-full rounded-[22px] border-[1.5px] border-[#03594E] bg-[#FAF8F4] p-3.5 sm:p-4 shadow-[-4px_5px_0_#03594E] flex flex-col justify-between text-left">
        <div>
          <span className="inline-block rounded-full border border-[#03594E] bg-[#FDCDDD] px-2.5 py-0.5 text-[9.5px] font-extrabold uppercase">
            Campus Battle
          </span>
          <p className="mt-2 text-xs sm:text-sm font-extrabold text-[#03594E]">
            Which lab slot wins?
          </p>
        </div>
        <div className="mt-2 space-y-1.5 text-[10.5px] font-extrabold">
          <div className="flex items-center justify-between rounded-xl border border-[#03594E] bg-[#82EDA7] px-2.5 py-1.5">
            <span>8:30 AM</span>
            <span>60%</span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-[#03594E] bg-white px-2.5 py-1.5">
            <span>2 PM</span>
            <span>40%</span>
          </div>
        </div>
      </div>
    ),
    leftSupport: (
      <div className="w-full h-full rounded-[16px] border-[1.5px] border-[#03594E] bg-[#FDCDDD] p-2.5 shadow-[-3px_4px_0_#03594E] flex flex-col justify-center text-left">
        <p className="text-[8.5px] font-black uppercase">Question of the Day</p>
        <p className="text-[10.5px] font-bold leading-tight mt-0.5">Best spot on campus after 5 PM?</p>
      </div>
    ),
    rightSupport: (
      <div className="w-full h-full rounded-[16px] border-[1.5px] border-[#03594E] bg-[#FDC067] p-2.5 shadow-[-3px_4px_0_#03594E] flex flex-col justify-center text-left">
        <p className="text-[8.5px] font-black uppercase">Shots &amp; Memes</p>
        <p className="text-[10.5px] font-bold leading-tight mt-0.5">Library Terrace golden hour</p>
      </div>
    ),
  },
];

interface FeatureCarouselSectionProps {
  reducedMotion?: boolean;
}

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const FeatureCarouselSection: React.FC<FeatureCarouselSectionProps> = ({
  reducedMotion = false,
}) => {
  const [activeIdx, setActiveIdx] = useState(0);
  const [phase, setPhase] = useState<'settled' | 'exiting' | 'entering'>('settled');
  const [navDir, setNavDir] = useState<1 | -1>(1);
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [announcedText, setAnnouncedText] = useState('');
  const sectionRef = useRef<HTMLElement>(null);
  const dragStartRef = useRef<{ x: number; y: number; t: number } | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const exitTimerRef = useRef<number | null>(null);
  const hasEnteredRef = useRef(false);

  const prevIdx = (activeIdx - 1 + SLIDES.length) % SLIDES.length;
  const nextIdx = (activeIdx + 1) % SLIDES.length;

  useEffect(() => {
    const sync = () => setIsMobile(window.innerWidth < 640);
    sync();
    window.addEventListener('resize', sync, { passive: true });
    return () => window.removeEventListener('resize', sync);
  }, []);

  // First viewport entry triggers the incoming mini-card choreography once
  useEffect(() => {
    if (reducedMotion || !sectionRef.current || hasEnteredRef.current) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !hasEnteredRef.current) {
          hasEnteredRef.current = true;
          setNavDir(1);
          setPhase('entering');
          obs.disconnect();
        }
      },
      { threshold: 0.25 }
    );
    obs.observe(sectionRef.current);
    return () => obs.disconnect();
  }, [reducedMotion]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) window.clearTimeout(exitTimerRef.current);
    };
  }, []);

  const commitSlide = (nextIndex: number, dirOverride?: 1 | -1) => {
    const normalized = ((nextIndex % SLIDES.length) + SLIDES.length) % SLIDES.length;
    if (normalized === activeIdx) {
      setDragOffset(0);
      setIsDragging(false);
      return;
    }
    const inferredDir: 1 | -1 =
      dirOverride ?? (normalized === (activeIdx + 1) % SLIDES.length || (activeIdx === SLIDES.length - 1 && normalized === 0) ? 1 : -1);

    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }

    setNavDir(inferredDir);
    setDragOffset(0);
    setIsDragging(false);
    setAnnouncedText(`Slide ${normalized + 1} of ${SLIDES.length}: ${SLIDES[normalized].caption}`);

    if (reducedMotion) {
      setActiveIdx(normalized);
      setPhase('settled');
      return;
    }

    // 0-180ms outgoing fold, then swap slide and run 100-600ms incoming choreography
    setPhase('exiting');
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null;
      setActiveIdx(normalized);
      setPhase('entering');
    }, 170);
  };

  const goTo = (dir: 1 | -1) => commitSlide(activeIdx + dir, dir);

  const renderCardBody = (slide: SlideSpec, isInert: boolean) => {
    const dScale = isMobile ? 0.5 : 1;
    const isExiting = !isInert && phase === 'exiting';
    const isEntering = !isInert && phase === 'entering';

    const leftDelay = navDir === 1 ? 0.1 : 0.16;
    const rightDelay = navDir === 1 ? 0.16 : 0.1;

    return (
      <div
        aria-hidden={isInert || undefined}
        className="relative rounded-[26px] sm:rounded-[76px] border-[1.5px] border-[#03594E] shadow-[-4px_5px_0_#03594E] px-5 sm:px-12 py-9 sm:py-14 flex flex-col items-center text-center min-h-[400px] sm:min-h-[500px] justify-between"
        style={{ backgroundColor: slide.bg }}
      >
        <div className="relative flex w-full max-w-[680px] items-center justify-center my-auto py-3">
          {isInert ? (
            <>
              <div className="hidden sm:block w-[150px] h-[112px] -mr-5 z-10 shrink-0 -rotate-6">
                {slide.leftSupport}
              </div>
              <div className="w-full max-w-[330px] h-[220px] sm:h-[245px] z-20 shrink-0">
                {slide.center}
              </div>
              <div className="hidden sm:block w-[150px] h-[112px] -ml-5 z-10 shrink-0 rotate-6">
                {slide.rightSupport}
              </div>
            </>
          ) : (
            <>
              <motion.div
                key={`${slide.id}-left-${phase}`}
                initial={
                  reducedMotion
                    ? false
                    : isEntering
                    ? { x: 32 * dScale, opacity: 0, rotate: 0 }
                    : false
                }
                animate={
                  reducedMotion
                    ? { x: 0, opacity: 1, rotate: -6 }
                    : isExiting
                    ? { x: 20 * dScale, opacity: 0, rotate: -2 }
                    : { x: 0, opacity: 1, rotate: -6 }
                }
                transition={
                  reducedMotion
                    ? { duration: 0 }
                    : isExiting
                    ? { duration: 0.18, ease: EASE }
                    : { duration: 0.34, delay: isEntering ? leftDelay : 0, ease: EASE }
                }
                className="hidden sm:block w-[150px] h-[112px] -mr-5 z-10 shrink-0"
              >
                {slide.leftSupport}
              </motion.div>

              <motion.div
                key={`${slide.id}-center-${phase}`}
                initial={
                  reducedMotion
                    ? false
                    : isEntering
                    ? { y: 16 * dScale, scale: 0.96, opacity: 0 }
                    : false
                }
                animate={
                  reducedMotion
                    ? { y: 0, scale: 1, opacity: 1 }
                    : isExiting
                    ? { y: 8 * dScale, scale: 0.98, opacity: 0 }
                    : { y: 0, scale: 1, opacity: 1 }
                }
                transition={
                  reducedMotion
                    ? { duration: 0 }
                    : isExiting
                    ? { duration: 0.18, ease: EASE }
                    : { duration: 0.33, ease: EASE }
                }
                className="w-full max-w-[330px] h-[220px] sm:h-[245px] z-20 shrink-0"
              >
                {slide.center}
              </motion.div>

              <motion.div
                key={`${slide.id}-right-${phase}`}
                initial={
                  reducedMotion
                    ? false
                    : isEntering
                    ? { x: -32 * dScale, opacity: 0, rotate: 0 }
                    : false
                }
                animate={
                  reducedMotion
                    ? { x: 0, opacity: 1, rotate: 6 }
                    : isExiting
                    ? { x: -20 * dScale, opacity: 0, rotate: 2 }
                    : { x: 0, opacity: 1, rotate: 6 }
                }
                transition={
                  reducedMotion
                    ? { duration: 0 }
                    : isExiting
                    ? { duration: 0.18, ease: EASE }
                    : { duration: 0.34, delay: isEntering ? rightDelay : 0, ease: EASE }
                }
                className="hidden sm:block w-[150px] h-[112px] -ml-5 z-10 shrink-0"
              >
                {slide.rightSupport}
              </motion.div>

              {/* Campus Feed slide: Camera Avatar sticker near lower-left edge */}
              {slide.id === 'feed' && (
                <motion.div
                  aria-hidden="true"
                  initial={reducedMotion ? false : { y: 14, rotate: -4, opacity: 0 }}
                  animate={
                    reducedMotion
                      ? { y: 0, rotate: -2, opacity: 1 }
                      : isExiting
                      ? { y: 10, rotate: -4, opacity: 0 }
                      : { y: 0, rotate: -2, opacity: 1 }
                  }
                  transition={{ duration: reducedMotion ? 0 : 0.42, delay: reducedMotion ? 0 : 0.16, ease: EASE }}
                  className="pointer-events-none absolute -bottom-4 -left-2 sm:-bottom-5 sm:-left-6 z-30 w-[56px] sm:w-[84px] xl:w-[100px] select-none"
                >
                  <div className="relative w-full">
                    {!reducedMotion && !isExiting && (
                      <motion.svg
                        viewBox="0 0 24 24"
                        initial={{ scale: 0.7, opacity: 0 }}
                        animate={{ scale: [0.7, 1.15, 0.9], opacity: [0, 0.9, 0] }}
                        transition={{ duration: 0.65, delay: 0.35, ease: 'easeOut' }}
                        className="pointer-events-none absolute right-[12%] top-[44%] w-4 h-4 sm:w-5 sm:h-5"
                      >
                        <path d="M12 2 L14 10 L22 12 L14 14 L12 22 L10 14 L2 12 L10 10 Z" fill="#FFFF95" stroke="#03594E" strokeWidth="1.5" />
                      </motion.svg>
                    )}
                    <img
                      src={cameraAvatarUrl}
                      alt=""
                      draggable={false}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-auto block drop-shadow-[-2px_3px_0_rgba(3,89,78,0.2)]"
                    />
                  </div>
                </motion.div>
              )}

              {/* Communities slide: Mobile Avatar sticker near lower-right edge */}
              {slide.id === 'communities' && (
                <motion.div
                  aria-hidden="true"
                  initial={reducedMotion ? false : { x: 14, opacity: 0 }}
                  animate={
                    reducedMotion
                      ? { x: 0, opacity: 1 }
                      : isExiting
                      ? { x: 14, opacity: 0 }
                      : { x: 0, opacity: 1 }
                  }
                  transition={{ duration: reducedMotion ? 0 : 0.45, delay: reducedMotion ? 0 : 0.18, ease: EASE }}
                  className="pointer-events-none absolute -bottom-4 -right-2 sm:-bottom-5 sm:-right-6 z-30 w-[52px] sm:w-[82px] xl:w-[96px] select-none"
                >
                  <div className="relative w-full">
                    {!reducedMotion && !isExiting && (
                      <motion.span
                        animate={{ scale: [0.9, 1.08, 1] }}
                        transition={{ duration: 0.45, repeat: Infinity, repeatDelay: 7, ease: 'easeInOut' }}
                        className="absolute left-[14%] top-[22%] h-3.5 w-3.5 sm:h-4 sm:w-4 rounded-full border border-[#03594E] bg-[#FFFF95]/85 shadow-sm"
                      />
                    )}
                    <img
                      src={mobileAvatarUrl}
                      alt=""
                      draggable={false}
                      className="w-full h-auto block drop-shadow-[-2px_3px_0_rgba(3,89,78,0.2)]"
                    />
                  </div>
                </motion.div>
              )}

              {/* Study slide: Study Avatar sticker near lower-left edge */}
              {slide.id === 'study' && (
                <motion.div
                  aria-hidden="true"
                  initial={reducedMotion ? false : { y: 16, rotate: -5, opacity: 0 }}
                  animate={
                    reducedMotion
                      ? { y: 0, rotate: -2, opacity: 1 }
                      : isExiting
                      ? { y: 12, rotate: -5, opacity: 0 }
                      : { y: 0, rotate: -2, opacity: 1 }
                  }
                  transition={{ duration: reducedMotion ? 0 : 0.6, delay: reducedMotion ? 0 : 0.16, ease: EASE }}
                  className="pointer-events-none absolute -bottom-4 -left-2 sm:-bottom-5 sm:-left-6 z-30 w-[56px] sm:w-[84px] xl:w-[100px] select-none"
                >
                  <div className="relative w-full">
                    {!reducedMotion && !isExiting && (
                      <svg
                        viewBox="0 0 36 22"
                        className="pointer-events-none absolute left-[24%] bottom-[16%] w-[38%] h-auto overflow-visible"
                      >
                        <motion.path
                          d="M4 16 Q16 4 30 12"
                          fill="none"
                          stroke="#FAF8F4"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          animate={{ opacity: [0.25, 0.85, 0.25] }}
                          transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}
                        />
                      </svg>
                    )}
                    <img
                      src={studyAvatarUrl}
                      alt=""
                      draggable={false}
                      className="w-full h-auto block drop-shadow-[-2px_3px_0_rgba(3,89,78,0.2)]"
                    />
                  </div>
                </motion.div>
              )}

              {/* Fun Zone slide: Thumbs-up Avatar sticker near lower-right edge */}
              {slide.id === 'fun-zone' && (
                <motion.div
                  aria-hidden="true"
                  initial={reducedMotion ? false : { x: 14, opacity: 0 }}
                  animate={
                    reducedMotion
                      ? { x: 0, opacity: 1 }
                      : isExiting
                      ? { x: 14, opacity: 0 }
                      : { x: 0, opacity: 1 }
                  }
                  transition={{ duration: reducedMotion ? 0 : 0.42, delay: reducedMotion ? 0 : 0.18, ease: EASE }}
                  className="pointer-events-none absolute -bottom-4 -right-2 sm:-bottom-5 sm:-right-6 z-30 w-[52px] sm:w-[82px] xl:w-[96px] select-none"
                >
                  <div className="relative w-full">
                    {!reducedMotion && !isExiting && (
                      <motion.span
                        initial={{ scale: 0.95 }}
                        animate={{ scale: [0.95, 1.05, 1] }}
                        transition={{ duration: 0.5, delay: 0.25, ease: 'easeOut' }}
                        className="absolute left-[14%] top-[28%] h-4 w-4 sm:h-5 sm:w-5 rounded-full border border-[#03594E] bg-[#82EDA7]/45"
                      />
                    )}
                    <img
                      src={funzoneAvatarUrl}
                      alt=""
                      draggable={false}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-auto block drop-shadow-[-2px_3px_0_rgba(3,89,78,0.2)]"
                    />
                  </div>
                </motion.div>
              )}
            </>
          )}
        </div>

        <h3 className="dl-display mt-5 max-w-[740px] text-[clamp(1.45rem,3.4vw,2.75rem)] leading-[0.95]">
          {slide.caption}
        </h3>
      </div>
    );
  };

  return (
    <section
      id="features"
      ref={sectionRef}
      aria-label="DLink features"
      className="dl-anchor relative pt-10 sm:pt-14 pb-6 sm:pb-10 overflow-x-clip"
      style={{ backgroundColor: '#82EDA7' }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') goTo(-1);
        if (e.key === 'ArrowRight') goTo(1);
      }}
    >
      <div className="mx-auto max-w-[1440px] px-4 text-center mb-2 sm:mb-4">
        <h2 className="dl-display text-[clamp(2.2rem,5.8vw,4.9rem)] leading-[0.96]">
          <span className="block py-1">
            WITH{' '}
            <span
              className="inline-block text-[#03594E] normal-case tracking-normal font-extrabold mx-1"
              style={{
                fontFamily: "'Baloo 2', 'Plus Jakarta Sans', system-ui, sans-serif",
                fontSize: '1.08em',
                lineHeight: 0.9,
              }}
            >
              DLink
            </span>
          </span>
          <span className="block">YOU CAN:</span>
        </h2>
      </div>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcedText}
      </div>

      {/* Continuous 3-card track: horizontal clip only, vertical padding absorbs rotated card corners & shadows */}
      <div
        className="relative mx-auto flex items-center justify-center py-10 sm:py-16"
        style={{ overflowX: 'clip', overflowY: 'visible', touchAction: 'pan-y pinch-zoom' }}
        onPointerDown={(e) => {
          dragStartRef.current = { x: e.clientX, y: e.clientY, t: performance.now() };
          setIsDragging(true);
        }}
        onPointerMove={(e) => {
          if (!dragStartRef.current) return;
          const dx = e.clientX - dragStartRef.current.x;
          const dy = e.clientY - dragStartRef.current.y;
          if (Math.abs(dx) > Math.abs(dy) * 1.15) {
            setDragOffset(Math.max(-180, Math.min(180, dx)));
          }
        }}
        onPointerUp={(e) => {
          if (!dragStartRef.current) return;
          const dx = e.clientX - dragStartRef.current.x;
          const dy = e.clientY - dragStartRef.current.y;
          const dt = Math.max(1, performance.now() - dragStartRef.current.t);
          dragStartRef.current = null;
          const width = cardRef.current?.clientWidth || 320;
          const ratio = Math.abs(dx) / width;
          const velocity = Math.abs(dx) / dt;
          if (Math.abs(dx) > Math.abs(dy) * 1.2 && (ratio >= 0.18 || (velocity > 0.45 && Math.abs(dx) > 24))) {
            goTo(dx < 0 ? 1 : -1);
          } else {
            setDragOffset(0);
            setIsDragging(false);
          }
        }}
        onPointerCancel={() => {
          dragStartRef.current = null;
          setDragOffset(0);
          setIsDragging(false);
        }}
      >
        {/* Left Neighbour (populated, tilted, inert) */}
        <div
          aria-hidden="true"
          className="hidden sm:block pointer-events-none shrink-0 w-[75vw] max-w-[1100px] -ml-[63vw] mr-5 opacity-95 -rotate-3 transition-transform duration-500"
          style={{ transform: `translateX(${dragOffset * 0.4}px) rotate(-3deg)` }}
        >
          {renderCardBody(SLIDES[prevIdx], true)}
        </div>

        {/* Active Card (~74vw desktop, ~88vw mobile) */}
        <div ref={cardRef} className="relative w-[88vw] sm:w-[74vw] max-w-[1100px] shrink-0 z-20">
          <motion.div
            key={SLIDES[activeIdx].id}
            initial={reducedMotion ? false : { x: dragOffset || 0, scale: 0.985 }}
            animate={{ x: dragOffset, scale: 1, rotate: dragOffset * 0.015 }}
            transition={
              isDragging
                ? { duration: 0 }
                : { duration: reducedMotion ? 0 : 0.48, ease: [0.22, 1, 0.36, 1] }
            }
          >
            {renderCardBody(SLIDES[activeIdx], false)}
          </motion.div>

          {/* Left Arrow (adjacent colour) */}
          <button
            type="button"
            onClick={() => goTo(-1)}
            aria-label={`Previous feature: ${SLIDES[prevIdx].caption}`}
            className="dl-pill absolute -left-3 sm:-left-11 top-1/2 -translate-y-1/2 z-30 inline-flex h-12 w-12 sm:h-[84px] sm:w-[84px] items-center justify-center rounded-full cursor-pointer"
            style={{ backgroundColor: SLIDES[prevIdx].bg }}
          >
            <ArrowLeft className="h-5 w-5 sm:h-7 sm:w-7 text-[#03594E]" />
          </button>

          {/* Right Arrow (adjacent colour) */}
          <button
            type="button"
            onClick={() => goTo(1)}
            aria-label={`Next feature: ${SLIDES[nextIdx].caption}`}
            className="dl-pill absolute -right-3 sm:-right-11 top-1/2 -translate-y-1/2 z-30 inline-flex h-12 w-12 sm:h-[84px] sm:w-[84px] items-center justify-center rounded-full cursor-pointer"
            style={{ backgroundColor: SLIDES[nextIdx].bg }}
          >
            <ArrowRight className="h-5 w-5 sm:h-7 sm:w-7 text-[#03594E]" />
          </button>
        </div>

        {/* Right Neighbour (populated, tilted, inert) */}
        <div
          aria-hidden="true"
          className="hidden sm:block pointer-events-none shrink-0 w-[75vw] max-w-[1100px] -mr-[63vw] ml-5 opacity-95 rotate-3 transition-transform duration-500"
          style={{ transform: `translateX(${dragOffset * 0.4}px) rotate(3deg)` }}
        >
          {renderCardBody(SLIDES[nextIdx], true)}
        </div>
      </div>

      {/* Dots */}
      <div className="mt-2 sm:mt-3 flex items-center justify-center gap-2.5">
        {SLIDES.map((s, idx) => (
          <button
            key={s.id}
            type="button"
            onClick={() => commitSlide(idx)}
            aria-label={`Go to slide ${idx + 1}`}
            aria-current={idx === activeIdx ? 'true' : undefined}
            className="h-3 rounded-full border border-[#03594E] transition-all cursor-pointer"
            style={{
              width: idx === activeIdx ? 28 : 12,
              backgroundColor: idx === activeIdx ? '#03594E' : '#FAF8F4',
            }}
          />
        ))}
      </div>
    </section>
  );
};
