import React from 'react';

interface DLinkLogoProps {
  compact?: boolean;
  showTagline?: boolean;
}

export const DLinkLogo: React.FC<DLinkLogoProps> = ({ compact = false, showTagline = false }) => {
  return (
    <div className="flex items-center gap-2.5 select-none">
      <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 via-indigo-600 to-violet-600 shadow-sm shadow-indigo-600/20">
        <svg
          width="20"
          height="20"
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
            stroke="#C7D2FE"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <circle cx="20" cy="3" r="1.3" fill="#E0E7FF" />
        </svg>
      </div>
      {!compact && (
        <div className="leading-tight">
          <div className="flex items-center gap-1.5">
            <span className="font-display text-lg font-bold tracking-tight text-[#17171B]">
              DLink
            </span>
            <span className="rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-100">
              CAMPUS
            </span>
          </div>
          {showTagline && (
            <p className="text-[11px] font-medium text-[#7E7E8F]">
              Your Campus. Your Connection.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
