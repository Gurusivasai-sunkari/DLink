export type Point = { x: number; y: number };
export type Box = Point & { width: number; height: number };
export type Size = Pick<Box, 'width' | 'height'>;
export type Zoom = Point & { scale: number };
export const restingZoom: Zoom = { x: 0, y: 0, scale: 1 };
export const viewerTiming = { open: 220, close: 200, backdrop: 180, controls: 150, settle: 200 };
export const viewerEase = [0.22, 1, 0.36, 1] as const;
export const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
export const viewerPhotoLabel = (index: number, count: number) => `Photo ${index + 1} of ${count}`;
export const viewerDuration = (animation: keyof typeof viewerTiming, reduced: boolean) =>
  reduced ? 0 : viewerTiming[animation];

export function slideIndex(index: number, count: number) {
  return clamp(Number.isFinite(index) ? Math.trunc(index) : 0, 0, Math.max(0, count - 1));
}

export function slideControls(index: number, count: number) {
  return {
    counter: count > 1 ? `${slideIndex(index, count) + 1} / ${count}` : '',
    dots: count > 1 ? count : 0,
    previous: index > 0,
    next: index < count - 1,
  };
}

export function fitImage(image: Size, frame: Box, fit: 'contain' | 'cover' = 'contain', maxScale = Infinity): Box {
  if (image.width <= 0 || image.height <= 0) return { ...frame };
  const ratio = Math.min(maxScale, fit === 'cover'
    ? Math.max(frame.width / image.width, frame.height / image.height)
    : Math.min(frame.width / image.width, frame.height / image.height));
  const width = image.width * ratio;
  const height = image.height * ratio;
  return { x: frame.x + (frame.width - width) / 2, y: frame.y + (frame.height - height) / 2, width, height };
}

export function intersect(first: Box, second: Box): Box | undefined {
  const x = Math.max(first.x, second.x);
  const y = Math.max(first.y, second.y);
  const width = Math.min(first.x + first.width, second.x + second.width) - x;
  const height = Math.min(first.y + first.height, second.y + second.height) - y;
  return width > 1 && height > 1 ? { x, y, width, height } : undefined;
}

export type DragMode = 'detect' | 'slide' | 'dismiss' | 'pan' | 'pinch' | 'cancel';

export function dragMode(delta: Point, scale: number, pointerCount: number, touch: boolean): DragMode {
  if (pointerCount > 1) return 'pinch';
  if (Math.hypot(delta.x, delta.y) < 10) return 'detect';
  if (scale > 1.001) return 'pan';
  if (!touch) return 'cancel';
  if (Math.abs(delta.x) > Math.abs(delta.y) * 1.25) return 'slide';
  if (delta.y > Math.abs(delta.x) * 1.25) return 'dismiss';
  return Math.hypot(delta.x, delta.y) >= 20 ? 'cancel' : 'detect';
}

export function releasedSlide(index: number, count: number, dx: number, velocity: number, width: number) {
  const deliberate = Math.abs(dx) >= width * 0.22 ||
    (Math.abs(dx) >= 22 && Math.sign(dx) === Math.sign(velocity) && Math.abs(velocity) >= 0.55);
  return deliberate ? slideIndex(index - Math.sign(dx), count) : index;
}

export function shouldDismiss(dy: number, velocity: number, height: number) {
  return dy > 0 && height > 0 && (dy >= height * 0.21 || (dy >= 34 && velocity >= 0.62));
}

export function slideSettleOffset(offset: number, from: number, to: number, width: number) {
  const change = to - from;
  return Math.abs(change) === 1 ? clamp(offset + change * width, -width, width) : 0;
}

export function restingDrag() {
  return { track: 0, down: 0, downScale: 1, backdrop: 1 };
}

export function sameViewerTap(first: { origin: Point; touch: boolean }, next: Point, touch: boolean) {
  return first.touch === touch && Math.hypot(next.x - first.origin.x, next.y - first.origin.y) < 30;
}

export function boundZoom(value: Zoom, image: Size, frame: Size): Zoom {
  const scale = clamp(value.scale, 1, 4);
  if (scale === 1) return restingZoom;
  const x = Math.max(0, (image.width * scale - frame.width) / 2);
  const y = Math.max(0, (image.height * scale - frame.height) / 2);
  return { x: clamp(value.x, -x, x), y: clamp(value.y, -y, y), scale };
}

export function zoomAround(previous: Zoom, from: Point, to: Point, requested: number, image: Size, frame: Size) {
  const scale = clamp(requested, 1, 4);
  const ratio = scale / previous.scale;
  return boundZoom({
    scale,
    x: to.x - (from.x - previous.x) * ratio,
    y: to.y - (from.y - previous.y) * ratio,
  }, image, frame);
}

export function thumbnailFor<T>(items: readonly { thumbnail: () => T | undefined }[], index: number) {
  return items[index]?.thumbnail();
}
