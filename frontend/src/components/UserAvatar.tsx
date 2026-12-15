import React, { useEffect, useState } from 'react';
import { getAvatarLabel, getAvatarUrl } from '../constants/avatars';
import { cn } from '../utils/cn';

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const SIZE_CLASSES: Record<AvatarSize, string> = {
  xs: 'h-7 w-7 text-[11px]',
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-14 w-14 text-base',
  xl: 'h-16 w-16 text-lg',
};

interface UserAvatarProps {
  avatarId?: string | null;
  initials: string;
  avatarColor?: string;
  alt?: string;
  size?: AvatarSize;
  className?: string;
}

export const UserAvatar: React.FC<UserAvatarProps> = React.memo(({
  avatarId,
  initials,
  avatarColor = 'bg-[#3F4E42] text-white',
  alt,
  size = 'sm',
  className,
}) => {
  const avatarUrl = getAvatarUrl(avatarId);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl]);

  const showImage = Boolean(avatarUrl) && !imgError;

  return (
    <span
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full aspect-square font-display font-bold leading-none select-none',
        !showImage && avatarColor,
        showImage && 'bg-[#FAF9F6]',
        SIZE_CLASSES[size],
        className
      )}
    >
      {showImage ? (
        <img
          src={avatarUrl!}
          alt={alt ?? getAvatarLabel(avatarId)}
          loading="lazy"
          onError={() => setImgError(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span>{initials}</span>
      )}
    </span>
  );
});
