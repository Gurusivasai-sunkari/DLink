/* eslint-disable */
// Weight Hover — Smooth CSS Variable-Font Wave

"use client";

import * as React from "react";
import { useMemo, useState } from "react";

export default function VariableFontHoverByLetter(props: Props) {
  props = { ...COMPONENT_DEFAULTS, ...props };
  const {
    label,
    fromWeight = COMPONENT_DEFAULTS.fromWeight,
    toWeight = COMPONENT_DEFAULTS.toWeight,
    staggerDuration = COMPONENT_DEFAULTS.staggerDuration,
    fontSize = COMPONENT_DEFAULTS.fontSize,
    color = COMPONENT_DEFAULTS.color,
    highlightText,
    highlightColor = "#A1A1AA",
    onClick,
    style,
  } = props;

  const [hovered, setHovered] = useState(false);

  const fromSettings = `'wght' ${fromWeight}`;
  const toSettings = `'wght' ${toWeight}`;
  const delayStepMs = Math.max(0, staggerDuration);

  const highlightStart =
    highlightText && label ? label.indexOf(highlightText) : -1;
  const highlightEnd =
    highlightStart !== -1 && highlightText
      ? highlightStart + highlightText.length
      : -1;

  // Group into words so lines wrap cleanly without breaking words
  const wordsWithIndices = useMemo(() => {
    if (!label) return [];
    const result: { word: string; startIdx: number }[] = [];
    let idx = 0;
    for (const part of label.split(/(\s+)/)) {
      if (part.length > 0) {
        result.push({ word: part, startIdx: idx });
        idx += part.length;
      }
    }
    return result;
  }, [label]);

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={onClick}
      style={{
        width: "100%",
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        textAlign: "center",
        cursor: onClick ? "pointer" : "default",
        ...style,
      }}
    >
      <style>{INTER_VARIABLE_FONT_FACE}</style>
      <span
        style={{
          fontFamily: VARIABLE_FONT_STACK,
          fontSize,
          color,
          lineHeight: 1.05,
          letterSpacing: "-0.03em",
          display: "inline-block",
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
        {wordsWithIndices.map(({ word, startIdx }, wIdx) => {
          const isSpace = /^\s+$/.test(word);
          if (isSpace) {
            return (
              <span key={wIdx} aria-hidden>
                {" "}
              </span>
            );
          }
          return (
            <span
              key={wIdx}
              aria-hidden
              style={{ display: "inline-block", whiteSpace: "nowrap" }}
            >
              {word.split("").map((letter, lIdx) => {
                const charIndex = startIdx + lIdx;
                const isHighlighted =
                  highlightStart !== -1 &&
                  charIndex >= highlightStart &&
                  charIndex < highlightEnd;
                return (
                  <span
                    key={charIndex}
                    className="letter"
                    style={{
                      display: "inline-block",
                      fontVariationSettings: hovered ? toSettings : fromSettings,
                      transition:
                        "font-variation-settings 0.45s cubic-bezier(0.22, 1, 0.36, 1), transform 0.45s cubic-bezier(0.22, 1, 0.36, 1)",
                      transitionDelay: `${charIndex * delayStepMs}ms`,
                      willChange: "font-variation-settings",
                      color: isHighlighted ? highlightColor : color,
                    }}
                  >
                    {letter}
                  </span>
                );
              })}
            </span>
          );
        })}
      </span>
    </div>
  );
}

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

type StaggerFrom = "first" | "last" | "center" | "random";

type Props = {
  label: string;
  fromWeight?: number;
  toWeight?: number;
  staggerDuration?: number;
  staggerFrom?: StaggerFrom;
  fontSize?: number | string;
  color?: string;
  highlightText?: string;
  highlightColor?: string;
  transition?: unknown;
  onClick?: () => void;
  style?: React.CSSProperties;
};

const COMPONENT_DEFAULTS: Required<
  Pick<
    Props,
    | "label"
    | "fromWeight"
    | "toWeight"
    | "staggerDuration"
    | "staggerFrom"
    | "fontSize"
    | "color"
  >
> = {
  label: "Where campus conversations and communities meet.",
  fromWeight: 500,
  toWeight: 850,
  fontSize: "clamp(3.25rem, 6.8vw, 6rem)",
  color: "#FFFFFF",
  staggerDuration: 14,
  staggerFrom: "first",
};
