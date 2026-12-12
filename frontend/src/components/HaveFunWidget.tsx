import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  MessageSquare,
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
    'What campus spot or ritual makes your week better?'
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
    <section className="rounded-2xl border border-[#1E293B] bg-[#0F172A] text-white shadow-sm overflow-hidden transition-all">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-[#1E293B]/60 transition cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-display text-sm font-bold tracking-tight text-white">
                Have Fun
              </span>
              <span className="rounded-md bg-[#2563EB]/20 border border-[#2563EB]/40 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#60A5FA]">
                Live
              </span>
            </div>
            <p className="text-[11px] text-[#94A3B8] truncate">
              Today&apos;s campus debate &amp; live drop • Tap to peek
            </p>
          </div>
        </div>

        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#334155] bg-[#1E293B] text-[#94A3B8]">
          {expanded ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-[#1E293B] divide-y divide-[#1E293B] animate-fade-up">
          {/* Item 1: Question of the Day */}
          <button
            type="button"
            onClick={onNavigateFunZone}
            className="block w-full p-4 text-left hover:bg-[#1E293B]/50 transition cursor-pointer space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#06B6D4]">
                <MessageSquare className="h-3.5 w-3.5" />
                Question of the Day
              </span>
              <span className="rounded-md border border-[#334155] bg-[#1E293B] px-2 py-0.5 text-[11px] font-semibold text-[#E2E8F0]">
                {qotdCount} {qotdCount === 1 ? 'response' : 'responses'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <p className="font-display text-xs sm:text-sm font-semibold text-white leading-snug">
                {qotdPrompt}
              </p>
              <ArrowRight className="h-4 w-4 shrink-0 text-[#94A3B8]" />
            </div>
          </button>

          {/* Item 2: Strictly ONLY 1 Featured Campus Battle */}
          <button
            type="button"
            onClick={onNavigateFunZone}
            className="block w-full p-4 text-left hover:bg-[#1E293B]/50 transition cursor-pointer space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#F97316]">
                <Swords className="h-3.5 w-3.5" />
                Campus Battle
              </span>
              {featuredBattle && (
                <span className="text-[11px] font-medium text-[#94A3B8]">
                  {battleTotal} votes
                </span>
              )}
            </div>

            {featuredBattle ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-white">
                  <span className="truncate">{featuredBattle.left.label}</span>
                  <span className="text-[#64748B] font-mono text-[10px]">VS</span>
                  <span className="truncate text-right">{featuredBattle.right.label}</span>
                </div>
                <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[#1E293B]">
                  <div
                    className="h-full bg-[#2563EB]"
                    style={{ width: `${leftPct}%` }}
                  />
                  <div
                    className="h-full bg-[#06B6D4]"
                    style={{ width: `${rightPct}%` }}
                  />
                </div>
              </div>
            ) : (
              <p className="text-xs font-semibold text-white">
                Open Fun Zone to vote in today&apos;s battle
              </p>
            )}
          </button>
        </div>
      )}
    </section>
  );
};
