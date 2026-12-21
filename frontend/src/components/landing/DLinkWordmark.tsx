import React from 'react';

interface DLinkWordmarkProps {
  text?: 'DLink' | 'Link';
  tilted?: boolean;
  className?: string;
}

/**
 * Restored pre-V3 bold sans DLink wordmark (no decorative script).
 */
export const DLinkWordmark: React.FC<DLinkWordmarkProps> = ({
  text = 'DLink',
  className = '',
}) => {
  return (
    <span
      className={`inline-block font-extrabold normal-case tracking-[-0.03em] text-[#03594E] select-none ${className}`}
      style={{
        fontFamily: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif",
        lineHeight: 1.05,
        verticalAlign: 'baseline',
      }}
    >
      {text}
    </span>
  );
};
