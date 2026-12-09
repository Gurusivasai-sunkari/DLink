import React from 'react';

interface DLinkLogoProps {
  compact?: boolean;
  showTagline?: boolean;
}

export const DLinkLogo: React.FC<DLinkLogoProps> = ({ compact = false, showTagline = false }) => {
  return (
    <div className="flex items-center gap-2.5 select-none">
      <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#1E3A8A] to-[#1E40AF] shadow-xs">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <path
            d="M7 6.5H11.5C15.0899 6.5 18 9.41015 18 13C18 16.5899 15.0899 19.5 11.5 19.5H7V6.5Z"
            stroke="white"
            strokeWidth="2.3"
            strokeLinejoin="round"
          />
          <circle cx="11.5" cy="13" r="2.2" fill="white" />
          <path
            d="M17.5 5.5L20 3"
            stroke="#BFDBFE"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <circle cx="20" cy="3" r="1.3" fill="#EFF6FF" />
        </svg>
      </div>
      {!compact && (
        <div className="leading-tight">
          <span className="font-display text-lg font-bold tracking-tight text-[#0F172A]">
            DLink
          </span>
          {showTagline && (
            <p className="text-[11px] font-medium text-[#64748B]">
              Your Campus. Your Connection.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
