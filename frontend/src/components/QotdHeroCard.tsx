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
  showJoinCta = true,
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
      className={cn(
        'relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-600 via-purple-600 to-pink-500 p-5 text-white shadow-[0_12px_30px_-8px_rgba(99,102,241,0.35)] transition-all duration-200',
        onCardClick && 'cursor-pointer active:scale-[0.98] hover:shadow-[0_16px_36px_-8px_rgba(99,102,241,0.45)]',
        className
      )}
    >
      {/* Top Row: Trophy Badge + Suggest a Question Pill */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 backdrop-blur-md border border-white/25 px-3 py-1 text-[11px] font-bold text-white">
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
            className="inline-flex items-center gap-1 rounded-full bg-white/20 backdrop-blur-md border border-white/25 px-3 py-1 text-[11px] font-semibold text-white hover:bg-white/30 transition active:scale-[0.98] cursor-pointer"
          >
            <span>Suggest a Question</span>
            <ArrowRight className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Main Content + Non-Overlapping Right-Side Thinking Emoji Accent */}
      <div className="mt-4 flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          <h2 className="font-display text-base sm:text-xl font-extrabold leading-snug text-white">
            {prompt}
          </h2>
          <p className="text-xs font-medium text-white/85">
            Suggested by <span className="font-bold text-white">{suggestedBy}</span>
          </p>
        </div>

        <div
          className="flex h-14 w-14 sm:h-16 sm:w-16 shrink-0 items-center justify-center rounded-2xl bg-white/15 backdrop-blur-sm border border-white/20 text-3xl sm:text-4xl shadow-inner select-none"
          aria-hidden="true"
        >
          🤔
        </div>
      </div>

      {/* Crisp White Pill CTA */}
      {showJoinCta && (
        <div className="mt-4">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-bold text-indigo-700 shadow-sm transition group-hover:bg-indigo-50">
            <span>Tap to Vote &amp; Join Fun Zone</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </span>
        </div>
      )}
    </section>
  );
};
