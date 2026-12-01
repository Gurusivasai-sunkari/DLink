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
    <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-sm animate-fade-up">
      <div
        onClick={onDismiss}
        className={cn(
          'flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium shadow-lg cursor-pointer bg-white',
          toast.tone === 'warning'
            ? 'border-amber-200 text-amber-900'
            : 'border-indigo-200 text-[#17171B]'
        )}
      >
        <Icon
          className={cn(
            'h-4 w-4 shrink-0',
            toast.tone === 'warning' ? 'text-amber-600' : 'text-indigo-600'
          )}
        />
        <span>{toast.text}</span>
      </div>
    </div>
  );
};
