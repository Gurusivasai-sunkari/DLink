/* eslint-disable */
// Bouncing Dot Tabs — Originkit (Adapted for DLink Communities Filter)

"use client";

import * as React from "react";
import { useEffect, useLayoutEffect, useRef } from "react";

const ADVANCED_DEFAULTS = {
  hover: 50,
  flightMs: 520,
  stepMs: 1000,
  travelMs: 560,
  startDelay: 1000,
  wordGap: 18,
  dotGap: 6,
  dotLead: 4,
  dotYOffset: 0,
  rowY: 50,
  minArc: 14,
  stretch: 28,
  takeoffSquash: 15,
  landSquash: 20,
  landMs: 220,
  fadeMs: 120,
  lean: 3,
  pointerSize: 19,
  pointerColor: "#FFFFFF",
  pointerBlend: false,
  pressScale: 78,
  wander: 150,
  wobble: 2,
  seed: 7,
  grain: 0,
  vignette: 0,
};

const DEFAULT_LABELS = ["All", "Departments", "Hostels", "Clubs", "Interests"];

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOutCubic = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

const COLOR_CACHE = new Map<string, number[]>();
function parseColor(input: any): number[] {
  const key = String(input ?? "");
  const hit = COLOR_CACHE.get(key);
  if (hit) return hit;
  let out = [24, 24, 27, 1];
  const s = key.trim();
  const rgb = s.match(
    /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,\/]+([\d.]+\%?))?\s*\)/i
  );
  const hex = s.match(/#([0-9a-f]{3,8})\b/i);
  if (hex && (s.startsWith("#") || !rgb)) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4)
      h = h
        .split("")
        .map((c) => c + c)
        .join("");
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const a = h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    if ([r, g, b].every((v) => !isNaN(v))) out = [r, g, b, a];
  } else if (rgb) {
    let a = 1;
    if (rgb[4] != null)
      a = rgb[4].endsWith("%") ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
    out = [parseFloat(rgb[1]), parseFloat(rgb[2]), parseFloat(rgb[3]), a];
  }
  COLOR_CACHE.set(key, out);
  return out;
}

function mixColor(a: any, b: any, t: number) {
  const A = parseColor(a);
  const B = parseColor(b);
  const r = Math.round(lerp(A[0], B[0], t));
  const g = Math.round(lerp(A[1], B[1], t));
  const bl = Math.round(lerp(A[2], B[2], t));
  const al = Math.round(lerp(A[3], B[3], t) * 1000) / 1000;
  return `rgba(${r},${g},${bl},${al})`;
}

export interface BouncingDotTabsProps {
  labels?: string[];
  activeIndex?: number;
  onChange?: (index: number, label: string) => void;
  font?: React.CSSProperties;
  size?: number;
  arc?: number;
  speed?: number;
  background?: string;
  activeColor?: string;
  inactiveColor?: string;
  dotColor?: string;
  advanced?: Partial<typeof ADVANCED_DEFAULTS>;
  className?: string;
  style?: React.CSSProperties;
}

