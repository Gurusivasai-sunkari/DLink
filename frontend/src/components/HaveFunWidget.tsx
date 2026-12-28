import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ForYouHighlight } from '../types';
import { ActivityDilo } from './Dilo';

interface HaveFunWidgetProps {
  highlights: ForYouHighlight[];
  onNavigateFunZone?: (focus: 'battle' | 'qotd') => void;
}

// Keep only the last introduction per category across Home filter remounts.
const lastIntroduction = new Map<string, string>();

export function HaveFunWidget({ highlights, onNavigateFunZone }: HaveFunWidgetProps) {
  const track = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(0);
  const [visible, setVisible] = useState(false);

  const battle = highlights.find((item) => item.sourceType === 'campus_battle');
  const question = highlights.find((item) => item.sourceType === 'daily_question');
  const slides = [battle, question].filter((item): item is ForYouHighlight => Boolean(item));
  const hasSlides = slides.length > 0;

  useEffect(() => {
    const node = track.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasSlides]);

  const current = Math.min(selected, Math.max(0, slides.length - 1));
  const active = slides[current];
  const identity = active && active.sourceType + active.id;
  const previous = useRef<string | undefined>(undefined);
  const [playing, setPlaying] = useState<string>();

  useEffect(() => {
    if (!visible || !active || !identity || previous.current === identity) return;
    if (previous.current || lastIntroduction.get(active.sourceType) !== identity) {
      setPlaying(identity);
      lastIntroduction.set(active.sourceType, identity);
    }
    previous.current = identity;
  }, [visible, active, identity]);

  if (!hasSlides) return null;

  const scrollToSlide = (index: number) => {
    const node = track.current;
    if (!node) return;
    const clamped = Math.max(0, Math.min(slides.length - 1, index));
    node.scrollTo({ left: clamped * node.clientWidth, behavior: 'smooth' });
  };

  return (
    <section aria-label="Fun Zone activities" className="activity-card">
      <div
        className="activity-track"
        ref={track}
        onScroll={(event) => {
          const node = event.currentTarget;
          if (node.clientWidth > 0) {
            setSelected(Math.round(node.scrollLeft / node.clientWidth));
          }
        }}
      >
        {slides.map((item, index) => {
          const isQotd = item.sourceType === 'daily_question';
          const respCount = item.responseCount ?? 0;
          const battlePreview =
            item.leftLabel && item.rightLabel
              ? `${item.leftLabel} vs ${item.rightLabel}`
              : item.summary || item.title;

          return (
            <article
              key={item.sourceType + item.id}
              aria-hidden={current !== index}
              className={
                'activity-slide' +
                (current === index && playing === identity ? ' activity-current' : '')
              }
              style={{ animationPlayState: visible ? 'running' : 'paused' }}
            >
              <div className="activity-copy min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span>{isQotd ? 'Daily Question' : 'Campus Battle'}</span>
                  {isQotd && (
                    <span className="text-[11px] font-semibold text-[#77766F] tabular-nums">
                      • {respCount} {respCount === 1 ? 'Response' : 'Responses'}
                    </span>
                  )}
                </div>
                <h3 className={isQotd ? undefined : 'truncate'}>
                  {isQotd ? item.summary : battlePreview}
                </h3>
                <button
                  type="button"
                  tabIndex={current === index ? 0 : -1}
                  onClick={() => onNavigateFunZone?.(isQotd ? 'qotd' : 'battle')}
                >
                  {isQotd ? 'View discussion' : 'View battle'} <span aria-hidden="true">→</span>
                </button>
              </div>
              <ActivityDilo reader={isQotd} />
            </article>
          );
        })}
      </div>

      {slides.length > 1 && (
        <div className="flex items-center justify-end px-3 pb-2 md:justify-between">
          <div className="hidden items-center gap-1 md:flex">
            <button
              type="button"
              onClick={() => scrollToSlide(current - 1)}
              disabled={current === 0}
              aria-label="Previous Fun Zone slide"
              className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-[#e8e0da] bg-white text-[#393634] disabled:opacity-35 cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => scrollToSlide(current + 1)}
              disabled={current === slides.length - 1}
              aria-label="Next Fun Zone slide"
              className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-[#e8e0da] bg-white text-[#393634] disabled:opacity-35 cursor-pointer"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {slides.map((item, index) => (
              <button
                key={item.sourceType}
                type="button"
                aria-label={`Show ${item.sourceType === 'daily_question' ? 'Daily Question' : 'Campus Battle'}`}
                aria-pressed={current === index}
                onClick={() => scrollToSlide(index)}
                className="grid h-5 w-5 place-items-center cursor-pointer"
              >
                <span
                  className={
                    current === index
                      ? 'h-1 w-4 rounded-full bg-[#393634]'
                      : 'h-1 w-2.5 rounded-full bg-[#cfc6bf]'
                  }
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
