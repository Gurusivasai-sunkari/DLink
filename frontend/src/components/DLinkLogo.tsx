import React from 'react';

interface DLinkLogoProps {
  compact?: boolean;
  showCampusTag?: boolean;
}

export const DLinkLogo: React.FC<DLinkLogoProps> = ({
  compact = false,
  showCampusTag = true,
}) => {
  return (
    <div className="flex items-center gap-2.5 select-none">
      <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#20211F] shadow-xs">
        <svg
          width="17"
          height="17"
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
        </svg>
      </div>
      {!compact && (
        <div className="flex items-center gap-1.5 leading-none">
          <span className="font-display text-lg font-extrabold tracking-tight text-[#20211F]">
            DLink
          </span>
          {showCampusTag && (
            <span className="rounded-md border border-[#E7E3DC] bg-[#F5F2EC] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-[#526457]">
              CAMPUS
            </span>
          )}
        </div>
      )}
    </div>
  );
};
