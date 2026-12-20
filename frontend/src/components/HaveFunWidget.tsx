import { useEffect, useRef, useState } from 'react';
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
  const battle = highlights.find(item => item.sourceType === 'campus_battle');
  const question = highlights.find(item => item.sourceType === 'daily_question');
  const slides = [battle, question].filter((item): item is ForYouHighlight => Boolean(item));
  const hasSlides = slides.length > 0;
  useEffect(() => {
    const node = track.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasSlides]);

  const current = Math.min(selected, slides.length - 1);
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
  return <section aria-label="Fun Zone activities" className="activity-card">
    <div className="activity-track" ref={track} onScroll={event => {
      const node = event.currentTarget;
      setSelected(Math.round(node.scrollLeft / node.clientWidth));
    }}>
      {slides.map((item, index) => {
        const reader = item.sourceType === 'daily_question';
        return <article key={item.sourceType + item.id} aria-hidden={current !== index}
          className={'activity-slide' + (current === index && playing === identity ? ' activity-current' : '')}
          style={{ animationPlayState: visible ? 'running' : 'paused' }}>
          <div className="activity-copy">
            <span>{reader ? 'Daily Question' : 'Campus Battle'}</span>
            <h3>{reader ? item.summary : item.title === 'Which is better?' ? item.summary : item.title || item.summary}</h3>
            <button type="button" tabIndex={current === index ? 0 : -1}
              onClick={() => onNavigateFunZone?.(reader ? 'qotd' : 'battle')}>
              {reader ? 'View discussion' : 'View battle'} <span aria-hidden="true">?</span>
            </button>
          </div>
          <ActivityDilo reader={reader}/>
        </article>;
      })}
    </div>
    {slides.length > 1 && <div className="activity-dots">
      {slides.map((item, index) => <button key={item.sourceType} type="button"
        aria-label={'Show ' + (index ? 'Daily Question' : 'Campus Battle')} aria-pressed={current === index}
        onClick={() => {
          const node = track.current;
          if (node) node.scrollTo({ left: index * node.clientWidth });
        }}/>)}
    </div>}
  </section>;
}
