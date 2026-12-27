import React, { useEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { GoogleSignInButton } from '../GoogleSignInButton';
import { DLinkMascot } from './DLinkMascot';

export interface DLinkAuthDialogProps {
  open: boolean;
  onClose: () => void;
  onCredential: (idToken: string) => Promise<void> | void;
  signingIn: boolean;
  authError: string | null;
  onNavigateTerms?: () => void;
  onNavigatePrivacy?: () => void;
  onAdminLoginNavigate: () => void;
  onEnterDemo?: () => void;
  reducedMotion?: boolean;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const DLinkAuthDialog: React.FC<DLinkAuthDialogProps> = ({
  open,
  onClose,
  onCredential,
  signingIn,
  authError,
  onNavigateTerms,
  onNavigatePrivacy,
  onAdminLoginNavigate,
  onEnterDemo,
  reducedMotion = false,
  returnFocusRef,
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const previousActiveRef = useRef<HTMLElement | null>(null);

  // Lock background scroll without losing scroll position + manage focus restoration
  useEffect(() => {
    if (!open) return;

    previousActiveRef.current = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      closeBtnRef.current?.focus();
    }, 30);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null);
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
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
      const target = returnFocusRef?.current || previousActiveRef.current;
      if (target && typeof target.focus === 'function') {
        window.requestAnimationFrame(() => target.focus());
      }
    };
  }, [open, onClose, returnFocusRef]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[140] flex items-end sm:items-center justify-center sm:p-6"
          role="presentation"
        >
          {/* Semi-transparent deep teal backdrop keeping landing page visible */}
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.22 }}
            onClick={onClose}
            className="fixed inset-0 bg-[#003730]/38 backdrop-blur-[4px]"
          />

          {/* Centered Desktop Card / Mobile Bottom Sheet */}
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="dlink-auth-title"
            aria-describedby="dlink-auth-subtitle"
            initial={
              reducedMotion
                ? { opacity: 1 }
                : { opacity: 0, y: 36, scale: 0.94 }
            }
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 24, scale: 0.96 }
            }
            transition={{
              duration: reducedMotion ? 0 : 0.3,
              ease: [0.22, 1, 0.36, 1],
            }}
            className="relative z-10 w-full sm:max-w-[440px]"
          >
            {/* Original White DLink Mascot peeking from top-center border */}
            <motion.div
              aria-hidden="true"
              initial={reducedMotion ? false : { y: 18, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{
                duration: reducedMotion ? 0 : 0.34,
                delay: reducedMotion ? 0 : 0.08,
                ease: [0.22, 1, 0.36, 1],
              }}
              className="pointer-events-none absolute -top-[52px] sm:-top-[58px] left-1/2 -translate-x-1/2 z-0 w-[94px] sm:w-[106px]"
            >
              <DLinkMascot
                pose="waving"
                animate={!reducedMotion}
                wave={!reducedMotion}
                blink={!reducedMotion}
                showTicks={true}
                eyeOffset={{ x: 0, y: 1 }}
                className="w-full h-auto"
              />
            </motion.div>

            {/* Cream Card Surface */}
            <div
              className="relative z-10 w-full max-h-[90dvh] overflow-y-auto rounded-t-[30px] rounded-b-none sm:rounded-[34px] border-2 border-b-0 sm:border-b-2 border-[#00584E] bg-[#FFFAF0] px-6 pt-8 pb-[max(1.75rem,env(safe-area-inset-bottom))] sm:px-9 sm:pt-10 sm:pb-8 shadow-[0_-6px_0_#00584E] sm:shadow-[-7px_8px_0_#00584E]"
            >
              {/* Mobile drag handle indicator */}
              <div
                aria-hidden="true"
                className="mx-auto mb-4 h-1 w-10 rounded-full bg-[#00584E]/20 sm:hidden"
              />

              {/* Top-right circular close button */}
              <button
                ref={closeBtnRef}
                type="button"
                onClick={onClose}
                aria-label="Close sign in dialog"
                className="absolute right-4 top-4 sm:right-5 sm:top-5 inline-flex h-9 w-9 items-center justify-center rounded-full border-[1.5px] border-[#00584E] bg-[#FFFAF0] text-[#00584E] transition-colors hover:bg-[#83EBAB]/35 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00584E] cursor-pointer"
              >
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                  <path
                    d="M2.5 2.5L11.5 11.5M11.5 2.5L2.5 11.5"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                </svg>
              </button>

              {/* Header + Copy */}
              <motion.div
                initial={reducedMotion ? false : { y: 8, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                transition={{
                  duration: reducedMotion ? 0 : 0.28,
                  delay: reducedMotion ? 0 : 0.08,
                  ease: [0.22, 1, 0.36, 1],
                }}
                className="flex flex-col items-center text-center"
              >
                {/* Playful HELLO campus sticker */}
                <motion.span
                  initial={
                    reducedMotion
                      ? { opacity: 1, scale: 1, rotate: -4 }
                      : { opacity: 0, scale: 0.88, rotate: -9 }
                  }
                  animate={{ opacity: 1, scale: 1, rotate: -4 }}
                  transition={{
                    duration: reducedMotion ? 0 : 0.34,
                    delay: reducedMotion ? 0 : 0.06,
                    ease: [0.22, 1, 0.36, 1],
                  }}
                  style={{
                    fontFamily: "'Fredoka', 'Baloo 2', sans-serif",
                    fontWeight: 700,
                    fontSize: '19px',
                    letterSpacing: '0.02em',
                  }}
                  className="inline-flex items-center rounded-full border-[1.5px] border-[#00584E] bg-[#FFC9DF] px-5 py-1 leading-none text-[#00584E] shadow-[-3px_3px_0_#00584E] select-none"
                >
                  HELLO
                </motion.span>

                <h2
                  id="dlink-auth-title"
                  className="mt-3.5 dl-display normal-case text-[1.75rem] sm:text-[2.1rem] font-extrabold leading-[1.08] tracking-[-0.025em] text-[#00584E]"
                >
                  Welcome to DLink
                </h2>

                <p
                  id="dlink-auth-subtitle"
                  className="mt-2 text-sm sm:text-[15px] font-medium text-[#00584E]/85"
                >
                  Use your Google account to continue.
                </p>

                {/* Error Alert */}
                {authError && (
                  <div
                    role="alert"
                    className="mt-4 w-full rounded-2xl border border-[#C85A46]/40 bg-[#FDF2EF] px-4 py-2.5 text-left text-xs font-medium text-[#9E3F2E]"
                  >
                    {authError}
                  </div>
                )}

                {/* Primary Google Sign-In (single official button, no redundant outer wrapper) */}
                <div className="mt-5 w-full flex justify-center">
                  {signingIn ? (
                    <div
                      aria-live="polite"
                      className="flex min-h-[44px] w-full max-w-[310px] items-center justify-center gap-2.5 rounded-full border border-[#00584E]/35 bg-white px-5 py-2.5 text-sm font-bold text-[#00584E]"
                    >
                      <span
                        aria-hidden="true"
                        className="h-4 w-4 animate-spin rounded-full border-2 border-[#00584E]/25 border-t-[#00584E]"
                      />
                      Connecting to DLink…
                    </div>
                  ) : (
                    <div className="w-full max-w-[320px] flex justify-center">
                      <GoogleSignInButton
                        onCredential={onCredential}
                        size="large"
                        shape="pill"
                        text="continue_with"
                        width={310}
                      />
                    </div>
                  )}
                </div>

                {/* Clear 2-line student guidance */}
                <div className="mt-4 space-y-0.5 text-xs sm:text-[13px] font-medium text-[#00584E]/80">
                  <p>New here? Set up your profile next.</p>
                  <p>Already joined? Go straight to campus.</p>
                </div>

                {/* Subtle mint/teal divider */}
                <div
                  aria-hidden="true"
                  className="mt-5 h-px w-full bg-[#83EBAB]/85"
                />

                {/* Legal + Staff Sign In */}
                <p className="mt-4 text-[11px] sm:text-xs text-[#00584E]/75">
                  By continuing, you agree to our{' '}
                  <a
                    href="/terms"
                    onClick={(e) => {
                      onClose();
                      if (onNavigateTerms) {
                        e.preventDefault();
                        onNavigateTerms();
                      }
                    }}
                    className="font-semibold text-[#00584E] underline underline-offset-2 hover:opacity-80"
                  >
                    Terms
                  </a>{' '}
                  and{' '}
                  <a
                    href="/privacy"
                    onClick={(e) => {
                      onClose();
                      if (onNavigatePrivacy) {
                        e.preventDefault();
                        onNavigatePrivacy();
                      }
                    }}
                    className="font-semibold text-[#00584E] underline underline-offset-2 hover:opacity-80"
                  >
                    Privacy Policy
                  </a>
                  .
                </p>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onAdminLoginNavigate();
                  }}
                  className="mt-3 inline-flex items-center gap-1 text-xs sm:text-[13px] font-bold text-[#00584E] transition-opacity hover:opacity-75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00584E] cursor-pointer"
                >
                  <span>Staff sign in</span>
                  <span aria-hidden="true">↗</span>
                </button>

                {import.meta.env.DEV && onEnterDemo && (
                  <div className="mt-4 w-full rounded-2xl border border-dashed border-[#00584E]/35 bg-[#F5F2EB]/80 px-4 py-3 text-center">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onEnterDemo();
                      }}
                      className="inline-flex w-full items-center justify-center rounded-full border border-[#00584E] bg-white px-4 py-2 text-xs font-bold text-[#00584E] shadow-2xs transition hover:bg-[#83EBAB]/30 active:scale-[0.99] cursor-pointer"
                    >
                      Dev Preview
                    </button>
                    <p className="mt-1.5 text-[10px] font-semibold tracking-wide text-[#00584E]/75">
                      DEV PREVIEW — local only (no real auth token or backend writes)
                    </p>
                  </div>
                )}
              </motion.div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
