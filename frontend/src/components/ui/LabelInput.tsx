/* eslint-disable */
"use client";

import * as React from "react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

type Kind = "email" | "password" | "text";

export interface LabelInputProps {
  label: string;
  kind?: Kind;
  value: string;
  corner?: number;
  colors?: Partial<typeof DEFAULT_COLORS>;
  onChange: (value: string) => void;
  required?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
  enterKeyHint?: "next" | "done";
  onEnterPress?: () => void;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const H = 50;
const S = 0.78;
const IN = 0.75;
const STROKE = 1.4;
const MAIL = 15;
const MAIL_GAP = 8;
const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[^\s@.]{2,}$/;

const DEFAULT_COLORS = {
  text: "#18181B",
  label: "#71717A",
  line: "rgba(24,24,27,0.16)",
  focus: "#3F4E42",
  error: "#DC2626",
};

function isValidCollegeEmail(val: string): boolean {
  const trimmed = val.trim().toLowerCase();
  return EMAIL.test(trimmed) && trimmed.endsWith("@srmap.edu.in");
}

export default function LabelInput({
  label,
  kind = "text",
  value,
  corner = 14,
  colors,
  onChange,
  inputRef,
  enterKeyHint,
  onEnterPress,
}: LabelInputProps) {
  const c = { ...DEFAULT_COLORS, ...colors };
  const id = `lbi-${useId().replace(/:/g, "")}`;
  const errId = `${id}-err`;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const labRef = useRef<HTMLLabelElement | null>(null);

  const [W, setW] = useState(340);
  const [lw, setLw] = useState(80);
  const [focus, setFocus] = useState(false);
  const [checked, setChecked] = useState(false);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (el.offsetWidth > 0) setW(el.offsetWidth);
    });
    ro.observe(el);
    if (el.offsetWidth > 0) setW(el.offsetWidth);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    const el = labRef.current;
    if (!el) return;
    setLw(el.offsetWidth);
  }, [label, W]);

  useEffect(() => {
    if (!value) setChecked(false);
  }, [value]);

  const email = kind === "email";
  const up = focus || value.length > 0;
  const bad = email && checked && value.length > 0 && !isValidCollegeEmail(value);
  const ix = email ? MAIL + MAIL_GAP : 0;
  const r = clamp(corner, 0, H / 2);
  const lx = Math.max(14, r + 2);
  const x0 = Math.max(r * 0.6, lx - 5);
  const x1 = Math.min(W - r, lx + lw * S + 6);
  const a = r - IN;
  const R = W - IN;
  const B = H - IN;
  const nm = (x0 + x1) / 2;

  const ring = `M${nm},${IN} L${W - r},${IN} A${a},${a} 0 0 1 ${R},${r} L${R},${H - r} A${a},${a} 0 0 1 ${W - r},${B} L${r},${B} A${a},${a} 0 0 1 ${IN},${H - r} L${IN},${r} A${a},${a} 0 0 1 ${r},${IN} Z`;
  const maskId = `${id}-notch`;
  const ink = bad ? c.error : focus ? c.focus : c.line;

  return (
    <div ref={wrapRef} className="w-full pt-2.5 pb-0.5">
      <style>{`
        .lbi-ring path { fill: none; stroke-width: ${STROKE}; stroke-linecap: round; transition: stroke .2s ease; }
        .lbi-gap { transform-box: view-box; transform: scaleX(0); transition: transform .26s cubic-bezier(.3,.7,.3,1) .04s; }
        .lbi[data-up="true"] .lbi-gap { transform: scaleX(1); transition-delay: 0s; }
        .lbi-label { transition: transform .26s cubic-bezier(.3,.7,.3,1), color .2s ease; }
        .lbi-label span { display: inline-block; white-space: pre; }
        .lbi[data-focus="true"] .lbi-label span { animation: lbi-hop .34s cubic-bezier(.3,.7,.4,1) both; animation-delay: calc(var(--i) * 18ms); }
        @keyframes lbi-hop { 0%, 100% { transform: translateY(0); } 40% { transform: translateY(-3px); } }
      `}</style>
      <div className="lbi relative w-full" data-up={up} data-focus={focus} style={{ height: H }}>
        <svg
          className="lbi-ring pointer-events-none absolute inset-0 block overflow-visible"
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          aria-hidden="true"
        >
          <mask id={maskId} maskUnits="userSpaceOnUse" x={-4} y={-4} width={W + 8} height={H + 8}>
            <rect x={-4} y={-4} width={W + 8} height={H + 8} fill="white" />
            <rect
              className="lbi-gap"
              x={x0}
              y={-2}
              width={Math.max(0, x1 - x0)}
              height={IN + STROKE + 2}
              fill="black"
              style={{ transformOrigin: `${nm}px 0` }}
            />
          </mask>
          <path d={ring} stroke={ink} mask={`url(#${maskId})`} />
        </svg>

        {email && (
          <svg
            width={MAIL}
            height={MAIL}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            style={{
              position: "absolute",
              left: lx,
              top: (H - MAIL) / 2,
              color: focus ? c.focus : c.label,
              pointerEvents: "none",
            }}
          >
            <rect width="20" height="16" x="2" y="4" rx="2" />
            <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
          </svg>
        )}

        <label
          ref={labRef}
          htmlFor={id}
          className="lbi-label pointer-events-none absolute top-0 flex items-center whitespace-nowrap text-[13px]"
          style={{
            left: lx,
            height: H,
            color: bad ? c.error : up ? c.focus : c.label,
            fontWeight: up ? 600 : 400,
            transformOrigin: "0 50%",
            transform: up
              ? `translateY(${-H / 2}px) scale(${S})`
              : ix
                ? `translateX(${ix}px)`
                : "none",
          }}
        >
          {[...label].map((ch, i) => (
            <span key={i} style={{ "--i": i } as React.CSSProperties}>
              {ch}
            </span>
          ))}
        </label>

        <input
          ref={inputRef}
          id={id}
          type={email ? "email" : "text"}
          enterKeyHint={enterKeyHint}
          value={value}
          aria-invalid={bad || undefined}
          aria-describedby={bad ? errId : undefined}
          onKeyDown={(e) => {
            if (e.key === "Enter" && onEnterPress) {
              e.preventDefault();
              onEnterPress();
            }
          }}
          onChange={(e) => {
            const v = e.target.value;
            if (checked && (!v || isValidCollegeEmail(v))) setChecked(false);
            onChange(v);
          }}
          onFocus={() => setFocus(true)}
          onBlur={() => {
            setFocus(false);
            if (email && value) setChecked(true);
          }}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            paddingLeft: lx + ix,
            paddingRight: lx,
            background: "transparent",
            border: 0,
            outline: "none",
            fontSize: "14px",
            color: c.text,
          }}
        />
      </div>
      {bad && (
        <p id={errId} className="mt-1 pl-3.5 text-[11.5px] font-medium text-red-600">
          Enter a valid @srmap.edu.in email address
        </p>
      )}
    </div>
  );
}
