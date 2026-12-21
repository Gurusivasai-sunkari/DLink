import React, { useEffect, useRef, useState } from 'react';
import { motion, useMotionValueEvent, useScroll, useSpring, useTransform } from 'framer-motion';
import chandlerFeedHdUrl from '../../assets/stickers/chandler-feed-hd.webp';
import { FlickerText, type FlickerTextHandle } from './FlickerText';

interface MoreThanFeedSectionProps {
  reducedMotion?: boolean;
}

const ChaiCupSvg = () => (
  <svg viewBox="0 0 64 64" className="h-8 w-8 sm:h-11 sm:w-11" aria-hidden="true">
    <path d="M18 24 H44 L40 52 H22 Z" fill="#FDC067" stroke="#03594E" strokeWidth="3" strokeLinejoin="round" />
    <path d="M14 24 H48 L45 17 H17 Z" fill="#FAF8F4" stroke="#03594E" strokeWidth="3" strokeLinejoin="round" />
    <path d="M26 11 Q28 7 26 3 M36 11 Q38 7 36 3" stroke="#03594E" strokeWidth="2.5" strokeLinecap="round" fill="none" />
  </svg>
);

const NotebookSvg = () => (
  <svg viewBox="0 0 64 64" className="h-8 w-8 sm:h-11 sm:w-11" aria-hidden="true">
    <rect x="14" y="12" width="36" height="42" rx="5" fill="#FFFF95" stroke="#03594E" strokeWidth="3" />
    <line x1="21" y1="12" x2="21" y2="54" stroke="#03594E" strokeWidth="2.5" />
    <line x1="27" y1="24" x2="43" y2="24" stroke="#03594E" strokeWidth="3" strokeLinecap="round" />
    <line x1="27" y1="34" x2="41" y2="34" stroke="#03594E" strokeWidth="3" strokeLinecap="round" />
  </svg>
);

const CameraSvg = () => (
  <svg viewBox="0 0 64 64" className="h-8 w-8 sm:h-11 sm:w-11" aria-hidden="true">
    <rect x="10" y="20" width="44" height="30" rx="6" fill="#AEFBFE" stroke="#03594E" strokeWidth="3" />
    <path d="M22 20 L26 13 H38 L42 20 Z" fill="#FFFF95" stroke="#03594E" strokeWidth="3" strokeLinejoin="round" />
    <circle cx="32" cy="35" r="9" fill="#FAF8F4" stroke="#03594E" strokeWidth="3" />
    <circle cx="32" cy="35" r="4" fill="#03594E" />
  </svg>
);

const ChatBubbleSvg = () => (
  <svg viewBox="0 0 64 64" className="h-8 w-8 sm:h-11 sm:w-11" aria-hidden="true">
    <path
      d="M12 16 H52 C55 16 57 18 57 21 V41 C57 44 55 46 52 46 H26 L14 55 V46 H12 C9 46 7 44 7 41 V21 C7 18 9 16 12 16 Z"
      fill="#82EDA7"
      stroke="#03594E"
      strokeWidth="3"
      strokeLinejoin="round"
    />
    <circle cx="24" cy="31" r="2.8" fill="#03594E" />
    <circle cx="32" cy="31" r="2.8" fill="#03594E" />
    <circle cx="40" cy="31" r="2.8" fill="#03594E" />
  </svg>
);

const HeadphonesSvg = () => (
  <svg viewBox="0 0 64 64" className="h-8 w-8 sm:h-11 sm:w-11" aria-hidden="true">
    <path d="M14 36 V30 C14 19 22 12 32 12 C42 12 50 19 50 30 V36" fill="none" stroke="#03594E" strokeWidth="3.5" strokeLinecap="round" />
    <rect x="10" y="33" width="11" height="18" rx="5" fill="#F5BBFC" stroke="#03594E" strokeWidth="3" />
    <rect x="43" y="33" width="11" height="18" rx="5" fill="#F5BBFC" stroke="#03594E" strokeWidth="3" />
  </svg>
);

const HostelKeySvg = () => (
  <svg viewBox="0 0 64 64" className="h-8 w-8 sm:h-11 sm:w-11" aria-hidden="true">
    <circle cx="22" cy="26" r="11" fill="#F5BBFC" stroke="#03594E" strokeWidth="3" />
    <circle cx="22" cy="26" r="4" fill="#FAF8F4" stroke="#03594E" strokeWidth="2.5" />
    <path d="M32 28 H52 V36 H46 V42 H40 V35 H32 Z" fill="#FFFF95" stroke="#03594E" strokeWidth="3" strokeLinejoin="round" />
  </svg>
);

