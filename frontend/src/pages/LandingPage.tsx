import React, { useRef, useState } from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';
import { LogIn } from 'lucide-react';
import { CustomCursor } from '../components/CustomCursor';
import DustCarousel from '../components/DustCarousel';
import FlashlightText from '../components/FlashlightText';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { LandingBelowFold } from '../components/LandingBelowFold';
import MagneticButton from '../components/MagneticButton';
import { Modal } from '../components/Modal';
import VariableFontCursorProximity from '../components/VariableFontCursorProximity';
import { Button } from '../components/ui/Button';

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
  demoEnabled = false,
  onEnterDemo,
}) => {
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'get-started' | 'sign-in'>('get-started');
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const stackingSectionRef = useRef<HTMLElement>(null);

  const { scrollYProgress: stackingProgress } = useScroll({
    target: stackingSectionRef,
    offset: ['start 85%', 'end 25%'],
  });

  const pageBackground = useTransform(
    stackingProgress,
    [0, 0.06, 0.14, 0.86, 0.94, 1],
    ['#0A0A0A', '#27272A', '#F4F4F5', '#F4F4F5', '#27272A', '#0A0A0A']
  );

  const openAuthModal = (mode: 'get-started' | 'sign-in') => {
    setAuthMode(mode);
    setAuthError(null);
    setAuthModalOpen(true);
  };

  const handleEntryAction = (mode: 'get-started' | 'sign-in') => {
    openAuthModal(mode);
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

  React.useEffect(() => {
    const prevHtmlBg = document.documentElement.style.backgroundColor;
    const prevBodyBg = document.body.style.backgroundColor;
    document.documentElement.style.backgroundColor = '#0A0A0A';
    document.body.style.backgroundColor = '#0A0A0A';
    return () => {
      document.documentElement.style.backgroundColor = prevHtmlBg;
      document.body.style.backgroundColor = prevBodyBg;
    };
  }, []);

  return (
    <div className="min-h-[100dvh] bg-transparent text-[#FFFFFF] flex flex-col relative overflow-x-clip">
      <motion.div
        aria-hidden="true"
        className="fixed inset-0 z-0 pointer-events-none"
        style={{ backgroundColor: pageBackground }}
      />
      <CustomCursor />
      {/* Top-Left Brand Pill (Pinned to True Top-Left Corner) */}
      <div className="fixed top-5 left-6 z-50 inline-flex items-center gap-2.5 rounded-full border border-white/15 bg-[#18181B]/85 px-3.5 py-1.5 backdrop-blur-md shadow-[0_8px_24px_-8px_rgba(0,0,0,0.45)]">
        <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.1] border border-white/[0.18]">
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <path
              d="M7 6.5H11.5C15.0899 6.5 18 9.41015 18 13C18 16.5899 15.0899 19.5 11.5 19.5H7V6.5Z"
              stroke="#FFFFFF"
              strokeWidth="2.3"
              strokeLinejoin="round"
            />
            <circle cx="11.5" cy="13" r="2.2" fill="#D4D4D8" />
          </svg>
        </div>
        <span className="font-display text-sm font-bold tracking-tight text-white">
          DLink
        </span>
      </div>

      {/* Top-Right Pill (Pinned to True Top-Right Corner) */}
      <button
        type="button"
        onClick={() => handleEntryAction('sign-in')}
        className="fixed top-5 right-6 z-50 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-[#18181B]/85 px-4 py-2 text-xs font-medium text-white backdrop-blur-md shadow-[0_8px_24px_-8px_rgba(0,0,0,0.45)] transition hover:border-white/35 hover:bg-[#18181B] cursor-pointer"
      >
        <LogIn className="h-3.5 w-3.5 text-[#D4D4D8]" />
        Sign In
      </button>

      {/* Full-Viewport Centered Hero Section */}
      <main className="relative z-10 flex-1 bg-transparent">
        <section className="relative z-20 pointer-events-auto min-h-[100dvh] flex flex-col justify-between pt-28 pb-12 px-4 sm:px-6 text-center">
          {/* Subtle Monochrome Radial Depth */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(ellipse 65% 50% at 50% 45%, rgba(255, 255, 255, 0.06), transparent 70%)',
            }}
          />

          <div aria-hidden="true" className="h-2" />

          <div className="relative z-20 pointer-events-auto w-full max-w-5xl mx-auto">
            {/* Screen-Filling Upright Variable-Font Headline */}
            <h1 className="sr-only">
              Where campus conversations and communities meet.
            </h1>
            <VariableFontCursorProximity
              label="Where campus conversations and communities meet."
              highlightText="and communities meet."
              highlightColor="#A1A1AA"
              fromWeight={500}
              toWeight={900}
              strength={28}
              fontSize="clamp(2.85rem, 6.2vw, 5.4rem)"
              color="#FFFFFF"
              transition={{ duration: 0.25 }}
            />

            {/* Multi-line Spotlight Subtext */}
            <div className="max-w-xl mx-auto mt-6">
              <FlashlightText
                text="Ask anonymously, join hostel and department spaces, and solve academic doubts—all in one calm campus network."
                dimColor="#6E6E73"
                brightColor="#FFFFFF"
                maskSize={120}
                intensity={25}
              />
            </div>
          </div>

          {/* Centered Magnetic CTA pushed cleanly to lower third */}
          <div className="relative z-20 pointer-events-auto mt-14 flex justify-center">
            <MagneticButton
              label="Get Started →"
              fill="#141414"
              textColor="#FFFFFF"
              sweepColor="#FFFFFF"
              sweepTextColor="#0A0A0A"
              paddingX={48}
              paddingY={20}
              font={{
                fontFamily: 'Inter',
                fontWeight: 600,
                fontSize: 17,
                lineHeight: '1em',
                letterSpacing: '-0.01em',
                textAlign: 'center',
              }}
              border={true}
              borderOptions={{ color: 'rgba(255, 255, 255, 0.25)', width: 1.5 }}
              onClick={() => handleEntryAction('get-started')}
            />
          </div>
        </section>

        {/* Dedicated Second Section — Our Features + 8-Card WebGL2 DustCarousel */}
        <section
          id="features"
          className="min-h-[100dvh] w-full bg-transparent flex flex-col items-center justify-center pt-16 pb-0 px-4 overflow-hidden"
        >
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#8E8E93] mb-3 text-center">
            OUR FEATURES
          </p>
          <h2 className="text-3xl md:text-5xl font-bold tracking-tight text-center text-white max-w-3xl mb-8">
            Everything campus life needs, without the{' '}
            <span
              style={{
                background: 'linear-gradient(135deg, #F87171 0%, #DC2626 55%, #7F1D1D 100%)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
                filter: 'drop-shadow(0 0 24px rgba(220, 38, 38, 0.25))',
              }}
            >
              noise.
            </span>
          </h2>

          <div
            className="w-full max-w-7xl h-[560px] md:h-[620px]"
            style={{
              maskImage:
                'linear-gradient(to right, transparent 0%, black 6%, black 94%, transparent 100%)',
              WebkitMaskImage:
                'linear-gradient(to right, transparent 0%, black 6%, black 94%, transparent 100%)',
            }}
          >
            <DustCarousel
              background="transparent"
              cardWidth={410}
              cardHeight={470}
              radius={18}
              autoplay={true}
              delay={3}
            />
          </div>
        </section>

        <LandingBelowFold
          onGetStarted={() => handleEntryAction('get-started')}
          stackingSectionRef={stackingSectionRef}
        />
      </main>

      <footer className="relative z-10 border-t border-white/10 bg-[#0B0B0D] px-4 py-6 text-center text-xs text-[#A1A1AA] space-y-1.5">
        <p>
          By continuing, you agree to our{' '}
          <a
            href="/terms"
            onClick={(e) => {
              if (onNavigateTerms) {
                e.preventDefault();
                onNavigateTerms();
              }
            }}
            className="font-medium text-white underline underline-offset-4 hover:text-[#B8FF3B] transition"
          >
            Terms
          </a>{' '}
          &amp;{' '}
          <a
            href="/privacy"
            onClick={(e) => {
              if (onNavigatePrivacy) {
                e.preventDefault();
                onNavigatePrivacy();
              }
            }}
            className="font-medium text-white underline underline-offset-4 hover:text-[#B8FF3B] transition"
          >
            Privacy Policy
          </a>
        </p>
        <p className="text-[11px] text-[#71717A]">
          © {new Date().getFullYear()} DLink
        </p>
      </footer>

      {/* Dedicated Get Started / Sign In Modal */}
      <Modal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        title={authMode === 'get-started' ? 'Get started on DLink' : 'Sign in to DLink'}
        subtitle="Use any verified Google account. New students complete a one-time registration step."
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          {authError && (
            <div className="rounded-xl border border-[#E6C7BE] bg-[#FDF5F3] px-3.5 py-2.5 text-xs text-[#9E4735]">
              {authError}
            </div>
          )}

          <div className="rounded-2xl border border-[#E7E3DC] bg-[#F5F2EC] p-4 space-y-3">
            <p className="text-xs font-semibold text-[#20211F]">
              Student Authentication (Google)
            </p>
            {signingIn ? (
              <div className="py-3 text-center text-xs font-medium text-[#55544E]">
                Verifying your Google account...
              </div>
            ) : (
              <GoogleSignInButton onCredential={handleCredential} />
            )}
          </div>

          {demoEnabled && onEnterDemo && (
            <div className="rounded-2xl border border-[#E7E3DC] bg-[#FAF8F4] p-3 space-y-2">
              <p className="text-[11px] text-[#77766F] leading-relaxed">
                Local development only: explore UI pages with mock data without authenticating.
              </p>
              <Button
                variant="secondary"
                className="w-full"
                onClick={() => {
                  setAuthModalOpen(false);
                  onEnterDemo();
                }}
              >
                Enter Local Demo Preview (Dev Only)
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E7E3DC] pt-3 text-[11px] text-[#77766F]">
            <span>
              By continuing, you agree to our{' '}
              <a
                href="/terms"
                onClick={(e) => {
                  setAuthModalOpen(false);
                  if (onNavigateTerms) {
                    e.preventDefault();
                    onNavigateTerms();
                  }
                }}
                className="font-medium text-[#526457] hover:underline"
              >
                Terms
              </a>{' '}
              &amp;{' '}
              <a
                href="/privacy"
                onClick={(e) => {
                  setAuthModalOpen(false);
                  if (onNavigatePrivacy) {
                    e.preventDefault();
                    onNavigatePrivacy();
                  }
                }}
                className="font-medium text-[#526457] hover:underline"
              >
                Privacy Policy
              </a>
            </span>
            <button
              type="button"
              onClick={() => {
                setAuthModalOpen(false);
                onAdminLoginNavigate();
              }}
              className="hover:text-[#20211F] transition cursor-pointer"
            >
              Staff Sign In →
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
