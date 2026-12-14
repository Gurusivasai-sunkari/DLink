"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, ChevronDown } from "lucide-react";

export interface GlassSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface GlassSelectProps {
  label?: string;
  placeholder?: string;
  options: GlassSelectOption[];
  value: string | null | undefined;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  size?: "sm" | "md";
  className?: string;
}

export default function GlassSelect({
  label,
  placeholder = "Select...",
  options,
  value,
  onValueChange,
  disabled = false,
  size = "sm",
  className = "",
}: GlassSelectProps) {
  const [open, setOpen] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxId = useId();
  const prefersReducedMotion = useReducedMotion();

  const selected = options.find((opt) => opt.value === value) ?? null;

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent | TouchEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown, { passive: true });
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const toggleOpen = () => {
    if (disabled) return;
    if (!open && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      setAlignRight(rect.left > window.innerWidth * 0.55);
    }
    setOpen((prev) => !prev);
  };

  const triggerHeight = size === "md" ? "h-10 px-3.5 text-[13.5px]" : "h-8.5 px-3 text-[12.5px]";

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`}>
      {label && (
        <span className="mb-1 block text-[11px] font-semibold tracking-wide text-[#71717A]">
          {label}
        </span>
      )}

      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        onClick={toggleOpen}
        className={`group inline-flex w-full items-center justify-between gap-2 rounded-full border transition-all duration-150 ${triggerHeight} ${
          open
            ? "border-[#3F4E42]/45 bg-white text-[#18181B] shadow-[0_2px_10px_rgba(24,24,27,0.06)]"
            : "border-black/[0.10] bg-[#FAF9F6] text-[#18181B] hover:border-black/[0.20] hover:bg-white"
        } ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
      >
        <span className={`truncate ${selected ? "font-medium text-[#18181B]" : "text-[#71717A]"}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown
          className={`size-3.5 shrink-0 transition-transform duration-200 ${
            open ? "rotate-180 text-[#3F4E42]" : "text-[#71717A]"
          }`}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            id={listboxId}
            role="listbox"
            initial={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scaleY: 0.86, scaleX: 0.95, y: -4 }
            }
            animate={{ opacity: 1, scaleY: 1, scaleX: 1, y: 0 }}
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scaleY: 0.9, scaleX: 0.97, y: -3 }
            }
            transition={{
              type: "spring",
              stiffness: 440,
              damping: 30,
              mass: 0.65,
            }}
            style={{ transformOrigin: alignRight ? "top right" : "top left" }}
            className={`absolute top-[calc(100%+6px)] z-50 min-w-full w-max max-w-[250px] overflow-hidden rounded-2xl border border-black/[0.09] bg-white/95 p-1 shadow-[0_14px_34px_rgba(24,24,27,0.11)] backdrop-blur-xl ${
              alignRight ? "right-0" : "left-0"
            }`}
          >
            {/* Subtle liquid bridge highlight at top edge */}
            <div
              aria-hidden="true"
              className="mx-auto mb-0.5 h-[2px] w-7 rounded-full bg-[#3F4E42]/20"
            />
            <div className="max-h-56 overflow-y-auto overscroll-contain py-0.5">
              {options.map((opt, idx) => {
                const isSelected = opt.value === value;
                return (
                  <motion.button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    initial={prefersReducedMotion ? false : { opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: 0.16,
                      delay: prefersReducedMotion ? 0 : Math.min(idx * 0.022, 0.18),
                      ease: "easeOut",
                    }}
                    onClick={() => {
                      if (opt.disabled) return;
                      onValueChange(opt.value);
                      setOpen(false);
                      triggerRef.current?.focus();
                    }}
                    className={`flex w-full items-center justify-between gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-[12.5px] transition-colors ${
                      opt.disabled
                        ? "cursor-not-allowed text-[#A1A1AA]"
                        : isSelected
                          ? "bg-[#3F4E42]/10 font-semibold text-[#18181B]"
                          : "cursor-pointer font-medium text-[#3F3F46] hover:bg-[#F5F3EE] hover:text-[#18181B]"
                    }`}
                  >
                    <span className="truncate">{opt.label}</span>
                    {isSelected && <Check className="size-3.5 shrink-0 text-[#3F4E42]" />}
                  </motion.button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
