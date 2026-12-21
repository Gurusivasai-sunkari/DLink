import React, { useEffect, useRef, useState } from 'react';
import { motion, useScroll, useSpring, useTransform } from 'framer-motion';
import {
  Home,
  Users,
  BookOpen,
  Gamepad2,
  Heart,
  MessageCircle,
  Plus,
  Compass,
  Search,
  Bell,
} from 'lucide-react';
import { DLinkMascot } from './DLinkMascot';

interface PhoneFanSectionProps {
  reducedMotion?: boolean;
}

const LOGICAL_MOBILE_PHONE_WIDTH = 375;
const LOGICAL_MOBILE_PHONE_HEIGHT = Math.round(LOGICAL_MOBILE_PHONE_WIDTH * (19 / 9));

const ScaledMobilePhoneViewport: React.FC<{
  active: boolean;
  fallbackWidth: number;
  children: React.ReactNode;
}> = ({ active, fallbackWidth, children }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const [frameWidth, setFrameWidth] = useState(fallbackWidth);

  useEffect(() => {
    if (!active) return;
    const el = hostRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setFrameWidth(w);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [active, fallbackWidth]);

  if (!active) {
    return <>{children}</>;
  }

  const scale = Math.max(0.2, frameWidth / LOGICAL_MOBILE_PHONE_WIDTH);

  return (
    <div ref={hostRef} className="relative h-full w-full overflow-hidden">
      <div
        style={{
          width: LOGICAL_MOBILE_PHONE_WIDTH,
          height: LOGICAL_MOBILE_PHONE_HEIGHT,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }}
      >
        {children}
      </div>
    </div>
  );
};

const PhoneStatusBar: React.FC = () => (
  <div className="relative flex items-center justify-between px-[8%] pt-[3.2%] pb-[2%] bg-[#FAF9F6] text-[#20211F] shrink-0">
    <span className="text-[7.5px] sm:text-[9px] font-extrabold tracking-tight leading-none">
      9:41
    </span>
    {/* Centered pill-shaped camera cutout (~28% device width, ~5.5% height) */}
    <div
      aria-hidden="true"
      className="h-[10px] sm:h-[14px] w-[28%] rounded-full bg-[#03594E]"
    />
    {/* Signal, Wi-Fi and Battery SVG indicators */}
    <div className="flex items-center gap-[3px]" aria-hidden="true">
      <svg viewBox="0 0 14 10" className="h-[7px] sm:h-[9px] w-auto">
        <rect x="0" y="7" width="2.2" height="3" rx="0.6" fill="#20211F" />
        <rect x="3.4" y="5" width="2.2" height="5" rx="0.6" fill="#20211F" />
        <rect x="6.8" y="2.8" width="2.2" height="7.2" rx="0.6" fill="#20211F" />
        <rect x="10.2" y="0.5" width="2.2" height="9.5" rx="0.6" fill="#20211F" />
      </svg>
      <svg viewBox="0 0 14 10" className="h-[7px] sm:h-[9px] w-auto">
        <path d="M1.5 3.5 C4.5 0.8 9.5 0.8 12.5 3.5" fill="none" stroke="#20211F" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M3.8 5.8 C5.5 4.2 8.5 4.2 10.2 5.8" fill="none" stroke="#20211F" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="7" cy="8.4" r="1.2" fill="#20211F" />
      </svg>
      <svg viewBox="0 0 18 10" className="h-[7px] sm:h-[9px] w-auto">
        <rect x="0.6" y="1" width="14" height="8" rx="2" fill="none" stroke="#20211F" strokeWidth="1.2" />
        <rect x="2.2" y="2.6" width="10.8" height="4.8" rx="1" fill="#20211F" />
        <path d="M15.6 3.5 V6.5" stroke="#20211F" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    </div>
  </div>
);

const PhoneHomeBar: React.FC = () => (
  <div className="flex items-center justify-center bg-white pb-[3.5%] pt-[1.5%] shrink-0" aria-hidden="true">
    <div className="h-[3px] sm:h-[3.5px] w-[34%] rounded-full bg-[#20211F]/80" />
  </div>
);

const HomePhoneScreen: React.FC = () => (
  <div className="relative flex h-full flex-col bg-[#F5F2EC] text-[#20211F] select-none">
    <PhoneStatusBar />
    {/* App top bar */}
    <div className="flex items-center justify-between px-3.5 py-1.5 border-b border-[#E7E3DC] bg-[#FAF9F6]">
      <div className="flex items-center gap-1.5">
        <DLinkMascot pose="badge" showTicks={false} className="h-5 w-5" dColor="#20211F" />
        <Search className="h-3.5 w-3.5 text-[#77766F]" />
      </div>
      <div className="flex items-center gap-2">
        <Bell className="h-3.5 w-3.5 text-[#77766F]" />
        <div className="h-5 w-5 rounded-full bg-[#DDE6DF] border border-[#C6D2C9] flex items-center justify-center text-[8px] font-bold text-[#526457]">
          A
        </div>
      </div>
    </div>

    {/* Feed tabs */}
    <div className="flex items-center gap-1 px-3 py-2 text-[8.5px] font-bold">
      <span className="rounded-full bg-[#20211F] px-2.5 py-1 text-white">For You</span>
      <span className="rounded-full bg-white px-2 py-1 text-[#77766F]">Latest</span>
      <span className="rounded-full bg-white px-2 py-1 text-[#77766F]">Opinions</span>
      <span className="rounded-full bg-white px-2 py-1 text-[#77766F]">Confessions</span>
    </div>

    <div className="flex-1 space-y-2 px-3 pb-2 overflow-hidden">
      {/* Campus Battle Card */}
      <div className="rounded-2xl border border-[#E7E3DC] bg-white p-2.5">
        <p className="text-[8px] font-bold uppercase tracking-wider text-[#526457]">Campus Battle</p>
        <p className="mt-0.5 text-[10px] font-extrabold leading-tight">
          Morning Labs (8:30 AM) vs Afternoon Labs (2:00 PM)
        </p>
        <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#F2ECE3] overflow-hidden">
          <div className="h-full w-[60%] rounded-full bg-[#FF6E4E]" />
        </div>
      </div>

      {/* V2 Demo Post by Aadi */}
      <div className="rounded-2xl border border-[#E7E3DC] bg-white p-2.5 space-y-1.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="h-6 w-6 rounded-full bg-[#EDF1EE] border border-[#D4DCD6] flex items-center justify-center text-[9px] font-bold text-[#526457]">
              A
            </div>
            <div>
              <p className="text-[10px] font-bold leading-none">Aadi</p>
              <p className="text-[8px] text-[#77766F]">CSE • 2nd Year</p>
            </div>
          </div>
          <span className="rounded-full border border-[#DDE6DF] bg-[#FAF9F6] px-2 py-0.5 text-[7.5px] font-bold text-[#526457]">
            Campus Voice
          </span>
        </div>
        <p className="text-[10px] font-medium leading-snug text-[#20211F]">
          Caught the last bit of sun from Library Terrace. Who’s joining tomorrow’s photo walk?
        </p>
        {/* Golden-hour campus terrace illustration */}
        <div className="w-full h-24 rounded-xl border border-[#E7E3DC] overflow-hidden">
          <svg viewBox="0 0 240 110" className="h-full w-full" aria-hidden="true">
            <defs>
              <linearGradient id="dlGoldenSky" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#F5BBFC" />
                <stop offset="55%" stopColor="#FDC067" />
                <stop offset="100%" stopColor="#FFFF95" />
              </linearGradient>
            </defs>
            <rect width="240" height="110" fill="url(#dlGoldenSky)" />
            <circle cx="178" cy="46" r="22" fill="#FAF8F4" opacity="0.9" />
            <path d="M0 72 Q70 60 140 72 T240 68 V110 H0 Z" fill="#526457" />
            <rect x="26" y="56" width="54" height="30" rx="2" fill="#20211F" opacity="0.85" />
            <rect x="92" y="64" width="38" height="22" rx="2" fill="#20211F" opacity="0.7" />
            <line x1="0" y1="88" x2="240" y2="88" stroke="#FAF8F4" strokeWidth="2" opacity="0.6" />
          </svg>
        </div>
        <div className="flex items-center gap-3 text-[8.5px] text-[#77766F] pt-0.5">
          <span className="inline-flex items-center gap-1"><Heart className="h-2.5 w-2.5 text-[#FF6E4E]" /> 24</span>
          <span className="inline-flex items-center gap-1"><MessageCircle className="h-2.5 w-2.5" /> 7</span>
        </div>
      </div>

      {/* Second representative campus post */}
      <div className="rounded-2xl border border-[#E7E3DC] bg-white p-2.5 space-y-1">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="h-5 w-5 rounded-full bg-[#FDCDDD] border border-[#03594E]/20 flex items-center justify-center text-[8px] font-bold text-[#03594E]">
              R
            </div>
            <div>
              <p className="text-[9px] font-bold leading-none">Riya</p>
              <p className="text-[7.5px] text-[#77766F]">Ganga Hostel • 18m ago</p>
            </div>
          </div>
          <span className="rounded-full bg-[#FFFF95] px-2 py-0.5 text-[7px] font-bold text-[#03594E]">
            Study
          </span>
        </div>
        <p className="text-[9px] font-medium leading-snug text-[#20211F]">
          Uploaded DBMS Unit 3 &amp; OS viva cheat-sheet PDFs in Study Hub!
        </p>
        <div className="flex items-center gap-3 text-[8px] text-[#77766F]">
          <span className="inline-flex items-center gap-1"><Heart className="h-2.5 w-2.5 text-[#FF6E4E]" /> 41</span>
          <span className="inline-flex items-center gap-1"><MessageCircle className="h-2.5 w-2.5" /> 12</span>
        </div>
      </div>

      {/* Partially visible following post */}
      <div className="rounded-2xl border border-[#E7E3DC] bg-white px-2.5 py-2 opacity-90">
        <p className="text-[8.5px] font-bold text-[#526457]">Coding Club • Today 6 PM</p>
        <p className="text-[8px] text-[#77766F] truncate">Graph Algorithms Jam in Block B...</p>
      </div>
    </div>

    {/* Floating compose button above tab bar */}
    <div className="absolute right-3 bottom-14 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-[#20211F] text-white shadow-md">
      <Plus className="h-4 w-4" />
    </div>

    {/* Bottom Nav + Home Bar */}
    <div className="grid grid-cols-4 border-t border-[#E7E3DC] bg-white pt-1.5 pb-1 text-[8px] font-semibold text-[#77766F]">
      <span className="flex flex-col items-center gap-0.5 text-[#20211F]"><Home className="h-3 w-3" />Home</span>
      <span className="flex flex-col items-center gap-0.5"><Users className="h-3 w-3" />Communities</span>
      <span className="flex flex-col items-center gap-0.5"><BookOpen className="h-3 w-3" />Study</span>
      <span className="flex flex-col items-center gap-0.5"><Gamepad2 className="h-3 w-3" />Fun Zone</span>
    </div>
    <PhoneHomeBar />
  </div>
);

const JOINED_COMMUNITIES = [
  { code: 'CS', name: 'CSE', bg: '#4E5869' },
  { code: 'GH', name: 'Ganga Hostel', bg: '#526457' },
  { code: 'DC', name: 'Dance Club', bg: '#9E4735' },
  { code: 'PC', name: 'Photography Club', bg: '#3F4E42' },
  { code: 'CC', name: 'Coding Club', bg: '#20211F' },
  { code: 'MC', name: 'Music Club', bg: '#6C5278' },
  { code: 'SC', name: 'Sports Community', bg: '#2F6F5E' },
  { code: 'CU', name: 'Cultural Club', bg: '#B45309' },
];

const CommunitiesPhoneScreen: React.FC = () => (
  <div className="flex h-full flex-col bg-[#F5F2EC] text-[#20211F] select-none">
    <PhoneStatusBar />
    {/* Top bar */}
    <div className="flex items-center justify-between px-3 py-1.5 border-b border-[#E7E3DC] bg-[#FAF9F6]">
      <div className="flex items-center gap-1.5">
        <DLinkMascot pose="badge" showTicks={false} className="h-4 w-4" dColor="#20211F" />
        <Search className="h-3 w-3 text-[#77766F]" />
      </div>
      <span className="text-[10px] font-extrabold">Communities</span>
      <Bell className="h-3 w-3 text-[#77766F]" />
    </div>

    {/* Communities / Chats + Discover */}
    <div className="flex items-center justify-between px-2.5 py-2">
      <div className="inline-flex rounded-full bg-white p-0.5 border border-[#E7E3DC] text-[8px] font-bold">
        <span className="rounded-full bg-[#3F4E42] px-2 py-0.5 text-white">Communities</span>
        <span className="px-2 py-0.5 text-[#77766F]">Chats</span>
      </div>
      <span className="inline-flex items-center gap-1 rounded-full bg-white border border-[#E7E3DC] px-2 py-0.5 text-[8px] font-bold">
        <Compass className="h-2.5 w-2.5" /> Discover
      </span>
    </div>

    <div className="flex-1 px-2.5 pb-2 space-y-1.5 overflow-hidden">
      <p className="text-[7.5px] font-extrabold uppercase tracking-wider text-[#77766F]">
        JOINED ({JOINED_COMMUNITIES.length})
      </p>
      <div className="space-y-1">
        {JOINED_COMMUNITIES.map((c) => (
          <div
            key={c.code}
            className="flex items-center gap-2 rounded-xl border border-[#E7E3DC] bg-white px-2 py-1"
          >
            <span
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-[7.5px] font-extrabold text-white"
              style={{ backgroundColor: c.bg }}
            >
              {c.code}
            </span>
            <span className="text-[8.5px] font-bold truncate">{c.name}</span>
          </div>
        ))}
      </div>

      {/* Suggested Vedhavati Hostel row */}
      <p className="pt-1 text-[7.5px] font-extrabold uppercase tracking-wider text-[#77766F]">
        SUGGESTED
      </p>
      <div className="flex items-center justify-between rounded-xl border border-[#E7E3DC] bg-white px-2 py-1">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-[#03594E] text-[7.5px] font-extrabold text-white">
            VH
          </span>
          <span className="text-[8.5px] font-bold truncate">Vedhavati Hostel</span>
        </div>
        <span className="rounded-full bg-[#EDF1EE] px-1.5 py-0.5 text-[7px] font-bold text-[#526457]">
          Discover
        </span>
      </div>
    </div>

    <div className="grid grid-cols-4 border-t border-[#E7E3DC] bg-white pt-1.5 pb-1 text-[7.5px] font-semibold text-[#77766F]">
      <span className="flex flex-col items-center gap-0.5"><Home className="h-2.5 w-2.5" />Home</span>
      <span className="flex flex-col items-center gap-0.5 text-[#20211F]"><Users className="h-2.5 w-2.5" />Communities</span>
      <span className="flex flex-col items-center gap-0.5"><BookOpen className="h-2.5 w-2.5" />Study</span>
      <span className="flex flex-col items-center gap-0.5"><Gamepad2 className="h-2.5 w-2.5" />Fun Zone</span>
    </div>
    <PhoneHomeBar />
  </div>
);

const FunZonePhoneScreen: React.FC = () => (
  <div className="flex h-full flex-col bg-[#F5F2EC] text-[#20211F] select-none">
    <PhoneStatusBar />
    <div className="flex items-center justify-between px-3 py-1 border-b border-[#E7E3DC] bg-[#FAF9F6]">
      <DLinkMascot pose="badge" showTicks={false} className="h-4 w-4" dColor="#20211F" />
      <span className="text-[9.5px] font-extrabold">Fun Zone</span>
      <Bell className="h-3 w-3 text-[#77766F]" />
    </div>

    <div className="flex-1 space-y-1.5 px-2 py-1.5 overflow-hidden">
      <div className="rounded-xl bg-gradient-to-br from-[#4D2A4F] via-[#7A353D] to-[#C25D34] p-2 text-white">
        <span className="inline-block rounded-full bg-white/20 px-1.5 py-0.5 text-[7px] font-bold">
          Question of the Day
        </span>
        <p className="mt-1 text-[9px] font-extrabold leading-snug">
          What’s the best spot on campus after 5 PM?
        </p>
        <div className="mt-1.5 rounded-md bg-white/90 px-2 py-0.5 text-[7.5px] font-medium text-[#77766F]">
          Share your move...
        </div>
      </div>

      <div className="rounded-xl border border-[#E7E3DC] bg-white p-2 space-y-1">
        <p className="text-[8.5px] font-extrabold">Which lab slot wins?</p>
        <div className="grid grid-cols-2 gap-1 text-[7.5px] font-bold">
          <div className="rounded-md border border-[#F4C4B8] bg-[#FFF2EE] p-1 text-[#C24127]">
            8:30 AM
            <div className="text-[7px] font-semibold">60% (18)</div>
          </div>
          <div className="rounded-md border border-[#E7E3DC] bg-[#FAF9F6] p-1">
            2 PM
            <div className="text-[7px] text-[#77766F]">40% (12)</div>
          </div>
        </div>
        <div className="h-1.5 w-full rounded-full bg-[#F2ECE3] overflow-hidden">
          <div className="h-full w-[60%] rounded-full bg-[#FF6E4E]" />
        </div>
        <p className="text-[6.5px] text-center text-[#77766F]">30 total votes</p>
      </div>

      {/* Tabs + Campus Shot / Meme preview */}
      <div className="flex gap-1 text-[7px] font-bold">
        <span className="rounded-full bg-[#FF6E4E] px-2 py-0.5 text-white">All</span>
        <span className="rounded-full bg-white px-2 py-0.5 text-[#77766F]">Memes</span>
        <span className="rounded-full bg-white px-2 py-0.5 text-[#77766F]">Shots</span>
      </div>

      <div className="rounded-xl border border-[#E7E3DC] bg-white p-1.5 space-y-1">
        <div className="h-12 w-full rounded-lg overflow-hidden border border-[#E7E3DC]">
          <svg viewBox="0 0 180 65" className="h-full w-full" aria-hidden="true">
            <rect width="180" height="65" fill="#AEFBFE" />
            <circle cx="136" cy="24" r="14" fill="#FFFF95" />
            <path d="M0 44 Q60 34 180 48 V65 H0 Z" fill="#526457" />
          </svg>
        </div>
        <div className="flex items-center justify-between text-[7px]">
          <span className="font-bold text-[#20211F]">Campus Shot • Library</span>
          <span className="font-semibold text-[#FF6E4E]">♥ 32</span>
        </div>
      </div>
    </div>

    <div className="grid grid-cols-4 border-t border-[#E7E3DC] bg-white pt-1 pb-0.5 text-[7px] font-semibold text-[#77766F]">
      <span className="flex flex-col items-center"><Home className="h-2.5 w-2.5" />Home</span>
      <span className="flex flex-col items-center"><Users className="h-2.5 w-2.5" />Clubs</span>
      <span className="flex flex-col items-center"><BookOpen className="h-2.5 w-2.5" />Study</span>
      <span className="flex flex-col items-center text-[#20211F]"><Gamepad2 className="h-2.5 w-2.5" />Fun</span>
    </div>
    <PhoneHomeBar />
  </div>
);

export const PhoneFanSection: React.FC<PhoneFanSectionProps> = ({ reducedMotion = false }) => {
  const sectionRef = useRef<HTMLElement>(null);
  const [vw, setVw] = useState(1440);

  useEffect(() => {
    const sync = () => setVw(window.innerWidth);
    sync();
    window.addEventListener('resize', sync, { passive: true });
    return () => window.removeEventListener('resize', sync);
  }, []);

  const isMobile = vw < 768;

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start 95%', 'end 15%'],
  });

  // Smooth scrub feel (~0.75 equivalent) without spring bounce
  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 190,
    damping: 32,
    mass: 0.7,
  });

  const p = reducedMotion ? scrollYProgress : smoothProgress;

  // 0-20%: Stacked phones emerge from bottom center
  // 20-55%: Progressively fan out horizontally (Home left, Communities center, Fun Zone right)
  // 55-75%: Composition clearly visible
  // 75-100%: Phones travel upward naturally with the page
  const groupY = useTransform(p, [0, 0.22, 0.75, 1], reducedMotion ? [0, 0, 0, 0] : [76, 0, 0, -44]);

  // Responsive horizontal spread targets:
  // Desktop 1920: Home ~34% (-16vw), Communities 50% (0), Fun Zone ~64% (+14vw)
  // Mobile (<768): Optically centered 3-phone fan (37vw / 31vw / 28vw) with clear middle & right visibility
  const desktopSpreadScale = Math.min(1, Math.max(0.68, vw / 1920));
  const homeSpreadX = isMobile ? -Math.round(vw * 0.235) : -Math.round(305 * desktopSpreadScale);
  const funSpreadX = isMobile ? Math.round(vw * 0.28) : Math.round(275 * desktopSpreadScale);

  const homeInitialX = isMobile ? 18 : 68;
  const funInitialX = isMobile ? -18 : -68;

  const homeMobileFallbackW = Math.min(156, Math.max(118, vw * 0.37));
  const commMobileFallbackW = Math.min(132, Math.max(99, vw * 0.31));
  const funMobileFallbackW = Math.min(118, Math.max(90, vw * 0.28));

  const homeX = useTransform(p, [0, 0.2, 0.55], reducedMotion ? [homeSpreadX, homeSpreadX, homeSpreadX] : [homeInitialX, homeInitialX * 0.7, homeSpreadX]);
  const homeRot = useTransform(p, [0, 0.55], reducedMotion ? [isMobile ? -4 : -5, isMobile ? -4 : -5] : [isMobile ? -2 : -5, isMobile ? -4 : -5]);

  const commX = useTransform(p, [0, 0.55], [0, 0]);
  const commY = useTransform(p, [0, 0.2, 0.55], reducedMotion ? [0, 0, 0] : [18, 6, 0]);

  const funX = useTransform(p, [0, 0.2, 0.55], reducedMotion ? [funSpreadX, funSpreadX, funSpreadX] : [funInitialX, funInitialX * 0.7, funSpreadX]);
  const funRot = useTransform(p, [0, 0.55], reducedMotion ? [isMobile ? 4 : 5, isMobile ? 4 : 5] : [isMobile ? 2 : 5, isMobile ? 4 : 5]);

  const lemonPanelY = useTransform(p, [0.18, 0.68], reducedMotion ? [0, 0] : [48, 0]);

  return (
    <section
      id="explore"
      ref={sectionRef}
      aria-label="DLink app preview"
      className="dl-anchor relative pt-3 md:pt-8 pb-0 md:pb-14 overflow-x-clip"
      style={{ backgroundColor: '#82EDA7' }}
    >
      {/* Rounded Lemon Panel bridging mint green hero and yellow campus section */}
      <motion.div
        aria-hidden="true"
        style={{ y: lemonPanelY }}
        className="pointer-events-none absolute inset-x-[2vw] bottom-0 top-[46%] md:top-[42%] rounded-t-[28px] md:rounded-t-[76px] border-t-[1.5px] border-x-[1.5px] border-[#03594E] bg-[#FFFF95]"
      />

      {/* Unified Scroll-Driven 3-Phone Deck (Desktop & Mobile — all 3 screenshots visible) */}
      <motion.div
        style={{ y: groupY }}
        className="relative z-10 mx-auto flex w-full max-w-[1440px] items-center justify-center px-2 md:px-6 pt-1 md:pt-2 pb-1 md:pb-4 min-h-[clamp(250px,74vw,320px)] md:min-h-[540px] lg:min-h-[640px]"
      >
        {/* 1. Home Feed (Foreground dominant: 320-340px @1920, 37vw @mobile, -5deg/-4deg) */}
        <motion.div
          style={{ x: homeX, rotate: homeRot }}
          className="absolute z-30 w-[clamp(118px,37vw,156px)] md:w-[clamp(240px,17.5vw,334px)] aspect-[9/19] rounded-[20px] md:rounded-[34px] border-[1.5px] border-[#03594E] bg-[#FAF8F4] shadow-[-4px_5px_0_#03594E] md:shadow-[-6px_7px_0_#03594E] overflow-hidden will-change-transform"
        >
          <ScaledMobilePhoneViewport active={isMobile} fallbackWidth={homeMobileFallbackW}>
            <HomePhoneScreen />
          </ScaledMobilePhoneViewport>
        </motion.div>

        {/* 2. Communities (Middle upright: ~0.80 scale / 250-270px @1920, 31vw @mobile, 0deg) */}
        <motion.div
          style={{ x: commX, y: commY }}
          className="absolute z-20 w-[clamp(99px,31vw,132px)] md:w-[clamp(195px,13.6vw,262px)] aspect-[9/19] rounded-[18px] md:rounded-[28px] border-[1.5px] border-[#03594E] bg-[#FAF8F4] shadow-[-3px_4px_0_#03594E] md:shadow-[-5px_6px_0_#03594E] overflow-hidden will-change-transform"
        >
          <ScaledMobilePhoneViewport active={isMobile} fallbackWidth={commMobileFallbackW}>
            <CommunitiesPhoneScreen />
          </ScaledMobilePhoneViewport>
        </motion.div>

        {/* 3. Fun Zone (Background right: ~0.68 scale / 215-235px @1920, 28vw @mobile, +5deg/+4deg) */}
        <motion.div
          style={{ x: funX, rotate: funRot }}
          className="absolute z-10 w-[clamp(90px,28vw,118px)] md:w-[clamp(170px,11.8vw,226px)] aspect-[9/19] rounded-[16px] md:rounded-[24px] border-[1.5px] border-[#03594E] bg-[#FAF8F4] shadow-[-3px_4px_0_#03594E] md:shadow-[-4px_5px_0_#03594E] overflow-hidden will-change-transform"
        >
          <ScaledMobilePhoneViewport active={isMobile} fallbackWidth={funMobileFallbackW}>
            <FunZonePhoneScreen />
          </ScaledMobilePhoneViewport>
        </motion.div>
      </motion.div>
    </section>
  );
};
