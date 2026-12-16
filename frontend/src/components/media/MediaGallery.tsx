import React, { useState } from 'react';
import { PrivateMediaImage } from '../PrivateMediaImage';
import { MediaLightbox } from './MediaLightbox';
import type { MediaAttachmentItem } from '../../types';

interface MediaGalleryProps {
  attachments?: MediaAttachmentItem[];
  imageUrls?: string[];
  altPrefix?: string;
  compact?: boolean;
  chatPreview?: boolean;
  isDetail?: boolean;
  disableLightbox?: boolean;
}

export const MediaGallery: React.FC<MediaGalleryProps> = ({
  attachments,
  imageUrls,
  altPrefix = 'Attachment',
  compact = false,
  chatPreview = false,
  isDetail: _isDetail = false,
  disableLightbox = false,
}) => {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const items: {
    url: string;
    origUrl: string;
    variant: 'feed' | 'thumb' | 'original';
    width?: number | null;
    height?: number | null;
  }[] =
    attachments && attachments.length > 0
      ? attachments
          .filter((a) => a.kind !== 'document' && (a.url || a.originalUrl))
          .slice(0, 4)
          .map((a) => ({
            url: a.url || a.originalUrl || '',
            origUrl: a.originalUrl || a.url || '',
            variant: 'feed' as const,
            width: a.width,
            height: a.height,
          }))
      : (imageUrls || [])
          .filter(Boolean)
          .slice(0, 4)
          .map((u) => ({ url: u, origUrl: u, variant: 'feed' as const }));

  if (items.length === 0) return null;

  const containerWidth = chatPreview
    ? 'w-full max-w-[200px] sm:max-w-[220px]'
    : compact
      ? 'w-full max-w-[260px] sm:max-w-[280px]'
      : 'w-full';

  const renderTile = (
    item: { url: string; origUrl: string; variant: 'feed' | 'thumb' | 'original' },
    idx: number,
    heightClass: string
  ) => {
    if (disableLightbox) {
      return (
        <div
          key={`${item.url}-${idx}`}
          className={`flex items-center justify-center overflow-hidden bg-neutral-100/90 dark:bg-neutral-900/60 ${heightClass}`}
        >
          <PrivateMediaImage
            src={item.url}
            alt={`${altPrefix} ${idx + 1}`}
            variant={item.variant}
            onClick={(e) => e.stopPropagation()}
            className="max-h-full max-w-full w-auto h-auto object-contain"
          />
        </div>
      );
    }
    return (
      <button
        key={`${item.url}-${idx}`}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setLightboxIndex(idx);
        }}
        className={`group relative overflow-hidden rounded-xl border border-black/[0.08] dark:border-white/10 bg-black/[0.03] dark:bg-white/[0.04] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#526457] cursor-pointer ${heightClass}`}
      >
        <PrivateMediaImage
          src={item.url}
          alt={`${altPrefix} ${idx + 1}`}
          variant={item.variant}
          className="h-full w-full object-contain transition-transform duration-200 group-hover:scale-[1.01]"
        />
      </button>
    );
  };

  const singleItem = items[0];

  const singleMaxHeightClass = chatPreview
    ? 'max-h-[180px] sm:max-h-[210px]'
    : compact
      ? 'max-h-[260px]'
      : 'max-h-[460px]';

  const singleFrameClass =
    'w-fit max-w-full overflow-hidden rounded-[16px] border border-black/[0.08] shadow-[0_6px_18px_rgba(0,0,0,0.09)]';

  return (
    <>
      <div className={`${containerWidth} mt-2.5`}>
        {items.length === 1 && (
          <div className="flex w-full justify-center">
            <div className={singleFrameClass}>
              {disableLightbox ? (
                <PrivateMediaImage
                  src={singleItem.url}
                  alt={`${altPrefix} 1`}
                  variant="feed"
                  onClick={(e) => e.stopPropagation()}
                  className={`block ${singleMaxHeightClass} w-auto max-w-full object-cover`}
                />
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLightboxIndex(0);
                  }}
                  className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-[#526457] cursor-pointer"
                >
                  <PrivateMediaImage
                    src={singleItem.url}
                    alt={`${altPrefix} 1`}
                    variant="feed"
                    className={`block ${singleMaxHeightClass} w-auto max-w-full object-cover`}
                  />
                </button>
              )}
            </div>
          </div>
        )}

        {items.length === 2 && (
          <div
            className={
              disableLightbox
                ? 'grid grid-cols-2 gap-0.5 overflow-hidden rounded-[16px] border border-black/[0.08] shadow-[0_6px_18px_rgba(0,0,0,0.09)] bg-black/[0.06]'
                : 'grid grid-cols-2 gap-1.5'
            }
          >
            {items.map((item, idx) =>
              renderTile(item, idx, compact ? 'h-32 w-full' : 'h-48 sm:h-56 w-full')
            )}
          </div>
        )}

        {items.length === 3 && (
          <div
            className={
              disableLightbox
                ? `grid grid-cols-2 grid-rows-2 gap-0.5 overflow-hidden rounded-[16px] border border-black/[0.08] shadow-[0_6px_18px_rgba(0,0,0,0.09)] bg-black/[0.06] ${
                    compact ? 'h-[168px]' : 'h-[260px] sm:h-[304px]'
                  }`
                : `grid grid-cols-2 grid-rows-2 gap-1.5 ${
                    compact ? 'h-[168px]' : 'h-[260px] sm:h-[304px]'
                  }`
            }
          >
            {renderTile(items[0], 0, 'row-span-2 h-full w-full')}
            {renderTile(items[1], 1, 'h-full w-full')}
            {renderTile(items[2], 2, 'h-full w-full')}
          </div>
        )}

        {items.length === 4 && (
          <div
            className={
              disableLightbox
                ? 'grid grid-cols-2 gap-0.5 overflow-hidden rounded-[16px] border border-black/[0.08] shadow-[0_6px_18px_rgba(0,0,0,0.09)] bg-black/[0.06]'
                : 'grid grid-cols-2 gap-1.5'
            }
          >
            {items.map((item, idx) =>
              renderTile(item, idx, compact ? 'h-28 w-full' : 'h-40 sm:h-48 w-full')
            )}
          </div>
        )}
      </div>

      {!disableLightbox && lightboxIndex !== null && (
        <MediaLightbox
          images={items.map((it, idx) => ({
            url: it.origUrl,
            alt: `${altPrefix} ${idx + 1}`,
          }))}
          initialIndex={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>
  );
};
