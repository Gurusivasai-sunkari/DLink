import React from 'react';
import { motion } from 'framer-motion';

interface LiquidCheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
  buttonRef?: React.Ref<HTMLButtonElement>;
  onEnterPress?: () => void;
}

export const LiquidCheckbox: React.FC<LiquidCheckboxProps> = ({
  checked,
  onChange,
  children,
  buttonRef,
  onEnterPress,
}) => {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-black/[0.06] bg-[#F7F5F0] px-3.5 py-3 text-xs text-[#52525B]">
      <button
        ref={buttonRef}
        type="button"
        role="checkbox"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && onEnterPress) {
            e.preventDefault();
            onEnterPress();
          }
        }}
        className="mt-0.5 shrink-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#3F4E42]/40 rounded-[6px]"
      >
        <motion.span
          animate={{
            scale: checked ? [0.85, 1.08, 1] : 1,
            backgroundColor: checked ? '#3F4E42' : '#FFFFFF',
            borderColor: checked ? '#3F4E42' : 'rgba(24,24,27,0.22)',
          }}
          transition={{ type: 'spring', stiffness: 460, damping: 24 }}
          className="flex h-5 w-5 items-center justify-center rounded-[6px] border shadow-2xs"
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 14 14"
            fill="none"
            aria-hidden="true"
          >
            <motion.path
              d="M2.5 7.5L5.5 10.5L11.5 3.5"
              stroke="#FFFFFF"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={false}
              animate={{
                pathLength: checked ? 1 : 0,
                opacity: checked ? 1 : 0,
              }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
            />
          </svg>
        </motion.span>
      </button>
      <div
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('button, a')) return;
          onChange(!checked);
        }}
        className="flex-1 leading-relaxed cursor-pointer select-none"
      >
        {children}
      </div>
    </div>
  );
};

export default LiquidCheckbox;
