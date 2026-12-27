import React from 'react';

const PAPER_PLANE_SVG = `
<svg width="56" height="44" viewBox="0 0 56 44" fill="none" xmlns="http://www.w3.org/2000/svg">
  <path
    d="M4 38 C 12 37, 18 32, 24 25"
    stroke="#20211F"
    stroke-width="1.5"
    stroke-linecap="round"
    stroke-dasharray="3 3.5"
    opacity="0.55"
  />
  <path
    d="M23 20 L49 8 L38 33 L31 24 L23 20 Z"
    fill="#FAF9F6"
    stroke="#20211F"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
  <path
    d="M49 8 L31 24 L31 31 L35.5 27"
    stroke="#20211F"
    stroke-width="1.6"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
</svg>
`;

export const PaperPlaneIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    viewBox="0 0 56 44"
    fill="none"
    aria-hidden="true"
    className={className}
  >
    <path
      d="M4 38 C 12 37, 18 32, 24 25"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeDasharray="3 3.5"
      opacity="0.55"
    />
    <path
      d="M23 20 L49 8 L38 33 L31 24 L23 20 Z"
      fill="#FAF9F6"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M49 8 L31 24 L31 31 L35.5 27"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export function launchOpinionPaperPlane(originEl?: HTMLElement | null): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

  let startX = window.innerWidth * 0.65;
  let startY = window.innerHeight * 0.72;
  if (originEl) {
    const rect = originEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      startX = rect.left + rect.width / 2;
      startY = rect.top + rect.height / 2;
    }
  }

  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `
    position: fixed;
    left: ${startX}px;
    top: ${startY}px;
    width: 56px;
    height: 44px;
    pointer-events: none;
    z-index: 99999;
    transform: translate(-50%, -50%);
    will-change: transform, opacity;
  `;
  host.innerHTML = PAPER_PLANE_SVG;
  document.body.appendChild(host);

  const duration = 980;
  try {
    const anim = host.animate(
      [
        {
          transform: 'translate(-50%, -50%) scale(0.8) rotate(8deg)',
          opacity: 0.95,
        },
        {
          transform: 'translate(calc(-50% + 75px), calc(-50% - 90px)) scale(1.04) rotate(0deg)',
          opacity: 1,
          offset: 0.35,
        },
        {
          transform: 'translate(calc(-50% + 190px), calc(-50% - 215px)) scale(0.92) rotate(-8deg)',
          opacity: 0,
        },
      ],
      {
        duration,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards',
      }
    );
    anim.onfinish = () => host.remove();
  } catch {
    setTimeout(() => host.remove(), duration);
  }
}
