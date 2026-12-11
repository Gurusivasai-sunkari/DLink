/* eslint-disable */
// Gooey Search — Originkit (Adapted for DLink Header)

"use client";

import * as React from "react";
import { useEffect, useRef, useState } from "react";

interface Placement {
  x: number;
  y: number;
  angle: number;
  tilt: number;
}

interface FontValue {
  fontFamily?: string;
  fontWeight?: number | string;
  fontStyle?: string;
  fontSize?: number | string;
  letterSpacing?: number | string;
}

export interface GooeySearchProps {
  placeholder?: string;
  background?: string;
  fill?: string;
  borderColor?: string;
  iconColor?: string;
  font?: FontValue;
  textColor?: string;
  placeholderColor?: string;
  width?: number;
  gap?: number;
  scale?: number;
  barHeight?: number;
  corner?: number;
  placement?: Partial<Placement>;
  give?: number;
  stretch?: number;
  spring?: number;
  value?: string;
  onValueChange?: (value: string) => void;
  onSubmit?: (value: string) => void;
  onOpenChange?: (open: boolean) => void;
  style?: React.CSSProperties;
}

const SHUT = 36;
const LENS = 20 / SHUT;
const TEXT_INSET = 14 / SHUT;
const WIDE = 210;
const MAX_OPEN = 360;
const FRAME_X = 0;
const FRAME_Y = 0;
const SANS = '"Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
const DEFAULT_FONT: FontValue = { fontFamily: "Inter", fontWeight: 400, fontSize: 14 };
const DEFAULT_TEXT = "#18181B";
const DEFAULT_SOFT = "rgba(24,24,27,0.45)";
const DEFAULT_SKIN = "#FFFFFF";
const DEFAULT_BORDER = "rgba(24,24,27,0.12)";
const DEFAULT_ICON = "#27272A";
const RING_OPACITY = 0.18;
const DEFAULT_PLACEMENT: Placement = { x: 0, y: 0, angle: 0, tilt: 0 };
const PERSPECTIVE = 800;

const THREAD = 1.1;
const NECK_ANGLE = 0.85;
const NECK_THIN = 1;
const FILLET = 0.5;
const WAIST_FROM = 0.15;

const TIP_W = 34;
const TIP_Z = 0.42;
const KNIT_W = 24;
const AIM_OPEN = 11;
const AIM_CLOSE = 6.5;
const STEP = 1 / 240;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const n = (v: number) => v.toFixed(2);

const SHADOW = "none";

interface Goo {
  aim: number;
  p: number;
  v: number;
  joined: boolean;
  tip: number;
  tipV: number;
  knit: number;
  knitV: number;
}

interface Shape {
  shut: number;
  body: number;
  r: number;
  left: number;
  right: number;
  gap: number;
  pitch: number;
  snap: number;
  meet: number;
}

const pitchAt = (p: number, g: Shape) => {
  const q = Math.max(0, (p - WAIST_FROM) / (1 - WAIST_FROM));
  return g.pitch * q * q;
};
const gapAt = (p: number, g: Shape) => pitchAt(p, g) - g.shut;

