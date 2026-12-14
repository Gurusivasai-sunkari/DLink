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
}

export const PrivateMediaImage: React.FC<PrivateMediaImageProps> = ({
  src,
  alt,
  variant = 'feed',
  className = '',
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
        className={`h-32 w-full animate-pulse rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] ${className}`}
        aria-label="Loading attachment"
      />
    );
  }

  if (failed || !resolvedUrl) {
    return (
      <div className="rounded-xl border border-[#E7E3DC] bg-[#FAF8F4] px-3 py-2 text-xs text-[#71717A]">
        Attachment unavailable
      </div>
    );
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      className={className}
      onError={handleImageError}
    />
  );
};