export default function BouncingDotTabs({
  labels = DEFAULT_LABELS,
  activeIndex = 0,
  onChange,
  font = {
    fontFamily: '"Inter", system-ui, -apple-system, sans-serif',
    fontWeight: 600,
    fontSize: 13.5,
    letterSpacing: "-0.01em",
    lineHeight: "1.2em",
  },
  size = 8,
  arc = 32,
  speed = 75,
  background = "transparent",
  activeColor = "#18181B",
  inactiveColor = "#71717A",
  dotColor = "#3F4E42",
  advanced,
  className = "",
  style,
}: BouncingDotTabsProps) {
  const adv = { ...ADVANCED_DEFAULTS, ...(advanced ?? {}) };
  const items: string[] = (
    Array.isArray(labels) && labels.length ? labels : DEFAULT_LABELS
  ).map((l: any) => String(l ?? ""));
  const n = items.length;

  const fs = font && (font as any).fontSize;
  const fontPx = typeof fs === "number" ? fs : parseFloat(String(fs)) || 13.5;
  const fontStyle: React.CSSProperties = {
    fontFamily: '"Inter", system-ui, -apple-system, sans-serif',
    fontWeight: 600,
    fontSize: 13.5,
    letterSpacing: "-0.01em",
    lineHeight: 1.2,
    ...(font || {}),
  };

  const rootRef = useRef<HTMLDivElement>(null);
  const dotRef = useRef<HTMLDivElement>(null);
  const spacerRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const labelRefs = useRef<(HTMLSpanElement | null)[]>([]);

  const propsRef = useRef<any>(null);
  propsRef.current = {
    n,
    size,
    arc,
    speed,
    activeColor,
    inactiveColor,
    fontPx,
    advanced,
    items,
    onChange,
  };

  const stRef = useRef<any>(null);
  if (!stRef.current) {
    stRef.current = {
      active: activeIndex,
      slots: [] as number[],
      slotFrom: [] as number[],
      lit: [] as number[],
      colors: [] as string[],
      flight: null as any,
      landT: -1e9,
      dotX: NaN,
      dotY: NaN,
      lean: 0,
      simT: 0,
      realOver: false,
      realHover: -1,
      downIdx: -1,
      reduced: false,
      select: null as any,
    };
  }

  useEffect(() => {
    const st = stRef.current;
    if (st && st.select && activeIndex !== st.active) {
      st.select(activeIndex, false);
    }
  }, [activeIndex]);

  useLayoutEffect(() => {
    const st = stRef.current;
    try {
      st.reduced =
        typeof window !== "undefined" &&
        !!window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
      st.reduced = false;
    }

    const geomOf = (i: number) => {
      const el = labelRefs.current[i];
      if (!el) return { l: 0, w: 0, mid: 0, h: 0 };
      return {
        l: el.offsetLeft,
        w: el.offsetWidth,
        mid: el.offsetTop + el.offsetHeight / 2,
        h: el.offsetHeight,
      };
    };

    const select = (i: number, emit = true) => {
      const P = propsRef.current;
      const a = { ...ADVANCED_DEFAULTS, ...(P.advanced ?? {}) };
      if (i < 0 || i >= P.n) return;
      if (st.reduced) {
        st.active = i;
        st.flight = null;
        if (emit) P.onChange?.(i, P.items[i]);
        return;
      }
      if (i === st.active) return;
      const slotW = Math.max(0, P.size + a.dotGap + a.dotLead);
      let before = 0;
      for (let j = 0; j <= i; j++) before += (st.slots[j] || 0) * slotW;
      const g = geomOf(i);
      const finalL = g.l - before + slotW;
      const tx = finalL - a.dotGap - P.size / 2;
      const x0 = isFinite(st.dotX) ? st.dotX : tx;
      const y0 = isFinite(st.dotY) ? st.dotY : g.mid + a.dotYOffset;
      const dist = Math.abs(tx - x0);
      let h = Math.max(a.minArc, (dist * clamp(P.arc, 0, 100)) / 100);
      const rootH = rootRef.current?.offsetHeight || 0;
      if (rootH > 0) {
        const rowTop = (rootH * a.rowY) / 100;
        const ty = g.mid + a.dotYOffset;
        const room = rowTop + (y0 + ty) / 2 - P.size * 1.2 - 2;
        h = Math.max(Math.min(a.minArc, room), Math.min(h, room));
      }
      st.slotFrom = st.slots.slice();
      st.flight = {
        t0: st.simT,
        x0,
        y0,
        h,
      };
      st.active = i;
      if (emit) P.onChange?.(i, P.items[i]);
    };
    st.select = select;

    const tick = (dtReal: number) => {
      const P = propsRef.current;
      const a = { ...ADVANCED_DEFAULTS, ...(P.advanced ?? {}) };
      const N = P.n;
      if (N <= 0) return;

      if (st.slots.length !== N) {
        if (st.active >= N) st.active = 0;
        st.slots = Array.from({ length: N }, (_, j) => (j === st.active ? 1 : 0));
        st.slotFrom = st.slots.slice();
        st.lit = Array.from({ length: N }, (_, j) => (j === st.active ? 1 : 0));
        st.colors = Array.from({ length: N }, () => "");
        st.flight = null;
      }

      const sf = Math.max(0, P.speed) / 50;
      const dtMs = dtReal * 1000;
      st.simT += dtMs * sf;
      const hoverF = clamp(a.hover, 0, 100) / 50;
      const slotW = Math.max(0, P.size + a.dotGap + a.dotLead);
      const flightDur = Math.max(60, a.flightMs);

      let p = 1;
      if (st.flight) p = clamp((st.simT - st.flight.t0) / flightDur, 0, 1);
      const eS = easeInOutCubic(p);
      for (let j = 0; j < N; j++) {
        const tgt = j === st.active ? 1 : 0;
        st.slots[j] = st.flight ? lerp(st.slotFrom[j] ?? 0, tgt, eS) : tgt;
        const sp = spacerRefs.current[j];
        if (sp) sp.style.width = `${(st.slots[j] * slotW).toFixed(2)}px`;
      }

      const geom: ReturnType<typeof geomOf>[] = [];
      for (let j = 0; j < N; j++) geom.push(geomOf(j));

      const hoverIdx = st.realOver ? st.realHover : -1;

      const ga = geom[Math.min(st.active, N - 1)];
      const tx = ga.l - a.dotGap - P.size / 2;
      const ty = ga.mid + a.dotYOffset;
      let x = tx;
      let y = ty;
      let sx = 1;
      let sy = 1;
      const fl = st.flight;
      if (fl && p < 1) {
        x = lerp(fl.x0, tx, p);
        y = lerp(fl.y0, ty, p) - 4 * fl.h * p * (1 - p);
        const hopK = clamp(fl.h / Math.max(1, P.size * 3), 0, 1);
        const k = clamp(Math.min(p, 1 - p) / 0.15, 0, 1) * hopK * (a.stretch / 100);
        sx = 1 - 0.7 * k;
        sy = 1 + k;
        if (p < 0.1) {
          const q = (a.takeoffSquash / 100) * (1 - p / 0.1);
          sx *= 1 + q;
          sy *= 1 - q;
        }
        st.lean = 0;
      } else {
        if (fl) {
          st.flight = null;
          st.landT = fl.t0 + flightDur;
        }
        let leanTarget = 0;
        if (hoverIdx >= 0 && hoverIdx !== st.active && hoverIdx < N) {
          leanTarget = Math.sign(geom[hoverIdx].l - ga.l) * a.lean * hoverF;
        }
        st.lean += (leanTarget - st.lean) * (1 - Math.exp(-dtReal / 0.12));
        x = tx + st.lean;
        const tl = st.simT - st.landT;
        const landMs = Math.max(1, a.landMs);
        if (tl >= 0 && tl < landMs) {
          const k = tl / landMs;
          const L =
            (a.landSquash / 100) * (1 - k) * (1 - k) * Math.cos(k * Math.PI * 1.5);
          sx = 1 + L;
          sy = 1 - L;
        }
      }
      st.dotX = x;
      st.dotY = y;
      const dot = dotRef.current;
      if (dot) {
        const r = P.size / 2;
        dot.style.transform = `translate(${(x - r).toFixed(2)}px, ${(y - r).toFixed(
          2
        )}px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
      }

      const tau = Math.max(1, a.fadeMs) / 1000;
      const kf = dtReal > 0 ? 1 - Math.exp((-dtReal * 3) / tau) : 1;
      for (let j = 0; j < N; j++) {
        const tgt = j === st.active ? 1 : j === hoverIdx ? Math.min(1, hoverF) : 0;
        st.lit[j] = st.reduced ? tgt : lerp(st.lit[j] ?? tgt, tgt, kf);
        const c = mixColor(P.inactiveColor, P.activeColor, clamp(st.lit[j], 0, 1));
        const el = labelRefs.current[j];
        if (el && st.colors[j] !== c) {
          el.style.color = c;
          st.colors[j] = c;
        }
      }
    };

    tick(0);

    let raf = 0;
    let last = -1;
    let visible = true;
    const loop = (now: number) => {
      if (!visible) {
        raf = 0;
        return;
      }
      const dt = last < 0 ? 0 : Math.min(1 / 20, (now - last) / 1000);
      last = now;
      tick(dt);
      raf = requestAnimationFrame(loop);
    };
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible && !raf) {
        last = -1;
        raf = requestAnimationFrame(loop);
      }
    });
    if (rootRef.current) io.observe(rootRef.current);
    raf = requestAnimationFrame(loop);

    const onUp = () => {
      if (st.downIdx >= 0) {
        select(st.downIdx, true);
        st.downIdx = -1;
      }
    };
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);

    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      st.select = null;
    };
  }, []);

  const slotW = Math.max(0, size + adv.dotGap + adv.dotLead);
  const st = stRef.current;

  return (
    <div
      ref={rootRef}
      className={className}
      onPointerEnter={() => {
        st.realOver = true;
      }}
      onPointerLeave={() => {
        st.realOver = false;
        st.realHover = -1;
      }}
      style={{
        position: "relative",
        width: "100%",
        height: 44,
        background,
        overflow: "visible",
        isolation: "isolate",
        ...style,
      }}
    >
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: `${adv.rowY}%`,
          height: 0,
          display: "flex",
          justifyContent: "flex-start",
          alignItems: "center",
          whiteSpace: "nowrap",
          userSelect: "none",
          WebkitUserSelect: "none",
          ...fontStyle,
        }}
      >
        {items.map((label, i) => (
          <React.Fragment key={i}>
            <span
              ref={(el) => {
                spacerRefs.current[i] = el;
              }}
              style={{
                display: "inline-block",
                flex: "none",
                height: 1,
                marginLeft: i > 0 ? adv.wordGap : 0,
                width: i === activeIndex ? slotW : 0,
              }}
            />
            <span
              ref={(el) => {
                labelRefs.current[i] = el;
              }}
              onPointerEnter={() => {
                st.realHover = i;
              }}
              onPointerLeave={() => {
                if (st.realHover === i) st.realHover = -1;
              }}
              onPointerDown={() => {
                st.downIdx = i;
              }}
              style={{
                display: "inline-block",
                flex: "none",
                cursor: "pointer",
                padding: "6px 0",
                color: i === activeIndex ? activeColor : inactiveColor,
              }}
            >
              {label}
            </span>
          </React.Fragment>
        ))}
        <div
          ref={dotRef}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: size,
            height: size,
            borderRadius: "50%",
            background: dotColor,
            pointerEvents: "none",
            willChange: "transform",
            transformOrigin: "50% 50%",
          }}
        />
      </div>
    </div>
  );
}
