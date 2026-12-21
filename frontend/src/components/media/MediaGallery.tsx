import React, { useRef } from 'react';
import { PrivateMediaImage } from '../PrivateMediaImage';
import { captureThumbnail, imageViewer, type ViewerSource } from './imageViewerState';
import type { MediaAttachmentItem } from '../../types';

interface MediaGalleryProps {
  attachments?: MediaAttachmentItem[];
  imageUrls?: string[];
  altPrefix?: string;
  compact?: boolean;
  chatPreview?: boolean;
  isDetail?: boolean;
  disableLightbox?: boolean;
  interactive?: boolean;
  viewerSource?: ViewerSource;
}

export const MediaGallery: React.FC<MediaGalleryProps> = ({
  attachments,
  imageUrls,
  altPrefix = 'Attachment',
  compact = false,
  chatPreview = false,
  isDetail: _isDetail = false,
  disableLightbox = false,
  interactive = !disableLightbox,
  viewerSource,
}) => {
  const gallery = useRef<HTMLDivElement>(null);

  const items: {
    id: string;
    url: string;
    origUrl: string;
    variant: 'feed' | 'thumb' | 'original';
    width?: number | null;
    height?: number | null;
    kind?: MediaAttachmentItem['kind'];
  }[] =
    attachments && attachments.length > 0
      ? attachments
          .filter((a) => a.kind !== 'document' && (a.url || a.originalUrl))
          .slice(0, 4)
          .map((a) => ({
            id: a.mediaId || a.id,
            url: a.url || a.originalUrl || '',
            origUrl: a.originalUrl || a.url || '',
            variant: 'feed' as const,
            width: a.width,
            height: a.height,
            kind: a.kind,
          }))
      : (imageUrls || [])
          .filter(Boolean)
          .slice(0, 4)
          .map((u, index) => ({ id: String(index), url: u, origUrl: u, variant: 'feed' as const }));

  if (items.length === 0) return null;

  const viewerItems = items.filter((item) => item.kind !== 'video' && item.kind !== 'document');
  const open = (item: typeof items[number], trigger: HTMLElement, keyboard: boolean) => {
    const index = viewerItems.indexOf(item);
    if (index < 0) return;
    const wrapper = gallery.current;
    imageViewer.open(viewerItems.map((entry) => ({
      id: entry.id, preview: entry.url, original: entry.origUrl, width: entry.width, height: entry.height,
      thumbnail: () => {
        const tile = Array.from(wrapper?.querySelectorAll<HTMLElement>('[data-image-viewer-tile]') ?? [])
          .find((element) => element.dataset.imageViewerTile === entry.id &&
            element.dataset.imageViewerSource === entry.url);
        return captureThumbnail(tile?.querySelector('img'));
      },
    })), index, trigger, keyboard, viewerSource);
  };
  const openImage = (item: typeof items[number]) => interactive && viewerItems.includes(item)
    ? (trigger: HTMLImageElement, keyboard: boolean) => open(item, trigger, keyboard)
    : undefined;

  const containerWidth = chatPreview
    ? 'w-full max-w-[200px] sm:max-w-[220px]'
    : compact
      ? 'w-full max-w-[260px] sm:max-w-[280px]'
      : 'w-full';

  const renderTile = (
    item: typeof items[number],
    idx: number,
    heightClass: string
  ) => {
    if (disableLightbox) {
      return (
        <div
          key={`${item.url}-${idx}`}
          data-image-viewer-tile={item.id} data-image-viewer-source={item.url}
          className={`flex items-center justify-center overflow-hidden bg-neutral-100/90 dark:bg-neutral-900/60 ${heightClass}`}
        >
          <PrivateMediaImage
            src={item.url}
            alt={`${altPrefix} ${idx + 1}`}
            variant={item.variant}
            onClick={(e) => e.stopPropagation()}
            onOpen={openImage(item)}
            className="max-h-full max-w-full w-auto h-auto object-contain"
          />
        </div>
      );
    }
    return (
      <button
        key={`${item.url}-${idx}`}
        type="button"
        data-image-viewer-tile={item.id} data-image-viewer-source={item.url}
        aria-haspopup={interactive && viewerItems.includes(item) ? "dialog" : undefined}
        onClick={(e) => {
          e.stopPropagation();
          if (interactive) open(item, e.currentTarget, e.detail === 0);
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
      <div ref={gallery} className={`${containerWidth} mt-2.5`}>
        {items.length === 1 && (
          <div className="flex w-full justify-center">
            <div className={singleFrameClass} data-image-viewer-tile={singleItem.id} data-image-viewer-source={singleItem.url}>
              {disableLightbox ? (
                <PrivateMediaImage
                  src={singleItem.url}
                  alt={`${altPrefix} 1`}
                  variant="feed"
                  onClick={(e) => e.stopPropagation()}
                  onOpen={openImage(singleItem)}
                  className={`block ${singleMaxHeightClass} w-auto max-w-full object-cover`}
                />
              ) : (
                <button
                  type="button"
                  aria-haspopup={interactive && viewerItems.includes(singleItem) ? "dialog" : undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (interactive) open(singleItem, e.currentTarget, e.detail === 0);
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

    </>
  );
};