const CollegeIdSvg = () => (
  <svg viewBox="0 0 64 64" className="h-8 w-8 sm:h-11 sm:w-11" aria-hidden="true">
    <path d="M28 8 L32 18 L36 8" stroke="#03594E" strokeWidth="3" fill="none" strokeLinecap="round" />
    <rect x="14" y="18" width="36" height="34" rx="5" fill="#FDCDDD" stroke="#03594E" strokeWidth="3" />
    <circle cx="26" cy="31" r="4.5" fill="#FAF8F4" stroke="#03594E" strokeWidth="2.5" />
    <line x1="22" y1="43" x2="42" y2="43" stroke="#03594E" strokeWidth="3" strokeLinecap="round" />
  </svg>
);

const GradCapSvg = () => (
  <svg viewBox="0 0 64 64" className="h-8 w-8 sm:h-11 sm:w-11" aria-hidden="true">
    <path d="M6 26 L32 14 L58 26 L32 38 Z" fill="#AEFBFE" stroke="#03594E" strokeWidth="3" strokeLinejoin="round" />
    <path d="M18 32 V44 C18 48 25 51 32 51 C39 51 46 48 46 44 V32" fill="#FFFF95" stroke="#03594E" strokeWidth="3" strokeLinejoin="round" />
    <line x1="52" y1="29" x2="52" y2="46" stroke="#03594E" strokeWidth="3" strokeLinecap="round" />
    <circle cx="52" cy="48" r="3" fill="#FDC067" stroke="#03594E" strokeWidth="2" />
  </svg>
);

