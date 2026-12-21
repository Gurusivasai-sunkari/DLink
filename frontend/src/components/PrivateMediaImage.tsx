import React, { useEffect, useRef, useState } from 'react';
import { mediaVisibility } from '../services/mediaVisibility';
import { sessionBoundary } from '../services/sessionBoundary';
import {
  invalidatePrivateMediaCache,
  isPrivateMediaAccessPath,
  resolvePrivateMediaUrl,
  subscribePrivateMediaDenial,
} from '../services/api';

interface PrivateMediaImageProps {
  src: string;
  alt: string;
  variant?: 'original' | 'feed' | 'thumb';
  className?: string;
  style?: React.CSSProperties;
  onClick?: (e: React.MouseEvent<HTMLImageElement>) => void;
  onOpen?: (element: HTMLImageElement, keyboard: boolean) => void;
}

export const PrivateMediaImage: React.FC<PrivateMediaImageProps> = (props) =>
  <PrivateMediaImageContent key={JSON.stringify([props.src, props.variant])} {...props} />;

const PrivateMediaImageContent: React.FC<PrivateMediaImageProps> = ({
  src,
  alt,
  variant = 'feed',
  className = '',
  style,
  onClick,
  onOpen,
}) => {
  const requestVersion = useRef(0);
  const denied = useRef(false);
  const isPrivate = Boolean(isPrivateMediaAccessPath(src));
  const placeholder = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(!isPrivate);
  const [resolvedUrl, setResolvedUrl] = useState<string>(isPrivate ? '' : src);
  const [loading, setLoading] = useState<boolean>(isPrivate);
  const [failed, setFailed] = useState<boolean>(false);
  const [retried, setRetried] = useState<boolean>(false);

  useEffect(() => {
    if (!isPrivate || !placeholder.current) return;
    const { signal } = sessionBoundary.capture();
    let active = true;
    const stop = mediaVisibility.observe(placeholder.current, () => { if (active && !signal.aborted) setNear(true); });
    const dispose = () => { active = false; stop(); };
    signal.addEventListener('abort', dispose, { once: true });
    return () => { signal.removeEventListener('abort', dispose); dispose(); };
  }, [isPrivate]);

  useEffect(() => {
    if (isPrivate && !near) return;
    const version = ++requestVersion.current;
    setRetried(false);

    if (!isPrivateMediaAccessPath(src)) {
      setResolvedUrl(src);
      setLoading(false);
      setFailed(false);
      return;
    }

    setResolvedUrl('');
    setLoading(true);
    setFailed(false);
    const stop = subscribePrivateMediaDenial((id) => {
      if (id !== isPrivateMediaAccessPath(src)) return;
      requestVersion.current += 1;
      denied.current = true;
      setResolvedUrl('');
      setFailed(true);
      setLoading(false);
    });
    resolvePrivateMediaUrl(src, variant)
      .then((url) => {
        if (version !== requestVersion.current) return;
        setResolvedUrl(url);
        setLoading(false);
      })
      .catch(() => {
        if (version !== requestVersion.current) return;
        setFailed(true);
        setLoading(false);
      });

    return () => {
      stop();
      requestVersion.current += 1;
    };
  }, [src, variant, isPrivate, near]);

  const handleImageError = () => {
    if (isPrivate && !retried && !denied.current) {
      const version = ++requestVersion.current;
      setRetried(true);
      invalidatePrivateMediaCache(src, variant);
      setLoading(true);
      resolvePrivateMediaUrl(src, variant)
        .then((url) => {
          if (version !== requestVersion.current) return;
          setResolvedUrl(url);
          setLoading(false);
        })
        .catch(() => {
          if (version !== requestVersion.current) return;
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
        ref={placeholder}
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
      decoding="async"
      onClick={onOpen ? (event) => {
        event.stopPropagation();
        onOpen(event.currentTarget, false);
      } : onClick}
      role={onOpen ? 'button' : undefined}
      aria-haspopup={onOpen ? 'dialog' : undefined}
      tabIndex={onOpen ? 0 : undefined}
      onKeyDown={onOpen ? (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) onOpen(event.currentTarget, true);
      } : undefined}
      onError={handleImageError}
    />
  );
};
