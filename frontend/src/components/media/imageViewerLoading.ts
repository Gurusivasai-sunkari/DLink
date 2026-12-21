import { invalidatePrivateMediaCache, isPrivateMediaAccessPath, resolvePrivateMediaUrl } from '../../services/api';
import type { Size } from './imageViewerGeometry';

export type LoadedImage = Size & { url: string };
type Variant = 'feed' | 'original';

export function decodeViewerImage(url: string, signal: AbortSignal): Promise<LoadedImage> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const release = () => signal.removeEventListener('abort', abort);
    const abort = () => {
      release();
      image.removeAttribute('src');
      reject(new DOMException('Image load cancelled.', 'AbortError'));
    };
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    image.decoding = 'async';
    image.src = url;
    void image.decode().then(() => {
      release();
      if (!signal.aborted) resolve({ url, width: image.naturalWidth, height: image.naturalHeight });
    }, (error: unknown) => { release(); reject(error); });
  });
}

export async function loadViewerImage(
  source: string, variant: Variant, signal: AbortSignal, owns: () => boolean,
  io = { resolve: resolvePrivateMediaUrl, decode: decodeViewerImage, invalidate: invalidatePrivateMediaCache },
): Promise<LoadedImage | undefined> {
  let url = await io.resolve(source, variant);
  if (!url || signal.aborted || !owns()) return;
  try {
    const image = await io.decode(url, signal);
    return !signal.aborted && owns() ? image : undefined;
  } catch (error) {
    if (signal.aborted || !owns()) return;
    if (!isPrivateMediaAccessPath(source)) throw error;
    // CDN failure can mean the cached signature expired while the view was open.
    // Obtain one fresh URL through the same authorization boundary.
    io.invalidate(source, variant);
    url = await io.resolve(source, variant);
    if (!url || signal.aborted || !owns()) return;
    const image = await io.decode(url, signal);
    return !signal.aborted && owns() ? image : undefined;
  }
}

export const sameViewerSource = (preview: string, original: string) =>
  preview === original && !isPrivateMediaAccessPath(original);

export function viewerImageRequests(
  item: { preview: string; original: string },
  state: { selected: boolean; closing: boolean; previewAvailable: boolean; originalSettled: boolean },
) {
  return {
    preview: !state.closing && !state.previewAvailable && Boolean(item.preview),
    original: !state.closing && state.selected && !state.originalSettled &&
      Boolean(item.original) && !sameViewerSource(item.preview, item.original),
  };
}
