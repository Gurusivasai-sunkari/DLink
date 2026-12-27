import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import '../styles/landing-dlink.css';
import { CampusInlinePhotos } from '../components/landing/CampusInlinePhotos';
import { DLinkAuthDialog } from '../components/landing/DLinkAuthDialog';
import { DLinkMascot } from '../components/landing/DLinkMascot';
import chaiAvatarUrl from '../assets/stickers/chai-avatar.webp';
import { DLinkWordmark } from '../components/landing/DLinkWordmark';
import { HeroProximityHeading } from '../components/landing/HeroProximityHeading';
import { LandingHeader } from '../components/landing/LandingHeader';
import { MascotMissionSection } from '../components/landing/MascotMissionSection';
import { OpeningLoader, shouldSkipOpeningLoader } from '../components/landing/OpeningLoader';
import { PhoneFanSection } from '../components/landing/PhoneFanSection';
import { StoryBelongingTrail } from '../components/landing/StoryBelongingTrail';

const FeatureCarouselSection = lazy(() =>
  import('../components/landing/FeatureCarouselSection').then((m) => ({
    default: m.FeatureCarouselSection,
  }))
);
const MoreThanFeedSection = lazy(() =>
  import('../components/landing/MoreThanFeedSection').then((m) => ({
    default: m.MoreThanFeedSection,
  }))
);
const StudentCrowdScene = lazy(() =>
  import('../components/landing/StudentCrowdScene').then((m) => ({
    default: m.StudentCrowdScene,
  }))
);
const TinctureSloshButton = lazy(() =>
  import('../components/landing/TinctureSloshButton').then((m) => ({
    default: m.TinctureSloshButton,
  }))
);

const DeferredMount: React.FC<{
  children: React.ReactNode;
  fallback: React.ReactNode;
  rootMargin?: string;
}> = ({ children, fallback, rootMargin = '900px 0px' }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(
    () => typeof IntersectionObserver === 'undefined'
  );

  useEffect(() => {
    if (ready) return;
    const el = hostRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setReady(true);
          obs.disconnect();
        }
      },
      { rootMargin }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [ready, rootMargin]);

  if (ready) return <>{children}</>;
  return <div ref={hostRef}>{fallback}</div>;
};

