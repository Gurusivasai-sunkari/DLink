import React from 'react';
import { Button } from './Button';

interface EmptyStateProps {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
}) => (
  <div className="rounded-2xl border border-[#E7E3DC] bg-white px-6 py-10 text-center">
    {Icon && (
      <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl border border-[#E7E3DC] bg-[#F5F2EC] text-[#526457]">
        <Icon className="h-5 w-5" />
      </div>
    )}
    <p className="font-display text-sm font-bold text-[#20211F]">{title}</p>
    <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-[#77766F]">
      {description}
    </p>
    {actionLabel && onAction && (
      <div className="mt-4">
        <Button variant="primary" size="sm" onClick={onAction}>
          {actionLabel}
        </Button>
      </div>
    )}
  </div>
);
