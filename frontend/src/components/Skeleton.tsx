import React from 'react';
import { cn } from '../utils/cn';

export const SkeletonLine: React.FC<{ className?: string }> = ({ className }) => (
  <div className={cn('skeleton-shimmer rounded-md', className)} aria-hidden="true" />
);

export const PostSkeleton: React.FC = () => (
  <div className="rounded-2xl border border-[#E5E9F0] bg-white p-4 sm:p-5 space-y-3">
    <div className="flex items-center gap-3">
      <div className="skeleton-shimmer h-9 w-9 rounded-full shrink-0" />
      <div className="space-y-1.5 flex-1">
        <SkeletonLine className="h-3.5 w-32" />
        <SkeletonLine className="h-2.5 w-44" />
      </div>
    </div>
    <SkeletonLine className="h-4 w-3/4" />
    <SkeletonLine className="h-3 w-full" />
    <SkeletonLine className="h-3 w-5/6" />
    <div className="flex gap-3 pt-2">
      <SkeletonLine className="h-7 w-16 rounded-full" />
      <SkeletonLine className="h-7 w-16 rounded-full" />
      <SkeletonLine className="h-7 w-16 rounded-full" />
    </div>
  </div>
);
