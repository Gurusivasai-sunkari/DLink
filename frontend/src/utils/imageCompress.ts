export interface CompressImageOptions {
  maxDimension?: number;
  quality?: number;
}

export const IMAGE_COMPRESS_PRESETS: Record<string, CompressImageOptions> = {
  post_image: { maxDimension: 1920, quality: 0.84 },
  chat_attachment: { maxDimension: 1600, quality: 0.84 },
  reply_image: { maxDimension: 1200, quality: 0.84 },
  fun_zone: { maxDimension: 1920, quality: 0.84 },
  campus_shot: { maxDimension: 1920, quality: 0.84 },
};

function isHeicFile(file: File): boolean {
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  return (
    type === 'image/heic' ||
    type === 'image/heif' ||
    name.endsWith('.heic') ||
    name.endsWith('.heif')
  );
}

/**
 * Compress and resize an image File in the browser to WebP.
 * Preserves aspect ratio, transparency, and EXIF orientation; strips metadata; never crops.
 * Throws a user-friendly Error if the image (e.g. HEIC on unsupported browsers) cannot be decoded.
 */
export async function compressImageToWebP(
  file: File,
  options?: CompressImageOptions
): Promise<File> {
  const isHeic = isHeicFile(file);
  if (!file.type.startsWith('image/') && !isHeic) {
    return file;
  }

  const maxDim = options?.maxDimension ?? 1920;
  const quality = options?.quality ?? 0.84;

  let width = 0;
  let height = 0;
  let drawSource: CanvasImageSource | null = null;
  let bitmap: ImageBitmap | null = null;
  let objectUrl: string | null = null;
  let canvas: HTMLCanvasElement | null = null;

  try {
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      width = bitmap.width;
      height = bitmap.height;
      drawSource = bitmap;
    } else {
      objectUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode image.'));
        el.src = objectUrl!;
      });
      width = img.naturalWidth || img.width;
      height = img.naturalHeight || img.height;
      drawSource = img;
    }

    if (!drawSource || width <= 0 || height <= 0) {
      throw new Error('Invalid image dimensions.');
    }

    const longest = Math.max(width, height);
    const scale = longest > maxDim ? maxDim / longest : 1;
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    // If already a compact WebP within dimension limit, keep it as-is.
    if (file.type === 'image/webp' && scale === 1 && file.size <= 400 * 1024) {
      return file;
    }

    canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas is unavailable for image processing.');
    }

    ctx.drawImage(drawSource, 0, 0, targetW, targetH);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas!.toBlob((b) => resolve(b), 'image/webp', quality)
    );
    if (!blob) {
      throw new Error('Failed to encode compressed WebP image.');
    }

    // If re-encoding somehow grew a WebP without resizing, keep original.
    if (file.type === 'image/webp' && scale === 1 && blob.size >= file.size) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
    return new File([blob], `${baseName}.webp`, {
      type: 'image/webp',
      lastModified: Date.now(),
    });
  } catch {
    if (isHeic) {
      // Browsers that cannot decode HEIC/HEIF natively (Chrome/Windows/Firefox/Android)
      // pass the original file through so the backend converter generates WebP variants.
      return file;
    }
    throw new Error('Could not process this image. Please choose a valid JPG, PNG, or WebP file.');
  } finally {
    bitmap?.close?.();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}
