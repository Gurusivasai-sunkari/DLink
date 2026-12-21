import type { MediaAttachmentItem } from '../types';

export function galleryMedia(attachments: MediaAttachmentItem[], small: boolean) {
  const images = attachments.filter((item) => item.kind !== 'document' && (item.url || item.originalUrl)).slice(0, 4);
  return images.map((item) => {
    const thumbnail = item.kind === 'image' && (small || images.length >= 3) && Boolean(item.thumbnailUrl);
    return { id: item.mediaId || item.id, url: (thumbnail ? item.thumbnailUrl : item.url) || item.originalUrl || '',
      origUrl: item.originalUrl || item.url || '', variant: thumbnail ? 'thumb' as const : 'feed' as const,
      width: item.width, height: item.height, kind: item.kind };
  });
}
