import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ArrowRight, Check, Loader2 } from 'lucide-react';

interface GlassActionButtonProps {
  status: 'idle' | 'loading' | 'success';
  disabled?: boolean;
  type?: 'button' | 'submit';
  onClick?: () => void;
}

export const GlassActionButton: React.FC<GlassActionButtonProps> = ({
  status,
  disabled = false,
  type = 'submit',
  onClick,
}) => {
  const isBusy = status === 'loading' || status === 'success';

  return (
    <motion.button
      type={type}
      disabled={disabled || isBusy}
      onClick={onClick}
      whileTap={isBusy ? undefined : { scale: 0.985 }}
      className="group relative flex h-[50px] w-full items-center justify-center overflow-hidden rounded-2xl bg-[#18181B] px-5 text-[15px] font-semibold text-white shadow-[0_8px_24px_rgba(24,24,27,0.16)] transition-colors hover:bg-[#27272A] disabled:opacity-75 cursor-pointer"
    >
      {/* Expanding electric-lime / olive radial sweep on success */}
      <AnimatePresence>
        {status === 'success' && (
          <motion.span
            aria-hidden="true"
            initial={{ scale: 0, opacity: 0.9 }}
            animate={{ scale: 18, opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-none absolute h-8 w-8 rounded-full"
            style={{
              background:
                'radial-gradient(circle, #B8FF3B 0%, #65A30D 45%, #3F4E42 100%)',
            }}
          />
        )}
      </AnimatePresence>

      <span className="relative z-10 flex items-center justify-center gap-2.5">
        <AnimatePresence mode="wait" initial={false}>
          {status === 'loading' && (
            <motion.span
              key="loading"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="flex items-center gap-2"
            >
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Creating Profile...</span>
            </motion.span>
          )}

          {status === 'success' && (
            <motion.span
              key="success"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              className="flex items-center gap-2 text-white"
            >
              <Check className="h-4 w-4 stroke-[2.5]" />
              <span>Welcome to DLink</span>
            </motion.span>
          )}

          {status === 'idle' && (
            <motion.span
              key="idle"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="flex items-center gap-2.5"
            >
              <span>Complete Registration</span>
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/14 transition-transform duration-200 group-hover:translate-x-0.5 group-active:scale-75">
                <ArrowRight className="h-3.5 w-3.5" />
              </span>
            </motion.span>
          )}
        </AnimatePresence>
      </span>
    </motion.button>
  );
};

export default GlassActionButton;
