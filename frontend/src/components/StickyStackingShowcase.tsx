import React, { useRef, useState } from 'react';
import {
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'framer-motion';
import {
  CheckCircle2,
  EyeOff,
  Flame,
  Lock,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  Swords,
} from 'lucide-react';

type ConstellationCategory = 'All Spaces' | 'Hostels' | 'Academics' | 'Clubs' | 'Interests';

interface ConstellationNode {
  id: string;
  label: string;
  short: string;
  filterGroup: Exclude<ConstellationCategory, 'All Spaces'>;
  categoryLabel: string;
  spaceTag: string;
  x: number;
  y: number;
  channels: string[];
}

const CONSTELLATION_FILTERS: ConstellationCategory[] = [
  'All Spaces',
  'Hostels',
  'Academics',
  'Clubs',
  'Interests',
];

const CONSTELLATION_NODES: ConstellationNode[] = [
  {
    id: 'vedavati',
    label: 'Vedavati Hostel',
    short: 'Vedavati',
    filterGroup: 'Hostels',
    categoryLabel: 'HOSTEL SPACE',
    spaceTag: 'Hostel',
    x: 19,
    y: 25,
    channels: ['General', 'Announcements', 'Lost & Found', 'Food & Mess', 'Events'],
  },
  {
    id: 'ganga',
    label: 'Ganga Block',
    short: 'Ganga',
    filterGroup: 'Hostels',
    categoryLabel: 'HOSTEL SPACE',
    spaceTag: 'Hostel',
    x: 52,
    y: 19,
    channels: ['General', 'Announcements', 'Lost & Found', 'Food & Mess', 'Events'],
  },
  {
    id: 'brahmaputra',
    label: 'Brahmaputra',
    short: 'Brahmaputra',
    filterGroup: 'Hostels',
    categoryLabel: 'HOSTEL SPACE',
    spaceTag: 'Hostel',
    x: 20,
    y: 74,
    channels: ['General', 'Announcements', 'Food & Mess', 'Maintenance', 'Events'],
  },
  {
    id: 'cse',
    label: 'CSE & AI',
    short: 'CSE & AI',
    filterGroup: 'Academics',
    categoryLabel: 'ACADEMIC SPACE',
    spaceTag: 'Academics',
    x: 50,
    y: 50,
    channels: ['General', 'Announcements', 'Study Doubts', 'Notes & PYQs', 'Events'],
  },
  {
    id: 'photo',
    label: 'Photo Club',
    short: 'Photo Club',
    filterGroup: 'Clubs',
    categoryLabel: 'CLUB',
    spaceTag: 'Club',
    x: 81,
    y: 28,
    channels: ['General', 'Announcements', 'Showcase', 'Events'],
  },
  {
    id: 'esports',
    label: 'Esports',
    short: 'Esports',
    filterGroup: 'Clubs',
    categoryLabel: 'CLUB',
    spaceTag: 'Club',
    x: 80,
    y: 72,
    channels: ['General', 'Tournaments', 'Squads', 'Events'],
  },
  {
    id: 'study-hub',
    label: 'Study Hub',
    short: 'Study Hub',
    filterGroup: 'Interests',
    categoryLabel: 'INTEREST SPACE',
    spaceTag: 'Interest',
    x: 50,
    y: 82,
    channels: ['General', 'Doubt Solving', 'Exam Prep', 'Resources'],
  },
  {
    id: 'food-mess',
    label: 'Food & Mess',
    short: 'Food & Mess',
    filterGroup: 'Interests',
    categoryLabel: 'INTEREST SPACE',
    spaceTag: 'Interest',
    x: 34,
    y: 48,
    channels: ['General', 'Daily Menu', 'Late Night Spots', 'Feedback'],
  },
];

const CONSTELLATION_EDGES: Array<[string, string]> = [
  ['vedavati', 'ganga'],
  ['vedavati', 'food-mess'],
  ['vedavati', 'brahmaputra'],
  ['ganga', 'cse'],
  ['ganga', 'photo'],
  ['brahmaputra', 'food-mess'],
  ['brahmaputra', 'study-hub'],
  ['cse', 'food-mess'],
  ['cse', 'photo'],
  ['cse', 'esports'],
  ['cse', 'study-hub'],
  ['photo', 'esports'],
  ['study-hub', 'esports'],
];

const FeedVoicePreview: React.FC = () => {
  const [selected, setSelected] = useState<'chai' | 'coffee' | 'maggi'>('chai');
  const [related, setRelated] = useState(false);

  const votes = {
    chai: selected === 'chai' ? 54 : 52,
    coffee: selected === 'coffee' ? 30 : 29,
    maggi: selected === 'maggi' ? 19 : 19,
  };

  return (
    <div className="relative flex flex-col gap-4">
      {/* Live Campus Poll Card */}
      <div className="rounded-2xl border border-black/10 bg-white p-5 shadow-[0_14px_34px_-16px_rgba(0,0,0,0.12)]">
        <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-neutral-500">
          <span className="inline-flex items-center gap-1.5 font-semibold text-neutral-800">
            <span className="h-2 w-2 rounded-full bg-[#65A30D]" />
            Live Campus Poll
          </span>
          <span>184 votes · 12m left</span>
        </div>
        <p className="mt-2.5 text-sm font-semibold text-[#0A0A0A]">
          Best late-night fuel during mid-sem week?
        </p>
        <div className="mt-3.5 space-y-2">
          {(
            [
              { id: 'chai', label: 'Vedavati Mess Chai', pct: votes.chai },
              { id: 'coffee', label: 'Library Cold Coffee', pct: votes.coffee },
              { id: 'maggi', label: 'Hostel Block Maggi', pct: votes.maggi },
            ] as const
          ).map((opt) => {
            const active = selected === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSelected(opt.id)}
                className={`relative w-full overflow-hidden rounded-xl border px-3.5 py-2.5 text-left text-xs transition cursor-pointer ${
                  active
                    ? 'border-[#0A0A0A] bg-neutral-50 font-semibold text-[#0A0A0A]'
                    : 'border-black/10 bg-white text-neutral-700 hover:border-black/25'
                }`}
              >
                <div
                  className="pointer-events-none absolute inset-y-0 left-0 bg-black/[0.06] transition-all duration-300"
                  style={{ width: `${opt.pct}%` }}
                />
                <div className="relative flex items-center justify-between">
                  <span>{opt.label}</span>
                  <span className="font-mono text-[11px]">{opt.pct}%</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Anonymous Threaded Post Card */}
      <div className="rounded-2xl border border-black/10 bg-[#18181B] p-5 text-white shadow-[0_18px_40px_-16px_rgba(0,0,0,0.3)]">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 text-neutral-200">
              <EyeOff className="h-3.5 w-3.5" />
            </div>
            <div>
              <p className="text-xs font-semibold text-white">Anonymous Student</p>
              <p className="text-[10px] text-neutral-400">
                Identity protected · Opinions
              </p>
            </div>
          </div>
          <span className="rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-0.5 font-mono text-[10px] text-[#B8FF3B]">
            ANONYMOUS
          </span>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-neutral-200">
          “Library 3rd floor silent zone after 7 PM is genuinely the only reason I
          cleared Algorithms this semester.”
        </p>
        <div className="mt-3.5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRelated((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium transition cursor-pointer ${
              related
                ? 'bg-[#B8FF3B] text-[#0A0A0A]'
                : 'border border-white/15 bg-white/[0.06] text-neutral-200 hover:bg-white/10'
            }`}
          >
            <Flame className="h-3 w-3" />
            Relate {related ? 43 : 42}
          </button>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[11px] text-neutral-300">
            <MessageSquare className="h-3 w-3" />
            14 Replies
          </span>
        </div>
      </div>
    </div>
  );
};

const ConstellationPreview: React.FC<{ onExplore?: () => void }> = ({
  onExplore,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [activeFilter, setActiveFilter] =
    useState<ConstellationCategory>('All Spaces');
  const [activeId, setActiveId] = useState<string>('ganga');
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const visibleNodes =
    activeFilter === 'All Spaces'
      ? CONSTELLATION_NODES
      : CONSTELLATION_NODES.filter((n) => n.filterGroup === activeFilter);

  const visibleIds = new Set(visibleNodes.map((n) => n.id));
  const effectiveActiveId = visibleIds.has(activeId)
    ? activeId
    : visibleNodes[0]?.id ?? 'ganga';

  const activeNode =
    CONSTELLATION_NODES.find((n) => n.id === effectiveActiveId) ??
    CONSTELLATION_NODES[1];

  const focusId = hoveredId && visibleIds.has(hoveredId) ? hoveredId : effectiveActiveId;
  const connected = new Set<string>([focusId]);
  CONSTELLATION_EDGES.forEach(([a, b]) => {
    if (!visibleIds.has(a) || !visibleIds.has(b)) return;
    if (a === focusId) connected.add(b);
    if (b === focusId) connected.add(a);
  });

  const handleFilterChange = (filter: ConstellationCategory) => {
    setActiveFilter(filter);
    const nextVisible =
      filter === 'All Spaces'
        ? CONSTELLATION_NODES
        : CONSTELLATION_NODES.filter((n) => n.filterGroup === filter);
    if (!nextVisible.some((n) => n.id === activeId) && nextVisible[0]) {
      setActiveId(nextVisible[0].id);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Category Filter Pills */}
      <div
        className="flex flex-wrap gap-1.5"
        role="tablist"
        aria-label="Filter campus spaces"
      >
        {CONSTELLATION_FILTERS.map((filter) => {
          const isSelected = activeFilter === filter;
          return (
            <button
              key={filter}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => handleFilterChange(filter)}
              className={`rounded-full px-3 py-1 text-[11px] font-medium transition cursor-pointer ${
                isSelected
                  ? 'bg-[#0A0A0A] text-[#B8FF3B]'
                  : 'border border-black/15 bg-white/75 text-neutral-700 hover:bg-white hover:text-[#0A0A0A]'
              }`}
            >
              {filter}
            </button>
          );
        })}
      </div>

      {/* Interactive Network Graph */}
      <div className="relative h-[248px] w-full overflow-hidden rounded-2xl border border-black/10 bg-[#141417] p-4 shadow-[0_18px_40px_-16px_rgba(0,0,0,0.28)]">
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {CONSTELLATION_EDGES.map(([aId, bId]) => {
            if (!visibleIds.has(aId) || !visibleIds.has(bId)) return null;
            const a = CONSTELLATION_NODES.find((n) => n.id === aId)!;
            const b = CONSTELLATION_NODES.find((n) => n.id === bId)!;
            const isHighlighted = aId === focusId || bId === focusId;
            return (
              <line
                key={`${aId}-${bId}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={isHighlighted ? '#B8FF3B' : 'rgba(255,255,255,0.14)'}
                strokeOpacity={isHighlighted ? 0.9 : 0.45}
                strokeWidth={isHighlighted ? '0.65' : '0.32'}
                strokeDasharray={isHighlighted ? undefined : '1.4 1.4'}
              />
            );
          })}
        </svg>

        {visibleNodes.map((node, idx) => {
          const isActive = node.id === effectiveActiveId;
          const isHovered = node.id === hoveredId;
          const isLinked = connected.has(node.id);

          return (
            <div
              key={node.id}
              style={{ left: `${node.x}%`, top: `${node.y}%` }}
              className="absolute -translate-x-1/2 -translate-y-1/2"
            >
              {isHovered && (
                <div className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg border border-white/15 bg-[#0A0A0A]/95 px-2.5 py-1 text-[10px] font-medium text-white shadow-lg">
                  {node.label} ·{' '}
                  <span className="text-[#B8FF3B]">{node.spaceTag}</span>
                </div>
              )}
              <motion.button
                type="button"
                onClick={() => setActiveId(node.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setActiveId(node.id);
                  }
                }}
                onMouseEnter={() => setHoveredId(node.id)}
                onMouseLeave={() => setHoveredId((prev) => (prev === node.id ? null : prev))}
                onFocus={() => setHoveredId(node.id)}
                onBlur={() => setHoveredId((prev) => (prev === node.id ? null : prev))}
                aria-pressed={isActive}
                animate={
                  prefersReducedMotion
                    ? undefined
                    : isActive
                    ? { scale: 1.05 }
                    : { scale: [1, 1.025, 1] }
                }
                transition={
                  prefersReducedMotion
                    ? undefined
                    : isActive
                    ? { duration: 0.2 }
                    : {
                        duration: 3.4,
                        repeat: Infinity,
                        delay: idx * 0.35,
                        ease: 'easeInOut',
                      }
                }
                whileHover={prefersReducedMotion ? undefined : { scale: 1.06 }}
                className={`relative rounded-full px-3 py-1.5 text-[11px] font-semibold transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B8FF3B] ${
                  isActive
                    ? 'z-20 bg-[#B8FF3B] text-[#0A0A0A] shadow-[0_0_22px_rgba(184,255,59,0.55)]'
                    : isHovered
                    ? 'z-20 border border-[#B8FF3B]/80 bg-[#1F1F24] text-white shadow-[0_0_16px_rgba(184,255,59,0.4)]'
                    : isLinked
                    ? 'z-10 border border-[#B8FF3B]/45 bg-[#1F1F24] text-white opacity-95'
                    : 'border border-white/15 bg-[#18181B]/90 text-neutral-400 opacity-60 hover:text-white hover:opacity-100'
                }`}
              >
                {node.short}
              </motion.button>
            </div>
          );
        })}
      </div>

      {/* Selected Space Info Panel (Unique Sub-channels Only) */}
      <div className="rounded-2xl border border-black/10 bg-white p-4 shadow-[0_10px_28px_-14px_rgba(0,0,0,0.1)]">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-mono uppercase tracking-widest text-neutral-500">
              {activeNode.categoryLabel}
            </p>
            <p className="text-sm font-bold text-[#0A0A0A]">
              {activeNode.label}
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="rounded-full bg-[#0A0A0A] px-2.5 py-1 font-mono text-[10px] text-[#B8FF3B]">
              {activeNode.channels.length} CHANNELS
            </span>
            {onExplore && (
              <button
                type="button"
                onClick={onExplore}
                className="text-xs font-semibold text-[#0A0A0A] underline-offset-4 hover:underline cursor-pointer"
              >
                Explore Space →
              </button>
            )}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {activeNode.channels.map((ch) => (
            <span
              key={ch}
              className="rounded-full border border-black/10 bg-neutral-100 px-2.5 py-1 text-[11px] font-medium text-neutral-800"
            >
              # {ch}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};

const LoungePreview: React.FC = () => {
  const [memeBoosted, setMemeBoosted] = useState(false);
  const [battlePick, setBattlePick] = useState<'morning' | 'afternoon'>('afternoon');
  const [spotRevealed, setSpotRevealed] = useState(false);

  const morningPct = battlePick === 'morning' ? 38 : 34;
  const afternoonPct = 100 - morningPct;

  return (
    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
      {/* Meme of the Day */}
      <div className="rounded-2xl border border-white/10 bg-[#0E0E11] p-4">
        <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-neutral-400">
          <span className="inline-flex items-center gap-1 text-[#B8FF3B]">
            <Sparkles className="h-3 w-3" />
            Meme of the Day
          </span>
          <span>#1 Trending</span>
        </div>
        <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.04] p-3">
          <p className="text-xs font-medium text-neutral-100">
            “Me walking into 8:30 AM lab with 2 hours of sleep and 100%
            confidence.”
          </p>
        </div>
        <button
          type="button"
          onClick={() => setMemeBoosted((v) => !v)}
          className={`mt-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold transition cursor-pointer ${
            memeBoosted
              ? 'bg-[#B8FF3B] text-[#0A0A0A]'
              : 'border border-white/15 bg-white/[0.06] text-neutral-200 hover:bg-white/10'
          }`}
        >
          <Flame className="h-3 w-3" />
          {memeBoosted ? '219 Laughs' : '218 Laughs'}
        </button>
      </div>

      {/* Guess the Campus Spot */}
      <div className="rounded-2xl border border-white/10 bg-[#0E0E11] p-4">
        <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-neutral-400">
          <span className="text-violet-300">Spot It!</span>
          <span>Daily Challenge</span>
        </div>
        <div className="mt-3 rounded-xl border border-dashed border-violet-400/35 bg-violet-500/[0.08] p-3">
          <p className="text-xs text-neutral-200">
            {spotRevealed
              ? 'Answer: Academic Block C — East Stairwell Breeze Point'
              : 'Hint: Best sunset view near the 4th-floor seminar bridge.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSpotRevealed((v) => !v)}
          className="mt-3 rounded-full border border-violet-400/40 bg-violet-500/15 px-3 py-1 text-[11px] font-semibold text-violet-200 transition hover:bg-violet-500/25 cursor-pointer"
        >
          {spotRevealed ? 'Hide Answer' : 'Reveal Spot'}
        </button>
      </div>

      {/* Head-to-Head Poll Battle (Full Width) */}
      <div className="rounded-2xl border border-white/10 bg-[#0E0E11] p-4 sm:col-span-2">
        <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-neutral-400">
          <span className="inline-flex items-center gap-1.5 font-semibold text-white">
            <Swords className="h-3.5 w-3.5 text-[#B8FF3B]" />
            Campus Poll Battle
          </span>
          <span>312 Students Voted</span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setBattlePick('morning')}
            className={`rounded-xl border px-3 py-2 text-left text-xs font-semibold transition cursor-pointer ${
              battlePick === 'morning'
                ? 'border-[#B8FF3B] bg-[#B8FF3B]/15 text-white'
                : 'border-white/10 bg-white/[0.03] text-neutral-300 hover:border-white/25'
            }`}
          >
            8:30 AM Labs ({morningPct}%)
          </button>
          <button
            type="button"
            onClick={() => setBattlePick('afternoon')}
            className={`rounded-xl border px-3 py-2 text-left text-xs font-semibold transition cursor-pointer ${
              battlePick === 'afternoon'
                ? 'border-violet-400 bg-violet-500/15 text-white'
                : 'border-white/10 bg-white/[0.03] text-neutral-300 hover:border-white/25'
            }`}
          >
            2:00 PM Labs ({afternoonPct}%)
          </button>
        </div>
        <div className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-white/10">
          <div
            className="bg-[#B8FF3B] transition-all duration-300"
            style={{ width: `${morningPct}%` }}
          />
          <div
            className="bg-violet-400 transition-all duration-300"
            style={{ width: `${afternoonPct}%` }}
          />
        </div>
      </div>
    </div>
  );
};

const TrustGovernancePreview: React.FC = () => {
  return (
    <div className="flex flex-col gap-3.5">
      {/* Split Identity Architecture */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-white/10 bg-[#141417] p-4">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-neutral-400">
              <Lock className="h-3 w-3 text-neutral-300" />
              Private Identity
            </span>
            <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[9px] text-neutral-300">
              HIDDEN
            </span>
          </div>
          <p className="mt-3 font-mono text-xs text-neutral-200">
            Reg: <span className="text-neutral-500">AP•••••••••</span>
          </p>
          <p className="mt-1 font-mono text-xs text-neutral-200">
            Email: <span className="text-neutral-500">••••@srmap.edu.in</span>
          </p>
          <p className="mt-3 text-[11px] text-neutral-400">
            Never visible on posts, comments, or profiles.
          </p>
        </div>

        <div className="rounded-2xl border border-[#B8FF3B]/35 bg-[#141417] p-4">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[#B8FF3B]">
              <ShieldCheck className="h-3.5 w-3.5" />
              Public Alias
            </span>
            <span className="rounded-full bg-[#B8FF3B]/15 px-2 py-0.5 font-mono text-[9px] text-[#B8FF3B]">
              VISIBLE
            </span>
          </div>
          <p className="mt-3 text-sm font-bold text-white">CosmicCoder</p>
          <p className="mt-1 text-xs text-neutral-400">
            B.Tech CSE · Verified Student
          </p>
          <p className="mt-3 text-[11px] text-neutral-300">
            Only your chosen display name appears across campus.
          </p>
        </div>
      </div>

      {/* 3-Step Pink Slip Moderation Flow */}
      <div className="rounded-2xl border border-white/10 bg-[#141417] p-4">
        <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-neutral-400">
          <span>Fair 3-Slip Moderation Flow</span>
          <span className="inline-flex items-center gap-1 text-[#B8FF3B]">
            <CheckCircle2 className="h-3 w-3" />
            Human Reviewed
          </span>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2.5">
          {[
            { step: '01', label: 'Pink Slip', desc: 'Transparent warning' },
            { step: '02', label: 'Restriction', desc: 'Cooldown on repeat' },
            { step: '03', label: 'Appeal Review', desc: 'Fair admin check' },
          ].map((item) => (
            <div
              key={item.step}
              className="rounded-xl border border-white/10 bg-white/[0.03] p-3"
            >
              <span className="font-mono text-[10px] text-[#B8FF3B]">
                STEP {item.step}
              </span>
              <p className="mt-1 text-xs font-semibold text-white">
                {item.label}
              </p>
              <p className="mt-0.5 text-[10px] text-neutral-400">{item.desc}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

interface StackingCardConfig {
  number: string;
  category: string;
  rightLabel: string;
  title: string;
  description: string;
  pills: string[];
  stickyTop: number;
  background: string;
  textColor: string;
  hairlineColor: string;
  borderColor?: string;
  pillBackground: string;
  pillTextColor: string;
  renderPreview: (onGetStarted?: () => void) => React.ReactNode;
}

const STACKING_CARDS: StackingCardConfig[] = [
  {
    number: '01',
    category: '01 · SHARED CAMPUS VOICE',
    rightLabel: 'REAL-TIME FEED',
    title: 'Not another feed. A living campus room.',
    description:
      'Share honest opinions, run live hostel polls, and join threaded campus discussions—filtered by Trending, Latest, and Opinions without noisy algorithms.',
    pills: ['Trending', 'Latest', 'Opinions', 'Anonymous'],
    stickyTop: 28,
    background: '#EBEBED',
    textColor: '#0A0A0A',
    hairlineColor: 'rgba(0,0,0,0.12)',
    pillBackground: '#FFFFFF',
    pillTextColor: '#18181B',
    renderPreview: () => <FeedVoicePreview />,
  },
  {
    number: '02',
    category: '02 · COMMUNITY CONSTELLATION',
    rightLabel: 'CAMPUS SPACES',
    title: 'Find your people across every block.',
    description:
      'Dedicated spaces for Vedavati, Ganga, Brahmaputra, CSE, and student clubs—complete with sub-channels for General, Announcements, Lost & Found, Food & Mess, and Events.',
    pills: ['Vedavati', 'Ganga', 'Brahmaputra', 'CSE & Clubs'],
    stickyTop: 44,
    background: '#DCDCE0',
    textColor: '#0A0A0A',
    hairlineColor: 'rgba(0,0,0,0.12)',
    pillBackground: '#F4F4F5',
    pillTextColor: '#18181B',
    renderPreview: (onGetStarted) => <ConstellationPreview onExplore={onGetStarted} />,
  },
  {
    number: '03',
    category: '03 · DLINK LOUNGE',
    rightLabel: 'CAMPUS CULTURE',
    title: 'More than just lectures and exams.',
    description:
      'Unwind between classes with daily Campus Memes, head-to-head Poll Battles, and Guess the Campus Spot challenges built for student culture.',
    pills: ['Meme of the Day', 'Poll Battles', 'Guess the Campus Spot'],
    stickyTop: 60,
    background: '#161619',
    textColor: '#FFFFFF',
    hairlineColor: 'rgba(255,255,255,0.14)',
    pillBackground: '#FFFFFF',
    pillTextColor: '#0A0A0A',
    renderPreview: () => <LoungePreview />,
  },
  {
    number: '04',
    category: '04 · TRUST & GOVERNANCE',
    rightLabel: 'STUDENT SAFETY',
    title: 'Private identity. Accountable community.',
    description:
      'Your college email and registration details stay strictly private behind a custom display name, backed by fair 3-Slip student moderation and transparent appeals.',
    pills: ['Private Reg Details', 'Custom Display Name', '3-Slip Moderation'],
    stickyTop: 76,
    background: '#0A0A0A',
    textColor: '#FFFFFF',
    hairlineColor: 'rgba(255,255,255,0.14)',
    borderColor: '1px solid rgba(255,255,255,0.14)',
    pillBackground: '#FFFFFF',
    pillTextColor: '#0A0A0A',
    renderPreview: () => <TrustGovernancePreview />,
  },
];

interface StickyCardProps {
  card: StackingCardConfig;
  index: number;
  total: number;
  wrapperRef: React.RefObject<HTMLDivElement | null>;
  nextWrapperRef?: React.RefObject<HTMLDivElement | null>;
  prefersReducedMotion: boolean | null;
  onGetStarted?: () => void;
}

const StickyCard: React.FC<StickyCardProps> = ({
  card,
  index,
  total,
  wrapperRef,
  nextWrapperRef,
  prefersReducedMotion,
  onGetStarted,
}) => {
  const isLast = index === total - 1;

  const { scrollYProgress: coverProgress } = useScroll({
    target: isLast ? wrapperRef : nextWrapperRef,
    offset: isLast ? ['end 95%', 'end 25%'] : ['start 95%', 'start 15%'],
  });

  const scale = useTransform(
    coverProgress,
    [0, 1],
    prefersReducedMotion ? [1, 1] : [1, 0.95]
  );

  const dimOpacity = useTransform(
    coverProgress,
    [0, 1],
    prefersReducedMotion || isLast ? [0, 0] : [0, 0.18]
  );

  const cardOpacity = useTransform(
    coverProgress,
    [0, 1],
    prefersReducedMotion || !isLast ? [1, 1] : [1, 0]
  );

  return (
    <div ref={wrapperRef} className="min-h-[135vh]">
      <div
        className="sticky"
        style={{
          top: `${card.stickyTop}px`,
          zIndex: index + 1,
        }}
      >
        <motion.article
          style={{
            scale,
            opacity: cardOpacity,
            backgroundColor: card.background,
            color: card.textColor,
            border: card.borderColor,
            transformOrigin: 'top center',
            willChange: 'transform, opacity',
          }}
          className="relative mx-auto flex min-h-[82vh] w-full max-w-7xl flex-col justify-between overflow-hidden rounded-[32px] p-6 shadow-[0_28px_80px_-24px_rgba(0,0,0,0.42)] sm:p-10 lg:p-12"
        >
          <motion.div
            aria-hidden="true"
            style={{ opacity: dimOpacity }}
            className="pointer-events-none absolute inset-0 z-30 rounded-[32px] bg-black"
          />

          {/* Top Bar */}
          <div
            className="relative z-10 flex items-center justify-between gap-4 pb-5"
            style={{ borderBottom: `1px solid ${card.hairlineColor}` }}
          >
            <span className="font-mono text-[11px] font-medium uppercase tracking-[0.2em] opacity-75">
              {card.category}
            </span>
            <span
              className="rounded-full px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
              style={{ border: `1px solid ${card.hairlineColor}` }}
            >
              {card.rightLabel}
            </span>
          </div>

          {/* 2-Column Content-Rich Layout */}
          <div className="relative z-10 my-auto grid grid-cols-1 items-center gap-8 py-6 lg:grid-cols-12 lg:gap-12">
            {/* Left: Number + Editorial Copy + Pills */}
            <div className="flex flex-col justify-between lg:col-span-5">
              <span className="block text-6xl font-semibold leading-none tracking-tighter sm:text-7xl lg:text-8xl">
                {card.number}
              </span>
              <h3 className="mt-6 text-2xl font-bold tracking-tight sm:text-3xl lg:text-4xl">
                {card.title}
              </h3>
              <p className="mt-3.5 text-sm leading-relaxed opacity-80 sm:text-base">
                {card.description}
              </p>
              <div className="mt-7 flex flex-wrap gap-2">
                {card.pills.map((pill) => (
                  <span
                    key={pill}
                    className="rounded-full px-3.5 py-1.5 text-xs font-medium"
                    style={{
                      backgroundColor: card.pillBackground,
                      color: card.pillTextColor,
                    }}
                  >
                    {pill}
                  </span>
                ))}
              </div>
            </div>

            {/* Right: Interactive Futuristic DLink UI / Graph */}
            <div className="lg:col-span-7">{card.renderPreview(onGetStarted)}</div>
          </div>
        </motion.article>
      </div>
    </div>
  );
};

interface StickyStackingShowcaseProps {
  sectionRef: React.RefObject<HTMLElement | null>;
  onGetStarted?: () => void;
}

export const StickyStackingShowcase: React.FC<StickyStackingShowcaseProps> = ({
  sectionRef,
  onGetStarted,
}) => {
  const wrapperRef0 = useRef<HTMLDivElement>(null);
  const wrapperRef1 = useRef<HTMLDivElement>(null);
  const wrapperRef2 = useRef<HTMLDivElement>(null);
  const wrapperRef3 = useRef<HTMLDivElement>(null);
  const wrapperRefs = [wrapperRef0, wrapperRef1, wrapperRef2, wrapperRef3];
  const prefersReducedMotion = useReducedMotion();

  const { scrollYProgress: sectionProgress } = useScroll({
    target: sectionRef,
    offset: ['start 85%', 'end 20%'],
  });

  const headerTextColor = useTransform(
    sectionProgress,
    [0, 0.04, 0.09, 0.86, 0.94, 1],
    prefersReducedMotion
      ? ['#0A0A0A', '#0A0A0A', '#0A0A0A', '#0A0A0A', '#0A0A0A', '#0A0A0A']
      : ['#FFFFFF', '#A1A1AA', '#0A0A0A', '#0A0A0A', '#A1A1AA', '#FFFFFF']
  );

  const headerSubColor = useTransform(
    sectionProgress,
    [0, 0.04, 0.09, 0.86, 0.94, 1],
    prefersReducedMotion
      ? ['#52525B', '#52525B', '#52525B', '#52525B', '#52525B', '#52525B']
      : ['#A1A1AA', '#71717A', '#52525B', '#52525B', '#71717A', '#A1A1AA']
  );

  return (
    <section
      ref={sectionRef}
      id="how-dlink-works"
      className="relative w-full bg-transparent overflow-x-clip px-4 pt-10 pb-0 sm:px-6 md:pt-14 md:pb-0"
    >
      <div className="mx-auto max-w-7xl">
        {/* Eyebrow Row */}
        <motion.div
          style={{ color: headerSubColor }}
          className="flex items-center justify-between border-b border-current/15 pb-4 font-mono text-xs uppercase tracking-widest"
        >
          <span>(04)</span>
          <span>HOW DLINK WORKS</span>
        </motion.div>

        {/* 2-Column Editorial Top Row */}
        <div className="mt-8 grid grid-cols-1 items-end gap-6 md:mt-10 md:grid-cols-12 md:gap-10">
          <div className="md:col-span-7">
            <motion.h2
              style={{ color: headerTextColor }}
              className="text-4xl font-bold leading-[1.04] tracking-tight sm:text-5xl md:text-6xl"
            >
              A calm space for{' '}
              <span
                style={{
                  background:
                    'linear-gradient(135deg, #F87171 0%, #DC2626 55%, #7F1D1D 100%)',
                  WebkitBackgroundClip: 'text',
                  WebkitTextFillColor: 'transparent',
                  fontStyle: 'normal',
                }}
              >
                real
              </span>{' '}
              campus life.
            </motion.h2>
          </div>
          <div className="md:col-span-5 md:justify-self-end">
            <motion.p
              style={{ color: headerSubColor }}
              className="max-w-sm text-sm leading-relaxed md:text-base"
            >
              Four core spaces, one verified student network. No algorithms, no
              clutter, no outsiders.
            </motion.p>
          </div>
        </div>

        {/* 4 Full-Viewport Content-Rich Sticky Stacking Cards (~540vh runway) */}
        <div className="relative mt-12 min-h-[540vh] pb-0 sm:mt-14 md:pb-0">
          {STACKING_CARDS.map((card, index) => (
            <StickyCard
              key={card.number}
              card={card}
              index={index}
              total={STACKING_CARDS.length}
              wrapperRef={wrapperRefs[index]}
              nextWrapperRef={wrapperRefs[index + 1]}
              prefersReducedMotion={prefersReducedMotion}
              onGetStarted={onGetStarted}
            />
          ))}
        </div>
      </div>
    </section>
  );
};
