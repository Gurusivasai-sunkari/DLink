import React, { useEffect, useState } from 'react';
import {
  invalidatePrivateMediaCache,
  isPrivateMediaAccessPath,
  resolvePrivateMediaUrl,
} from '../services/api';

interface PrivateMediaImageProps {
  src: string;
  alt: string;
  variant?: 'original' | 'feed' | 'thumb';
  className?: string;
  style?: React.CSSProperties;
  onClick?: (e: React.MouseEvent<HTMLImageElement>) => void;
}

export const PrivateMediaImage: React.FC<PrivateMediaImageProps> = ({
  src,
  alt,
  variant = 'feed',
  className = '',
  style,
  onClick,
}) => {
  const isPrivate = Boolean(isPrivateMediaAccessPath(src));
  const [resolvedUrl, setResolvedUrl] = useState<string>(isPrivate ? '' : src);
  const [loading, setLoading] = useState<boolean>(isPrivate);
  const [failed, setFailed] = useState<boolean>(false);
  const [retried, setRetried] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    setRetried(false);

    if (!isPrivateMediaAccessPath(src)) {
      setResolvedUrl(src);
      setLoading(false);
      setFailed(false);
      return;
    }

    setLoading(true);
    setFailed(false);
    resolvePrivateMediaUrl(src, variant)
      .then((url) => {
        if (!active) return;
        setResolvedUrl(url);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setFailed(true);
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [src, variant]);

  const handleImageError = () => {
    if (isPrivate && !retried) {
      setRetried(true);
      invalidatePrivateMediaCache(src, variant);
      setLoading(true);
      resolvePrivateMediaUrl(src, variant)
        .then((url) => {
          setResolvedUrl(url);
          setLoading(false);
        })
        .catch(() => {
          setFailed(true);
          setLoading(false);
        });
      return;
    }
    setFailed(true);
  };

  if (loading) {
    return (
      <div
        className={`min-h-[8rem] w-full animate-pulse rounded-xl border border-black/[0.07] dark:border-white/10 bg-[#F5F2EC] dark:bg-slate-800/60 ${className}`}
        style={style}
        aria-label="Loading attachment"
      />
    );
  }

  if (failed || !resolvedUrl) {
    return (
      <div
        className="flex min-h-[5rem] w-full items-center justify-center rounded-xl border border-black/[0.07] dark:border-white/10 bg-[#FAF8F4] dark:bg-slate-900/60 px-3 py-2 text-xs text-[#71717A] dark:text-slate-400"
        style={style}
      >
        Attachment unavailable
      </div>
    );
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      className={className}
      style={style}
      loading="lazy"
      onClick={onClick}
      onError={handleImageError}
    />
  );
};
