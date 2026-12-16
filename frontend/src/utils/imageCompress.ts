export interface CompressImageOptions {
  maxDimension?: number;
  quality?: number;
}

/**
 * Compress and resize an image File in the browser to WebP.
 * Preserves aspect ratio and EXIF orientation, strips metadata, and never crops.
 */
export async function compressImageToWebP(
  file: File,
  options?: CompressImageOptions
): Promise<File> {
  if (!file.type.startsWith('image/')) {
    return file;
  }

  const maxDim = options?.maxDimension ?? 2048;
  const quality = options?.quality ?? 0.82;

  let width = 0;
  let height = 0;
  let drawSource: CanvasImageSource | null = null;
  let bitmap: ImageBitmap | null = null;
  let objectUrl: string | null = null;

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
      return file;
    }

    const longest = Math.max(width, height);
    const scale = longest > maxDim ? maxDim / longest : 1;
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    // If already a small WebP within dimension limit, keep it as-is.
    if (file.type === 'image/webp' && scale === 1 && file.size <= 400 * 1024) {
      return file;
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.drawImage(drawSource, 0, 0, targetW, targetH);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', quality)
    );
    if (!blob) return file;

    // If re-encoding somehow grew a tiny WebP without resizing, keep original.
    if (file.type === 'image/webp' && scale === 1 && blob.size >= file.size) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'image';
    return new File([blob], `${baseName}.webp`, {
      type: 'image/webp',
      lastModified: Date.now(),
    });
  } catch {
    return file;
  } finally {
    bitmap?.close?.();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}