function outline(s: Goo, g: Shape) {
  const { r, body } = g;
  const flat = body - r;
  const a = g.left * s.p;
  const b = a + pitchAt(s.p, g);
  const c = Math.max(b, g.right * s.p);
  const A = a + flat;
  const B = b - flat;
  const mid = (A + B) / 2;

  let phi: number;
  let waist = 0;
  let shrink = 1;
  if (s.joined) {
    const t = clamp((B - A) / (2 * r + 1 + g.snap), 0, 1);
    const e = 1 - (1 - t) * s.knit;
    const half = Math.max(0, B - A) / 2;
    phi = Math.max(
      lerp(Math.PI / 2, NECK_ANGLE, e),
      r > 0 ? Math.acos(Math.min(1, (half * 0.62) / r)) : 0
    );
    const cross = half < r ? Math.sqrt(r * r - half * half) : 0;
    const seam = cross * (1 + flat / Math.max(r, 1));
    const fill = FILLET * Math.sqrt(cross / Math.max(r, 1));
    waist = Math.max(
      seam + (flat + r * Math.sin(phi) - seam) * fill,
      THREAD + (body - THREAD) * Math.pow(1 - e * e, NECK_THIN)
    );
  } else {
    shrink = Math.min(1, Math.abs(s.tip) / (g.snap / 2));
    phi = NECK_ANGLE * Math.sqrt(shrink);
  }

  const sin = Math.sin(phi);
  const cos = Math.cos(phi);
  const px = r * cos;
  const py = flat + r * sin;
  const reach = s.joined ? mid : a + body + s.tip;
  const run = Math.max(0, reach - A - px);
  const end = s.joined ? waist : THREAD;
  let pull = Math.max(
    0,
    Math.min((run * 0.6) / Math.max(sin, 0.05), (py - end) / Math.max(cos, 0.001))
  );
  const arc = (4 / 3) * Math.tan(phi / 2) * r;
  if (!s.joined) pull = lerp(arc, pull, shrink);
  const x1 = A + px + pull * sin;
  const y1 = py - pull * cos;

  const arcTo = `A${n(r)} ${n(r)} 0 0 1 `;
  const head = `M${n(a - body)} ${n(flat)}V${n(-flat)}${arcTo}${n(a - flat)} ${n(-body)}H${n(A)}${arcTo}${n(A + px)} ${n(-py)}`;
  const foot = `${arcTo}${n(A)} ${n(body)}H${n(a - flat)}${arcTo}${n(a - body)} ${n(flat)}Z`;
  const bar = `${arcTo}${n(B)} ${n(-body)}H${n(c + flat)}${arcTo}${n(c + body)} ${n(-flat)}V${n(flat)}${arcTo}${n(c + flat)} ${n(body)}H${n(B)}${arcTo}${n(B - px)} ${n(py)}`;
  const mx = (x: number) => n(A + B - x);

  if (s.joined) {
    const x2 = mid - run * 0.5;
    const top = `C${n(x1)} ${n(-y1)} ${n(x2)} ${n(-waist)} ${n(mid)} ${n(-waist)}C${mx(x2)} ${n(-waist)} ${mx(x1)} ${n(-y1)} ${n(B - px)} ${n(-py)}`;
    const under = `C${mx(x1)} ${n(y1)} ${mx(x2)} ${n(waist)} ${n(mid)} ${n(waist)}C${n(x2)} ${n(waist)} ${n(x1)} ${n(y1)} ${n(A + px)} ${n(py)}`;
    return head + top + bar + under + foot;
  }

  const round = lerp(arc, THREAD, shrink);
  const tipA = a + body + s.tip;
  const tipB = b - body - s.tip;
  const x2 = tipA - run * 0.5 * shrink;
  return (
    `${head}C${n(x1)} ${n(-y1)} ${n(x2)} ${n(-round)} ${n(tipA)} 0C${n(x2)} ${n(round)} ${n(x1)} ${n(y1)} ${n(A + px)} ${n(py)}${foot}` +
    `M${n(tipB)} 0C${mx(x2)} ${n(-round)} ${mx(x1)} ${n(-y1)} ${n(B - px)} ${n(-py)}${bar}C${mx(x1)} ${n(y1)} ${mx(x2)} ${n(round)} ${n(tipB)} 0Z`
  );
}

