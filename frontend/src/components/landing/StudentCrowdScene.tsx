import React, { useEffect, useRef, useState } from 'react';
import {
  arePeepsLoaded,
  GARMENT_PALETTE,
  getRecolouredPeepBlobUrl,
  loadPeeps,
  PEEP_COUNT,
  releasePeepBlobs,
} from '../../assets/peeps';

interface StudentCrowdSceneProps {
  stageRef: React.RefObject<HTMLElement | null>;
  hubRef: React.RefObject<HTMLButtonElement | null>;
  onHubPulse?: (pulsing: boolean) => void;
  reducedMotion?: boolean;
  motionPaused?: boolean;
}

interface CrowdActor {
  uid: number;
  peepIdx: number;
  garmentColor: string;
  band: 0 | 1 | 2;
  t: number;
  x: number;
  dir: 1 | -1;
  speed: number;
  v: number;
  phase: number;
}

interface ActivePair {
  id: number;
  aUid: number;
  bUid: number;
  port: 'left' | 'right';
  exchangeIdx: number;
  startSec: number;
  pulseOffset: number;
}

interface PhoneAnchorSpec {
  xPct: number;
  yPct: number;
  rot: number;
  customSvg: boolean;
}

// Hand-aligned phone anchors for suitable Open Peeps poses (35% of cast)
const PHONE_ANCHORS: Record<number, PhoneAnchorSpec> = {
  1: { xPct: 56, yPct: 65, rot: -14, customSvg: true },
  7: { xPct: 75, yPct: 73, rot: 14, customSvg: false },
  9: { xPct: 15, yPct: 58, rot: -16, customSvg: true },
  11: { xPct: 56, yPct: 65, rot: -14, customSvg: true },
  12: { xPct: 15, yPct: 58, rot: -16, customSvg: true },
  14: { xPct: 78, yPct: 71, rot: 16, customSvg: false },
  18: { xPct: 68, yPct: 81, rot: 0, customSvg: false },
};

const EXCHANGES = [
  { a: 'Chai break?', b: 'Coming!' },
  { a: 'Ganga mess?', b: 'Leaving now!' },
  { a: 'Vedhavati?', b: 'On my way!' },
  { a: 'Got the DSA notes?', b: 'Check Study!' },
  { a: 'Library at 5?', b: 'Count me in!' },
  { a: 'Photowalk today?', b: 'Count me in!' },
  { a: 'Dance practice?', b: 'After class!' },
  { a: 'Fest tonight?', b: 'Definitely!' },
  { a: 'Anyone for badminton?', b: "I'm in!" },
];

// Increased density (+20-25% desktop, +15-20% tablet & mobile)
function getTargetCount(width: number): number {
  if (width >= 1360) return 36;
  if (width >= 1024) return 28;
  if (width >= 640) return 18;
  return 10;
}

function getBandCrossingSec(band: 0 | 1 | 2, isMobile: boolean, idx: number): number {
  if (isMobile) return 24 - band * 3.5 - (idx % 3) * 1.1;
  if (band === 0) return 28 + (idx % 5) * 2.4;
  if (band === 1) return 21 + (idx % 5) * 1.9;
  return 16 + (idx % 5) * 1.6;
}

// Subtle character size increase: desktop +10% fg / +7.5% mid / +5.5% bg; mobile +6.5% fg / +5% bg
function getBandSizeMultiplier(band: 0 | 1 | 2, isMobile: boolean): number {
  if (isMobile) {
    return band === 2 ? 1.065 : band === 1 ? 1.055 : 1.05;
  }
  return band === 2 ? 1.1 : band === 1 ? 1.075 : 1.055;
}

function stepActor(
  a: CrowdActor,
  elapsed: number,
  seconds: number,
  width: number,
  mx: number,
  mode: 'walk' | 'slow'
) {
  const dt = Math.min(0.05, Math.max(0, elapsed));
  const target = mode === 'slow' ? 0.52 : 1;
  a.v += (target - a.v) * Math.min(1, 5 * dt);
  a.x += a.dir * a.speed * a.v * dt;
  const d = (a.t - 31) / 54;
  const s = Math.sin(seconds * Math.PI * (1.45 + a.speed * 0.14) + a.phase);
  return {
    centerX: a.x * 0.01 * width - mx * d * width * 0.018,
    bob: -Math.abs(s) * (1.2 + 1.8 * d) * a.v,
    degrees: s * 0.65 * a.v,
  };
}

