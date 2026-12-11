/* eslint-disable */
// Dynamic Weight — Originkit (Adapted for DLink Hero)

"use client";

import * as React from "react";
import { useEffect, useRef } from "react";
import { motion, useAnimationFrame } from "framer-motion";

const INTER_VARIABLE_FONT_FACE = `
@font-face {
    font-family: "InterVariableFramer";
    src: url("https://rsms.me/inter/font-files/InterVariable.woff2?v=4.0") format("woff2-variations");
    font-weight: 100 900;
    font-style: normal;
    font-display: swap;
}
`;

const VARIABLE_FONT_STACK =
    '"InterVariableFramer", "Inter Variable", "Inter", system-ui, sans-serif';

const MAX_REACH = 800;

type Props = {
    label?: string;
    highlightText?: string;
    highlightColor?: string;
    fromWeight?: number;
    toWeight?: number;
    strength?: number;
    fontSize?: number | string;
    color?: string;
    transition?: { duration?: number };
    style?: React.CSSProperties;
};

export default function VariableFontCursorProximity({
    label = "Where campus conversations and communities meet.",
    highlightText = "and communities meet.",
    highlightColor = "#A1A1AA",
    fromWeight = 500,
    toWeight = 900,
    strength = 28,
    fontSize = "clamp(2.85rem, 6.2vw, 5.4rem)",
    color = "#FFFFFF",
    transition = { duration: 0.25 },
    style,
}: Props) {
    const reach = Math.max(
        1,
        (Math.max(1, Math.min(100, strength)) / 100) * MAX_REACH
    );

    const containerRef = useRef<HTMLDivElement>(null);
    const letterRefs = useRef<Array<HTMLSpanElement | null>>([]);
    const letterCentersRef = useRef<Array<{ x: number; y: number }>>([]);
    const letterFactorsRef = useRef<number[]>([]);
    const lastFrameRef = useRef(0);
    const mousePositionRef = useRef({ x: -99999, y: -99999 });

    // Measure letter centers once on mount/resize to avoid layout thrashing in rAF
    const measureLetters = React.useCallback(() => {
        const container = containerRef.current;
        if (!container) return;
        const containerRect = container.getBoundingClientRect();
        letterCentersRef.current = letterRefs.current.map((el) => {
            if (!el) return { x: -99999, y: -99999 };
            const rect = el.getBoundingClientRect();
            return {
                x: rect.left + rect.width / 2 - containerRect.left,
                y: rect.top + rect.height / 2 - containerRect.top,
            };
        });
    }, []);

    useEffect(() => {
        measureLetters();
        if (typeof document !== "undefined" && document.fonts) {
            document.fonts.ready.then(measureLetters);
        }
        window.addEventListener("resize", measureLetters);
        const ro =
            typeof ResizeObserver !== "undefined"
                ? new ResizeObserver(measureLetters)
                : null;
        if (ro && containerRef.current) ro.observe(containerRef.current);

        const io =
            typeof IntersectionObserver !== "undefined"
                ? new IntersectionObserver(
                      ([entry]) => {
                          if (entry.isIntersecting) measureLetters();
                      },
                      { threshold: 0.05 }
                  )
                : null;
        if (io && containerRef.current) io.observe(containerRef.current);

        return () => {
            window.removeEventListener("resize", measureLetters);
            ro?.disconnect();
            io?.disconnect();
        };
    }, [label, fontSize, measureLetters]);

    useEffect(() => {
        const updatePosition = (clientX: number, clientY: number) => {
            const el = containerRef.current;
            if (!el) return;
            const rect = el.getBoundingClientRect();
            mousePositionRef.current = {
                x: clientX - rect.left,
                y: clientY - rect.top,
            };
        };

        const handleMouseMove = (ev: MouseEvent) =>
            updatePosition(ev.clientX, ev.clientY);
        const handleTouchMove = (ev: TouchEvent) => {
            if (ev.touches.length === 0) return;
            updatePosition(ev.touches[0].clientX, ev.touches[0].clientY);
        };
        const handlePointerReset = () => {
            mousePositionRef.current = { x: -99999, y: -99999 };
        };

        window.addEventListener("mousemove", handleMouseMove, { passive: true });
        window.addEventListener("touchmove", handleTouchMove, { passive: true });
        window.addEventListener("touchend", handlePointerReset, { passive: true });
        window.addEventListener("touchcancel", handlePointerReset, { passive: true });
        document.addEventListener("mouseleave", handlePointerReset);
        return () => {
            window.removeEventListener("mousemove", handleMouseMove);
            window.removeEventListener("touchmove", handleTouchMove);
            window.removeEventListener("touchend", handlePointerReset);
            window.removeEventListener("touchcancel", handlePointerReset);
            document.removeEventListener("mouseleave", handlePointerReset);
        };
    }, []);

    const fromSettings = `'wght' ${fromWeight}`;

    useAnimationFrame((now: number) => {
        const mx = mousePositionRef.current.x;
        const my = mousePositionRef.current.y;

        const prevT = lastFrameRef.current || now;
        const dtSec = Math.min(0.1, Math.max(0, (now - prevT) / 1000));
        lastFrameRef.current = now;

        const tau = Math.max(0.016, transition?.duration ?? 0.25);
        const a = 1 - Math.exp(-dtSec / tau);

        const centers = letterCentersRef.current;
        for (let i = 0; i < letterRefs.current.length; i++) {
            const letterEl = letterRefs.current[i];
            const center = centers[i];
            if (!letterEl || !center) continue;

            const dx = mx - center.x;
            const dy = my - center.y;
            const dist = Math.hypot(dx, dy);

            const target = Math.min(Math.max(1 - dist / reach, 0), 1);
            const prev = letterFactorsRef.current[i] ?? 0;
            const f = prev + (target - prev) * a;
            letterFactorsRef.current[i] = f;

            if (f < 0.001) {
                if (letterEl.style.fontVariationSettings !== fromSettings) {
                    letterEl.style.fontVariationSettings = fromSettings;
                }
                continue;
            }

            const w = Math.round(fromWeight + (toWeight - fromWeight) * f);
            letterEl.style.fontVariationSettings = `'wght' ${w}`;
        }
    });

    const highlightStart =
        highlightText && label ? label.indexOf(highlightText) : -1;
    const highlightEnd =
        highlightStart !== -1 && highlightText
            ? highlightStart + highlightText.length
            : -1;

    const words = label ? label.split(" ") : [];
    letterRefs.current = [];
    let letterIndex = 0;
    let charCursor = 0;

    return (
        <div
            ref={containerRef}
            onMouseEnter={measureLetters}
            onTouchStart={(e) => {
                measureLetters();
                const el = containerRef.current;
                if (!el || e.touches.length === 0) return;
                const rect = el.getBoundingClientRect();
                mousePositionRef.current = {
                    x: e.touches[0].clientX - rect.left,
                    y: e.touches[0].clientY - rect.top,
                };
            }}
            onTouchMove={(e) => {
                const el = containerRef.current;
                if (!el || e.touches.length === 0) return;
                const rect = el.getBoundingClientRect();
                mousePositionRef.current = {
                    x: e.touches[0].clientX - rect.left,
                    y: e.touches[0].clientY - rect.top,
                };
            }}
            onTouchEnd={() => {
                mousePositionRef.current = { x: -99999, y: -99999 };
            }}
            onTouchCancel={() => {
                mousePositionRef.current = { x: -99999, y: -99999 };
            }}
            style={{
                width: "100%",
                position: "relative",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "default",
                userSelect: "none",
                ...style,
            }}
        >
            <style>{INTER_VARIABLE_FONT_FACE}</style>
            {words.length > 0 && (
                <span
                    style={{
                        fontFamily: VARIABLE_FONT_STACK,
                        fontSize,
                        color,
                        textAlign: "center",
                        display: "block",
                        width: "100%",
                        lineHeight: 1.06,
                        letterSpacing: "-0.03em",
                    }}
                >
                    <span
                        style={{
                            position: "absolute",
                            width: 1,
                            height: 1,
                            padding: 0,
                            margin: -1,
                            overflow: "hidden",
                            clip: "rect(0,0,0,0)",
                            whiteSpace: "nowrap",
                            borderWidth: 0,
                        }}
                    >
                        {label}
                    </span>
                    {words.map((word, wi) => {
                        const wordStart = charCursor;
                        const wordLetters = word.split("");
                        charCursor += word.length + 1;
                        return (
                            <React.Fragment key={wi}>
                                <span
                                    aria-hidden
                                    style={{
                                        display: "inline-block",
                                        whiteSpace: "nowrap",
                                    }}
                                >
                                    {wordLetters.map((letter, li) => {
                                        const idx = letterIndex++;
                                        const absPos = wordStart + li;
                                        const isHighlighted =
                                            highlightStart !== -1 &&
                                            absPos >= highlightStart &&
                                            absPos < highlightEnd;
                                        return (
                                            <motion.span
                                                key={li}
                                                ref={(
                                                    el: HTMLSpanElement | null
                                                ) => {
                                                    letterRefs.current[idx] = el;
                                                }}
                                                style={{
                                                    display: "inline-block",
                                                    fontVariationSettings:
                                                        fromSettings,
                                                    color: isHighlighted
                                                        ? highlightColor
                                                        : color,
                                                    willChange:
                                                        "font-variation-settings",
                                                }}
                                            >
                                                {letter}
                                            </motion.span>
                                        );
                                    })}
                                </span>
                                {wi < words.length - 1 && (
                                    <span
                                        aria-hidden
                                        style={{ display: "inline-block" }}
                                    >
                                        &nbsp;
                                    </span>
                                )}
                            </React.Fragment>
                        );
                    })}
                </span>
            )}
        </div>
    );
}
