import React from 'react';
import { motion } from 'framer-motion';

export type MascotPose = 'peeking' | 'waving' | 'reading' | 'sleeping' | 'badge' | 'giant-face' | 'complete-reveal';

interface DLinkMascotProps {
  pose?: MascotPose;
  className?: string;
  animate?: boolean;
  blink?: boolean;
  wave?: boolean;
  showTicks?: boolean;
  dColor?: string;
  eyeOffset?: { x: number; y: number };
  ariaLabel?: string;
}

const INK = '#03594E';
const CREAM = '#FAF8F4';

export const DLinkMascot: React.FC<DLinkMascotProps> = ({
  pose = 'peeking',
  className = '',
  animate = true,
  blink = false,
  wave = false,
  showTicks = true,
  dColor = INK,
  eyeOffset = { x: 0, y: 0 },
  ariaLabel,
}) => {
  const isDecorative = !ariaLabel;

  if (pose === 'peeking' || pose === 'badge') {
    return (
      <svg
        viewBox="0 0 180 160"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden={isDecorative}
        aria-label={ariaLabel}
        role={isDecorative ? undefined : 'img'}
      >
        {/* Emphasis marks */}
        {showTicks && (
          <motion.g
            initial={animate ? { scale: 0, opacity: 0 } : false}
            animate={animate ? { scale: [0, 1.15, 1], opacity: 1 } : undefined}
            transition={{ duration: 0.35, delay: 0.12 }}
            style={{ transformOrigin: '42px 26px' }}
          >
            <line x1="28" y1="22" x2="36" y2="30" stroke={INK} strokeWidth="7" strokeLinecap="round" />
            <line x1="45" y1="14" x2="47" y2="25" stroke={INK} strokeWidth="7" strokeLinecap="round" />
          </motion.g>
        )}

        {/* Peeking head + tuft */}
        <g id="mascot-body-peek">
          <path
            d="M92 42 C82 40 76 37 74 28 C72 20 64 22 60 28 C55 36 53 40 48 42 C26 48 16 68 18 90 C20 112 38 126 64 126 L92 126 Z"
            fill={CREAM}
            stroke={INK}
            strokeWidth="6.5"
            strokeLinejoin="round"
          />
        </g>

        {/* Eyes (no pupils, no mouth) */}
        <g transform={`translate(${eyeOffset.x}, ${eyeOffset.y})`}>
          <motion.g
            id="mascot-eyes-peek"
            animate={
              animate && blink
                ? { scaleY: [1, 0.08, 1] }
                : { scaleY: 1 }
            }
            transition={
              animate && blink
                ? { duration: 0.22, repeat: Infinity, repeatDelay: 3.4, ease: 'easeInOut' }
                : undefined
            }
            style={{ transformOrigin: '60px 79px' }}
          >
            <ellipse cx="50" cy="83" rx="6.2" ry="9.5" transform="rotate(-14 50 83)" fill={INK} />
            <ellipse cx="70" cy="75" rx="6.2" ry="9.5" transform="rotate(-14 70 75)" fill={INK} />
          </motion.g>
        </g>

        {/* Solid D silhouette */}
        <g id="mascot-d-mask">
          <path
            d="M88 18 H108 C144 18 166 44 166 80 C166 116 144 142 108 142 H88 V18 Z"
            fill={dColor}
            stroke={INK}
            strokeWidth="5"
            strokeLinejoin="round"
          />
        </g>

        {/* 3-finger grip */}
        <g id="mascot-grip">
          <path
            d="M90 94 C77 94 72 101 72 109 C72 114 74 117 77 119 C73 121 72 125 74 129 C76 133 81 135 88 135 C95 135 100 131 100 126 C100 123 97 121 93 121 H88 M90 107 H97 C100 107 101 111 98 113 M90 118 H97"
            fill={CREAM}
            stroke={INK}
            strokeWidth="6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </svg>
    );
  }

  if (pose === 'reading') {
    return (
      <svg
        viewBox="0 0 180 150"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden={isDecorative}
        aria-label={ariaLabel}
        role={isDecorative ? undefined : 'img'}
      >
        <g id="mascot-body-read">
          <path
            d="M90 32 C84 22 92 14 97 12 C94 20 96 26 104 32 C126 36 140 54 140 78 C140 106 118 124 90 124 C62 124 40 106 40 78 C40 54 54 36 76 32 C82 31 87 31 90 32 Z"
            fill={CREAM}
            stroke={INK}
            strokeWidth="6"
            strokeLinejoin="round"
          />
          <ellipse cx="77" cy="64" rx="5.5" ry="9" fill={INK} />
          <ellipse cx="103" cy="64" rx="5.5" ry="9" fill={INK} />
        </g>
        {/* Open book */}
        <g id="mascot-book">
          <path
            d="M36 82 Q63 72 90 88 Q117 72 144 82 L140 124 Q115 114 90 130 Q65 114 40 124 Z"
            fill={CREAM}
            stroke={INK}
            strokeWidth="5.5"
            strokeLinejoin="round"
          />
          <line x1="90" y1="88" x2="90" y2="130" stroke={INK} strokeWidth="4.5" strokeLinecap="round" />
          <path d="M50 94 Q68 89 80 96" stroke={INK} strokeWidth="4" strokeLinecap="round" />
          <path d="M50 106 Q68 101 80 108" stroke={INK} strokeWidth="4" strokeLinecap="round" />
          <path d="M130 94 Q112 89 100 96" stroke={INK} strokeWidth="4" strokeLinecap="round" />
          <path d="M130 106 Q112 101 100 108" stroke={INK} strokeWidth="4" strokeLinecap="round" />
        </g>
        {/* Two gripping hands */}
        <g id="mascot-read-hands">
          <circle cx="36" cy="100" r="11" fill={CREAM} stroke={INK} strokeWidth="5.5" />
          <circle cx="144" cy="100" r="11" fill={CREAM} stroke={INK} strokeWidth="5.5" />
        </g>
      </svg>
    );
  }

  if (pose === 'sleeping') {
    return (
      <svg
        viewBox="0 0 180 150"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden={isDecorative}
        aria-label={ariaLabel}
        role={isDecorative ? undefined : 'img'}
      >
        <g id="mascot-sleep-z">
          <path d="M126 30 H140 L126 44 H140" stroke={INK} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M148 16 H160 L148 28 H160" stroke={INK} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        </g>
        <g id="mascot-feet-sleep">
          <ellipse cx="64" cy="126" rx="14" ry="7" fill={INK} />
          <ellipse cx="102" cy="126" rx="14" ry="7" fill={INK} />
        </g>
        <g id="mascot-body-sleep">
          <path
            d="M84 34 C82 22 92 16 98 15 C95 23 97 29 104 36 C122 44 130 62 128 84 C126 108 106 124 80 124 C52 124 34 104 36 78 C38 54 58 38 84 34 Z"
            fill={CREAM}
            stroke={INK}
            strokeWidth="6"
            strokeLinejoin="round"
          />
          {/* Closed sleeping eyes */}
          <path d="M58 76 Q66 84 74 76" stroke={INK} strokeWidth="5" strokeLinecap="round" />
          <path d="M84 78 Q92 86 100 78" stroke={INK} strokeWidth="5" strokeLinecap="round" />
        </g>
        {/* Pillow */}
        <g id="mascot-pillow">
          <path
            d="M94 82 C110 74 136 74 146 86 C154 96 152 118 140 124 C124 130 100 128 92 116 C86 106 86 88 94 82 Z"
            fill={CREAM}
            stroke={INK}
            strokeWidth="5.5"
            strokeLinejoin="round"
          />
          <path
            d="M74 96 C88 92 100 98 102 108 C104 116 92 120 78 116"
            fill={CREAM}
            stroke={INK}
            strokeWidth="5.5"
            strokeLinecap="round"
          />
        </g>
      </svg>
    );
  }

  if (pose === 'complete-reveal') {
    return (
      <svg
        viewBox="0 0 260 236"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden={isDecorative}
        aria-label={ariaLabel}
        role={isDecorative ? undefined : 'img'}
      >
        {/* Single unified body + legs + tuft + head + arms in one SVG coordinate system */}
        <g id="mascot-complete-silhouette">
          {/* Two short dark teal rounded legs behind body at 36% & 64% of body width (164px) */}
          <g id="mascot-complete-feet">
            <line x1="107" y1="201" x2="105" y2="219" stroke={INK} strokeWidth="7.5" strokeLinecap="round" />
            <ellipse cx="100" cy="223" rx="11.5" ry="6.2" transform="rotate(-10 100 223)" fill={INK} />
            <line x1="153" y1="201" x2="155" y2="219" stroke={INK} strokeWidth="7.5" strokeLinecap="round" />
            <ellipse cx="160" cy="223" rx="11.5" ry="6.2" transform="rotate(10 160 223)" fill={INK} />
          </g>
          <path
            d="M116 42 C112 22 128 10 142 8 C136 22 140 34 154 42 C192 52 214 84 212 128 C210 176 176 206 130 206 C84 206 48 176 48 128 C48 84 74 52 116 42 Z"
            fill={CREAM}
            stroke={INK}
            strokeWidth="7.5"
            strokeLinejoin="round"
          />
          <g transform={`translate(${eyeOffset.x} ${eyeOffset.y})`}>
            <motion.g
              id="mascot-complete-eyes"
              animate={animate && blink ? { scaleY: [1, 0.08, 1] } : { scaleY: 1 }}
              transition={
                animate && blink
                  ? { duration: 0.22, repeat: Infinity, repeatDelay: 3.1, ease: 'easeInOut' }
                  : undefined
              }
              style={{ transformOrigin: '130px 104px' }}
            >
              <ellipse cx="106" cy="106" rx="9.5" ry="15" transform="rotate(-10 106 106)" fill={INK} />
              <ellipse cx="152" cy="102" rx="9.5" ry="15" transform="rotate(-10 152 102)" fill={INK} />
            </motion.g>
          </g>
          {/* Hands resting on the aqua rim */}
          <path
            d="M46 154 C30 144 26 128 38 122 C48 118 58 128 58 142"
            fill={CREAM}
            stroke={INK}
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M214 154 C230 144 234 128 222 122 C212 118 202 128 202 142"
            fill={CREAM}
            stroke={INK}
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </svg>
    );
  }

  if (pose === 'giant-face') {
    return (
      <svg
        viewBox="0 0 300 180"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={className}
        aria-hidden={isDecorative}
        aria-label={ariaLabel}
        role={isDecorative ? undefined : 'img'}
      >
        <g id="mascot-tuft-giant">
          <path
            d="M128 52 C126 32 142 18 156 16 C150 30 154 42 168 50"
            fill="#AEFBFE"
            stroke={INK}
            strokeWidth="8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
        <motion.g
          id="mascot-eyes-giant"
          animate={animate && blink ? { scaleY: [1, 0.08, 1] } : { scaleY: 1 }}
          transition={
            animate && blink
              ? { duration: 0.24, repeat: Infinity, repeatDelay: 2.8, ease: 'easeInOut' }
              : undefined
          }
          style={{ transformOrigin: '150px 104px' }}
        >
          <ellipse cx="122" cy="104" rx="11" ry="17" transform="rotate(-10 122 104)" fill={INK} />
          <ellipse cx="176" cy="102" rx="11" ry="17" transform="rotate(-10 176 102)" fill={INK} />
        </motion.g>
        {/* Little hands resting on arc */}
        <g id="mascot-hands-giant">
          <path d="M74 148 C68 130 82 120 94 126 C104 132 100 148 92 152" fill={CREAM} stroke={INK} strokeWidth="7" strokeLinecap="round" />
          <path d="M226 148 C232 130 218 120 206 126 C196 132 200 148 208 152" fill={CREAM} stroke={INK} strokeWidth="7" strokeLinecap="round" />
        </g>
      </svg>
    );
  }

  // Default: 'waving' full mascot
  return (
    <svg
      viewBox="0 0 200 190"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden={isDecorative}
      aria-label={ariaLabel}
      role={isDecorative ? undefined : 'img'}
    >
      {showTicks && (
        <g id="mascot-ticks-wave">
          <line x1="150" y1="30" x2="154" y2="45" stroke={INK} strokeWidth="7" strokeLinecap="round" />
          <line x1="172" y1="38" x2="162" y2="50" stroke={INK} strokeWidth="7" strokeLinecap="round" />
        </g>
      )}
      {/* Feet */}
      <g id="mascot-feet-wave">
        <ellipse cx="70" cy="166" rx="18" ry="9" fill={INK} />
        <ellipse cx="122" cy="166" rx="18" ry="9" fill={INK} />
      </g>
      {/* Left arm */}
      <g id="mascot-left-arm">
        <path
          d="M42 114 C24 114 16 126 24 136 C28 140 34 142 42 138"
          fill={CREAM}
          stroke={INK}
          strokeWidth="6.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      {/* Waving right arm anchored at wrist */}
      <motion.g
        id="mascot-wave-arm"
        animate={
          animate && wave
            ? { rotate: [0, 14, -10, 12, 0] }
            : { rotate: 0 }
        }
        transition={
          animate && wave
            ? { duration: 1.2, delay: 0.4, repeat: 1, ease: 'easeInOut' }
            : undefined
        }
        style={{ transformOrigin: '148px 104px' }}
      >
        <path
          d="M148 98 C164 80 176 80 180 90 C183 96 177 102 180 108 C182 114 174 120 165 120 C156 120 148 116 144 112"
          fill={CREAM}
          stroke={INK}
          strokeWidth="6.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </motion.g>
      {/* Body + hair flick */}
      <g id="mascot-body-wave">
        <path
          d="M90 38 C86 24 98 16 108 14 C104 24 106 32 116 38 C142 46 158 70 156 102 C154 138 128 162 96 162 C62 162 36 138 36 102 C36 68 58 44 90 38 Z"
          fill={CREAM}
          stroke={INK}
          strokeWidth="6.5"
          strokeLinejoin="round"
        />
      </g>
      {/* Eyes */}
      <motion.g
        id="mascot-eyes-wave"
        animate={animate && blink ? { scaleY: [1, 0.08, 1] } : { scaleY: 1 }}
        transition={
          animate && blink
            ? { duration: 0.22, repeat: Infinity, repeatDelay: 3.2, ease: 'easeInOut' }
            : undefined
        }
        style={{ transformOrigin: '96px 94px' }}
      >
        <ellipse cx="78" cy="96" rx="7.5" ry="12" transform="rotate(-12 78 96)" fill={INK} />
        <ellipse cx="114" cy="90" rx="7.5" ry="12" transform="rotate(-12 114 90)" fill={INK} />
      </motion.g>
    </svg>
  );
};