function advance(s: Goo, g: Shape, open: boolean, stiff: number, drag: number, h: number) {
  s.aim += ((open ? 1 : 0) - s.aim) * Math.min(1, (open ? AIM_OPEN : AIM_CLOSE) * h);
  s.v += (s.aim - s.p) * stiff * h - s.v * drag * h;
  s.p += s.v * h;
  const gap = gapAt(s.p, g);
  if (s.joined) {
    s.knitV += (1 - s.knit) * KNIT_W * KNIT_W * h - s.knitV * 2 * KNIT_W * h;
    s.knit += s.knitV * h;
    if (open && gap >= g.snap) {
      s.joined = false;
      s.tip = g.snap / 2;
      s.tipV = 0;
    }
    return;
  }
  const want = open ? 0 : (clamp((g.gap - gap) / (g.gap - g.meet), 0, 1) * g.meet) / 2;
  s.tipV += (want - s.tip) * TIP_W * TIP_W * h - s.tipV * 2 * TIP_Z * TIP_W * h;
  s.tip += s.tipV * h;
  if (!open && gap <= 2 * Math.max(s.tip, 0) + 0.25) {
    s.joined = true;
    s.knit = 0;
    s.knitV = 0;
  }
}

const settled = (s: Goo, open: boolean) =>
  Math.abs((open ? 1 : 0) - s.aim) < 0.0004 &&
  Math.abs(s.aim - s.p) < 0.0004 &&
  Math.abs(s.v) < 0.004 &&
  (s.joined ? s.knit > 0.999 : Math.abs(s.tip) < 0.02 && Math.abs(s.tipV) < 0.4);