function quadPoint(
  from: { x: number; y: number },
  control: { x: number; y: number },
  to: { x: number; y: number },
  u: number
) {
  const clamped = Math.min(1, Math.max(0, u));
  const p = clamped * clamped * (3 - 2 * clamped);
  const q = 1 - p;
  return {
    x: q * q * from.x + 2 * q * p * control.x + p * p * to.x,
    y: q * q * from.y + 2 * q * p * control.y + p * p * to.y,
  };
}

const PhoneAccessorySvg: React.FC<{ lit?: boolean }> = ({ lit = false }) => (
  <svg viewBox="0 0 22 34" className="w-full h-full overflow-visible" aria-hidden="true">
    <rect
      x="1.5"
      y="1.5"
      width="19"
      height="31"
      rx="4.5"
      fill={lit ? '#FFFF95' : '#FAF8F4'}
      stroke="#03594E"
      strokeWidth="2.4"
    />
    <rect
      x="4"
      y="5"
      width="14"
      height="21"
      rx="2"
      fill={lit ? '#82EDA7' : '#AEFBFE'}
      stroke="#03594E"
      strokeWidth="1.5"
    />
    {/* Small DLink notification indicator */}
    <circle cx="11" cy="13" r={lit ? 3.5 : 2.2} fill="#03594E" />
    <line x1="8" y1="29" x2="14" y2="29" stroke="#03594E" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
);

