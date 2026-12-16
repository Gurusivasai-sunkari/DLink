import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from 'lucide-react';
import { PrivateMediaImage } from '../PrivateMediaImage';

export interface LightboxImageItem {
  url: string;
  alt?: string;
}

interface MediaLightboxProps {
  images: LightboxImageItem[];
  initialIndex: number;
  onClose: () => void;
}

export const MediaLightbox: React.FC<MediaLightboxProps> = ({
  images,
  initialIndex,
  onClose,
}) => {
  const [index, setIndex] = useState(
    Math.min(Math.max(initialIndex, 0), Math.max(0, images.length - 1))
  );
  const [zoom, setZoom] = useState(1);
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);
  const lastTapAt = useRef<number>(0);

  const hasMultiple = images.length > 1;
  const current = images[index];

  const goPrev = useCallback(() => {
    setZoom(1);
    setIndex((i) => (i - 1 + images.length) % images.length);
  }, [images.length]);

  const goNext = useCallback(() => {
    setZoom(1);
    setIndex((i) => (i + 1) % images.length);
  }, [images.length]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && hasMultiple) goPrev();
      else if (e.key === 'ArrowRight' && hasMultiple) goNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goNext, goPrev, hasMultiple, onClose]);

  if (!current) return null;

  const lightboxContent = (
    <div
      className="fixed inset-0 z-[100] flex flex-col bg-black/95 backdrop-blur-sm select-none"
      role="dialog"
      aria-modal="true"
      aria-label={current.alt || 'Image viewer'}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      onTouchStart={(e) => {
        touchStartX.current = e.touches[0]?.clientX ?? null;
        touchStartY.current = e.touches[0]?.clientY ?? null;
      }}
      onTouchEnd={(e) => {
        const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
        const endY = e.changedTouches[0]?.clientY ?? touchStartY.current;
        const dx = touchStartX.current !== null && endX !== null ? endX - touchStartX.current : 0;
        const dy = touchStartY.current !== null && endY !== null ? endY - touchStartY.current : 0;
        touchStartX.current = null;
        touchStartY.current = null;

        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
          const now = Date.now();
          if (now - lastTapAt.current < 280) {
            lastTapAt.current = 0;
            setZoom((z) => (z > 1 ? 1 : 2));
            return;
          }
          lastTapAt.current = now;
          return;
        }

        if (!hasMultiple || zoom > 1) return;
        if (dx > 50) goPrev();
        else if (dx < -50) goNext();
      }}
    >
      <div
        className="flex items-center justify-between px-4 py-3 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="text-xs font-medium text-white/75 tabular-nums">
          {hasMultiple ? `${index + 1} / ${images.length}` : ''}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
            disabled={zoom <= 1}
            aria-label="Zoom out"
            className="rounded-full bg-white/10 p-2 hover:bg-white/20 disabled:opacity-40 cursor-pointer"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="min-w-[2.25rem] text-center text-[11px] font-medium text-white/80 tabular-nums">
            {zoom}x
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.5).toFixed(1))))}
            disabled={zoom >= 3}
            aria-label="Zoom in"
            className="rounded-full bg-white/10 p-2 hover:bg-white/20 disabled:opacity-40 cursor-pointer"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close viewer"
            className="rounded-full bg-white/10 p-2 hover:bg-white/20 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div
        className="relative flex flex-1 items-center justify-center overflow-auto p-3"
        onClick={(e) => {
          e.stopPropagation();
          if (e.target === e.currentTarget) onClose();
        }}
      >
        {hasMultiple && (
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous image"
            className="hidden sm:flex absolute left-4 z-10 rounded-full bg-black/55 p-2.5 text-white hover:bg-black/80 cursor-pointer"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        <div
          key={current.url}
          className="transition-transform duration-150 ease-out"
          style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
          onDoubleClick={() => setZoom((z) => (z > 1 ? 1 : 2))}
        >
          <PrivateMediaImage
            src={current.url}
            alt={current.alt || 'Media attachment'}
            variant="original"
            className="max-h-[82vh] max-w-[94vw] rounded-lg object-contain"
          />
        </div>

        {hasMultiple && (
          <button
            type="button"
            onClick={goNext}
            aria-label="Next image"
            className="hidden sm:flex absolute right-4 z-10 rounded-full bg-black/55 p-2.5 text-white hover:bg-black/80 cursor-pointer"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(lightboxContent, document.body) : lightboxContent;
};
