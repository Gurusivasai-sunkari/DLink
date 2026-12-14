import React from 'react';
import { ArrowRight, ChevronRight, Trophy } from 'lucide-react';
import { cn } from '../utils/cn';

interface QotdHeroCardProps {
  prompt: string;
  suggestedBy: string;
  responseCount: number;
  onCardClick?: () => void;
  onSuggestClick?: (e: React.MouseEvent) => void;
  showJoinCta?: boolean;
  className?: string;
}

export const QotdHeroCard: React.FC<QotdHeroCardProps> = ({
  prompt,
  suggestedBy,
  responseCount,
  onCardClick,
  onSuggestClick,
  showJoinCta = false,
  className,
}) => {
  return (
    <section
      onClick={onCardClick}
      role={onCardClick ? 'button' : undefined}
      tabIndex={onCardClick ? 0 : undefined}
      onKeyDown={
        onCardClick
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onCardClick();
              }
            }
          : undefined
      }
      style={{
        background:
          'radial-gradient(circle at 92% 8%, rgba(228,161,97,0.92) 0%, rgba(216,126,74,0.68) 24%, rgba(184,51,94,0.45) 48%, transparent 72%), radial-gradient(circle at 55% 45%, #7A245D 0%, #3E1A4A 48%, #14162E 100%)',
      }}
      className={cn(
        'relative overflow-hidden rounded-2xl p-5 text-white transition-all duration-200',
        onCardClick && 'cursor-pointer active:scale-[0.98]',
        className
      )}
    >
      {/* Subtle translucent curved light waves */}
      <svg
        aria-hidden="true"
        viewBox="0 0 400 180"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-20"
      >
        <path
          d="M-20 140 C 80 70, 200 165, 420 55 L 420 190 L -20 190 Z"
          fill="url(#qotdWave1)"
        />
        <path
          d="M-20 110 C 120 160, 260 35, 420 95 L 420 190 L -20 190 Z"
          fill="url(#qotdWave2)"
        />
        <defs>
          <linearGradient id="qotdWave1" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#E4A161" stopOpacity="0.05" />
          </linearGradient>
          <linearGradient id="qotdWave2" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stopColor="#B8335E" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0.25" />
          </linearGradient>
        </defs>
      </svg>

      {/* Top Row: Gold-tinted QOTD Badge + Frosted Glass Suggest Q Pill */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-400/30 px-3 py-1 text-xs font-semibold text-amber-300 backdrop-blur-xs">
          <Trophy className="h-3.5 w-3.5 text-amber-300 shrink-0" />
          <span>
            Question of the Day • {responseCount}{' '}
            {responseCount === 1 ? 'Response' : 'Responses'}
          </span>
        </span>

        {onSuggestClick && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSuggestClick(e);
            }}
            className="inline-flex items-center gap-1 rounded-full bg-white/10 backdrop-blur-md border border-white/20 px-3 py-1 text-xs font-semibold text-white hover:bg-white/20 transition active:scale-[0.98] cursor-pointer"
          >
            <span>Suggest Q</span>
            <ArrowRight className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Bold White Question Title + Warm Gold-Cream Subtitle */}
      <div className="relative z-10 mt-3">
        <h2 className="font-display text-lg font-bold leading-snug text-white">
          {prompt}
        </h2>
        <p className="mt-1.5 text-xs font-medium text-amber-200/85">
          Suggested by <span className="font-semibold text-amber-100">{suggestedBy}</span>
        </p>
      </div>

      {showJoinCta && (
        <div className="relative z-10 mt-4">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-bold text-[#14162E] shadow-sm transition">
            <span>Tap to Vote &amp; Join Fun Zone</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </span>
        </div>
      )}
    </section>
  );
};
