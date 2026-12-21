import React, { useEffect, useRef, useState } from 'react';
import campusEventsInfinitusUrl from '../../assets/campus-events-infinitus.webp';
import campusGateSunsetUrl from '../../assets/campus-gate-sunset.webp';
import campusLifeSunsetUrl from '../../assets/campus-life-sunset.webp';

export type InlineCampusKey =
  | 'building'
  | 'lights'
  | 'badge'
  | 'chat'
  | 'notes'
  | 'sunset';

const TileArt: React.FC<{ slot: InlineCampusKey }> = ({ slot }) => {
  switch (slot) {
    case 'building':
      return (
        <svg viewBox="0 0 165 95" className="h-full w-full" aria-hidden="true">
          <rect width="165" height="95" fill="#82EDA7" />
          <rect x="24" y="20" width="117" height="65" rx="6" fill="#FAF8F4" stroke="#03594E" strokeWidth="3" />
          <path d="M16 24 L82.5 6 L149 24 Z" fill="#FDCDDD" stroke="#03594E" strokeWidth="3" strokeLinejoin="round" />
          <rect x="42" y="38" width="20" height="22" rx="3" fill="#AEFBFE" stroke="#03594E" strokeWidth="2.5" />
          <rect x="72.5" y="38" width="20" height="47" rx="3" fill="#FDC067" stroke="#03594E" strokeWidth="2.5" />
          <rect x="103" y="38" width="20" height="22" rx="3" fill="#AEFBFE" stroke="#03594E" strokeWidth="2.5" />
        </svg>
      );
    case 'lights':
      return (
        <img
          src={campusEventsInfinitusUrl}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover object-center block"
        />
      );
    case 'badge':
      return (
        <img
          src={campusGateSunsetUrl}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover object-center block"
        />
      );
    case 'chat':
      return (
        <svg viewBox="0 0 165 95" className="h-full w-full" aria-hidden="true">
          <rect width="165" height="95" fill="#FDCDDD" />
          <circle cx="58" cy="54" r="19" fill="#FAF8F4" stroke="#03594E" strokeWidth="3" />
          <circle cx="52" cy="51" r="2.6" fill="#03594E" />
          <circle cx="64" cy="51" r="2.6" fill="#03594E" />
          <path d="M51 60 Q58 65 65 60" fill="none" stroke="#03594E" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="107" cy="54" r="19" fill="#FFFF95" stroke="#03594E" strokeWidth="3" />
          <circle cx="101" cy="51" r="2.6" fill="#03594E" />
          <circle cx="113" cy="51" r="2.6" fill="#03594E" />
          <path d="M100 60 Q107 65 114 60" fill="none" stroke="#03594E" strokeWidth="2.5" strokeLinecap="round" />
          <rect x="64" y="13" width="38" height="20" rx="10" fill="#AEFBFE" stroke="#03594E" strokeWidth="2.5" />
        </svg>
      );
    case 'notes':
      return (
        <svg viewBox="0 0 165 95" className="h-full w-full" aria-hidden="true">
          <rect width="165" height="95" fill="#82EDA7" />
          <rect x="34" y="15" width="97" height="65" rx="8" fill="#FAF8F4" stroke="#03594E" strokeWidth="3" />
          <line x1="82.5" y1="15" x2="82.5" y2="80" stroke="#03594E" strokeWidth="2.5" />
          <line x1="46" y1="36" x2="72" y2="36" stroke="#03594E" strokeWidth="3" strokeLinecap="round" />
          <line x1="46" y1="50" x2="68" y2="50" stroke="#03594E" strokeWidth="3" strokeLinecap="round" />
          <line x1="94" y1="36" x2="120" y2="36" stroke="#03594E" strokeWidth="3" strokeLinecap="round" />
          <line x1="94" y1="50" x2="116" y2="50" stroke="#03594E" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
    case 'sunset':
      return (
        <img
          src={campusLifeSunsetUrl}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover object-[50%_38%] block"
        />
      );
  }
};

const InlineTile: React.FC<{
  slot: InlineCampusKey;
  tilt: number;
  visible: boolean;
  reducedMotion?: boolean;
}> = ({ slot, tilt, visible, reducedMotion = false }) => (
  <span
    aria-hidden="true"
    className="inline-flex align-middle mx-[0.22em] md:mx-[0.14em] w-[1.65em] h-[0.95em] rounded-[0.18em] border-[1.5px] border-[#03594E] shadow-[-3px_4px_0_#03594E] overflow-hidden select-none"
    style={{
      transform: visible || reducedMotion ? `rotate(${tilt}deg) scale(1)` : `rotate(${tilt * 1.4}deg) scale(0.93)`,
      opacity: visible || reducedMotion ? 1 : 0,
      transition: reducedMotion
        ? 'none'
        : 'transform 520ms cubic-bezier(0.22, 1, 0.36, 1) 80ms, opacity 420ms ease 80ms',
      transformOrigin: 'center',
    }}
  >
    <TileArt slot={slot} />
  </span>
);

const RevealRow: React.FC<{
  children: (visible: boolean) => React.ReactNode;
  reducedMotion?: boolean;
  className?: string;
}> = ({ children, reducedMotion = false, className = '' }) => {
  const rowRef = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(reducedMotion);

  useEffect(() => {
    if (reducedMotion || visible) return;
    const el = rowRef.current;
    if (!el) return;

    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting || entry.boundingClientRect.top < window.innerHeight * 0.85) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: '0px 0px -15% 0px', threshold: 0.01 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [reducedMotion, visible]);

  return (
    <span
      ref={rowRef}
      className={`block ${className}`}
      style={{
        transform: visible || reducedMotion ? 'translate3d(0, 0, 0)' : 'translate3d(0, 24px, 0)',
        opacity: visible || reducedMotion ? 1 : 0,
        transition: reducedMotion
          ? 'none'
          : 'transform 560ms cubic-bezier(0.22, 1, 0.36, 1), opacity 480ms ease-out',
      }}
    >
      {children(visible)}
    </span>
  );
};

interface CampusInlinePhotosProps {
  reducedMotion?: boolean;
}

export const CampusInlinePhotos: React.FC<CampusInlinePhotosProps> = ({
  reducedMotion = false,
}) => {
  return (
    <section
      id="campus"
      aria-label="Campus life highlights"
      className="dl-anchor relative px-[2vw] pb-10 md:pb-16"
      style={{ backgroundColor: '#82EDA7' }}
    >
      <div className="mx-auto max-w-[1860px] rounded-b-[28px] md:rounded-b-[76px] border-b-[1.5px] border-x-[1.5px] border-[#03594E] bg-[#FFFF95] px-5 md:px-10 lg:px-14 pt-6 md:pt-14 pb-12 md:pb-28">
        <h2 className="dl-display mx-auto max-w-[1520px] text-center text-[clamp(1.75rem,8.4vw,2.55rem)] md:text-[clamp(2.15rem,6.75vw,134px)] leading-[1.1] md:leading-[0.94] tracking-[-0.02em] md:tracking-[-0.035em]">
          <span className="sr-only">
            Find your people. Discover events. Share your thoughts. Live your campus life.
          </span>

          {/* Desktop / Tablet (>=768px): 7 centered rows — untouched */}
          <span aria-hidden="true" className="hidden md:block space-y-[0.06em]">
            <RevealRow reducedMotion={reducedMotion}>
              {(v) => (
                <>FIND <InlineTile slot="building" tilt={-3} visible={v} reducedMotion={reducedMotion} /> YOUR</>
              )}
            </RevealRow>
            <RevealRow reducedMotion={reducedMotion}>
              {() => <>PEOPLE. DISCOVER</>}
            </RevealRow>
            <RevealRow reducedMotion={reducedMotion}>
              {(v) => (
                <>
                  <InlineTile slot="lights" tilt={-3} visible={v} reducedMotion={reducedMotion} /> EVENTS.{' '}
                  <InlineTile slot="badge" tilt={3} visible={v} reducedMotion={reducedMotion} />
                </>
              )}
            </RevealRow>
            <RevealRow reducedMotion={reducedMotion}>
              {(v) => (
                <>SHARE <InlineTile slot="chat" tilt={2.5} visible={v} reducedMotion={reducedMotion} /> YOUR</>
              )}
            </RevealRow>
            <RevealRow reducedMotion={reducedMotion}>
              {() => <>THOUGHTS.</>}
            </RevealRow>
            <RevealRow reducedMotion={reducedMotion}>
              {() => <>LIVE YOUR CAMPUS</>}
            </RevealRow>
            <RevealRow reducedMotion={reducedMotion}>
              {(v) => (
                <>LIFE. <InlineTile slot="sunset" tilt={3} visible={v} reducedMotion={reducedMotion} /></>
              )}
            </RevealRow>
          </span>

          {/* Mobile (<768px): 4 distinct typography groups with balanced line & group rhythm */}
          <span aria-hidden="true" className="block md:hidden space-y-[22px]">
            <RevealRow reducedMotion={reducedMotion}>
              {(v) => (
                <span className="flex flex-col items-center gap-[8px]">
                  <span className="inline-flex items-center justify-center whitespace-nowrap">
                    FIND <InlineTile slot="building" tilt={-3} visible={v} reducedMotion={reducedMotion} /> YOUR
                  </span>
                  <span>PEOPLE.</span>
                </span>
              )}
            </RevealRow>
            <RevealRow reducedMotion={reducedMotion}>
              {(v) => (
                <span className="flex flex-col items-center gap-[8px]">
                  <span className="inline-flex items-center justify-center whitespace-nowrap">
                    DISCOVER <InlineTile slot="lights" tilt={2.5} visible={v} reducedMotion={reducedMotion} />
                  </span>
                  <span>EVENTS.</span>
                </span>
              )}
            </RevealRow>
            <RevealRow reducedMotion={reducedMotion}>
              {(v) => (
                <span className="flex flex-col items-center gap-[8px]">
                  <span className="inline-flex items-center justify-center whitespace-nowrap">
                    SHARE <InlineTile slot="chat" tilt={-2.5} visible={v} reducedMotion={reducedMotion} /> YOUR
                  </span>
                  <span>THOUGHTS.</span>
                </span>
              )}
            </RevealRow>
            <RevealRow reducedMotion={reducedMotion}>
              {(v) => (
                <span className="flex flex-col items-center gap-[8px]">
                  <span>LIVE YOUR</span>
                  <span className="inline-flex items-center justify-center whitespace-nowrap">
                    CAMPUS LIFE. <InlineTile slot="sunset" tilt={-2.5} visible={v} reducedMotion={reducedMotion} />
                  </span>
                </span>
              )}
            </RevealRow>
          </span>
        </h2>
      </div>
    </section>
  );
};
