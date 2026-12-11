/* eslint-disable */
// Scramble Text — Originkit (Adapted for DLink Closing Headline)

"use client";

import { useState, useEffect, useRef, useLayoutEffect, Fragment } from "react";

const GLITCH_CHARS_UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const GLITCH_CHARS_LOWER = "abcdefghijklmnopqrstuvwxyz";

function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
  const sampleDX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (x: number) => {
    let t = x;
    for (let i = 0; i < 8; i++) {
      const dx = sampleX(t) - x;
      const d = sampleDX(t);
      if (Math.abs(dx) < 1e-6) break;
      if (d === 0) break;
      t -= dx / d;
    }
    return sampleY(Math.max(0, Math.min(1, t)));
  };
}

function makeEaseFn(ease: any): (t: number) => number {
  if (Array.isArray(ease) && ease.length === 4)
    return cubicBezier(ease[0], ease[1], ease[2], ease[3]);
  switch (ease) {
    case "linear":
      return (t) => t;
    case "easeIn":
      return (t) => t * t;
    case "easeOut":
      return (t) => 1 - (1 - t) * (1 - t);
    case "easeInOut":
      return (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));
    default:
      return (t) => 1 - (1 - t) * (1 - t);
  }
}

type CharState = { char: string; locked: boolean; flickering: boolean };
type WordEntry = {
  text: string;
  gap: string;
  pi: number;
  wiInPara: number;
  globalWi: number;
};
type CharInfo = { id: string; cx: number; lineTop: number };

export interface GlitchCharRevealProps {
  words?: string;
  color?: string;
  font?: React.CSSProperties;
  tag?: "h1" | "h2" | "h3" | "p" | "div";
  duration?: number;
  replay?: boolean;
  threshold?: number;
  className?: string;
}