export const StudentCrowdScene: React.FC<StudentCrowdSceneProps> = ({
  stageRef,
  hubRef,
  onHubPulse,
  reducedMotion = false,
  motionPaused = false,
}) => {
  const [, setTick] = useState(0);
  const [peepsReady, setPeepsReady] = useState(() => arePeepsLoaded());
  const actorsRef = useRef<CrowdActor[]>([]);
  const pairsRef = useRef<ActivePair[]>([]);
  const nextSpawnSecRef = useRef(0.15);
  const nextPairIdRef = useRef(1);
  const exchangeCursorRef = useRef(0);
  const secondsRef = useRef(0);
  const lastFrameRef = useRef<number | null>(null);
  const mxTargetRef = useRef(0);
  const mxSmoothRef = useRef(0);
  const lastPulseRef = useRef(false);
  const inViewRef = useRef(false);
  const startLoopRef = useRef<() => void>(() => {});
  const dimsRef = useRef({
    width: 1440,
    height: 970,
    hub: { left: 640, width: 160, bottom: 455 },
  });

  useEffect(() => {
    let cancelled = false;
    loadPeeps()
      .then(() => {
        if (!cancelled) setPeepsReady(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      releasePeepBlobs();
    };
  }, []);

  const measureDims = () => {
    const stage = stageRef.current;
    if (!stage) return dimsRef.current;
    const sRect = stage.getBoundingClientRect();
    const hubEl = hubRef.current;
    let hub = {
      left: sRect.width / 2 - 80,
      width: 160,
      bottom: Math.min(460, sRect.height * 0.45),
    };
    if (hubEl) {
      const hRect = hubEl.getBoundingClientRect();
      hub = {
        left: hRect.left - sRect.left,
        width: hRect.width,
        bottom: hRect.bottom - sRect.top,
      };
    }
    dimsRef.current = {
      width: Math.max(300, sRect.width),
      height: Math.max(540, sRect.height),
      hub,
    };
    return dimsRef.current;
  };

  const initActors = (count: number, width: number) => {
    const isMobile = width < 640;
    const bandCounts: [number, number, number] = [
      Math.max(3, Math.floor(count * 0.34)),
      Math.max(3, Math.floor(count * 0.34)),
      Math.max(3, count - Math.floor(count * 0.34) * 2),
    ];

    const actors: CrowdActor[] = [];
    let uid = 1;
    const prevPeepByBand: Record<number, number> = {};

    ([0, 1, 2] as const).forEach((band) => {
      const n = bandCounts[band];
      const cellWidth = 100 / n;
      for (let i = 0; i < n; i += 1) {
        let peepIdx = (uid * 7 + band * 5 + i * 3) % PEEP_COUNT;
        if (peepIdx === prevPeepByBand[band]) {
          peepIdx = (peepIdx + 1) % PEEP_COUNT;
        }
        prevPeepByBand[band] = peepIdx;

        const jitter = ((uid * 19) % 7) - 3;
        const x = Math.min(97, Math.max(3, (i + 0.5) * cellWidth + jitter));
        const tBase = band === 0 ? 34 : band === 1 ? 54 : 74;
        const t = tBase + ((i % 3) - 1) * 3;
        const dir: 1 | -1 = (band + i) % 2 === 0 ? 1 : -1;
        const crossingSec = getBandCrossingSec(band, isMobile, i);

        actors.push({
          uid,
          peepIdx,
          garmentColor: GARMENT_PALETTE[(peepIdx + uid) % GARMENT_PALETTE.length],
          band,
          t,
          x,
          dir,
          speed: 100 / crossingSec,
          v: 1,
          phase: (uid * 1.31) % (Math.PI * 2),
        });
        uid += 1;
      }
    });

    actorsRef.current = actors.sort((a, b) => a.t - b.t);
  };

  const trySpawnPair = (seconds: number) => {
    const { width } = dimsRef.current;
    const isMobile = width < 640;
    const maxPairs = isMobile ? 1 : 2;
    if (pairsRef.current.length >= maxPairs) return;

    const busyUids = new Set<number>();
    const usedPorts = new Set<'left' | 'right'>();
    for (const p of pairsRef.current) {
      busyUids.add(p.aUid);
      busyUids.add(p.bUid);
      usedPorts.add(p.port);
    }

    const candidates = actorsRef.current.filter(
      (a) => !busyUids.has(a.uid) && a.x > 12 && a.x < 88
    );
    if (candidates.length < 2) return;

    // Prefer phone-equipped students for phone-to-phone DLink relay
    const phoneCands = candidates.filter((a) => PHONE_ANCHORS[a.peepIdx] !== undefined);
    const pool = phoneCands.length >= 2 ? phoneCands : candidates;

    const port: 'left' | 'right' = !usedPorts.has('left') ? 'left' : 'right';
    const leftCands = pool.filter((a) => a.x < 46);
    const rightCands = pool.filter((a) => a.x > 54);

    let aPick: CrowdActor;
    let bPick: CrowdActor;
    if (leftCands.length > 0 && rightCands.length > 0) {
      aPick = leftCands[Math.floor(Math.random() * leftCands.length)];
      bPick = rightCands[Math.floor(Math.random() * rightCands.length)];
    } else {
      const sorted = [...pool].sort((a, b) => a.x - b.x);
      aPick = sorted[0];
      bPick = sorted[sorted.length - 1];
    }

    let pulseOffset = 0;
    for (const existing of pairsRef.current) {
      const diff = Math.abs(seconds + 1.6 - (existing.startSec + 1.6 + existing.pulseOffset));
      if (diff < 0.22) pulseOffset = 0.2;
    }

    const exchangeIdx = exchangeCursorRef.current % EXCHANGES.length;
    exchangeCursorRef.current += 1;

    pairsRef.current.push({
      id: nextPairIdRef.current++,
      aUid: aPick.uid,
      bUid: bPick.uid,
      port,
      exchangeIdx,
      startSec: seconds,
      pulseOffset,
    });
  };

  useEffect(() => {
    const dims = measureDims();
    initActors(getTargetCount(dims.width), dims.width);
    trySpawnPair(0);
    setTick((t) => t + 1);

    const onResize = () => {
      const next = measureDims();
      const targetCount = getTargetCount(next.width);
      if (Math.abs(targetCount - actorsRef.current.length) >= 3) {
        initActors(targetCount, next.width);
        pairsRef.current = [];
        trySpawnPair(secondsRef.current);
      }
      setTick((t) => t + 1);
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        const wasInView = inViewRef.current;
        inViewRef.current = entry.isIntersecting;
        if (entry.isIntersecting && !wasInView) {
          lastFrameRef.current = null;
          startLoopRef.current();
        }
      },
      { threshold: 0.02 }
    );
    obs.observe(stage);
    return () => obs.disconnect();
  }, [stageRef]);

  useEffect(() => {
    if (reducedMotion || motionPaused) {
      mxTargetRef.current = 0;
      return;
    }
    const fine = window.matchMedia?.('(pointer: fine)').matches;
    if (!fine) return;

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      mxTargetRef.current = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
    };
    const onLeave = () => {
      mxTargetRef.current = 0;
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('mouseleave', onLeave);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('mouseleave', onLeave);
    };
  }, [reducedMotion, motionPaused]);

  useEffect(() => {
    if (reducedMotion || motionPaused) {
      if (lastPulseRef.current) {
        lastPulseRef.current = false;
        onHubPulse?.(false);
      }
      return;
    }

    let rafId = 0;

    const startLoop = () => {
      if (rafId || document.hidden || !inViewRef.current) return;
      lastFrameRef.current = null;
      rafId = window.requestAnimationFrame(frame);
    };
    startLoopRef.current = startLoop;

    const onVisibilityChange = () => {
      if (!document.hidden && inViewRef.current) {
        startLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const frame = (now: number) => {
      rafId = 0;
      if (document.hidden || !inViewRef.current) {
        lastFrameRef.current = null;
        return;
      }
      if (lastFrameRef.current === null) {
        lastFrameRef.current = now;
      }
      const rawDt = (now - lastFrameRef.current) / 1000;
      lastFrameRef.current = now;
      const dt = Math.min(0.05, Math.max(0, rawDt));
      secondsRef.current += dt;
      const seconds = secondsRef.current;

      const dims = measureDims();
      const isMobile = dims.width < 640;
      mxSmoothRef.current += (mxTargetRef.current - mxSmoothRef.current) * Math.min(1, 4 * dt);

      pairsRef.current = pairsRef.current.filter((p) => seconds - p.startSec < 5.8);
      if (seconds >= nextSpawnSecRef.current) {
        trySpawnPair(seconds);
        nextSpawnSecRef.current = seconds + (isMobile ? 3.9 : 2.9);
      }

      let anyPulse = false;
      const speakerUids = new Set<number>();
      for (const p of pairsRef.current) {
        speakerUids.add(p.aUid);
        speakerUids.add(p.bUid);
        const age = seconds - p.startSec;
        const p1 = age >= 1.6 + p.pulseOffset && age < 1.76 + p.pulseOffset;
        const p2 = age >= 4.46 + p.pulseOffset && age < 4.62 + p.pulseOffset;
        if (p1 || p2) anyPulse = true;
      }
      if (anyPulse !== lastPulseRef.current) {
        lastPulseRef.current = anyPulse;
        onHubPulse?.(anyPulse);
      }

      const scale = isMobile ? 0.64 : Math.min(1.05, dims.width / 1400);
      const actors = actorsRef.current;

      for (const a of actors) {
        stepActor(
          a,
          dt,
          seconds,
          dims.width,
          mxSmoothRef.current,
          speakerUids.has(a.uid) ? 'slow' : 'walk'
        );

        const sizeMult = getBandSizeMultiplier(a.band, isMobile);
        const charW = (146 + (a.t - 31.8) * 2.55) * scale * sizeMult;
        const marginPct = (charW / dims.width) * 100 + 6;
        if ((a.dir === 1 && a.x > 100 + marginPct) || (a.dir === -1 && a.x < -marginPct)) {
          let spawnX = a.dir === 1 ? -marginPct + 0.5 : 100 + marginPct - 0.5;
          // Prevent same-band bunching on re-entry
          for (const other of actors) {
            if (other.uid !== a.uid && other.band === a.band && Math.abs(other.x - spawnX) < 9) {
              spawnX += a.dir === 1 ? -6 : 6;
            }
          }
          a.x = spawnX;
          // Pick next portrait avoiding same-band neighbors
          let nextPeep = (a.peepIdx + 3) % PEEP_COUNT;
          for (const other of actors) {
            if (other.uid !== a.uid && other.band === a.band && Math.abs(other.x - spawnX) < 16 && other.peepIdx === nextPeep) {
              nextPeep = (nextPeep + 1) % PEEP_COUNT;
            }
          }
          a.peepIdx = nextPeep;
          a.garmentColor = GARMENT_PALETTE[(nextPeep + a.uid) % GARMENT_PALETTE.length];
        }
      }

      setTick((t) => (t + 1) % 1_000_000);
      if (!document.hidden && inViewRef.current) {
        rafId = window.requestAnimationFrame(frame);
      }
    };

    if (!document.hidden && inViewRef.current) {
      rafId = window.requestAnimationFrame(frame);
    }
    return () => {
      startLoopRef.current = () => {};
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (rafId) window.cancelAnimationFrame(rafId);
      lastFrameRef.current = null;
    };
  }, [reducedMotion, motionPaused, onHubPulse]);

  const dims = dimsRef.current;
  const isMobile = dims.width < 640;
  const scale = isMobile ? 0.64 : Math.min(1.05, dims.width / 1400);
  const seconds = secondsRef.current;

  const renderedActors = actorsRef.current.map((a) => {
    const d = (a.t - 31) / 54;
    const s = Math.sin(seconds * Math.PI * (1.45 + a.speed * 0.14) + a.phase);
    const centerX = a.x * 0.01 * dims.width - mxSmoothRef.current * d * dims.width * 0.018;
    const bob = reducedMotion ? 0 : -Math.abs(s) * (1.2 + 1.8 * d) * a.v;
    const degrees = reducedMotion ? 0 : s * 0.65 * a.v;
    const sizeMult = getBandSizeMultiplier(a.band, isMobile);
    const charW = (146 + (a.t - 31.8) * 2.55) * scale * sizeMult;
    const charH = charW * 1.35;

    const bottomMult = a.band === 0 ? 1.36 : a.band === 1 ? 1.12 : 0.82;
    const minTop = dims.hub.bottom + (isMobile ? 76 : 112);
    const topY = Math.max(minTop, dims.height - charH * bottomMult);

    const anchor = PHONE_ANCHORS[a.peepIdx];
    let phonePoint: { x: number; y: number } | null = null;
    if (anchor) {
      const localX = ((a.dir === -1 ? 100 - anchor.xPct : anchor.xPct) - 50) * 0.01 * charW;
      const localY = anchor.yPct * 0.01 * charH;
      phonePoint = {
        x: centerX + localX,
        y: topY + localY + bob,
      };
    }

    return { a, centerX, topY, charW, charH, bob, degrees, anchor, phonePoint };
  });

  // Track which students' phones are lit right now
  const litPhoneUids = new Set<number>();
  const activeVisuals = pairsRef.current
    .map((p) => {
      const sender = renderedActors.find((r) => r.a.uid === p.aUid);
      const receiver = renderedActors.find((r) => r.a.uid === p.bUid);
      if (!sender || !receiver) return null;

      const age = seconds - p.startSec;
      const ex = EXCHANGES[p.exchangeIdx % EXCHANGES.length];
      const portX =
        p.port === 'left'
          ? dims.hub.left + dims.hub.width * 0.28
          : dims.hub.left + dims.hub.width * 0.72;
      const H = { x: portX, y: dims.hub.bottom + 3 };

      const A = sender.phonePoint ?? {
        x: sender.centerX,
        y: Math.max(dims.hub.bottom + 28, sender.topY + 8),
      };
      const B = receiver.phonePoint ?? {
        x: receiver.centerX,
        y: Math.max(dims.hub.bottom + 28, receiver.topY + 8),
      };

      // Light up sender's phone while sending, and receiver's phone on arrival + reply
      if (age >= 0 && age < 1.2) litPhoneUids.add(sender.a.uid);
      if (age >= 2.45 && age < 3.6) litPhoneUids.add(receiver.a.uid);
      if (age >= 5.25 && age < 5.75) litPhoneUids.add(sender.a.uid);

      const showOutBubble = age >= 0 && age < 1.85;
      const showReplyBubble = age >= 2.86 && age < 4.71;
      const showCheck = age >= 5.37 && age < 5.8;

      let arcFrom = A;
      let arcTo = H;
      let envPos: { x: number; y: number } | null = null;
      let showArc = false;

      if (age >= 0.9 && age < 1.6) {
        const u = (age - 0.9) / 0.7;
        showArc = true;
        arcFrom = A;
        arcTo = H;
        const ctrl = { x: A.x, y: H.y + Math.max(0, A.y - H.y) * 0.16 };
        if (u < 0.9) envPos = quadPoint(A, ctrl, H, u);
      } else if (age >= 1.76 && age < 2.51) {
        const u = (age - 1.76) / 0.75;
        showArc = true;
        arcFrom = H;
        arcTo = B;
        const ctrl = { x: B.x, y: H.y + Math.max(0, B.y - H.y) * 0.16 };
        if (u > 0.1) envPos = quadPoint(H, ctrl, B, u);
      } else if (age >= 3.76 && age < 4.46) {
        const u = (age - 3.76) / 0.7;
        showArc = true;
        arcFrom = B;
        arcTo = H;
        const ctrl = { x: B.x, y: H.y + Math.max(0, B.y - H.y) * 0.16 };
        if (u < 0.9) envPos = quadPoint(B, ctrl, H, u);
      } else if (age >= 4.62 && age < 5.37) {
        const u = (age - 4.62) / 0.75;
        showArc = true;
        arcFrom = H;
        arcTo = A;
        const ctrl = { x: A.x, y: H.y + Math.max(0, A.y - H.y) * 0.16 };
        if (u > 0.1) envPos = quadPoint(H, ctrl, A, u);
      }

      const arcCtrl = {
        x: arcFrom === H ? arcTo.x : arcFrom.x,
        y: H.y + Math.max(0, (arcFrom === H ? arcTo.y : arcFrom.y) - H.y) * 0.16,
      };

      return {
        pair: p,
        sender,
        receiver,
        ex,
        showOutBubble,
        showReplyBubble,
        showCheck,
        showArc,
        arcFrom,
        arcCtrl,
        arcTo,
        envPos,
      };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  return (
    <div
      className="pointer-events-none absolute inset-0 z-20 overflow-hidden select-none"
      aria-hidden="true"
    >
      {/* Open Peeps Portraits + Hand-Attached Phone Accessories */}
      {peepsReady && renderedActors.map(({ a, centerX, topY, charW, charH, bob, degrees, anchor }) => {
        const src = getRecolouredPeepBlobUrl(a.peepIdx, a.garmentColor);
        const isLit = litPhoneUids.has(a.uid);

        return (
          <div
            key={a.uid}
            data-peep-id={a.peepIdx}
            data-band={a.band}
            data-has-phone={anchor ? 'true' : 'false'}
            data-phone-lit={isLit ? 'true' : 'false'}
            style={{
              width: `${charW}px`,
              height: `${charH}px`,
              left: `${centerX - charW / 2}px`,
              top: `${topY}px`,
              zIndex: a.band * 20 + Math.round(a.t / 5),
              transform: `translate3d(0, ${bob.toFixed(2)}px, 0) rotate(${degrees.toFixed(2)}deg)`,
              transformOrigin: '50% 88%',
            }}
            className="absolute will-change-transform"
          >
            <div
              className="relative h-full w-full"
              style={{ transform: a.dir === -1 ? 'scaleX(-1)' : undefined }}
            >
              <img
                src={src}
                alt=""
                draggable={false}
                className="h-full w-full object-contain block"
              />
              {/* Custom SVG smartphone on suitable hand poses */}
              {anchor?.customSvg && (
                <div
                  style={{
                    left: `${anchor.xPct}%`,
                    top: `${anchor.yPct}%`,
                    width: `${Math.max(14, charW * 0.125)}px`,
                    height: `${Math.max(21, charW * 0.19)}px`,
                    transform: `translate(-50%, -50%) rotate(${anchor.rot}deg)`,
                    filter: isLit ? 'drop-shadow(0 0 6px #FFFF95)' : undefined,
                  }}
                  className="absolute"
                >
                  <PhoneAccessorySvg lit={isLit} />
                </div>
              )}
              {/* Notification glow indicator on existing phone-holding poses */}
              {anchor && !anchor.customSvg && (
                <div
                  style={{
                    left: `${anchor.xPct}%`,
                    top: `${anchor.yPct}%`,
                    width: `${Math.max(7, charW * 0.05)}px`,
                    height: `${Math.max(7, charW * 0.05)}px`,
                    transform: 'translate(-50%, -50%)',
                    backgroundColor: isLit ? '#FFFF95' : '#82EDA7',
                    boxShadow: isLit ? '0 0 8px 2px #FFFF95' : undefined,
                  }}
                  className="absolute rounded-full border border-[#03594E] transition-all duration-150"
                />
              )}
            </div>
          </div>
        );
      })}

      {/* Relay Arcs SVG Overlay */}
      <svg
        className="pointer-events-none absolute inset-0 z-[92] h-full w-full overflow-visible"
        viewBox={`0 0 ${dims.width} ${dims.height}`}
        preserveAspectRatio="none"
      >
        {activeVisuals.map(
          (v) =>
            v.showArc && (
              <g key={v.pair.id}>
                <path
                  d={`M ${v.arcFrom.x} ${v.arcFrom.y} Q ${v.arcCtrl.x} ${v.arcCtrl.y} ${v.arcTo.x} ${v.arcTo.y}`}
                  fill="none"
                  stroke="#03594E"
                  strokeOpacity="0.45"
                  strokeWidth="2.4"
                  strokeDasharray="6 6"
                  strokeLinecap="round"
                />
                {v.envPos && (
                  <g transform={`translate(${v.envPos.x}, ${v.envPos.y})`}>
                    <rect
                      x="-13"
                      y="-9"
                      width="26"
                      height="18"
                      rx="4"
                      fill="#FAF8F4"
                      stroke="#03594E"
                      strokeWidth="2"
                    />
                    <path
                      d="M -12 -7 L 0 2 L 12 -7"
                      fill="none"
                      stroke="#03594E"
                      strokeWidth="1.8"
                      strokeLinejoin="round"
                    />
                  </g>
                )}
              </g>
            )
        )}
      </svg>

      {/* Speech Bubbles & Delivered Checks */}
      {activeVisuals.map((v) => {
        const bubbleNode = v.showOutBubble ? v.sender : v.showReplyBubble ? v.receiver : null;
        const bubbleText = v.showOutBubble ? v.ex.a : v.showReplyBubble ? v.ex.b : '';
        return (
          <React.Fragment key={`b-${v.pair.id}`}>
            {bubbleNode && (
              <div
                data-relay-bubble="true"
                style={{
                  left: `${
                    isMobile
                      ? Math.max(88, Math.min(dims.width - 88, bubbleNode.centerX))
                      : Math.max(105, Math.min(dims.width - 105, bubbleNode.centerX))
                  }px`,
                  top: `${Math.max(dims.hub.bottom + 14, bubbleNode.topY - 38)}px`,
                }}
                className="absolute z-[95] -translate-x-1/2 rounded-2xl border-[1.5px] border-[#03594E] bg-[#FAF8F4] px-3 py-1.5 text-xs sm:text-sm font-extrabold text-[#03594E] shadow-[-2px_3px_0_#03594E] whitespace-nowrap flex items-center gap-1.5"
              >
                <span className="h-2 w-2 rounded-full bg-[#03594E] shrink-0" />
                <span>{bubbleText}</span>
              </div>
            )}
            {v.showCheck && (
              <div
                data-relay-bubble="true"
                style={{
                  left: `${Math.max(60, Math.min(dims.width - 60, v.sender.centerX))}px`,
                  top: `${Math.max(dims.hub.bottom + 14, v.sender.topY - 32)}px`,
                }}
                className="absolute z-[95] -translate-x-1/2 rounded-full border-[1.5px] border-[#03594E] bg-[#82EDA7] px-2.5 py-0.5 text-[11px] font-black text-[#03594E] shadow-[-2px_2px_0_#03594E] whitespace-nowrap"
              >
                ✓
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
};
