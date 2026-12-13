import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  MessageSquare,
  Sparkles,
  Swords,
} from 'lucide-react';
import { useLocalStorage } from '../hooks/useLocalStorage';
import { apiClient, isBackendConfigured } from '../services/api';
import { authStorage } from '../features/auth/mockAuth';

interface HaveFunWidgetProps {
  onNavigateFunZone?: () => void;
}

export const HaveFunWidget: React.FC<HaveFunWidgetProps> = ({
  onNavigateFunZone,
}) => {
  const [expanded, setExpanded] = useState(false);
  const [qotdPrompt, setQotdPrompt] = useState(
    "8:00 AM lecture with 74% attendance vs. 2 extra hours of sleep — what's your move?"
  );
  const [qotdAnswers] = useLocalStorage<Array<{ id: string }>>(
    'dlink_v1_qotd_home',
    [{ id: 'q-1' }, { id: 'q-2' }]
  );
  const [qotdCount, setQotdCount] = useState(qotdAnswers.length);

  const [battles] = useLocalStorage<
    Array<{
      id: string;
      title: string;
      left: { label: string; votes: number };
      right: { label: string; votes: number };
    }>
  >('dlink_v1_battles', [
    {
      id: 'b-1',
      title: 'Which is better?',
      left: { label: 'Morning Labs (8:30 AM)', votes: 134 },
      right: { label: 'Afternoon Labs (2:00 PM)', votes: 187 },
    },
  ]);

  const hasBackend = isBackendConfigured() && Boolean(authStorage.getToken());

  useEffect(() => {
    setQotdCount(qotdAnswers.length);
  }, [qotdAnswers.length]);

  useEffect(() => {
    if (!hasBackend) return;
    let cancelled = false;
    apiClient
      .getQotd()
      .then((res) => {
        if (cancelled) return;
        if (res.question?.prompt) setQotdPrompt(res.question.prompt);
        if (typeof res.responseCount === 'number') {
          setQotdCount(res.responseCount);
        } else if (Array.isArray(res.responses)) {
          setQotdCount(res.responses.length);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [hasBackend]);

  const featuredBattle = battles[0];
  const battleTotal = featuredBattle
    ? featuredBattle.left.votes + featuredBattle.right.votes
    : 0;
  const leftPct =
    featuredBattle && battleTotal > 0
      ? Math.round((featuredBattle.left.votes / battleTotal) * 100)
      : 50;
  const rightPct = 100 - leftPct;

  return (
    <section className="rounded-3xl border border-indigo-100/80 bg-white/95 backdrop-blur-md shadow-[0_4px_20px_-4px_rgba(99,102,241,0.1)] overflow-hidden transition-all duration-200">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left bg-gradient-to-r from-indigo-50/70 via-purple-50/50 to-pink-50/60 hover:from-indigo-50 hover:via-purple-50 hover:to-pink-50 transition-all duration-200 active:scale-[0.99] cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 via-purple-500 to-pink-500 text-white shadow-sm">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-display text-sm sm:text-base font-bold tracking-tight text-slate-900">
                Let&apos;s Have Fun
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100/80 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Live
              </span>
            </div>
            <p className="text-[11px] sm:text-xs text-slate-500 truncate">
              Question of the Day &amp; Campus Battle • Tap to open
            </p>
          </div>
        </div>

        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-indigo-100 bg-white text-indigo-600 shadow-xs">
          {expanded ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-slate-100 p-3 space-y-2.5 bg-white/80 animate-fade-up">
          {/* Item 1: Question of the Day */}
          <button
            type="button"
            onClick={onNavigateFunZone}
            className="block w-full rounded-2xl border border-indigo-100/80 bg-gradient-to-br from-indigo-50/70 via-purple-50/50 to-pink-50/50 p-3.5 text-left hover:border-indigo-200 hover:shadow-sm active:scale-[0.99] transition-all duration-200 cursor-pointer space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-600">
                <MessageSquare className="h-3.5 w-3.5" />
                Question of the Day
              </span>
              <span className="rounded-full bg-white border border-indigo-100 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 shadow-2xs">
                {qotdCount} {qotdCount === 1 ? 'response' : 'responses'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <p className="font-display text-xs sm:text-sm font-semibold text-slate-900 leading-snug">
                {qotdPrompt}
              </p>
              <ArrowRight className="h-4 w-4 shrink-0 text-indigo-500" />
            </div>
          </button>

          {/* Item 2: Campus Battle */}
          <button
            type="button"
            onClick={onNavigateFunZone}
            className="block w-full rounded-2xl border border-slate-100 bg-gradient-to-br from-violet-50/60 via-white to-sky-50/70 p-3.5 text-left hover:border-indigo-200 hover:shadow-sm active:scale-[0.99] transition-all duration-200 cursor-pointer space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-purple-600">
                <Swords className="h-3.5 w-3.5" />
                Campus Battle
              </span>
              <span className="rounded-full bg-white border border-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 shadow-2xs">
                {battleTotal} {battleTotal === 1 ? 'response' : 'responses'}
              </span>
            </div>

            {featuredBattle ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-900">
                  <span className="truncate">{featuredBattle.left.label}</span>
                  <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-700">
                    VS
                  </span>
                  <span className="truncate text-right">{featuredBattle.right.label}</span>
                </div>
                <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full bg-gradient-to-r from-indigo-500 to-purple-500"
                    style={{ width: `${leftPct}%` }}
                  />
                  <div
                    className="h-full bg-gradient-to-r from-sky-400 to-blue-500"
                    style={{ width: `${rightPct}%` }}
                  />
                </div>
              </div>
            ) : (
              <p className="text-xs font-semibold text-slate-800">
                Open Fun Zone to vote in today&apos;s battle
              </p>
            )}
          </button>
        </div>
      )}
    </section>
  );
};