export const MoreThanFeedSection: React.FC<MoreThanFeedSectionProps> = ({
  reducedMotion = false,
}) => {
  const sectionRef = useRef<HTMLElement>(null);
  const feedSpanRef = useRef<HTMLSpanElement>(null);
  const flickerRef = useRef<FlickerTextHandle>(null);
  const hasEnteredReadableRef = useRef(false);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const sync = () => setIsMobile(window.innerWidth < 640);
    sync();
    window.addEventListener('resize', sync, { passive: true });
    return () => window.removeEventListener('resize', sync);
  }, []);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start end', 'end start'],
  });

  // Smooth responsive scrub (~0.35s) eliminating sticky catch-up stutter
  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 280,
    damping: 36,
    mass: 0.45,
  });
  const p = reducedMotion ? scrollYProgress : smoothProgress;

  // Synchronized master trigger on settled smoothProgress (p):
  // Fires only after MORE, THAN, Chandler pointing, and A FEED. opacity (0.45) have settled,
  // and A FEED. itself is visibly inside the viewport. Re-arms when leaving the section.
  useMotionValueEvent(p, 'change', (latest) => {
    if (reducedMotion) return;

    if (latest <= 0.12 || latest >= 0.92) {
      if (hasEnteredReadableRef.current) {
        hasEnteredReadableRef.current = false;
        flickerRef.current?.resetFlicker();
      }
      return;
    }

    if (latest >= 0.74) {
      flickerRef.current?.cancelAndFill();
      return;
    }

    if (latest >= 0.47 && !hasEnteredReadableRef.current) {
      const el = feedSpanRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const parentOpacity = parseFloat(getComputedStyle(el).opacity || '0');
      const inViewport =
        rect.height > 0 &&
        rect.top < window.innerHeight * 0.92 &&
        rect.bottom > window.innerHeight * 0.08;
      if (inViewport && parentOpacity >= 0.95) {
        hasEnteredReadableRef.current = true;
        flickerRef.current?.playFlicker();
      }
    }
  });

  // Continuous non-fighting card motion across 148svh sticky container
  const cardY = useTransform(
    p,
    [0, 0.32, 0.68, 1],
    reducedMotion ? ['0vh', '0vh', '0vh', '0vh'] : ['36vh', '0vh', '0vh', '-18vh']
  );
  const cardRotate = useTransform(
    p,
    [0, 0.32, 0.68, 1],
    reducedMotion ? [0, 0, 0, 0] : isMobile ? [-2.5, 0, 0, 2] : [-6, 0, 0, 4]
  );
  const cardScale = useTransform(
    p,
    [0, 0.32, 0.68, 1],
    reducedMotion ? [1, 1, 1, 1] : isMobile ? [0.92, 1, 1, 0.96] : [0.86, 1, 1, 0.95]
  );

  // Sequential typography reveals
  const moreY = useTransform(p, [0.22, 0.34], reducedMotion ? ['0%', '0%'] : ['105%', '0%']);
  const moreOp = useTransform(p, [0.22, 0.31], reducedMotion ? [1, 1] : [0, 1]);

  const thanY = useTransform(p, [0.31, 0.41], reducedMotion ? ['0%', '0%'] : ['110%', '0%']);
  const thanOp = useTransform(p, [0.31, 0.39], reducedMotion ? [1, 1] : [0, 1]);

  const feedOp = useTransform(p, [0.39, 0.45], reducedMotion ? [1, 1] : [0, 1]);

  const supportY = useTransform(p, [0.46, 0.56], reducedMotion ? ['0px', '0px'] : ['16px', '0px']);
  const supportOp = useTransform(p, [0.46, 0.55], reducedMotion ? [1, 1] : [0, 1]);

  // Chandler Entrance + Pointing Settle
  const charY = useTransform(
    p,
    [0.1, 0.34],
    reducedMotion ? [0, 0] : isMobile ? [14, 0] : [26, 0]
  );
  const charX = useTransform(
    p,
    [0.1, 0.34, 0.45],
    reducedMotion ? [0, 0, 0] : isMobile ? [-8, 0, 2] : [-18, 0, 6]
  );
  const charScale = useTransform(
    p,
    [0.1, 0.34],
    reducedMotion ? [1, 1] : [0.96, 1]
  );
  const charOp = useTransform(
    p,
    [0.1, 0.28],
    reducedMotion ? [1, 1] : [0, 1]
  );
  const charTilt = useTransform(
    p,
    [0.34, 0.45],
    reducedMotion ? [0, 0] : isMobile ? [0, 1] : [-1.5, 1.5]
  );

  // Floating campus stickers parallax
  const pSlowY = useTransform(p, [0.15, 0.85], reducedMotion ? [0, 0] : isMobile ? [10, -10] : [24, -24]);
  const pMedY = useTransform(p, [0.15, 0.85], reducedMotion ? [0, 0] : isMobile ? [-8, 8] : [-32, 32]);
  const pFastY = useTransform(p, [0.15, 0.85], reducedMotion ? [0, 0] : isMobile ? [12, -12] : [40, -40]);
  const rotCW = useTransform(p, [0.15, 0.85], reducedMotion ? [0, 0] : isMobile ? [-4, 4] : [-9, 9]);
  const rotCCW = useTransform(p, [0.15, 0.85], reducedMotion ? [0, 0] : isMobile ? [4, -4] : [9, -9]);

  return (
    <section
      ref={sectionRef}
      aria-label="More than a feed"
      className="relative -mt-[2px] -mb-[2px] min-h-[132svh] sm:min-h-[148svh] overflow-x-clip"
      style={{ backgroundColor: '#82EDA7' }}
    >
      {/* Top shallow rising mint curve bridging smoothly from Pink (#FDCDDD) */}
      <div
        aria-hidden="true"
        className="pointer-events-none relative z-10 w-full h-[54px] sm:h-[82px] overflow-hidden"
        style={{ backgroundColor: '#FDCDDD' }}
      >
        <div className="absolute inset-x-[-8vw] top-0 bottom-[-2px] rounded-t-[100%] border-t-[1.5px] border-[#03594E] bg-[#82EDA7]" />
      </div>

      {/* Sticky Viewport Stage */}
      <div className="sticky top-0 z-20 flex h-[100svh] w-full items-center justify-center px-3 sm:px-[5vw]">
        <motion.div
          style={{
            y: cardY,
            rotate: cardRotate,
            scale: cardScale,
            transformOrigin: 'center center',
          }}
          className="relative w-[94vw] sm:w-[90vw] max-w-[1720px] min-h-[74svh] sm:h-[83svh] rounded-[34px] sm:rounded-[80px] border-[2px] border-[#03594E] bg-[#FAF8F4] shadow-[-6px_8px_0_#03594E] px-5 sm:px-14 py-10 sm:py-14 flex flex-col items-center justify-center overflow-hidden will-change-transform"
        >
          {/* 8 Floating Illustrated Campus Objects around the outer edges */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <motion.div
              style={{ y: pSlowY, rotate: rotCCW }}
              className="absolute left-3 top-3 sm:left-10 sm:top-10 rounded-2xl border-[1.5px] border-[#03594E] bg-[#FFFF95] p-2 sm:p-3 shadow-[-2px_3px_0_#03594E]"
            >
              <ChaiCupSvg />
            </motion.div>

            <motion.div
              style={{ y: pMedY, rotate: rotCW }}
              className="hidden sm:flex absolute left-[24%] top-8 rounded-2xl border-[1.5px] border-[#03594E] bg-[#F5BBFC] p-2.5 shadow-[-2px_3px_0_#03594E]"
            >
              <HostelKeySvg />
            </motion.div>

            <motion.div
              style={{ y: pFastY, rotate: rotCW }}
              className="absolute right-3 top-3 sm:right-12 sm:top-10 rounded-2xl border-[1.5px] border-[#03594E] bg-[#FDCDDD] p-2 sm:p-3 shadow-[-2px_3px_0_#03594E]"
            >
              <CameraSvg />
            </motion.div>

            <motion.div
              style={{ y: pFastY, rotate: rotCCW }}
              className="hidden lg:flex absolute left-8 top-[46%] -translate-y-1/2 rounded-2xl border-[1.5px] border-[#03594E] bg-[#AEFBFE] p-3 shadow-[-2px_3px_0_#03594E]"
            >
              <HeadphonesSvg />
            </motion.div>

            <motion.div
              style={{ y: pMedY, rotate: rotCW }}
              className="hidden lg:flex absolute right-10 top-[46%] -translate-y-1/2 rounded-2xl border-[1.5px] border-[#03594E] bg-[#FFFF95] p-3 shadow-[-2px_3px_0_#03594E]"
            >
              <GradCapSvg />
            </motion.div>

            <motion.div
              style={{ y: pMedY, rotate: rotCW }}
              className="hidden sm:flex absolute left-14 bottom-10 rounded-2xl border-[1.5px] border-[#03594E] bg-[#AEFBFE] p-3 shadow-[-2px_3px_0_#03594E]"
            >
              <NotebookSvg />
            </motion.div>

            <motion.div
              style={{ y: pSlowY, rotate: rotCCW }}
              className="hidden sm:flex absolute right-[24%] bottom-8 rounded-2xl border-[1.5px] border-[#03594E] bg-[#FDC067] p-2.5 shadow-[-2px_3px_0_#03594E]"
            >
              <CollegeIdSvg />
            </motion.div>

            <motion.div
              style={{ y: pSlowY, rotate: rotCCW }}
              className="absolute right-3 bottom-3 sm:right-12 sm:bottom-10 rounded-2xl border-[1.5px] border-[#03594E] bg-[#82EDA7] p-2 sm:p-3 shadow-[-2px_3px_0_#03594E]"
            >
              <ChatBubbleSvg />
            </motion.div>
          </div>

          {/* Full-Body Chandler Character standing below MORE, left of THAN, pointing toward A FEED. */}
          <motion.div
            aria-hidden="true"
            style={{
              x: charX,
              y: charY,
              scale: charScale,
              opacity: charOp,
              rotate: charTilt,
              transformOrigin: '35% 92%',
            }}
            className="pointer-events-none absolute left-4 bottom-4 w-[27vw] max-w-[120px] sm:left-[15%] sm:bottom-[8%] sm:w-[20%] sm:max-w-[240px] lg:left-[18%] lg:w-[17%] lg:max-w-[275px] z-20 select-none"
          >
            {/* Mint-green elliptical ground shadow beneath the shoes */}
            <div
              className="absolute -bottom-1.5 left-[8%] w-[64%] h-3 sm:h-4 rounded-full bg-[#82EDA7]/65"
              aria-hidden="true"
            />
            <img
              src={chandlerFeedHdUrl}
              alt=""
              draggable={false}
              loading="lazy"
              decoding="async"
              className="relative z-10 w-full h-auto object-contain block"
            />
          </motion.div>

          {/* Staggered Display Typography (unobstructed) */}
          <h2 className="dl-display relative z-10 w-full max-w-[920px] text-[clamp(2.35rem,7.8vw,116px)] leading-[0.9] tracking-[-0.035em]">
            <span className="sr-only">More than a feed.</span>
            <span aria-hidden="true" className="block space-y-1 sm:space-y-2">
              <span className="block overflow-hidden py-[0.04em]">
                <motion.span style={{ y: moreY, opacity: moreOp }} className="block text-left">
                  MORE
                </motion.span>
              </span>
              <span className="block overflow-hidden py-[0.04em]">
                <motion.span style={{ y: thanY, opacity: thanOp }} className="block text-center pl-[14%] sm:pl-[8%]">
                  THAN
                </motion.span>
              </span>
              <span className="block overflow-hidden py-[0.04em]">
                <motion.span ref={feedSpanRef} style={{ opacity: feedOp }} className="block text-right">
                  <FlickerText
                    ref={flickerRef}
                    text="A FEED."
                    reducedMotion={reducedMotion}
                  />
                </motion.span>
              </span>
            </span>
          </h2>

          {/* Supporting copy & handwritten caption */}
          <motion.div
            style={{ y: supportY, opacity: supportOp }}
            className="relative z-10 mt-6 sm:mt-10 pl-[24vw] sm:pl-[14%] text-center"
          >
            <p className="text-sm sm:text-xl md:text-2xl font-extrabold text-[#03594E] max-w-[520px] mx-auto">
              Four ways to connect. One campus to call home.
            </p>
            <p className="dl-script mt-2 sm:mt-3 text-xl sm:text-[32px] leading-none">
              and we’re just getting started.
            </p>
          </motion.div>
        </motion.div>
      </div>
    </section>
  );
};
