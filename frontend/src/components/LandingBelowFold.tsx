import React, { useRef } from 'react';
import { CampusCrowdCanvas } from './CampusCrowdCanvas';
import GlitchCharReveal from './GlitchCharReveal';
import { MobileHaptics } from './MobileHaptics';
import { StickyStackingShowcase } from './StickyStackingShowcase';

interface LandingBelowFoldProps {
  onGetStarted: () => void;
  stackingSectionRef: React.RefObject<HTMLElement | null>;
}

export const LandingBelowFold: React.FC<LandingBelowFoldProps> = ({
  onGetStarted,
  stackingSectionRef,
}) => {
  const hubRef = useRef<HTMLDivElement>(null);
  const closingSectionRef = useRef<HTMLElement>(null);

  return (
    <>
      <StickyStackingShowcase
        sectionRef={stackingSectionRef}
        onGetStarted={onGetStarted}
      />

      {/* SECTION 7 — FINAL CLOSING CTA + UNIFIED WALKING CROWD OVERLAY (100vh) */}
      <section
        ref={closingSectionRef}
        className="relative w-full h-screen min-h-[780px] bg-transparent text-center overflow-hidden"
      >
        <div className="absolute inset-0 w-full h-full">
          <CampusCrowdCanvas hubRef={hubRef} />
        </div>

        <div className="pointer-events-none absolute inset-x-0 top-[11%] sm:top-[13%] z-20 mx-auto max-w-4xl px-4 sm:px-6">
          <div className="flex flex-col items-center">
            <GlitchCharReveal
              words="DON'T JUST BE ON CAMPUS."
              color="#FFFFFF"
              duration={2.2}
              replay={true}
              threshold={0.45}
              font={{
                fontFamily: '"Inter", system-ui, sans-serif',
                fontWeight: 800,
                fontSize: 'clamp(1.9rem, 4.4vw, 3.25rem)',
                lineHeight: '1.08em',
                letterSpacing: '-0.03em',
                textAlign: 'center',
              }}
            />
            <GlitchCharReveal
              words="BE PART OF IT."
              color="#B8FF3B"
              duration={2.2}
              replay={true}
              threshold={0.45}
              font={{
                fontFamily: '"Inter", system-ui, sans-serif',
                fontWeight: 800,
                fontSize: 'clamp(1.9rem, 4.4vw, 3.25rem)',
                lineHeight: '1.08em',
                letterSpacing: '-0.03em',
                textAlign: 'center',
              }}
            />
          </div>
          <p className="mt-3 text-sm sm:text-base text-[#A1A1AA]">
            Join the conversations happening around you.
          </p>
          <div className="mt-6 flex justify-center">
            <MobileHaptics
              hubRef={hubRef}
              sectionRef={closingSectionRef}
              label="Let's Deal"
              paddingX={36}
              paddingY={16}
              radius={20}
              shakeIntensity={5}
              objectColor="#161619"
              textColor="#FFFFFF"
              border="1px solid rgba(184, 255, 59, 0.45)"
              emojis="🎓,🔥,✨,💬,🚀,⚡,🙌,💡,🎉"
              burstCount={12}
              power={13}
              spread={65}
              gravity={3.5}
              autoBurst={false}
              onClick={onGetStarted}
            />
          </div>
        </div>
      </section>
    </>
  );
};
