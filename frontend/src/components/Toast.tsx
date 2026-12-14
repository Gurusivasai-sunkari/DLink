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
    <div className="pointer-events-none fixed bottom-24 left-4 right-28 md:bottom-6 md:left-1/2 md:right-auto md:-translate-x-1/2 md:w-full md:max-w-sm z-50 animate-fade-up">
      <div
        onClick={onDismiss}
        className={cn(
          'pointer-events-auto flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium shadow-lg cursor-pointer bg-white',
          toast.tone === 'warning'
            ? 'border-[#E9D7CE] text-[#8E593E]'
            : 'border-[#D5DFD7] text-[#20211F]'
        )}
      >
        <Icon
          className={cn(
            'h-4 w-4 shrink-0',
            toast.tone === 'warning' ? 'text-[#A56F52]' : 'text-[#526457]'
          )}
        />
        <span>{toast.text}</span>
      </div>
    </div>
  );
};
