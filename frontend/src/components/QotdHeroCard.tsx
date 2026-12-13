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
      className={cn(
        'relative overflow-hidden rounded-3xl border border-slate-800/80 bg-[#181B24] p-5 text-white shadow-[0_12px_30px_-10px_rgba(15,23,42,0.45)] transition-all duration-200',
        onCardClick && 'cursor-pointer active:scale-[0.98] hover:border-slate-700',
        className
      )}
    >
      {/* Top Row: Warm Amber Pill Badge + Subtle "Suggest Q ->" Glass Pill */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-400/30 px-3 py-1 text-[11px] font-bold text-amber-300">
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
            className="inline-flex items-center gap-1 rounded-full bg-white/10 backdrop-blur-md border border-white/15 px-3 py-1 text-[11px] font-semibold text-white/90 hover:bg-white/20 transition active:scale-[0.98] cursor-pointer"
          >
            <span>Suggest Q</span>
            <ArrowRight className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Main Bold White Question Text (No bulky emoji box on the right) */}
      <div className="mt-3.5 space-y-1.5">
        <h2 className="font-display text-base sm:text-lg font-extrabold leading-snug text-white">
          {prompt}
        </h2>
        <p className="text-xs font-medium text-slate-400">
          Suggested by <span className="font-semibold text-slate-200">{suggestedBy}</span>
        </p>
      </div>

      {showJoinCta && (
        <div className="mt-4">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-bold text-[#181B24] shadow-sm transition">
            <span>Tap to Vote &amp; Join Fun Zone</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </span>
        </div>
      )}
    </section>
  );
};
