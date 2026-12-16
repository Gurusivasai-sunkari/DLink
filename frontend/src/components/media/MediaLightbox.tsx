import React, { useEffect, useRef, useState } from 'react';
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

  const hasMultiple = images.length > 1;
  const current = images[index];

  const goPrev = () => {
    setZoom(1);
    setIndex((i) => (i - 1 + images.length) % images.length);
  };
  const goNext = () => {
    setZoom(1);
    setIndex((i) => (i + 1) % images.length);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && hasMultiple) goPrev();
      else if (e.key === 'ArrowRight' && hasMultiple) goNext();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hasMultiple, images.length]);

  if (!current) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/92 backdrop-blur-sm select-none"
      onClick={onClose}
      onTouchStart={(e) => {
        touchStartX.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        if (!hasMultiple || touchStartX.current === null || zoom > 1) return;
        const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
        const dx = endX - touchStartX.current;
        touchStartX.current = null;
        if (dx > 50) goPrev();
        else if (dx < -50) goNext();
      }}
    >
      <div
        className="flex items-center justify-between px-4 py-3 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="text-xs font-medium text-white/75">
          {hasMultiple ? `${index + 1} / ${images.length}` : ''}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
            disabled={zoom <= 1}
            aria-label="Zoom out"
            className="rounded-full bg-white/10 p-2 hover:bg-white/20 disabled:opacity-40"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.5).toFixed(1))))}
            disabled={zoom >= 3}
            aria-label="Zoom in"
            className="rounded-full bg-white/10 p-2 hover:bg-white/20 disabled:opacity-40"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close viewer"
            className="rounded-full bg-white/10 p-2 hover:bg-white/20"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div
        className="relative flex flex-1 items-center justify-center overflow-auto p-3"
        onClick={(e) => e.stopPropagation()}
      >
        {hasMultiple && (
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous image"
            className="hidden sm:flex absolute left-4 z-10 rounded-full bg-black/50 p-2.5 text-white hover:bg-black/75"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        <div
          className="transition-transform duration-150"
          style={{ transform: `scale(${zoom})` }}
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
            className="hidden sm:flex absolute right-4 z-10 rounded-full bg-black/50 p-2.5 text-white hover:bg-black/75"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>
    </div>
  );
};
