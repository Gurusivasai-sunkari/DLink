import React from 'react';

const MASCOT_MEGAPHONE_SVG = `
<svg width="78" height="74" viewBox="0 0 88 80" fill="none" xmlns="http://www.w3.org/2000/svg">
  <ellipse cx="38" cy="74" rx="28" ry="3" fill="#e8ded2"/>
  <g stroke="#20211F" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
    <!-- Legs -->
    <path d="M26 59 L22 69 L26 71" fill="none"/>
    <path d="M40 59 L40 70 L45 70" fill="none"/>
    <!-- Head -->
    <path fill="#fff7e9" d="M13 38 C12 23, 24 14, 38 15 C53 15, 63 25, 63 39 C63 53, 51 61, 37 60 C23 60, 13 53, 13 38 Z"/>
    <!-- Curly top sprout -->
    <path fill="none" d="M38 15 C49 12, 46 1, 37 3 C29 4, 31 11, 37 8"/>
    <!-- Eyes -->
    <ellipse cx="37" cy="38" rx="2" ry="2.7" fill="#20211F" stroke="none"/>
    <ellipse cx="48" cy="37" rx="2" ry="2.7" fill="#20211F" stroke="none"/>
    <!-- Left arm holding megaphone -->
    <path d="M17 44 Q11 47 13 52" fill="none"/>
    <path fill="#fff7e9" d="M6 48 L19 42 L22 52 L8 55 Z"/>
    <ellipse cx="7" cy="51.5" rx="2.5" ry="4" fill="#fff7e9"/>
    <path d="M15 53 L16 58" fill="none"/>
    <!-- Throwing arm -->
    <path d="M58 43 Q66 36 72 28" fill="none"/>
  </g>
</svg>
`;

const PAPER_PLANE_SVG = `
<svg width="60" height="48" viewBox="0 0 60 48" fill="none" xmlns="http://www.w3.org/2000/svg">
  <path
    d="M4 42 C 13 40, 20 34, 27 26"
    stroke="#20211F"
    stroke-width="1.6"
    stroke-linecap="round"
    stroke-dasharray="3 3.5"
    opacity="0.65"
  />
  <path
    d="M25 21 L53 8 L41 35 L33 25 L25 21 Z"
    fill="#FAF9F6"
    stroke="#20211F"
    stroke-width="1.85"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
  <path
    d="M53 8 L33 25 L33 32 L38 28"
    stroke="#20211F"
    stroke-width="1.65"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
</svg>
`;

export const PaperPlaneIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    viewBox="0 0 60 48"
    fill="none"
    aria-hidden="true"
    className={className}
  >
    <path
      d="M4 42 C 13 40, 20 34, 27 26"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeDasharray="3 3.5"
      opacity="0.65"
    />
    <path
      d="M25 21 L53 8 L41 35 L33 25 L25 21 Z"
      fill="#FAF9F6"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M53 8 L33 25 L33 32 L38 28"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export function launchOpinionPaperPlane(originEl?: HTMLElement | null): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

  let originX = 64;
  let originY = window.innerHeight - 64;
  if (originEl) {
    const rect = originEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      originX = Math.max(44, Math.min(window.innerWidth - 160, rect.left + rect.width / 2));
      originY = Math.max(120, Math.min(window.innerHeight - 36, rect.top + rect.height / 2));
    }
  }

  const overlay = document.createElement('div');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.cssText = `
    position: fixed;
    inset: 0;
    pointer-events: none;
    z-index: 99999;
    overflow: hidden;
  `;

  // 1. Monochrome line-art mascot with megaphone sliding/popping in + quick throw motion
  const mascotEl = document.createElement('div');
  mascotEl.style.cssText = `
    position: fixed;
    left: ${originX}px;
    top: ${originY}px;
    width: 78px;
    height: 74px;
    pointer-events: none;
    transform: translate(-50%, -65%);
    will-change: transform, opacity;
  `;
  mascotEl.innerHTML = MASCOT_MEGAPHONE_SVG;

  // 2. Monochrome paper-plane with curved dashed trail
  const planeEl = document.createElement('div');
  planeEl.style.cssText = `
    position: fixed;
    left: ${originX + 26}px;
    top: ${originY - 36}px;
    width: 60px;
    height: 48px;
    pointer-events: none;
    transform: translate(-50%, -50%);
    will-change: transform, opacity;
    opacity: 0;
  `;
  planeEl.innerHTML = PAPER_PLANE_SVG;

  overlay.appendChild(mascotEl);
  overlay.appendChild(planeEl);
  document.body.appendChild(overlay);

  const totalDuration = 980;
  try {
    mascotEl.animate(
      [
        {
          transform: 'translate(-75%, -35%) scale(0.75) rotate(-8deg)',
          opacity: 0,
        },
        {
          transform: 'translate(-50%, -65%) scale(1.04) rotate(6deg)',
          opacity: 1,
          offset: 0.18, // ~180ms pop + throw windup
        },
        {
          transform: 'translate(-45%, -68%) scale(1) rotate(-4deg)',
          opacity: 1,
          offset: 0.42,
        },
        {
          transform: 'translate(-55%, -55%) scale(0.92) rotate(-6deg)',
          opacity: 0,
        },
      ],
      {
        duration: totalDuration,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards',
      }
    );

    const planeAnim = planeEl.animate(
      [
        {
          transform: 'translate(-50%, -50%) scale(0.65) rotate(12deg)',
          opacity: 0,
        },
        {
          transform: 'translate(-50%, -50%) scale(0.9) rotate(8deg)',
          opacity: 1,
          offset: 0.18, // launches right after 180ms throw
        },
        {
          transform: 'translate(calc(-50% + 95px), calc(-50% - 105px)) scale(1.05) rotate(0deg)',
          opacity: 1,
          offset: 0.52,
        },
        {
          transform: 'translate(calc(-50% + 235px), calc(-50% - 245px)) scale(0.9) rotate(-8deg)',
          opacity: 0,
        },
      ],
      {
        duration: totalDuration,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards',
      }
    );

    planeAnim.onfinish = () => overlay.remove();
  } catch {
    setTimeout(() => overlay.remove(), totalDuration);
  }
}