interface LandingPageProps {
  onGoogleSignIn: (idToken: string) => Promise<void>;
  onAdminLoginNavigate: () => void;
  onNavigateTerms?: () => void;
  onNavigatePrivacy?: () => void;
  demoEnabled?: boolean;
  onEnterDemo?: () => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({
  onGoogleSignIn,
  onAdminLoginNavigate,
  onNavigateTerms,
  onNavigatePrivacy,
  onEnterDemo,
}) => {
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [skipLoader] = useState(() => shouldSkipOpeningLoader());
  const [introDone, setIntroDone] = useState(() => skipLoader);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [motionPaused, setMotionPaused] = useState(false);
  const [hubPulse, setHubPulse] = useState(false);
  const [logoExpanded, setLogoExpanded] = useState(false);
  const [heroBadgeEye, setHeroBadgeEye] = useState({ x: 0, y: 0 });
  const crowdSectionRef = useRef<HTMLElement>(null);
  const openDlinkBtnRef = useRef<HTMLButtonElement>(null);
  const heroBadgeRef = useRef<HTMLButtonElement>(null);
  const logoTouchTimerRef = useRef<number>(0);

  // Pastel sheet navigation transition (Terms = lemon, Privacy = lilac)
  const [sheetNav, setSheetNav] = useState<{ color: string; label: string } | null>(null);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const sync = () => setReducedMotion(Boolean(mq?.matches));
    sync();
    mq?.addEventListener?.('change', sync);
    return () => mq?.removeEventListener?.('change', sync);
  }, []);

  useEffect(() => {
    const preloader = document.getElementById('dlink-initial-loader');
    if (preloader) preloader.style.display = 'none';
    const prevHtmlBg = document.documentElement.style.backgroundColor;
    const prevBodyBg = document.body.style.backgroundColor;
    document.documentElement.style.backgroundColor = '#82EDA7';
    document.body.style.backgroundColor = '#82EDA7';

    const hash = window.location.hash;
    if (hash === '#story') {
      document.getElementById('why')?.scrollIntoView({ behavior: 'auto' });
    } else if (hash === '#phones') {
      document.getElementById('explore')?.scrollIntoView({ behavior: 'auto' });
    }

    return () => {
      document.documentElement.style.backgroundColor = prevHtmlBg;
      document.body.style.backgroundColor = prevBodyBg;
    };
  }, []);

  const handleHeroLogoTap = () => {
    if (window.matchMedia?.('(pointer: coarse)').matches) {
      setLogoExpanded(true);
      if (logoTouchTimerRef.current) window.clearTimeout(logoTouchTimerRef.current);
      logoTouchTimerRef.current = window.setTimeout(() => setLogoExpanded(false), 1400);
    }
    window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
  };

  useEffect(() => {
    if (reducedMotion || motionPaused) {
      setHeroBadgeEye({ x: 0, y: 0 });
      return;
    }
    const fine = window.matchMedia?.('(pointer: fine)').matches;
    if (!fine) return;

    let raf = 0;
    let last = { x: 0, y: 0 };
    const update = () => {
      raf = 0;
      const btn = heroBadgeRef.current;
      if (!btn) return;
      const r = btn.getBoundingClientRect();
      if (r.bottom < 0) return;
      const dx = (last.x - (r.left + r.width / 2)) / Math.max(120, window.innerWidth * 0.25);
      const dy = (last.y - (r.top + r.height / 2)) / Math.max(120, window.innerHeight * 0.25);
      setHeroBadgeEye({
        x: Math.max(-2, Math.min(2, dx * 2)),
        y: Math.max(-1.8, Math.min(1.8, dy * 1.8)),
      });
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      last = { x: e.clientX, y: e.clientY };
      if (!raf) raf = window.requestAnimationFrame(update);
    };
    const onLeave = () => setHeroBadgeEye({ x: 0, y: 0 });
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('mouseleave', onLeave);
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('mouseleave', onLeave);
    };
  }, [reducedMotion, motionPaused]);

  const handleOpenAuth = () => {
    setAuthError(null);
    setAuthModalOpen(true);
  };

  const handleCredential = async (idToken: string) => {
    setAuthError(null);
    setSigningIn(true);
    try {
      await onGoogleSignIn(idToken);
      setAuthModalOpen(false);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleExplorePhones = () => {
    const el = document.getElementById('explore');
    el?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  };

  const navigateWithPastelSheet = (target: 'terms' | 'privacy', handler?: () => void) => {
    if (!handler) return;
    if (reducedMotion) {
      handler();
      return;
    }
    setSheetNav({
      color: target === 'privacy' ? '#F5BBFC' : '#FFFF95',
      label: 'DLink',
    });
    window.setTimeout(() => {
      handler();
    }, 640);
  };

  return (
    <div className="dl-landing min-h-[100dvh] flex flex-col">
      {!skipLoader && !introDone && (
        <OpeningLoader onComplete={() => setIntroDone(true)} />
      )}

      <main className="flex-1">
        {/* 1 & 2 · ONE SCREEN, ONE EXPLORATION ACTION (100svh hero grid) */}
        <section
          aria-label="Hero"
          className="relative min-h-[100svh] grid grid-rows-[auto_1fr_auto] px-3 sm:px-[30px] pb-6 sm:pb-10 overflow-x-clip"
          style={{
            backgroundColor: '#82EDA7',
            paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))',
          }}
        >
          <LandingHeader
            onSignUp={handleOpenAuth}
            onNavigateTerms={onNavigateTerms ? () => navigateWithPastelSheet('terms', onNavigateTerms) : undefined}
            onNavigatePrivacy={onNavigatePrivacy ? () => navigateWithPastelSheet('privacy', onNavigatePrivacy) : undefined}
            reducedMotion={reducedMotion}
            motionPaused={motionPaused}
            onToggleMotionPaused={() => setMotionPaused((p) => !p)}
          />

          {/* Row 1: Hero-only centered vertical stack (DLink badge aligned with side buttons + "meet DLink") */}
          <div className="relative z-20 flex flex-col items-center pt-3 sm:pt-6">
            <button
              ref={heroBadgeRef}
              type="button"
              onClick={handleHeroLogoTap}
              onMouseEnter={() => setLogoExpanded(true)}
              onMouseLeave={() => setLogoExpanded(false)}
              onFocus={() => setLogoExpanded(true)}
              onBlur={() => setLogoExpanded(false)}
              aria-label="DLink"
              className="dl-pill inline-flex h-[44px] lg:h-[54px] max-w-[calc(100vw-204px)] sm:max-w-none items-center justify-center rounded-full bg-[#FAF8F4] px-2 cursor-pointer overflow-hidden"
            >
              <DLinkMascot
                pose="badge"
                showTicks={false}
                eyeOffset={heroBadgeEye}
                className="h-[32px] w-[32px] lg:h-[38px] lg:w-[38px] shrink-0"
              />
              <span
                aria-hidden="true"
                className="inline-flex items-center overflow-hidden transition-all duration-250 ease-out"
                style={{
                  maxWidth: logoExpanded ? '66px' : '0px',
                  opacity: logoExpanded ? 1 : 0,
                  marginLeft: logoExpanded ? '3px' : '0px',
                  paddingRight: logoExpanded ? '8px' : '0px',
                }}
              >
                <DLinkWordmark text="Link" className="text-[18px] lg:text-[22px]" />
              </span>
            </button>

            <p className="dl-script mt-[13px] sm:mt-[18px] text-center text-2xl sm:text-4xl leading-[0.82]">
              meet DLink
            </p>
          </div>

          {/* Row 2: Flexible centered H1 row (dynamic proximity on desktop fine pointers) */}
          <div className="relative z-20 flex items-center justify-center py-2 sm:py-4">
            <HeroProximityHeading
              reducedMotion={reducedMotion}
              motionPaused={motionPaused}
              entranceReady={introDone || skipLoader}
            />
          </div>

          {/* Row 3: Bottom single EXPLORE DLINK pill + "SRM AP only!" tucked below its right side */}
          <div className="relative z-20 flex justify-center pb-2 sm:pb-4">
            <div className="relative inline-flex flex-col items-center">
              <button
                type="button"
                onClick={handleExplorePhones}
                className="dl-pill dl-display inline-flex min-h-[50px] sm:min-h-[56px] items-center justify-center rounded-full bg-[#FAF8F4] px-8 sm:px-10 py-3 text-base sm:text-lg cursor-pointer"
              >
                EXPLORE DLINK
              </button>
              <span
                aria-hidden="true"
                className="dl-script mt-1.5 self-end -mr-2 sm:-mr-4 rotate-[-5deg] text-lg sm:text-xl whitespace-nowrap"
              >
                SRM AP only!
              </span>
            </div>
          </div>

          {/* Lower-left waving mascot clear of bottom action */}
          <div
            className="pointer-events-none absolute bottom-1 sm:bottom-2 left-[2.5vw] sm:left-[4vw] z-10 w-[88px] sm:w-[148px] md:w-[172px]"
            style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
          >
            <div className={!reducedMotion && !motionPaused ? 'dl-hero-bob' : ''}>
              <DLinkMascot
                pose="waving"
                wave={!reducedMotion && !motionPaused}
                blink={!reducedMotion}
                animate={!reducedMotion}
                className="w-full h-auto"
              />
            </div>
          </div>

          {/* Lower-right Chai Avatar sticker easter egg (smaller than mascot, subtle steam) */}
          <motion.div
            aria-hidden="true"
            initial={reducedMotion ? false : { y: 18, rotate: 5, opacity: 0 }}
            animate={
              introDone || skipLoader
                ? { y: 0, rotate: 2, opacity: 1 }
                : { y: 18, rotate: 5, opacity: 0 }
            }
            transition={{
              duration: reducedMotion ? 0 : 0.65,
              delay: reducedMotion ? 0 : 0.55,
              ease: [0.22, 1, 0.36, 1],
            }}
            whileHover={reducedMotion ? undefined : { rotate: 5 }}
            className="pointer-events-none sm:pointer-events-auto absolute right-[3vw] sm:right-[5.5vw] bottom-2 sm:bottom-[4.5vh] z-10 w-[64px] sm:w-[98px] xl:w-[118px] select-none"
            style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
          >
            <div className="relative w-full">
              {!reducedMotion && !motionPaused && (
                <svg
                  viewBox="0 0 36 28"
                  className="pointer-events-none absolute left-[18%] -top-[18%] w-[26%] h-auto overflow-visible"
                >
                  <motion.path
                    d="M10 24 Q6 16 11 9 Q15 4 11 0"
                    fill="none"
                    stroke="#03594E"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    animate={{ y: [0, -10], opacity: [0, 0.65, 0] }}
                    transition={{ duration: 2.6, repeat: Infinity, ease: 'easeOut' }}
                  />
                  <motion.path
                    d="M22 25 Q26 17 21 10 Q18 5 22 1"
                    fill="none"
                    stroke="#03594E"
                    strokeWidth="2"
                    strokeLinecap="round"
                    animate={{ y: [0, -9], opacity: [0, 0.55, 0] }}
                    transition={{ duration: 2.9, delay: 0.9, repeat: Infinity, ease: 'easeOut' }}
                  />
                </svg>
              )}
              <img
                src={chaiAvatarUrl}
                alt=""
                draggable={false}
                className="w-full h-auto block drop-shadow-[-2px_3px_0_rgba(3,89,78,0.22)]"
              />
            </div>
          </motion.div>
        </section>

        {/* 3 · THREE PHONE PREVIEWS (#explore) */}
        <PhoneFanSection reducedMotion={reducedMotion} />

        {/* 4 · YELLOW CAMPUS STATEMENT */}
        <CampusInlinePhotos reducedMotion={reducedMotion} />

        {/* 5 · WITH DLink YOU CAN (#features) */}
        <DeferredMount
          fallback={<div id="features" aria-hidden="true" className="min-h-[80svh]" style={{ backgroundColor: '#82EDA7' }} />}
        >
          <Suspense fallback={<div aria-hidden="true" className="min-h-[80svh]" style={{ backgroundColor: '#82EDA7' }} />}>
            <FeatureCarouselSection reducedMotion={reducedMotion} />
          </Suspense>
        </DeferredMount>

        {/* 6 · AQUA WAVE MASCOT & MERGED MESSAGE (#why) */}
        <MascotMissionSection reducedMotion={reducedMotion} motionPaused={motionPaused} />

        {/* 7 · PINK INVITATION & FAN */}
        <StoryBelongingTrail
          reducedMotion={reducedMotion}
          motionPaused={motionPaused}
        />

        {/* 7B · MORE THAN A FEED CREAM BRIDGE */}
        <DeferredMount
          fallback={<div aria-hidden="true" className="min-h-[132svh] sm:min-h-[148svh]" style={{ backgroundColor: '#82EDA7' }} />}
        >
          <Suspense fallback={<div aria-hidden="true" className="min-h-[132svh] sm:min-h-[148svh]" style={{ backgroundColor: '#82EDA7' }} />}>
            <MoreThanFeedSection reducedMotion={reducedMotion} />
          </Suspense>
        </DeferredMount>

        {/* 8 · FINAL INVITATION ON CONTINUOUS LEMON FIELD + CROWD + RELAY */}
        <section
          id="closing-crowd"
          ref={crowdSectionRef}
          aria-label="Join DLink"
          className="dl-anchor box-border relative w-full min-h-[100svh] min-h-[100dvh] text-center overflow-hidden grid"
          style={{
            backgroundColor: '#82EDA7',
            gridTemplateRows: 'clamp(76px, 13vh, 130px) auto auto 1fr',
          }}
        >
          {/* Outer pink & mint curves with continuous lemon field starting ABOVE the letterforms */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-[-8vw] top-0 bottom-0 rounded-t-[100%] border-t-[1.5px] border-[#03594E] bg-[#FDCDDD]/35"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-[-8vw] top-[2%] bottom-0 rounded-t-[100%] border-t-[1.5px] border-[#03594E] bg-[#82EDA7]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-[-10vw] top-[7%] bottom-0 rounded-t-[100%] border-t-[1.5px] border-[#03594E] bg-[#FFFF95]"
          />

          {/* Row 1: Top clearance */}
          <div aria-hidden="true" />

          {/* Row 2: Two-line desktop heading (second line ~1.10x) + Supporting Copy */}
          <motion.div
            initial={reducedMotion ? false : { y: 18, opacity: 0 }}
            whileInView={{ y: 0, opacity: 1 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: reducedMotion ? 0 : 0.48, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-30 mx-auto max-w-[1400px] px-4 sm:px-6"
          >
            <h2 className="dl-display tracking-[-0.035em] leading-[0.94]">
              <span className="block text-[clamp(1.85rem,4.45vw,88px)]">
                DON’T JUST BE ON CAMPUS.
              </span>
              <span className="block mt-1 text-[clamp(2.05rem,4.95vw,98px)]">
                BE PART OF IT.
              </span>
            </h2>
            <p className="mt-4 sm:mt-6 text-sm sm:text-xl font-extrabold text-[#03594E]">
              Join the conversations happening around you.
            </p>
          </motion.div>

          {/* Row 3: Interactive OPEN DLINK CTA (TinctureSlosh liquid pill) */}
          <motion.div
            initial={reducedMotion ? false : { y: 14, opacity: 0 }}
            whileInView={{ y: 0, opacity: 1 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: reducedMotion ? 0 : 0.45, delay: reducedMotion ? 0 : 0.1, ease: [0.22, 1, 0.36, 1] }}
            className="relative z-30 mt-5 sm:mt-7 flex justify-center"
          >
            <DeferredMount
              fallback={
                <div className="min-h-[50px] sm:min-h-[56px] min-w-[172px] sm:min-w-[192px] rounded-full bg-[#83EBAB]" />
              }
            >
              <Suspense
                fallback={
                  <div className="min-h-[50px] sm:min-h-[56px] min-w-[172px] sm:min-w-[192px] rounded-full bg-[#83EBAB]" />
                }
              >
                <TinctureSloshButton
                  ref={openDlinkBtnRef}
                  onClick={handleOpenAuth}
                  hubPulse={hubPulse}
                  reducedMotion={reducedMotion}
                  motionPaused={motionPaused || authModalOpen}
                />
              </Suspense>
            </DeferredMount>
          </motion.div>

          {/* Row 4: Flexible Stage (Relay + Crowd) */}
          <div className="relative z-20 w-full min-h-[280px] sm:min-h-[360px]" aria-hidden="true" />

          {/* Full-stage Open Peeps crowd & overlapping relay overlay (pointer-events-none) */}
          <DeferredMount fallback={null}>
            <Suspense fallback={null}>
              <StudentCrowdScene
                stageRef={crowdSectionRef}
                hubRef={openDlinkBtnRef}
                onHubPulse={setHubPulse}
                reducedMotion={reducedMotion}
                motionPaused={motionPaused || authModalOpen}
              />
            </Suspense>
          </DeferredMount>
        </section>
      </main>

      {/* Pastel Sheet Internal Navigation Transition */}
      <AnimatePresence>
        {sheetNav && (
          <motion.div
            aria-hidden="true"
            initial={{ y: '100%' }}
            animate={{ y: '0%' }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            className="fixed inset-0 z-[130] flex items-end justify-center p-8"
            style={{ backgroundColor: sheetNav.color }}
          >
            <motion.span
              initial={{ y: 40, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ duration: 0.4, delay: 0.12 }}
              className="dl-display text-[14vw] leading-none"
            >
              {sheetNav.label}
            </motion.span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Dedicated Sign In Dialog (Desktop Modal + Mobile Bottom Sheet) */}
      <DLinkAuthDialog
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onCredential={handleCredential}
        signingIn={signingIn}
        authError={authError}
        onNavigateTerms={
          onNavigateTerms ? () => navigateWithPastelSheet('terms', onNavigateTerms) : undefined
        }
        onNavigatePrivacy={
          onNavigatePrivacy
            ? () => navigateWithPastelSheet('privacy', onNavigatePrivacy)
            : undefined
        }
        onAdminLoginNavigate={onAdminLoginNavigate}
        onEnterDemo={import.meta.env.DEV ? onEnterDemo : undefined}
        reducedMotion={reducedMotion}
      />
    </div>
  );
};
