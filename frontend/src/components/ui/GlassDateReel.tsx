import React, { useEffect, useMemo, useRef } from 'react';

interface GlassDateReelProps {
  value: string; // YYYY-MM-DD
  onChange: (value: string) => void;
  containerRef?: React.Ref<HTMLDivElement>;
  onEnterPress?: () => void;
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const YEARS = Array.from({ length: 2010 - 1995 + 1 }, (_, i) => 1995 + i);
const ITEM_HEIGHT = 34;

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function parseDateParts(value: string): { day: number; month: number; year: number } {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    const y = Math.min(2010, Math.max(1995, Number(match[1])));
    const m = Math.min(11, Math.max(0, Number(match[2]) - 1));
    const maxD = daysInMonth(y, m);
    const d = Math.min(maxD, Math.max(1, Number(match[3])));
    return { day: d, month: m, year: y };
  }
  return { day: 15, month: 5, year: 2004 };
}

function formatDateParts(year: number, month: number, day: number): string {
  const mm = String(month + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

interface ReelColumnProps<T extends string | number> {
  ariaLabel: string;
  items: T[];
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
}

function ReelColumn<T extends string | number>({
  ariaLabel,
  items,
  selectedIndex,
  onSelectIndex,
}: ReelColumnProps<T>) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollTimer = useRef<number | null>(null);
  const programmatic = useRef(false);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const targetTop = selectedIndex * ITEM_HEIGHT;
    if (Math.abs(el.scrollTop - targetTop) > 2) {
      programmatic.current = true;
      el.scrollTo({ top: targetTop, behavior: 'smooth' });
      const t = window.setTimeout(() => {
        programmatic.current = false;
      }, 220);
      return () => window.clearTimeout(t);
    }
  }, [selectedIndex]);

  const handleScroll = () => {
    if (programmatic.current) return;
    if (scrollTimer.current) window.clearTimeout(scrollTimer.current);
    scrollTimer.current = window.setTimeout(() => {
      const el = listRef.current;
      if (!el) return;
      const idx = Math.min(
        items.length - 1,
        Math.max(0, Math.round(el.scrollTop / ITEM_HEIGHT))
      );
      if (idx !== selectedIndex) {
        onSelectIndex(idx);
      }
    }, 80);
  };

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label={ariaLabel}
      onScroll={handleScroll}
      className="relative z-10 h-[102px] flex-1 overflow-y-auto no-scrollbar snap-y snap-mandatory"
      style={{ scrollBehavior: 'smooth' }}
    >
      <div style={{ height: ITEM_HEIGHT }} aria-hidden="true" />
      {items.map((item, idx) => {
        const active = idx === selectedIndex;
        return (
          <button
            key={String(item)}
            type="button"
            role="option"
            aria-selected={active}
            onClick={() => onSelectIndex(idx)}
            className={`flex h-[34px] w-full snap-center items-center justify-center text-[13.5px] transition-all cursor-pointer select-none ${
              active
                ? 'font-semibold text-[#18181B] scale-100'
                : 'font-normal text-[#71717A]/75 scale-95 hover:text-[#18181B]'
            }`}
          >
            {item}
          </button>
        );
      })}
      <div style={{ height: ITEM_HEIGHT }} aria-hidden="true" />
    </div>
  );
}

export const GlassDateReel: React.FC<GlassDateReelProps> = ({
  value,
  onChange,
  containerRef,
  onEnterPress,
}) => {
  const { day, month, year } = useMemo(() => parseDateParts(value), [value]);

  useEffect(() => {
    if (!value) {
      onChange(formatDateParts(year, month, day));
    }
  }, [value, year, month, day, onChange]);

  const days = useMemo(() => {
    const count = daysInMonth(year, month);
    return Array.from({ length: count }, (_, i) => String(i + 1).padStart(2, '0'));
  }, [year, month]);

  const updateDate = (nextYear: number, nextMonth: number, nextDay: number) => {
    const clampedDay = Math.min(daysInMonth(nextYear, nextMonth), Math.max(1, nextDay));
    onChange(formatDateParts(nextYear, nextMonth, clampedDay));
  };

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && onEnterPress) {
          e.preventDefault();
          onEnterPress();
        }
      }}
      className="rounded-2xl border border-black/[0.12] bg-[#FAF9F6] px-3 py-2.5 outline-none focus:border-[#3F4E42] transition-colors"
    >
      <div className="mb-1.5 flex items-center justify-between px-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#71717A]">
          DOB
        </span>
        <span className="text-[11.5px] font-medium text-[#3F4E42]">
          {String(day).padStart(2, '0')} {MONTHS[month]} {year}
        </span>
      </div>

      <div className="relative flex items-center overflow-hidden rounded-xl">
        {/* Center selection band */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 h-[34px] rounded-lg border-y border-[#3F4E42]/20 bg-[#3F4E42]/[0.08]"
        />
        {/* Top/bottom fade masks */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-20 h-7 bg-gradient-to-b from-[#FAF9F6] via-[#FAF9F6]/70 to-transparent"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-7 bg-gradient-to-t from-[#FAF9F6] via-[#FAF9F6]/70 to-transparent"
        />

        <ReelColumn
          ariaLabel="Day"
          items={days}
          selectedIndex={Math.min(days.length - 1, day - 1)}
          onSelectIndex={(idx) => updateDate(year, month, idx + 1)}
        />
        <ReelColumn
          ariaLabel="Month"
          items={MONTHS}
          selectedIndex={month}
          onSelectIndex={(idx) => updateDate(year, idx, day)}
        />
        <ReelColumn
          ariaLabel="Year"
          items={YEARS}
          selectedIndex={Math.max(0, YEARS.indexOf(year))}
          onSelectIndex={(idx) => updateDate(YEARS[idx], month, day)}
        />
      </div>
    </div>
  );
};

export default GlassDateReel;
