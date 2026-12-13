import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Gamepad2,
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
    "What's one unwritten campus rule every fresher learns in Week 1?"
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
      left: { label: 'Morning Labs (8:30 AM)', votes: 68 },
      right: { label: 'Afternoon Labs (2:00 PM)', votes: 214 },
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
    <section className="rounded-3xl border border-[#E2DFD7] bg-[#FDFCFA] shadow-[0_10px_28px_-8px_rgba(99,102,241,0.22)] overflow-hidden transition-all duration-200">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="relative flex w-full items-center justify-between gap-3 overflow-hidden bg-gradient-to-r from-indigo-600 via-fuchsia-600 to-orange-500 px-4 py-3.5 text-left text-white transition-all duration-200 active:scale-[0.99] cursor-pointer"
      >
        {/* Subtle decorative floating icons */}
        <Gamepad2
          className="pointer-events-none absolute -right-2 -top-2 h-14 w-14 rotate-12 text-white/10"
          aria-hidden="true"
        />
        <Sparkles
          className="pointer-events-none absolute right-24 bottom-1 h-5 w-5 text-amber-200/40 animate-pulse"
          aria-hidden="true"
        />

        <div className="relative z-10 flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white/20 backdrop-blur-md border border-white/30 text-white shadow-inner">
            <Gamepad2 className="h-5 w-5" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-display text-sm sm:text-base font-extrabold tracking-tight text-white">
                Let&apos;s Have Fun ⚡
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/20 backdrop-blur-md border border-white/30 px-2.5 py-0.5 text-[10px] font-bold text-white shadow-xs">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-300 animate-pulse" />
                Vote &amp; Drop • 99+ Active
              </span>
            </div>
          </div>
        </div>

        <span className="relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/20 backdrop-blur-md border border-white/30 text-white shadow-xs">
          {expanded ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-[#E2DFD7] p-3 space-y-2.5 bg-[#FDFCFA]/95 backdrop-blur-md animate-fade-up">
          {/* Preview 1: Question of the Day */}
          <button
            type="button"
            onClick={onNavigateFunZone}
            className="block w-full rounded-2xl border border-[#E2DFD7] bg-[#F3F1EC]/70 p-3.5 text-left hover:border-indigo-300 hover:bg-indigo-50/40 active:scale-[0.99] transition-all duration-200 cursor-pointer space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-600">
                <MessageSquare className="h-3.5 w-3.5" />
                Question of the Day
              </span>
              <span className="rounded-full bg-[#FDFCFA] border border-[#E2DFD7] px-2.5 py-0.5 text-[11px] font-semibold text-[#111827]">
                {qotdCount} {qotdCount === 1 ? 'response' : 'responses'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <p className="font-display text-xs sm:text-sm font-bold text-[#111827] leading-snug">
                {qotdPrompt}
              </p>
              <ArrowRight className="h-4 w-4 shrink-0 text-indigo-600" />
            </div>
          </button>

          {/* Preview 2: Active Campus Battle */}
          <button
            type="button"
            onClick={onNavigateFunZone}
            className="block w-full rounded-2xl border border-[#E2DFD7] bg-[#F3F1EC]/70 p-3.5 text-left hover:border-purple-300 hover:bg-purple-50/40 active:scale-[0.99] transition-all duration-200 cursor-pointer space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-purple-600">
                <Swords className="h-3.5 w-3.5" />
                Campus Battle
              </span>
              <span className="rounded-full bg-[#FDFCFA] border border-[#E2DFD7] px-2.5 py-0.5 text-[11px] font-semibold text-[#111827]">
                {battleTotal} votes
              </span>
            </div>

            {featuredBattle ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#111827]">
                  <span className="truncate">{featuredBattle.left.label}</span>
                  <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-800">
                    VS
                  </span>
                  <span className="truncate text-right">{featuredBattle.right.label}</span>
                </div>
                <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#E2DFD7]">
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
              <p className="text-xs font-semibold text-[#111827]">
                Open Fun Zone to vote in today&apos;s battle
              </p>
            )}
          </button>
        </div>
      )}
    </section>
  );
};