const sayAt = (p: number) => clamp((p - 0.72) / 0.26, 0, 1);
const stillness = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export default function GooeySearch({
  placeholder = "Search DLink",
  background = "transparent",
  fill = DEFAULT_SKIN,
  borderColor = DEFAULT_BORDER,
  iconColor = DEFAULT_ICON,
  font,
  textColor = DEFAULT_TEXT,
  placeholderColor = DEFAULT_SOFT,
  width = WIDE,
  gap = 8,
  scale = 100,
  barHeight = SHUT,
  corner,
  placement,
  give = 45,
  stretch = 75,
  spring = 55,
  value: controlledValue,
  onValueChange,
  onSubmit,
  onOpenChange,
  style,
}: GooeySearchProps) {
  const place = { ...DEFAULT_PLACEMENT, ...placement };
  const f = { ...DEFAULT_FONT, ...font };
  const type: React.CSSProperties = {
    fontFamily:
      f.fontFamily && !/^(sans-serif|system-ui)$/i.test(f.fontFamily.trim())
        ? f.fontFamily
        : SANS,
    fontWeight: f.fontWeight,
    fontStyle: f.fontStyle,
    fontSize: f.fontSize,
    letterSpacing: f.letterSpacing,
  };

  const frame = useRef<HTMLDivElement | null>(null);
  const field = useRef<HTMLInputElement | null>(null);
  const ruler = useRef<HTMLSpanElement | null>(null);
  const skins = useRef<SVGGElement | null>(null);
  const lensAt = useRef<SVGGElement | null>(null);
  const beat = useRef(0);
  const rest = useRef(0);

  const [open, setOpen] = useState(false);
  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);
  const [press, setPress] = useState(false);
  const [internalValue, setInternalValue] = useState("");
  const value = controlledValue !== undefined ? controlledValue : internalValue;
  const setValue = (next: string) => {
    setInternalValue(next);
    onValueChange?.(next);
  };

  const [busy, setBusy] = useState(false);
  const [lean, setLean] = useState({ x: 0, y: 0 });
  const [still, setStill] = useState(false);
  const [wordW, setWordW] = useState(0);

  useEffect(() => setStill(stillness()), []);
  useEffect(
    () => () => {
      window.clearTimeout(beat.current);
      window.clearTimeout(rest.current);
    },
    []
  );

  const zoom = clamp(scale, 50, 200) / 100;
  const shut = clamp(barHeight, 32, 120);
  const resolvedCorner = corner ?? shut / 2;
  const air = Math.max(gap, 2);
  const lens = shut * LENS;
  const inset = shut * TEXT_INSET;
  const tail = inset * 0.7;
  const fits = shut + air + Math.max(shut, wordW + inset + tail);
  const asked = width > 0 ? width : WIDE;
  const openW = Math.max(Math.min(Math.max(asked, fits), MAX_OPEN), shut * 2 + air);
  const frameW = openW + FRAME_X * 2;
  const frameH = shut + FRAME_Y * 2;
  const r = Math.max(
    0,
    (clamp(resolvedCorner, 0, shut / 2) / (shut / 2)) * (shut / 2) - 0.5
  );
  const snap = air * (0.35 + (clamp(stretch, 0, 100) / 100) * 0.6);
  const left = shut / 2 - openW / 2;
  const right = openW / 2 - shut / 2;
  const shape: Shape = {
    shut,
    body: shut / 2 - 0.5,
    r,
    left,
    right,
    gap: air,
    pitch: shut + air,
    snap,
    meet: snap * 0.6,
  };
  const barLeft = shut + air;
  const shown = zoom;

  const goo = useRef<Goo>({
    aim: 0,
    p: 0,
    v: 0,
    joined: true,
    tip: 0,
    tipV: 0,
    knit: 1,
    knitV: 0,
  });
  const drawn = useRef(shape);
  drawn.current = shape;
  const tune = clamp(spring, 0, 100) / 100;
  const omega = 9 + tune * 8;
  const zeta = 1 - tune * 0.42;
  const tuning = useRef({ stiff: 0, drag: 0 });
  tuning.current = { stiff: omega * omega, drag: 2 * zeta * omega };

  useEffect(() => {
    const s = goo.current;
    const paint = () => {
      const d = outline(s, drawn.current);
      const skinAlpha = clamp(s.p / 0.3, 0, 1);
      const paths = skins.current?.children;
      if (paths) {
        for (let i = 0; i < paths.length; i++) {
          const el = paths[i] as SVGPathElement;
          el.setAttribute("d", d);
          if (i > 0) {
            el.style.opacity = skinAlpha.toFixed(3);
          }
        }
      }
      lensAt.current?.setAttribute("transform", `translate(${n(drawn.current.left * s.p)} 0)`);
      const say = sayAt(s.p);
      field.current?.style.setProperty("--say", say.toFixed(3));
      if (field.current) field.current.style.caretColor = say > 0.5 ? "" : "transparent";
    };
    if (still) {
      s.p = s.aim = open ? 1 : 0;
      s.v = 0;
      s.joined = !open;
      s.tip = 0;
      s.tipV = 0;
      s.knit = 1;
      s.knitV = 0;
      paint();
      return;
    }
    let raf = 0;
    let prev = 0;
    let bank = 0;
    const tick = (t: number) => {
      bank += prev ? Math.min((t - prev) / 1000, 1 / 20) : 1 / 60;
      prev = t;
      const { stiff, drag } = tuning.current;
      while (bank >= STEP) {
        advance(s, drawn.current, open, stiff, drag, STEP);
        bank -= STEP;
      }
      const done = settled(s, open);
      if (done) {
        s.p = s.aim = open ? 1 : 0;
        s.v = 0;
        s.tip = 0;
        s.tipV = 0;
        s.knit = 1;
      }
      paint();
      raf = done ? 0 : requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [open, still]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (
        frame.current &&
        !frame.current.contains(e.target as Node) &&
        !value.trim()
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open, value]);

  useEffect(() => {
    const el = ruler.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWordW(Math.ceil(el.offsetWidth) + 2));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = frame.current;
    if (!el || open || still) return;
    let raf = 0;
    let x = 0;
    let y = 0;
    let at = { x: 0, y: 0 };
    const turn = (-place.angle * Math.PI) / 180;
    const publish = () => {
      raf = 0;
      const b = el.getBoundingClientRect();
      const k = b.width / (el.offsetWidth || b.width) || 1;
      const ox = (x - (b.left + b.width * (0.5 + place.x / 100))) / (k * shown);
      const oy = (y - (b.top + b.height * (0.5 + place.y / 100))) / (k * shown);
      const dx = ox * Math.cos(turn) - oy * Math.sin(turn);
      const dy = ox * Math.sin(turn) + oy * Math.cos(turn);
      const d = Math.hypot(dx, dy);
      const R = 90;
      if (d > R) {
        if (at.x || at.y) setLean((at = { x: 0, y: 0 }));
        return;
      }
      const pull = Math.pow(1 - d / R, 1.4) * (1.5 + (give / 100) * 4);
      setLean((at = { x: (dx / (d || 1)) * pull, y: 0 }));
    };
    const read = (e: PointerEvent) => {
      x = e.clientX;
      y = e.clientY;
      if (!raf) raf = requestAnimationFrame(publish);
    };
    const gone = () => {
      x = y = -1e6;
      if (!raf) raf = requestAnimationFrame(publish);
    };
    document.addEventListener("pointermove", read, { passive: true });
    document.addEventListener("pointerleave", gone);
    return () => {
      document.removeEventListener("pointermove", read);
      document.removeEventListener("pointerleave", gone);
      cancelAnimationFrame(raf);
      setLean({ x: 0, y: 0 });
    };
  }, [open, give, still, place.x, place.y, place.angle, shown]);

  const start = () => {
    if (open) return;
    setPress(true);
    window.clearTimeout(beat.current);
    beat.current = window.setTimeout(() => {
      setPress(false);
      setOpen(true);
      field.current?.focus();
    }, still ? 0 : 80);
  };

  const close = () => setOpen(false);
  const away = () => {
    if (!value.trim()) close();
  };
  const send = () => {
    const q = value.trim();
    if (!q) return;
    onSubmit?.(q);
    field.current?.blur();
  };
  const tap = () => {
    if (!open) return start();
    if (value.trim()) return send();
    close();
    field.current?.blur();
  };
  const tapped = () => {
    setBusy(true);
    window.clearTimeout(rest.current);
    rest.current = window.setTimeout(() => setBusy(false), 320);
  };

  const skinT = `${
    !open ? `translate(${(lean.x * 0.35).toFixed(2)}px,0px)` : ""
  } scale(${press ? 0.92 : 1})`;
  const lensT = `translate(${(open ? 0 : lean.x).toFixed(2)}px, 0px)`;
  const d = outline(goo.current, shape);
  const say = sayAt(goo.current.p);

  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "flex-start",
        height: Math.ceil(frameH * zoom),
        lineHeight: 1,
        background,
        maxWidth: "100%",
        ...style,
      }}
    >
      <div
        ref={frame}
        style={{
          position: "relative",
          width: open ? Math.ceil(frameW * zoom) : Math.ceil((shut + FRAME_X * 2) * zoom),
          height: Math.ceil(frameH * zoom),
          maxWidth: "100%",
          flexShrink: 0,
          fontFamily: SANS,
          transition: "width 0.25s ease",
        }}
      >
        <style>{`
.sek-field { --say: 0; }
.sek-field::placeholder { color: var(--soft); opacity: var(--say); }
.sek-ring { opacity: 0; transition: opacity .15s ease; }
.sek-skin:focus-within .sek-ring { opacity: ${RING_OPACITY}; }
.sek-hit:focus-visible { outline: none; }
`}</style>
        <span
          ref={ruler}
          aria-hidden="true"
          style={{
            ...type,
            position: "absolute",
            left: 0,
            top: 0,
            visibility: "hidden",
            whiteSpace: "pre",
            pointerEvents: "none",
          }}
        >
          {placeholder}
        </span>
        <div
          style={{
            position: "absolute",
            inset: 0,
            transform: place.tilt
              ? `translate(${place.x}%, ${place.y}%) perspective(${PERSPECTIVE}px) rotate(${place.angle}deg) rotateX(${place.tilt}deg) scale(${shown})`
              : `translate(${place.x}%, ${place.y}%) rotate(${place.angle}deg) scale(${shown})`,
          }}
        >
          <div
            className="sek-skin"
            style={{
              position: "absolute",
              inset: 0,
              transform: skinT,
              transition: still ? "none" : "transform .16s cubic-bezier(.3,.7,.4,1)",
            }}
          >
            <svg
              viewBox={`${-frameW / 2} ${-frameH / 2} ${frameW} ${frameH}`}
              aria-hidden="true"
              style={{
                position: "absolute",
                left: "50%",
                top: "50%",
                width: frameW,
                height: frameH,
                marginLeft: -frameW / 2,
                marginTop: -frameH / 2,
                overflow: "visible",
                filter: SHADOW,
                pointerEvents: "none",
              }}
            >
              <g ref={skins} strokeLinejoin="round">
                <path className="sek-ring" d={d} fill="none" stroke={iconColor} strokeWidth={4} />
                <path d={d} fill={fill} stroke={fill} strokeWidth={1} style={{ opacity: open ? 1 : 0 }} />
                <path d={d} fill="none" stroke={borderColor} strokeWidth={1} style={{ opacity: open ? 1 : 0 }} />
              </g>
              <g ref={lensAt} transform={`translate(${n(shape.left * goo.current.p)} 0)`}>
                <g
                  style={{
                    transform: lensT,
                    transition: still ? "none" : "transform .18s ease-out",
                  }}
                >
                  <g
                    transform={`translate(${-lens / 2} ${-lens / 2}) scale(${lens / 18})`}
                    style={{
                      fill: "none",
                      stroke: iconColor,
                      strokeWidth: busy ? 2.2 : 1.8,
                      strokeLinecap: "round",
                      transition: still ? "none" : "stroke-width .12s ease",
                    }}
                  >
                    <circle cx="7.6" cy="7.6" r="5.4" />
                    <path d="M11.6 11.6 L15.4 15.4" />
                  </g>
                </g>
              </g>
            </svg>

            <input
              ref={field}
              className="sek-field"
              type="text"
              value={value}
              placeholder={placeholder}
              aria-label={placeholder || "Search DLink"}
              tabIndex={open ? 0 : -1}
              onChange={(e) => {
                setValue(e.target.value);
                tapped();
              }}
              onBlur={away}
              onKeyDown={(e) => {
                if (e.key === "Enter" && value.trim()) {
                  send();
                  return;
                }
                if (e.key !== "Escape") return;
                e.preventDefault();
                setValue("");
                close();
                field.current?.blur();
              }}
              style={
                {
                  "--say": say.toFixed(3),
                  "--soft": placeholderColor,
                  position: "absolute",
                  left: `calc(50% - ${openW / 2}px + ${barLeft}px)`,
                  top: "50%",
                  width: openW - barLeft,
                  height: shut,
                  lineHeight: `${shut}px`,
                  marginTop: -shut / 2,
                  boxSizing: "border-box",
                  padding: `0 ${tail}px 0 ${inset}px`,
                  border: 0,
                  outline: "none",
                  background: "transparent",
                  ...type,
                  color: textColor,
                  caretColor: say > 0.5 ? undefined : "transparent",
                  opacity: open ? 1 : 0,
                  transition: "opacity .15s",
                  pointerEvents: open ? "auto" : "none",
                } as React.CSSProperties
              }
            />

            <button
              type="button"
              className="sek-hit"
              aria-label={open ? "Submit search" : "Open search"}
              onMouseDown={(e) => {
                if (open) e.preventDefault();
              }}
              onClick={tap}
              style={{
                position: "absolute",
                left: `calc(50% - ${shut / 2}px + ${open ? left : 0}px)`,
                top: "50%",
                width: shut,
                height: shut,
                marginTop: -shut / 2,
                padding: 0,
                border: 0,
                background: "transparent",
                cursor: "pointer",
                borderRadius: r + 0.5,
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
