"use client";

import * as React from "react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

type Kind = "email" | "password" | "text";

export interface LabelInputProps {
  label: string;
  kind?: Kind;
  value: string;
  onChange: (value: string) => void;
  corner?: number;
  background?: string;
  colors?: Partial<typeof DEFAULT_COLORS>;
  required?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  name?: string;
  autoComplete?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  enterKeyHint?: "next" | "done" | "search" | "send" | "go";
  onEnterPress?: () => void;
  requireCollegeDomain?: boolean;
  size?: "sm" | "md";
  className?: string;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const S = 0.78;
const MAIL = 15;
const MAIL_GAP = 8;
const EYE = 30;
const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[^\s@.]{2,}$/;

const DEFAULT_COLORS = {
  text: "#18181B",
  label: "#71717A",
  line: "rgba(24,24,27,0.16)",
  focus: "#3F4E42",
  error: "#DC2626",
};

function isValidEmail(val: string, requireCollegeDomain: boolean): boolean {
  const trimmed = val.trim().toLowerCase();
  if (!EMAIL_RE.test(trimmed)) return false;
  if (!requireCollegeDomain) return true;
  const parts = trimmed.split("@");
  return parts.length === 2 && parts[1] === "srmap.edu.in";
}

export default function LabelInput({
  label,
  kind = "text",
  value,
  onChange,
  corner = 14,
  background = "#FFFFFF",
  colors,
  required,
  disabled = false,
  autoFocus = false,
  name,
  autoComplete,
  inputRef,
  enterKeyHint,
  onEnterPress,
  requireCollegeDomain = false,
  size = "md",
  className = "",
}: LabelInputProps) {
  const c = { ...DEFAULT_COLORS, ...colors };
  const id = `lbi-${useId().replace(/:/g, "")}`;
  const errId = `${id}-err`;
  const labRef = useRef<HTMLLabelElement | null>(null);

  const [lw, setLw] = useState(64);
  const [focus, setFocus] = useState(false);
  const [show, setShow] = useState(false);
  const [flip, setFlip] = useState(0);
  const [checked, setChecked] = useState(false);

  // Single-measure width when label string changes (zero ResizeObserver overhead)
  useLayoutEffect(() => {
    const el = labRef.current;
    if (el) setLw(el.offsetWidth);
  }, [label]);

  useEffect(() => {
    if (!value) setChecked(false);
  }, [value]);

  const H = size === "sm" ? 42 : 48;
  const fs = size === "sm" ? 13 : 14;
  const email = kind === "email";
  const secret = kind === "password";
  const up = focus || value.length > 0;
  const bad = email && checked && value.length > 0 && !isValidEmail(value, requireCollegeDomain);
  const ix = email ? MAIL + MAIL_GAP : 0;
  const r = clamp(corner, 0, H / 2);
  const lx = Math.max(14, r + 1);
  const eyeRight = Math.max(8, lx - (EYE - 16) / 2);

  const ink = bad ? c.error : focus ? c.focus : c.line;
  const inkHot = bad ? c.error : "rgba(24,24,27,0.34)";

  const reveal = () => {
    setShow((s) => !s);
    setFlip((f) => f + 1);
  };

  return (
    <div className={`w-full pt-2 pb-0.5 ${className}`}>
      <div
        className="lbi relative w-full"
        data-up={up}
        data-focus={focus}
        data-bad={bad}
        style={
          {
            height: H,
            "--lbi-bg": background,
            "--lbi-ink": ink,
            "--lbi-ink-hot": inkHot,
          } as React.CSSProperties
        }
      >
        <div
          className="lbi-ring"
          aria-hidden="true"
          style={{ borderRadius: r }}
        />
        <div
          className="lbi-gap"
          aria-hidden="true"
          style={{
            left: Math.max(r * 0.6, lx - 5),
            width: Math.max(12, lw * S + 10),
          }}
        />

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
              color: c.label,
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
          className="lbi-label"
          style={{
            position: "absolute",
            left: lx,
            top: 0,
            height: H,
            display: "flex",
            alignItems: "center",
            fontSize: fs,
            fontWeight: 500,
            lineHeight: 1,
            color: bad ? c.error : focus ? c.focus : up ? c.text : c.label,
            transformOrigin: "0 50%",
            transform: up
              ? `translateY(${-H / 2}px) scale(${S})`
              : ix
                ? `translateX(${ix}px)`
                : "none",
            pointerEvents: "none",
            whiteSpace: "nowrap",
            zIndex: 2,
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
          name={name ?? (email ? "email" : undefined)}
          className="lbi-field"
          data-flip={flip === 0 ? undefined : flip % 2}
          type={email ? "email" : secret && !show ? "password" : "text"}
          autoCorrect="off"
          autoCapitalize="off"
          autoComplete={autoComplete ?? (email ? "email" : secret ? "current-password" : "off")}
          spellCheck={false}
          value={value}
          required={required}
          disabled={disabled}
          autoFocus={autoFocus}
          enterKeyHint={enterKeyHint}
          inputMode={email ? "email" : undefined}
          aria-invalid={bad || undefined}
          aria-describedby={bad ? errId : undefined}
          onChange={(e) => {
            const v = e.target.value;
            if (checked && (!v || isValidEmail(v, requireCollegeDomain))) setChecked(false);
            onChange(v);
          }}
          onFocus={() => setFocus(true)}
          onBlur={() => {
            setFocus(false);
            if (email && value) setChecked(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              if (email && value) setChecked(true);
              onEnterPress?.();
            }
          }}
          onInvalid={(e) => {
            if (!email) return;
            e.preventDefault();
            setChecked(true);
          }}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            boxSizing: "border-box",
            margin: 0,
            border: 0,
            outline: "none",
            background: "transparent",
            borderRadius: r,
            paddingLeft: lx + ix,
            paddingRight: secret ? eyeRight + EYE + 6 : lx,
            fontFamily: "inherit",
            fontSize: fs,
            fontWeight: 400,
            color: c.text,
            caretColor: c.focus,
            opacity: disabled ? 0.55 : 1,
          }}
        />

        {secret && (
          <button
            type="button"
            className="lbi-eye"
            onPointerDown={(e) => e.preventDefault()}
            onClick={reveal}
            aria-label={show ? "Hide password" : "Show password"}
            aria-pressed={show}
            style={{
              position: "absolute",
              right: eyeRight,
              top: (H - EYE) / 2,
              width: EYE,
              height: EYE,
              padding: 0,
              border: 0,
              borderRadius: EYE / 2,
              background: "transparent",
              color: show ? c.text : c.label,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              transition: "background-color .15s, color .15s",
            }}
          >
            <svg
              width={15}
              height={15}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              style={{ opacity: show ? 0 : 1, transform: `scale(${show ? 0.8 : 1})` }}
            >
              <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
              <circle cx="12" cy="12" r="3" />
            </svg>
            <svg
              width={15}
              height={15}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              style={{ opacity: show ? 1 : 0, transform: `scale(${show ? 1 : 0.8})` }}
            >
              <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
              <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
              <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
              <path d="m2 2 20 20" />
            </svg>
          </button>
        )}
      </div>

      {bad && (
        <div
          id={errId}
          className="lbi-err mt-1 px-1 text-[11px] font-medium"
          style={{ color: c.error }}
        >
          {requireCollegeDomain ? "Enter a valid @srmap.edu.in email" : "Enter a valid email"}
        </div>
      )}
    </div>
  );
}
