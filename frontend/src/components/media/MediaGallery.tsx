import React, { useState } from 'react';
import { PrivateMediaImage } from '../PrivateMediaImage';
import { MediaLightbox } from './MediaLightbox';
import type { MediaAttachmentItem } from '../../types';

interface MediaGalleryProps {
  attachments?: MediaAttachmentItem[];
  imageUrls?: string[];
  altPrefix?: string;
  compact?: boolean;
}

export const MediaGallery: React.FC<MediaGalleryProps> = ({
  attachments,
  imageUrls,
  altPrefix = 'Attachment',
  compact = false,
}) => {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const items: { url: string; origUrl: string; variant: 'feed' | 'thumb' | 'original' }[] =
    attachments && attachments.length > 0
      ? attachments
          .filter((a) => a.kind !== 'document' && (a.url || a.originalUrl))
          .slice(0, 4)
          .map((a) => ({
            url: a.url || a.originalUrl || '',
            origUrl: a.originalUrl || a.url || '',
            variant: 'feed' as const,
          }))
      : (imageUrls || [])
          .filter(Boolean)
          .slice(0, 4)
          .map((u) => ({ url: u, origUrl: u, variant: 'feed' as const }));

  if (items.length === 0) return null;

  const containerWidth = compact ? 'max-w-[260px]' : 'w-full';

  const renderTile = (
    item: { url: string; origUrl: string; variant: 'feed' | 'thumb' | 'original' },
    idx: number,
    heightClass: string
  ) => (
    <button
      key={`${item.url}-${idx}`}
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setLightboxIndex(idx);
      }}
      className={`group relative overflow-hidden rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-100/80 dark:bg-slate-900/60 focus:outline-none ${heightClass}`}
    >
      <PrivateMediaImage
        src={item.url}
        alt={`${altPrefix} ${idx + 1}`}
        variant={item.variant}
        className="h-full w-full object-contain transition-transform duration-200 group-hover:scale-[1.01]"
      />
    </button>
  );

  return (
    <>
      <div className={`${containerWidth} mt-2`}>
        {items.length === 1 && (
          <div className="w-full overflow-hidden rounded-xl border border-slate-200/80 dark:border-slate-700/70 bg-slate-100/70 dark:bg-slate-900/60">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLightboxIndex(0);
              }}
              className="block w-full focus:outline-none"
            >
              <PrivateMediaImage
                src={items[0].url}
                alt={`${altPrefix} 1`}
                variant="feed"
                className={`w-full ${compact ? 'max-h-56' : 'max-h-[420px]'} object-contain mx-auto`}
              />
            </button>
          </div>
        )}

        {items.length === 2 && (
          <div className="grid grid-cols-2 gap-1.5">
            {items.map((item, idx) =>
              renderTile(item, idx, compact ? 'h-32 w-full' : 'h-52 sm:h-60 w-full')
            )}
          </div>
        )}

        {items.length === 3 && (
          <div className="grid grid-cols-2 gap-1.5">
            {renderTile(
              items[0],
              0,
              compact ? 'row-span-2 h-full min-h-[160px] w-full' : 'row-span-2 h-full min-h-[260px] w-full'
            )}
            {renderTile(items[1], 1, compact ? 'h-20 w-full' : 'h-[126px] sm:h-[148px] w-full')}
            {renderTile(items[2], 2, compact ? 'h-20 w-full' : 'h-[126px] sm:h-[148px] w-full')}
          </div>
        )}

        {items.length === 4 && (
          <div className="grid grid-cols-2 gap-1.5">
            {items.map((item, idx) =>
              renderTile(item, idx, compact ? 'h-28 w-full' : 'h-40 sm:h-48 w-full')
            )}
          </div>
        )}
      </div>

      {lightboxIndex !== null && (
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