export default function GlitchCharReveal({
  words = "DON'T JUST BE ON CAMPUS.",
  color = "#FFFFFF",
  font = {
    fontFamily: '"Inter", system-ui, sans-serif',
    fontWeight: 800,
    fontSize: "clamp(2.25rem, 5vw, 4.25rem)",
    lineHeight: "1.06em",
    letterSpacing: "-0.03em",
    textAlign: "center",
  },
  tag = "h2",
  duration = 2.2,
  replay = true,
  threshold = 0.45,
  className = "",
}: GlitchCharRevealProps) {
  const Tag = tag as any;
  const enterScrambleIntensity = 85;
  const enterFlickerEnabled = true;
  const enterFlickerColor = "#52525B";
  const enterFlickerIntensity = 70;
  const enterFlickerSpeed = 8;

  const hoverRadius = 2;
  const hoverGlitchChars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

  const textAlign: string = (font as any)?.textAlign ?? "center";
  const spanStyle = font
    ? Object.fromEntries(Object.entries(font).filter(([k]) => k !== "textAlign"))
    : {};

  const paragraphs: { text: string; gap: string }[][] = words
    .split("\n")
    .map((line) => {
      const tokens = line.match(/\s+|\S+/g) ?? [];
      const out: { text: string; gap: string }[] = [];
      let pendingGap = "";
      for (const tok of tokens) {
        if (/^\s+$/.test(tok)) pendingGap += tok;
        else {
          out.push({ text: tok, gap: pendingGap });
          pendingGap = "";
        }
      }
      return out;
    })
    .filter((p) => p.length > 0);

  const allWords: WordEntry[] = [];
  paragraphs.forEach((paraWords, pi) => {
    paraWords.forEach(({ text, gap }, wiInPara) => {
      allWords.push({
        text,
        gap,
        pi,
        wiInPara,
        globalWi: allWords.length,
      });
    });
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const ghostRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const charRefs = useRef<Record<string, HTMLSpanElement | null>>({});

  const [lineGroups, setLineGroups] = useState<number[][]>([]);
  const [displays, setDisplays] = useState<Record<string, CharState>>({});
  const [shouldAnimate, setShouldAnimate] = useState(false);
  const [enterAnimComplete, setEnterAnimComplete] = useState(false);
  const [hoverDisplays, setHoverDisplays] = useState<Record<string, string>>({});

  const lastMidIdRef = useRef<string>("");
  const hasPlayedRef = useRef(false);
  const hoverRandomCharsRef = useRef<Record<string, string>>({});

  const detectLines = () => {
    const allLines: number[][] = [];
    paragraphs.forEach((_, pi) => {
      const paraEntries = allWords.filter((w) => w.pi === pi);
      const measured = paraEntries
        .map((w) => ({
          globalWi: w.globalWi,
          top: ghostRefs.current[w.globalWi]
            ? Math.round(ghostRefs.current[w.globalWi]!.getBoundingClientRect().top)
            : -1,
        }))
        .filter((m) => m.top >= 0);
      const tops = [...new Set(measured.map((m) => m.top))].sort((a, b) => a - b);
      tops.forEach((top) =>
        allLines.push(measured.filter((m) => m.top === top).map((m) => m.globalWi))
      );
    });
    setLineGroups(allLines);
  };

  useLayoutEffect(() => {
    detectLines();
  }, [words]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new ResizeObserver(() => detectLines());
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          if (!hasPlayedRef.current) {
            hasPlayedRef.current = true;
            setShouldAnimate(true);
            if (!replay) obs.disconnect();
          }
        } else if (replay) {
          hasPlayedRef.current = false;
          setShouldAnimate(false);
          setDisplays({});
          setEnterAnimComplete(false);
        }
      },
      { threshold }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [lineGroups, replay, threshold]);

  useEffect(() => {
    if (!shouldAnimate || lineGroups.length === 0) return;
    let cancelled = false;
    setDisplays({});
    setEnterAnimComplete(false);

    const durationMs = duration * 1000;
    const sequentialSteps = Math.max(
      1,
      allWords.reduce((s, w) => s + w.text.length, 0)
    );
    const animStart = performance.now();
    const animEndTime = animStart + durationMs;
    const easeFn = makeEaseFn("easeOut");
    const targetAt = (step: number) =>
      animStart + durationMs * easeFn(step / sequentialSteps);
    const speedMult = 10 / enterFlickerSpeed;

    const sleep = (ms: number) =>
      new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));

    const nextGlitchChar = (char: string): string => {
      const isLower = char === char.toLowerCase() && char !== char.toUpperCase();
      const pool = isLower ? GLITCH_CHARS_LOWER : GLITCH_CHARS_UPPER;
      return pool[Math.floor(Math.random() * pool.length)];
    };

    const maybeFlicker = async (id: string) => {
      if (!enterFlickerEnabled || Math.random() > enterFlickerIntensity / 100) return;
      if (performance.now() >= animEndTime) return;
      for (let i = 0; i < 3; i++) {
        await sleep((45 + Math.random() * 70) * speedMult);
        if (cancelled || performance.now() >= animEndTime) return;
        setDisplays((p) => (p[id] ? { ...p, [id]: { ...p[id], flickering: true } } : p));
        await sleep((35 + Math.random() * 55) * speedMult);
        if (cancelled) return;
        setDisplays((p) => (p[id] ? { ...p, [id]: { ...p[id], flickering: false } } : p));
      }
    };

    const animateChar = async (
      globalWi: number,
      ci: number,
      char: string,
      targetEnd: number
    ) => {
      if (cancelled) return;
      const id = `${globalWi}-${ci}`;
      if (char === "." || char === " ") {
        setDisplays((p) => ({
          ...p,
          [id]: { char, locked: true, flickering: false },
        }));
        await sleep(targetEnd - performance.now());
        return;
      }
      const desiredFrames = 1 + Math.floor(Math.random() * Math.round(enterScrambleIntensity / 7));
      const windowMs = targetEnd - performance.now();
      const minDelay = 22;
      const glitchFrames = Math.min(
        desiredFrames,
        Math.max(1, Math.floor((windowMs * 0.85) / minDelay))
      );
      const glitchDelay = Math.max(minDelay, Math.floor((windowMs * 0.85) / glitchFrames));

      for (let i = 0; i < glitchFrames; i++) {
        if (cancelled) return;
        setDisplays((p) => ({
          ...p,
          [id]: { char: nextGlitchChar(char), locked: false, flickering: false },
        }));
        await sleep(glitchDelay);
        if (cancelled) return;
      }
      setDisplays((p) => ({
        ...p,
        [id]: { char, locked: true, flickering: false },
      }));
      await sleep(targetEnd - performance.now());
      maybeFlicker(id);
    };

    (async () => {
      let idx = 0;
      for (const group of lineGroups) {
        for (const gWi of group) {
          if (cancelled) return;
          const word = allWords[gWi].text;
          const indices = word.split("").map((_, ci) => ci);
          for (let i = indices.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [indices[i], indices[j]] = [indices[j], indices[i]];
          }
          for (const ci of indices) {
            if (cancelled) return;
            await animateChar(gWi, ci, word[ci], targetAt(++idx));
          }
        }
      }
      if (!cancelled) setEnterAnimComplete(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [lineGroups, duration, shouldAnimate]);

  const handlePointMove = (clientX: number, clientY: number) => {
    const chars: CharInfo[] = [];
    for (const [id, el] of Object.entries(charRefs.current)) {
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      chars.push({
        id,
        cx: rect.left + rect.width / 2,
        lineTop: Math.round(rect.top),
      });
    }
    if (chars.length === 0) return;

    const lineTopValues = [...new Set(chars.map((c) => c.lineTop))].sort((a, b) => a - b);
    let targetLineTop: number | null = null;
    for (const lt of lineTopValues) {
      const sample = chars.find((c) => c.lineTop === lt);
      const sampleEl = sample ? charRefs.current[sample.id] : null;
      if (!sampleEl) continue;
      const rect = sampleEl.getBoundingClientRect();
      if (clientY >= rect.top && clientY <= rect.bottom) {
        targetLineTop = lt;
        break;
      }
    }

    if (targetLineTop === null) {
      if (lastMidIdRef.current !== "") {
        lastMidIdRef.current = "";
        setHoverDisplays({});
      }
      return;
    }

    const lineChars = chars
      .filter((c) => c.lineTop === targetLineTop)
      .sort((a, b) => a.cx - b.cx);

    let pivotIdx = 0;
    let minD = Infinity;
    lineChars.forEach((c, i) => {
      const d = Math.abs(c.cx - clientX);
      if (d < minD) {
        minD = d;
        pivotIdx = i;
      }
    });

    const midId = lineChars[pivotIdx].id;
    if (midId === lastMidIdRef.current) return;
    lastMidIdRef.current = midId;
    hoverRandomCharsRef.current = {};

    const out: Record<string, string> = {};
    for (
      let idx = Math.max(0, pivotIdx - hoverRadius);
      idx <= Math.min(lineChars.length - 1, pivotIdx + hoverRadius);
      idx++
    ) {
      const id = lineChars[idx].id;
      out[id] = hoverGlitchChars[Math.floor(Math.random() * hoverGlitchChars.length)];
    }
    setHoverDisplays(out);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    handlePointMove(e.clientX, e.clientY);
  };

  const handleTouchPoint = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 0) return;
    handlePointMove(e.touches[0].clientX, e.touches[0].clientY);
  };

  const handleMouseLeave = () => {
    lastMidIdRef.current = "";
    hoverRandomCharsRef.current = {};
    setHoverDisplays({});
  };

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onTouchStart={handleTouchPoint}
      onTouchMove={handleTouchPoint}
      onTouchEnd={handleMouseLeave}
      onTouchCancel={handleMouseLeave}
      className={`pointer-events-auto ${className}`}
      style={{
        width: "100%",
        position: "relative",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        background: "transparent",
      }}
    >
      {paragraphs.map((_, pi) => {
        const paraEntries = allWords.filter((w) => w.pi === pi);
        return (
          <Tag
            key={pi}
            style={{
              width: "100%",
              position: "relative",
              margin: 0,
              padding: 0,
              fontSize: "inherit",
              fontWeight: "inherit",
              lineHeight: "inherit",
            }}
          >
            <div
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                visibility: "hidden",
                pointerEvents: "none",
                textAlign: textAlign as any,
              }}
            >
              {paraEntries.map((wordEntry) => (
                <Fragment key={wordEntry.globalWi}>
                  {wordEntry.gap && (
                    <span style={{ ...spanStyle, whiteSpace: "pre" }}>{wordEntry.gap}</span>
                  )}
                  <span
                    ref={(el) => {
                      ghostRefs.current[wordEntry.globalWi] = el;
                    }}
                    style={{ ...spanStyle, display: "inline-block", whiteSpace: "nowrap" }}
                  >
                    {wordEntry.text}
                  </span>
                </Fragment>
              ))}
            </div>

            <div style={{ width: "100%", textAlign: textAlign as any }}>
              {paraEntries.map((wordEntry) => (
                <Fragment key={wordEntry.globalWi}>
                  {wordEntry.gap && (
                    <span style={{ ...spanStyle, color, whiteSpace: "pre" }}>{wordEntry.gap}</span>
                  )}
                  <span style={{ display: "inline-block", whiteSpace: "nowrap" }}>
                    {wordEntry.text.split("").map((char, ci) => {
                      const id = `${wordEntry.globalWi}-${ci}`;
                      const hoverChar = hoverDisplays[id];
                      const enterState = displays[id];

                      let displayChar = char;
                      let charColor = color;

                      if (hoverChar !== undefined) {
                        displayChar = hoverChar;
                        charColor = color;
                      } else if (!enterState) {
                        charColor = !shouldAnimate ? color : "transparent";
                      } else {
                        displayChar = enterState.char;
                        charColor = enterState.flickering ? enterFlickerColor : color;
                      }

                      const hideChar =
                        shouldAnimate &&
                        !enterAnimComplete &&
                        !enterState &&
                        hoverChar === undefined;

                      return (
                        <span
                          key={ci}
                          ref={(el) => {
                            charRefs.current[id] = el;
                          }}
                          style={{
                            ...spanStyle,
                            color: charColor,
                            display: hideChar ? "none" : undefined,
                          }}
                        >
                          {displayChar}
                        </span>
                      );
                    })}
                  </span>
                </Fragment>
              ))}
            </div>
          </Tag>
        );
      })}
    </div>
  );
}
