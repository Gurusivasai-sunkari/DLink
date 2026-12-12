import React, { useState } from 'react';
import { cn } from '../../utils/cn';

interface DoorLeaveButtonProps {
  communityName: string;
  onConfirmLeave: () => Promise<void> | void;
  className?: string;
}

export const DoorLeaveButton: React.FC<DoorLeaveButtonProps> = ({
  communityName,
  onConfirmLeave,
  className,
}) => {
  const [confirming, setConfirming] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    if (leaving) return;
    setLeaving(true);
    setError(null);
    try {
      await onConfirmLeave();
      setConfirming(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to leave community.');
    } finally {
      setLeaving(false);
    }
  };

  return (
    <div className={cn('relative inline-flex flex-col items-end', className)}>
      <div
        className={cn(
          'inline-flex items-center overflow-hidden rounded-full border shadow-xs transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
          confirming
            ? 'border-rose-200 bg-white/95 px-1.5 py-1 gap-1.5 max-w-[230px]'
            : 'border-white/60 bg-white/90 hover:bg-rose-50 max-w-[44px]'
        )}
      >
        {!confirming ? (
          <button
            type="button"
            onClick={() => {
              setError(null);
              setConfirming(true);
            }}
            aria-label={`Leave ${communityName}`}
            title="Leave community"
            className="flex h-11 w-11 items-center justify-center rounded-full text-[#52525B] hover:text-rose-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40 transition-colors cursor-pointer"
          >
            {/* Door-with-exit-arrow SVG */}
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
          </button>
        ) : (
          <div className="flex items-center gap-1.5 px-1">
            <button
              type="button"
              disabled={leaving}
              onClick={handleConfirm}
              className="min-h-[36px] rounded-full bg-rose-600 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              {leaving ? 'Leaving...' : 'Leave'}
            </button>
            <button
              type="button"
              disabled={leaving}
              onClick={() => {
                setError(null);
                setConfirming(false);
              }}
              className="min-h-[36px] rounded-full bg-black/[0.06] px-3 py-1 text-xs font-semibold text-[#18181B] hover:bg-black/[0.1] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              Cancel
            </button>
          </div>
        )}
      </div>

      {error && (
        <p
          role="alert"
          className="mt-1.5 rounded-lg bg-rose-50 border border-rose-200 px-2.5 py-1 text-[11px] font-medium text-rose-700 shadow-xs"
        >
          {error}
        </p>
      )}
    </div>
  );
};

export default DoorLeaveButton;
