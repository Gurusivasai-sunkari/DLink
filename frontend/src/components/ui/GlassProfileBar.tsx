"use client";

import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, Ban } from "lucide-react";

export interface GlassProfileBarProps {
  userName: string;
  isBlocked?: boolean;
  onBack: () => void;
  onBlock: () => void;
}

export default function GlassProfileBar({
  userName,
  isBlocked = false,
  onBack,
  onBlock,
}: GlassProfileBarProps) {
  const [backOpen, setBackOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const prefersReducedMotion = useReducedMotion();

  const spring = prefersReducedMotion
    ? { duration: 0 }
    : { type: "spring" as const, stiffness: 420, damping: 28, mass: 0.65 };

  return (
    <div
      role="region"
      aria-label={`${userName} profile actions`}
      className="flex w-full items-center justify-between gap-2.5 px-3 pt-2 pb-3 sm:justify-start sm:px-0"
    >
      {/* 1. Dark Glass Back Pill */}
      <motion.button
        type="button"
        aria-label="Back"
        onClick={onBack}
        onMouseEnter={() => setBackOpen(true)}
        onMouseLeave={() => setBackOpen(false)}
        onFocus={() => setBackOpen(true)}
        onBlur={() => setBackOpen(false)}
        onTouchStart={() => setBackOpen(true)}
        whileHover={prefersReducedMotion ? undefined : { scale: 1.03 }}
        whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
        transition={spring}
        className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#18181B] px-3 text-white shadow-[0_6px_18px_rgba(24,24,27,0.18)] outline-none focus-visible:ring-2 focus-visible:ring-[#3F4E42]"
      >
        <ArrowLeft className="size-4 shrink-0" />
        <span
          className={`overflow-hidden whitespace-nowrap text-[13px] font-semibold transition-all duration-200 ease-out ${
            backOpen ? "ml-1.5 max-w-[64px] opacity-100" : "max-w-0 opacity-0"
          }`}
        >
          Back
        </span>
      </motion.button>

      {/* 2. Frosted White Glass Name Pill */}
      <motion.div
        layout={!prefersReducedMotion}
        transition={spring}
        className="flex h-10 min-w-0 flex-1 items-center justify-center rounded-full border border-black/[0.08] bg-white/90 px-4 shadow-[0_6px_20px_rgba(24,24,27,0.06)] backdrop-blur-xl sm:min-w-[190px] sm:max-w-[320px] sm:flex-initial"
      >
        <span className="truncate text-[14.5px] font-bold tracking-tight text-[#18181B]">
          {userName}
        </span>
      </motion.div>

      {/* 3. Clear Glass Block Pill */}
      <motion.button
        type="button"
        aria-label={isBlocked ? "Unblock user" : "Block user"}
        onClick={onBlock}
        onMouseEnter={() => setBlockOpen(true)}
        onMouseLeave={() => setBlockOpen(false)}
        onFocus={() => setBlockOpen(true)}
        onBlur={() => setBlockOpen(false)}
        onTouchStart={() => setBlockOpen(true)}
        whileHover={prefersReducedMotion ? undefined : { scale: 1.03 }}
        whileTap={prefersReducedMotion ? undefined : { scale: 0.96 }}
        transition={spring}
        className={`inline-flex h-10 shrink-0 cursor-pointer items-center justify-center rounded-full border px-3 backdrop-blur-md transition-colors outline-none focus-visible:ring-2 focus-visible:ring-red-400 ${
          isBlocked
            ? "border-red-300 bg-red-600 text-white shadow-[0_6px_18px_rgba(220,38,38,0.22)]"
            : "border-black/[0.10] bg-white/50 text-[#DC2626] shadow-[inset_0_1px_0_rgba(255,255,255,0.75),0_4px_14px_rgba(24,24,27,0.05)] hover:border-red-200 hover:bg-red-50/80"
        }`}
      >
        <Ban className="size-4 shrink-0" />
        <span
          className={`overflow-hidden whitespace-nowrap text-[13px] font-semibold transition-all duration-200 ease-out ${
            blockOpen || isBlocked
              ? "ml-1.5 max-w-[72px] opacity-100"
              : "max-w-0 opacity-0"
          }`}
        >
          {isBlocked ? "Blocked" : "Block"}
        </span>
      </motion.button>
    </div>
  );
}
