import React from 'react';
import { CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import { cn } from '../utils/cn';

export interface ToastMessage {
  id: string;
  text: string;
  tone?: 'success' | 'info' | 'warning';
}

export const ToastBanner: React.FC<{
  toast: ToastMessage | null;
  onDismiss: () => void;
}> = ({ toast, onDismiss }) => {
  if (!toast) return null;

  const Icon =
    toast.tone === 'warning'
      ? ShieldAlert
      : toast.tone === 'info'
        ? Info
        : CheckCircle2;

  return (
    <div className="pointer-events-none fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 w-max max-w-[calc(100vw-2rem)] md:bottom-6 md:max-w-sm z-50 animate-fade-up">
      <div
        onClick={onDismiss}
        className={cn(
          'pointer-events-auto flex items-center gap-2 rounded-full md:rounded-xl border px-3.5 py-2 md:px-4 md:py-2.5 text-xs md:text-sm font-medium shadow-md md:shadow-lg cursor-pointer bg-white/95 backdrop-blur-sm',
          toast.tone === 'warning'
            ? 'border-[#E9D7CE] text-[#8E593E]'
            : 'border-[#D5DFD7] text-[#20211F]'
        )}
      >
        <Icon
          className={cn(
            'h-3.5 w-3.5 md:h-4 md:w-4 shrink-0',
            toast.tone === 'warning' ? 'text-[#A56F52]' : 'text-[#526457]'
          )}
        />
        <span className="truncate leading-snug">{toast.text}</span>
      </div>
    </div>
  );
};
