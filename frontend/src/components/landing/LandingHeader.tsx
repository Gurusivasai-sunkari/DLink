import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Pause, Play } from 'lucide-react';
import { DLinkWordmark } from './DLinkWordmark';

interface LandingHeaderProps {
  onSignUp: () => void;
  onNavigateTerms?: () => void;
  onNavigatePrivacy?: () => void;
  reducedMotion?: boolean;
  motionPaused?: boolean;
  onToggleMotionPaused?: () => void;
}

export const LandingHeader: React.FC<LandingHeaderProps> = ({
  onSignUp,
  onNavigateTerms,
  onNavigatePrivacy,
  reducedMotion = false,
  motionPaused = false,
  onToggleMotionPaused,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const headerEl = headerRef.current;
    if (!headerEl) return;

    const updateHeaderBottom = () => {
      const buttons = headerEl.querySelectorAll('button');
      let maxBottom = headerEl.getBoundingClientRect().bottom;
      buttons.forEach((btn) => {
        const r = btn.getBoundingClientRect();
        if (r.bottom > maxBottom) maxBottom = r.bottom;
      });
      const shadowY = window.innerWidth < 768 ? 3 : 5;
      const occupied = Math.ceil(maxBottom + shadowY);
      document.documentElement.style.setProperty('--dl-header-bottom', `${occupied}px`);
    };

    updateHeaderBottom();
    const ro = new ResizeObserver(updateHeaderBottom);
    ro.observe(headerEl);
    window.addEventListener('resize', updateHeaderBottom, { passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateHeaderBottom);
    };
  }, []);

  // Keyboard focus containment & Escape handling for menu
  useEffect(() => {
    const headerEl = headerRef.current;
    if (!headerEl) return;

    const updateHeaderBottom = () => {
      const buttons = headerEl.querySelectorAll('button');
      let maxBottom = headerEl.getBoundingClientRect().bottom;
      buttons.forEach((btn) => {
        const r = btn.getBoundingClientRect();
        if (r.bottom > maxBottom) maxBottom = r.bottom;
      });
      const shadowY = window.innerWidth < 768 ? 3 : 5;
      const occupied = Math.ceil(maxBottom + shadowY);
      document.documentElement.style.setProperty('--dl-header-bottom', `${occupied}px`);
    };

    updateHeaderBottom();
    const ro = new ResizeObserver(updateHeaderBottom);
    ro.observe(headerEl);
    window.addEventListener('resize', updateHeaderBottom, { passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateHeaderBottom);
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    closeBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMenuOpen(false);
        menuBtnRef.current?.focus();
        return;
      }
      if (e.key === 'Tab' && overlayRef.current) {
        const focusables = overlayRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  const scrollToAnchor = (e: React.MouseEvent<HTMLAnchorElement>, id: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    setMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
    }
  };

  return (
    <>
      {/* Single fixed top navigation (left MENU + right SIGN UP only; center stays non-blocking) */}
      <header ref={headerRef} className="fixed inset-x-0 top-0 z-50 pointer-events-none px-3 sm:px-[30px] pt-3 sm:pt-6">
        <nav
          aria-label="Primary"
          className="mx-auto flex max-w-[1860px] items-center justify-between gap-2 pointer-events-none"
        >
          {/* Left Track: MENU in lilac */}
          <div className="pointer-events-auto">
            <button
              ref={menuBtnRef}
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-expanded={menuOpen}
              aria-controls="dl-nav-menu"
              className="dl-pill inline-flex h-[44px] min-w-[84px] lg:h-[54px] lg:min-w-[114px] items-center justify-center rounded-full bg-[#F5BBFC] px-4 lg:px-6 text-xs sm:text-sm font-black uppercase tracking-tight cursor-pointer"
            >
              MENU
            </button>
          </div>

          {/* Right Track: SIGN UP in lemon matching MENU dimensions */}
          <div className="pointer-events-auto">
            <button
              type="button"
              onClick={onSignUp}
              className="dl-pill inline-flex h-[44px] min-w-[84px] lg:h-[54px] lg:min-w-[114px] items-center justify-center rounded-full bg-[#FFFF95] px-4 lg:px-6 text-xs sm:text-sm font-black uppercase tracking-tight cursor-pointer"
            >
              SIGN UP
            </button>
          </div>
        </nav>
      </header>

      {/* Pastel Overlay Menu */}
      <AnimatePresence>
        {menuOpen && (
          <motion.div
            id="dl-nav-menu"
            ref={overlayRef}
            role="dialog"
            aria-modal="true"
            aria-label="Site navigation"
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: '-5%' }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: '-5%' }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="fixed inset-0 z-[90] flex flex-col justify-between bg-[#82EDA7] p-5 sm:p-10"
          >
            <div className="mx-auto flex w-full max-w-[760px] items-center justify-between">
              <DLinkWordmark text="DLink" className="text-3xl sm:text-4xl" />
              <button
                ref={closeBtnRef}
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  menuBtnRef.current?.focus();
                }}
                aria-label="Close menu"
                className="dl-pill inline-flex h-[44px] w-[44px] items-center justify-center rounded-full bg-[#FAF8F4] cursor-pointer"
              >
                <X className="h-5 w-5 text-[#03594E]" />
              </button>
            </div>

            <div className="mx-auto flex w-full max-w-[760px] flex-col gap-3.5 my-auto">
              {[
                { label: 'Explore', href: '#explore', id: 'explore', bg: '#F5BBFC' },
                { label: 'Features', href: '#features', id: 'features', bg: '#FDCDDD' },
                { label: 'Why DLink?', href: '#why', id: 'why', bg: '#AEFBFE' },
              ].map((item, idx) => (
                <motion.a
                  key={item.id}
                  href={item.href}
                  onClick={(e) => scrollToAnchor(e, item.id)}
                  initial={reducedMotion ? false : { opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: reducedMotion ? 0 : 0.04 * idx, duration: 0.2 }}
                  className="dl-pill dl-display flex min-h-[58px] items-center justify-between rounded-[24px] px-6 text-2xl sm:text-3xl"
                  style={{ backgroundColor: item.bg }}
                >
                  <span>{item.label}</span>
                  <span aria-hidden="true">→</span>
                </motion.a>
              ))}
            </div>

            <div className="mx-auto flex w-full max-w-[760px] flex-wrap items-center justify-between gap-3 pt-4 border-t border-[#03594E]/30 text-sm font-extrabold text-[#03594E]">
              <div className="flex items-center gap-5">
                {onNavigatePrivacy && (
                  <a
                    href="/privacy"
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                      e.preventDefault();
                      setMenuOpen(false);
                      onNavigatePrivacy();
                    }}
                    className="underline underline-offset-4 hover:opacity-80"
                  >
                    Privacy
                  </a>
                )}
                {onNavigateTerms && (
                  <a
                    href="/terms"
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                      e.preventDefault();
                      setMenuOpen(false);
                      onNavigateTerms();
                    }}
                    className="underline underline-offset-4 hover:opacity-80"
                  >
                    Terms
                  </a>
                )}
              </div>

              {!reducedMotion && onToggleMotionPaused && (
                <button
                  type="button"
                  onClick={onToggleMotionPaused}
                  aria-pressed={motionPaused}
                  className="dl-pill inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-[#FAF8F4] px-4 py-1.5 text-xs font-extrabold uppercase cursor-pointer"
                >
                  {motionPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                  {motionPaused ? 'Resume motion' : 'Pause motion'}
                </button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
