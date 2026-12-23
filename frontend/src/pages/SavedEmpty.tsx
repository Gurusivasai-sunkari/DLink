import { ArrowRight } from 'lucide-react';
import './saved-empty.css';

interface SavedEmptyProps {
  kind: 'posts' | 'notes';
  status: 'loading' | 'error' | 'ready';
  onRetry: () => void;
  onExplore: () => void;
  message?: string;
}

export function SavedEmpty({ kind, status, onExplore, onRetry, message }: SavedEmptyProps) {
  const notes = kind === 'notes';
  if (status !== 'ready') {
    return <div className="py-10 text-center text-sm text-[#55544E]">
      <p role="status">{status === 'loading' ? 'Loading saved items?' : message || 'Could not load saved items.'}</p>
      {status === 'error' && <button type="button" onClick={onRetry}
        className="mt-2 min-h-10 rounded-lg px-3 font-semibold text-[#69415F] hover:underline">Try again</button>}
    </div>;
  }

  return (
    <section className="flex flex-col items-center px-4 pb-12 pt-[clamp(3rem,15vh,9rem)] text-center sm:pt-24">
      <svg viewBox="0 0 100 116" aria-hidden="true" focusable="false"
        className={`saved-dilo ${notes ? 'saved-dilo-notes' : 'saved-dilo-posts'} mb-5 h-auto w-24 sm:w-28`}
        fill="#FFF7E9" stroke="#191917" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
        <ellipse cx="51" cy="105" rx="40" ry="7" fill="#E8E0D6" stroke="none" />
        <path fill="#191917" d="M26 91q-5 8 0 11 6 3 12-3m21-8q5 8 0 11-6 3-12-3" />
        <path d="M15 77C5 57 19 33 38 27c2-8 9-15 15-14 4 1 1 6-1 9 19-1 34 15 35 34 1 28-21 43-42 42-14 0-24-8-30-21Z" />
        <path className="saved-dilo-marks" fill="none" d="m19 31-5-3m11-2-3-5" />
        <g className="saved-dilo-gaze">
        <ellipse className="saved-dilo-eye" cx="44" cy="49" rx="3" ry="4" fill="#191917" stroke="none" />
        <ellipse className="saved-dilo-eye" cx="64" cy="46" rx="3" ry="4" fill="#191917" stroke="none" />
        </g>
        <g className="saved-dilo-prop">
          {notes ? <>
            <path d="M20 67q17-4 31 7 15-11 33-7l4 29q-20-4-37 6-16-9-35-5Zm31 7v28" />
            <path className="saved-dilo-page" d="M51 73q9-9 22-18l4 29q-14 4-26 14Z" />
            <path fill="none" strokeWidth="2" d="M27 77q9 0 17 4m-18 4q9 0 18 4m14-8q8-4 17-4m-17 12q9-4 18-4" />
          </> : <path fill="#191917" d="M40 63h43v47L62 96l-22 14Z" />}
          <path d={notes ? 'M22 76c-6-5-10 0-10 5s4 9 8 6l3-4m60-8c5-4 10 0 10 5s-4 9-8 7l-3-4'
            : 'M39 72c-5-3-8 2-11 6-3 4-8 5-11 5-3 0 2 10 10 13 6 3 12 2 12-3 5-2 5-6 2-8 5-4 2-7-1-7 2-3 1-5-1-6Zm44-7c5-2 10 4 9 9-1 6-6 8-10 5-2-2-2-4 0-6-3-2-2-6 1-8Z'} />
        </g>
      </svg>
      <h2 className="text-[19px] font-bold text-[#20211F] sm:text-[22px]">
        {notes ? 'No saved notes yet' : 'Nothing saved yet'}
      </h2>
      <p className="mt-2 text-sm text-[#55544E] sm:text-[15px]">
        {notes ? 'Save useful study notes to find them here.' : 'Save posts you want to revisit.'}
      </p>
      <button type="button" onClick={onExplore}
        className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-[#69415F] hover:underline">
        {notes ? 'Explore Study Hub' : 'Explore feed'}
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </button>
    </section>
  );
}
