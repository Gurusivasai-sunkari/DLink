/* eslint-disable */
// Spotlight Text — Originkit (Adapted for DLink Hero Tagline)

"use client";

import * as React from "react";
import { useEffect, useRef } from "react";
import {
  animate,
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
} from "framer-motion";

type FontValue =
  | string
  | {
      fontFamily?: string;
      fontWeight?: number | string;
      fontSize?: number | string;
      fontStyle?: string;
      letterSpacing?: string | number;
      lineHeight?: string | number;
      textAlign?: "left" | "center" | "right";
    };

type Props = {
  text?: string;
  font?: FontValue;
  brightColor?: string;
  dimColor?: string;
  maskSize?: number;
  intensity?: number;
  transition?: any;
  style?: React.CSSProperties;
};

function resolveFont(font: FontValue | undefined): React.CSSProperties {
  if (!font) return {};
  if (typeof font === "string") return { fontFamily: font };
  return font as React.CSSProperties;
}

export default function FlashlightText(props: Props) {
  const {
    text = "Ask anonymously, join hostel and department spaces, and solve academic doubts—all in one calm campus network.",
    font = {
      fontFamily: '"Inter", system-ui, -apple-system, sans-serif',
      fontWeight: 400,
      fontSize: "clamp(0.95rem, 1.15vw, 1.1rem)",
      lineHeight: 1.6,
      letterSpacing: "normal",
      textAlign: "center",
    },
    brightColor = "#FFFFFF",
    dimColor = "#6E6E73",
    maskSize = 120,
    intensity = 25,
    transition = { type: "tween", duration: 0.25, ease: "easeOut" },
    style,
  } = props;

  const prefersReducedMotion = useReducedMotion();
  const interactive = !prefersReducedMotion;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  const maskX = useMotionValue(0);
  const maskY = useMotionValue(0);
  const maskSizeMV = useMotionValue(0);

  const core = Math.max(10, Math.min(100, intensity));
  const maskImage = useMotionTemplate`radial-gradient(circle ${maskSizeMV}px at ${maskX}px ${maskY}px, black, black ${core}%, transparent 100%)`;

  useEffect(() => {
    if (!interactive) return;
    const el = containerRef.current;
    if (!el) return;

    const updateSpotlight = (clientX: number, clientY: number) => {
      const rect = (contentRef.current ?? el).getBoundingClientRect();
      maskX.set(clientX - rect.left);
      maskY.set(clientY - rect.top);
    };
    const onMove = (e: PointerEvent) => {
      updateSpotlight(e.clientX, e.clientY);
    };
    const onEnter = (e: PointerEvent) => {
      updateSpotlight(e.clientX, e.clientY);
      animate(maskSizeMV, maskSize, transition);
    };
    const onLeave = () => {
      animate(maskSizeMV, 0, transition);
    };
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 0) return;
      updateSpotlight(e.touches[0].clientX, e.touches[0].clientY);
      animate(maskSizeMV, maskSize, transition);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 0) return;
      updateSpotlight(e.touches[0].clientX, e.touches[0].clientY);
    };
    const onTouchEnd = () => {
      animate(maskSizeMV, 0, transition);
    };

    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerenter", onEnter);
    el.addEventListener("pointerleave", onLeave);
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });

    return () => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerenter", onEnter);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [interactive, maskSize, transition, maskX, maskY, maskSizeMV]);

  useEffect(() => {
    if (interactive) return;
    const el = contentRef.current;
    const w = el?.clientWidth ?? 600;
    const h = el?.clientHeight ?? 40;
    maskX.set(w / 2);
    maskY.set(h / 2);
    maskSizeMV.set(maskSize);
  }, [interactive, maskSize, maskX, maskY, maskSizeMV]);

  const fontStyles = resolveFont(font);

  const textTypography: React.CSSProperties = {
    margin: 0,
    boxSizing: "border-box",
    width: "100%",
    fontFamily:
      (fontStyles.fontFamily as string) ||
      '"Inter", system-ui, -apple-system, sans-serif',
    ...fontStyles,
    whiteSpace: "pre-wrap",
    userSelect: "none",
  };

  return (
    <div
      ref={containerRef}
      style={{
        position: "relative",
        boxSizing: "border-box",
        width: "100%",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: 0,
        cursor: "default",
        ...style,
      }}
    >
      <div
        ref={contentRef}
        style={{ position: "relative", display: "inline-block" }}
      >
        <div
          aria-label={text}
          style={{
            ...textTypography,
            position: "relative",
            color: dimColor,
          }}
        >
          {text}
        </div>

        <motion.div
          aria-hidden
          style={{
            ...textTypography,
            position: "absolute",
            top: 0,
            left: 0,
            color: brightColor,
            pointerEvents: "none",
            WebkitMaskImage: maskImage,
            maskImage: maskImage,
            WebkitMaskSize: "100%",
            maskSize: "100%",
            WebkitMaskRepeat: "no-repeat",
            maskRepeat: "no-repeat",
          }}
        >
          {text}
        </motion.div>
      </div>
    </div>
  );
}
