import React, { useState } from 'react';
import { LogIn } from 'lucide-react';
import { CustomCursor } from '../components/CustomCursor';
import DustCarousel from '../components/DustCarousel';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import MagneticButton from '../components/MagneticButton';
import { Modal } from '../components/Modal';
import { TermsModal } from '../components/TermsModal';
import VariableFontCursorProximity from '../components/VariableFontCursorProximity';
import { Button } from '../components/ui/Button';

interface LandingPageProps {
  onGoogleSignIn: (idToken: string) => Promise<void>;
  onAdminLoginNavigate: () => void;
  demoEnabled?: boolean;
  onEnterDemo?: () => void;
}

export const LandingPage: React.FC<LandingPageProps> = ({
  onGoogleSignIn,
  onAdminLoginNavigate,
  demoEnabled = false,
  onEnterDemo,
}) => {
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'get-started' | 'sign-in'>('get-started');
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [termsOpen, setTermsOpen] = useState(false);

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

  return (
    <div
      className="min-h-screen text-[#FFFFFF] flex flex-col relative overflow-x-hidden"
      style={{
        background: '#0A0A0A',
      }}
    >
      <CustomCursor />
      {/* Top-Left Brand Pill (Pinned to True Top-Left Corner) */}
      <div className="fixed top-5 left-6 z-50 inline-flex items-center gap-2.5 rounded-full border border-white/[0.14] bg-white/[0.05] px-3.5 py-1.5 backdrop-blur-md">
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
        className="fixed top-5 right-6 z-50 inline-flex items-center gap-1.5 rounded-full border border-white/[0.14] bg-white/[0.05] px-4 py-2 text-xs font-medium text-white backdrop-blur-md transition hover:border-white/30 hover:bg-white/[0.1] cursor-pointer"
      >
        <LogIn className="h-3.5 w-3.5 text-[#D4D4D8]" />
        Sign In
      </button>

      {/* Full-Viewport Centered Hero Section */}
      <main className="flex-1">
        <section className="relative min-h-screen flex flex-col justify-between pt-28 pb-12 px-4 sm:px-6 text-center">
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

          <div className="relative z-10 w-full max-w-5xl mx-auto">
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

            {/* Compressed Static Subtext */}
            <p className="max-w-xl mx-auto text-sm md:text-base text-[#8E8E93] mt-6 leading-relaxed">
              Ask anonymously, join hostel and department spaces, and solve academic
              doubts—all in one calm campus network.
            </p>
          </div>

          {/* Centered Magnetic CTA pushed cleanly to lower third */}
          <div className="relative z-10 mt-14 flex justify-center">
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
          className="min-h-screen w-full bg-[#0A0A0A] flex flex-col items-center justify-center py-16 px-4 overflow-hidden"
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

          <div className="w-full max-w-7xl h-[560px] md:h-[620px]">
            <DustCarousel
              background="#0A0A0A"
              cardWidth={410}
              cardHeight={470}
              radius={18}
              autoplay={true}
              delay={3}
            />
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-white/[0.08] bg-[#0A0A0A] py-6">
        <div className="mx-auto flex max-w-6xl flex-col sm:flex-row items-center justify-between gap-3 px-4 sm:px-6 text-xs text-[#8E8E93]">
          <div className="flex flex-col sm:flex-row items-center gap-2 sm:gap-4 text-center sm:text-left">
            <span className="font-semibold text-white">DLink</span>
            <span>
              Student-built campus community — not officially affiliated with or endorsed by SRM University-AP.
            </span>
          </div>
          <div className="flex items-center gap-5 shrink-0">
            {demoEnabled && onEnterDemo && (
              <button
                type="button"
                onClick={onEnterDemo}
                className="text-[#D4D4D8] hover:text-white underline underline-offset-4 transition cursor-pointer"
              >
                Local Demo Preview
              </button>
            )}
            <button
              type="button"
              onClick={() => setTermsOpen(true)}
              className="hover:text-white transition cursor-pointer"
            >
              Terms &amp; Guidelines
            </button>
            <button
              type="button"
              onClick={onAdminLoginNavigate}
              className="hover:text-white transition cursor-pointer"
            >
              Staff Sign In
            </button>
          </div>
        </div>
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

          <div className="flex items-center justify-between border-t border-[#E7E3DC] pt-3 text-[11px] text-[#77766F]">
            <button
              type="button"
              onClick={() => {
                setAuthModalOpen(false);
                setTermsOpen(true);
              }}
              className="font-medium text-[#526457] hover:underline cursor-pointer"
            >
              Read Terms &amp; Guidelines
            </button>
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

      <TermsModal open={termsOpen} onClose={() => setTermsOpen(false)} />
    </div>
  );
};
