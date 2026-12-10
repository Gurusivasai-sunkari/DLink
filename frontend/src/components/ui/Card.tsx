import React from 'react';
import { cn } from '../../utils/cn';

interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const PADDING_CLASSES = {
  none: '',
  sm: 'p-3.5',
  md: 'p-4 sm:p-5',
  lg: 'p-5 sm:p-6',
};

export const Card: React.FC<CardProps> = ({
  interactive = false,
  padding = 'md',
  className,
  children,
  ...props
}) => (
  <div
    className={cn(
      'rounded-2xl border border-[#E7E3DC] bg-white shadow-[0_1px_2px_rgba(32,33,31,0.03)]',
      interactive && 'transition duration-150 hover:border-[#D4CFC5] hover:shadow-[0_4px_14px_rgba(32,33,31,0.05)]',
      PADDING_CLASSES[padding],
      className
    )}
    {...props}
  >
    {children}
  </div>
);
