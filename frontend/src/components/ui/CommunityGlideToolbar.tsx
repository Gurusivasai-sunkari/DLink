/* eslint-disable */
"use client";

import { useEffect, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

export type CommunityTabKey = "posts" | "announcements" | "chat" | "about" | "members";

export interface GlideTabItem {
  id: CommunityTabKey;
  label: string;
  badge?: boolean;
}

interface CommunityGlideToolbarProps {
  items: GlideTabItem[];
  activeId: CommunityTabKey;
  onSelect: (id: CommunityTabKey) => void;
}

function TabIcon({ id }: { id: CommunityTabKey }) {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="block shrink-0 pointer-events-none"
    >
      {id === "posts" && (
        <>
          <rect x="4" y="3" width="16" height="18" rx="3" />
          <path d="M8 8h8M8 12h8M8 16h5" />
        </>
      )}
      {id === "announcements" && (
        <>
          <path d="M3 11v2a1 1 0 0 0 1 1h2l4.5 3.5a.8.8 0 0 0 1.3-.6V7.1a.8.8 0 0 0-1.3-.6L6 10H4a1 1 0 0 0-1 1Z" />
          <path d="M16 9.5a4 4 0 0 1 0 5" />
          <path d="M18.8 7a7.5 7.5 0 0 1 0 10" />
        </>
      )}
      {id === "chat" && (
        <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
      )}
      {id === "about" && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 16v-4" />
          <path d="M12 8h.01" />
        </>
      )}
      {id === "members" && (
        <>
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </>
      )}
    </svg>
  );
}

export default function CommunityGlideToolbar({
  items,
  activeId,
  onSelect,
}: CommunityGlideToolbarProps) {
  const [hoveredId, setHoveredId] = useState<CommunityTabKey | null>(null);
  const [touchedId, setTouchedId] = useState<CommunityTabKey | null>(null);
  const [isTouchDevice, setIsTouchDevice] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(pointer: coarse)");
    const update = () => setIsTouchDevice(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const handlePointerEnter = (id: CommunityTabKey) => (e: ReactPointerEvent) => {
    if (e.pointerType === "touch") return;
    setHoveredId(id);
  };

  const handlePointerLeave = (e: ReactPointerEvent) => {
    if (e.pointerType === "touch") return;
    setHoveredId(null);
  };

  const handlePointerDown = (id: CommunityTabKey) => (e: ReactPointerEvent) => {
    if (e.pointerType === "touch") {
      setIsTouchDevice(true);
      setTouchedId(id);
    }
  };

  const handleTouchStart = (id: CommunityTabKey) => () => {
    setIsTouchDevice(true);
    setTouchedId(id);
  };

  return (
    <div
      role="tablist"
      aria-label="Community sections"
      className="w-full flex items-center justify-start gap-1.5 bg-transparent border-0 shadow-none p-0 select-none"
      onPointerLeave={() => setHoveredId(null)}
    >
      {items.map((it) => {
        const isActive = activeId === it.id;
        const isExpanded = isTouchDevice
          ? isActive || touchedId === it.id
          : hoveredId === it.id;

        return (
          <button
            key={it.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            aria-label={it.label}
            onPointerEnter={handlePointerEnter(it.id)}
            onPointerLeave={handlePointerLeave}
            onPointerDown={handlePointerDown(it.id)}
            onPointerCancel={() => setTouchedId(null)}
            onTouchStart={handleTouchStart(it.id)}
            onTouchCancel={() => setTouchedId(null)}
            onFocus={() => setHoveredId(it.id)}
            onBlur={() => setHoveredId(null)}
            onClick={() => {
              setTouchedId(null);
              onSelect(it.id);
            }}
            className={`relative inline-flex h-8 shrink-0 items-center justify-center rounded-full px-2 text-xs font-medium transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#3F4E42]/40 ${
              isActive
                ? "bg-[#3F4E42]/10 text-[#18181B]"
                : "bg-transparent text-[#71717A] hover:bg-black/[0.04] hover:text-[#18181B]"
            }`}
          >
            <TabIcon id={it.id} />
            <span
              className={`overflow-hidden whitespace-nowrap transition-all duration-200 ease-out ${
                isExpanded
                  ? "max-w-[120px] opacity-100 ml-1.5 pr-0.5"
                  : "max-w-0 opacity-0 ml-0"
              }`}
            >
              {it.label}
            </span>
            {it.badge && (
              <span
                aria-hidden="true"
                className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[#65A30D]"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
