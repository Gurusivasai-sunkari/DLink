import { animate, motion, useReducedMotion } from 'framer-motion';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { fitImage, intersect, slideControls, slideIndex, slideSettleOffset, thumbnailFor, viewerEase, viewerPhotoLabel, viewerTiming, type Box, type Size } from './imageViewerGeometry';
import { loadViewerImage, sameViewerSource, viewerImageRequests, type LoadedImage } from './imageViewerLoading';
import { imageViewer, lockViewerScroll, restoreViewerFocus, showViewerDialog, type Thumbnail, type ViewerImage, type ViewerRequest } from './imageViewerState';
import { useViewerGestures } from './useViewerGestures';
import './fullscreen-image-viewer.css';

const emptyFrame: Box = { x: 0, y: 0, width: 0, height: 0 };
const cubic = `cubic-bezier(${viewerEase.join(',')})`;
const bounds = (element: Element): Box => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
};

function clipPath(box: Box) {
  return `inset(${box.y}px ${Math.max(0, window.innerWidth - box.x - box.width)}px ${Math.max(0, window.innerHeight - box.y - box.height)}px ${box.x}px)`;
}

function animateThumbnail(root: HTMLElement, thumbnail: Thumbnail, target: Box, targetClip: Box, opening: boolean) {
  const clip = document.createElement('div');
  const image = document.createElement('img');
  clip.className = 'dlink-viewer-flight';
  clip.setAttribute('aria-hidden', 'true');
  image.alt = '';
  image.src = thumbnail.url;
  Object.assign(image.style, { width: `${target.width}px`, height: `${target.height}px`,
    left: `${target.x}px`, top: `${target.y}px` });
  clip.append(image);
  root.append(clip);
  const originalTransform = `translate(${thumbnail.image.x - target.x}px, ${thumbnail.image.y - target.y}px) scale(${thumbnail.image.width / target.width})`;
  const masks = [{ clipPath: clipPath(thumbnail.clip) }, { clipPath: clipPath(targetClip) }];
  const transforms = [{ transform: originalTransform }, { transform: 'none' }];
  const timing = { duration: opening ? viewerTiming.open : viewerTiming.close, easing: cubic, fill: 'both' as const };
  const animations = [clip.animate(opening ? masks : masks.reverse(), timing),
    image.animate(opening ? transforms : transforms.reverse(), timing)];
  return () => {
    for (const animation of animations) animation.cancel();
    clip.remove();
  };
}

function Photo({ item, position, selected, closing, request, fallback, frame, desktop, onNatural }: {
  item: ViewerImage; position: number; selected: boolean; closing: boolean; request: ViewerRequest;
  fallback?: Thumbnail; frame: Box; desktop: boolean; onNatural: (size: Size) => void;
}) {
  const [seed] = useState(() => fallback ?? item.thumbnail());
  const [preview, setPreview] = useState<LoadedImage | undefined>(() => seed && {
    url: seed.url, ...seed.natural,
  });
  const [original, setOriginal] = useState<LoadedImage>();
  const originalFailed = useRef(false);
  const [failed, setFailed] = useState(false);
  const requests = viewerImageRequests(item, {
    selected, closing, previewAvailable: Boolean(seed), originalSettled: Boolean(original) || originalFailed.current,
  });
  useEffect(() => {
    if (!requests.preview) return;
    const controller = new AbortController();
    void loadViewerImage(item.preview, 'feed', controller.signal, request.owns)
      .then((image) => { if (image) setPreview(image); })
      .catch(() => { if (!controller.signal.aborted && request.owns()) setFailed(true); });
    return () => controller.abort();
  }, [item.preview, request, requests.preview]);
  useEffect(() => {
    if (!requests.original) return;
    const controller = new AbortController();
    void loadViewerImage(item.original, 'original', controller.signal, request.owns)
      .then((image) => { if (image) setOriginal(image); })
      .catch(() => {
        if (!controller.signal.aborted && request.owns()) {
          originalFailed.current = true;
          setFailed(true);
        }
      });
    return () => controller.abort();
  }, [item.original, request, requests.original]);
  const ready = original ?? preview;
  const dimensions = item.width && item.height ? { width: item.width, height: item.height } : undefined;
  const natural = dimensions ?? preview ?? original;
  const capScale = desktop && Boolean(dimensions || !preview || sameViewerSource(item.preview, item.original));
  const fitted = natural && fitImage(natural, frame, 'contain', capScale ? 1 : Infinity);
  useLayoutEffect(() => {
    if (selected && fitted) onNatural(fitted);
  }, [selected, fitted?.width, fitted?.height, onNatural]);

  return (
    <>
      {ready && fitted ? (
        <div className="dlink-viewer-image-stack" style={{ width: fitted.width, height: fitted.height }}>
          {preview && (
            <img className="dlink-viewer-image dlink-viewer-preview" data-viewer-photo="" draggable={false} src={preview.url}
              alt={selected && !original ? viewerPhotoLabel(position, request.images.length) : ''}
              onError={() => { setPreview(undefined); setFailed(true); }} />
          )}
          {original && (
            <img className="dlink-viewer-image dlink-viewer-original" data-viewer-photo="" draggable={false} src={original.url}
              alt={selected ? viewerPhotoLabel(position, request.images.length) : ''}
              onError={() => { originalFailed.current = true; setOriginal(undefined); setFailed(true); }} />
          )}
        </div>
      ) : selected && <p role="status" className="dlink-viewer-status">{failed ? 'Image unavailable' : 'Loading image…'}</p>}
    </>
  );
}

export function FullscreenImageViewer() {
  const state = useSyncExternalStore(imageViewer.subscribe, imageViewer.snapshot, () => null);
  if (!state) return null;
  return createPortal(<Viewer key={state.request.id} {...state} />, document.body);
}

function Viewer({ request, closing }: { request: ViewerRequest; closing: boolean }) {
  const [index, setIndex] = useState(request.initialIndex);
  const indexRef = useRef(index);
  const [frame, setFrame] = useState(emptyFrame);
  const [fitted, setFitted] = useState<Size>(request.origin?.image ?? emptyFrame);
  const [desktop, setDesktop] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const idle = useRef<number | undefined>(undefined);
  const backgroundPress = useRef<{ id: number; x: number; y: number } | undefined>(undefined);
  const reduced = Boolean(useReducedMotion());
  const controls = slideControls(index, request.images.length);
  const close = () => imageViewer.close(request.id);
  const gestures = useViewerGestures({
    index, count: request.images.length, frame, fitted, reduced, closing, close,
    toggleControls: () => setControlsVisible((visible) => !visible),
    moveTo: (next) => {
      const previous = indexRef.current;
      if (next === previous) return;
      const offset = gestures.track.get();
      indexRef.current = next;
      setIndex(next);
      gestures.panX.jump(0);
      gestures.panY.jump(0);
      gestures.scale.jump(1);
      if (!reduced) {
        gestures.track.jump(slideSettleOffset(offset, previous, next, frame.width));
        void animate(gestures.track, 0, { duration: viewerTiming.settle / 1000, ease: viewerEase });
      } else gestures.track.jump(0);
    },
  });
  const go = (next: number) => {
    if (closing) return;
    const bounded = slideIndex(next, request.images.length);
    if (bounded === indexRef.current) return;
    setControlsVisible(true);
    gestures.moveTo(bounded);
  };
  const input = useRef({ go, close, closing });
  input.current = { go, close, closing };

  useLayoutEffect(() => {
    const node = dialog.current;
    const stage = viewport.current;
    if (!node || !stage || !request.owns()) return;
    const unlock = lockViewerScroll(() => request.href === window.location.href && request.sameSession());
    try {
      showViewerDialog(node, request.trigger);
    } catch {
      unlock();
      restoreViewerFocus(request);
      imageViewer.close(request.id);
      imageViewer.finish(request.id);
      return;
    }
    const focus = request.keyboard ? node.querySelector<HTMLElement>('[data-viewer-close]') : surface.current;
    focus?.focus({ preventScroll: true });
    const media = window.matchMedia('(min-width: 768px) and (hover: hover) and (pointer: fine)');
    const measure = () => { setFrame(bounds(stage)); setDesktop(media.matches); };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    media.addEventListener('change', measure);
    window.visualViewport?.addEventListener('resize', measure);
    const keyboard = (event: KeyboardEvent) => {
      if (dialog.current !== node || !node.open || !request.owns() || event.altKey || event.ctrlKey || event.metaKey) return;
      if (!['Escape', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(event.key)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (input.current.closing) return;
      if (event.key === 'Escape') input.current.close();
      if (event.key === 'ArrowLeft') input.current.go(indexRef.current - 1);
      if (event.key === 'ArrowRight') input.current.go(indexRef.current + 1);
      if (event.key === 'Tab') {
        setControlsVisible(true);
        const controls = Array.from(node.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
        const current = controls.indexOf(document.activeElement as HTMLButtonElement);
        const next = current < 0 ? (event.shiftKey ? controls.length - 1 : 0)
          : (current + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
        controls[next]?.focus({ preventScroll: true });
      }
    };
    window.addEventListener('keydown', keyboard, true);
    return () => {
      window.removeEventListener('keydown', keyboard, true);
      observer.disconnect();
      media.removeEventListener('change', measure);
      window.visualViewport?.removeEventListener('resize', measure);
      node.close();
      unlock();
      restoreViewerFocus(request);
    };
  }, [request]);

  const reveal = () => {
    if (!controlsVisible) setControlsVisible(true);
    window.clearTimeout(idle.current);
    if (!desktop) return;
    idle.current = window.setTimeout(() => {
      if (!dialog.current?.querySelector('button:focus-visible')) setControlsVisible(false);
    }, 2800);
  };
  useEffect(() => {
    if (closing) return;
    reveal();
    return () => window.clearTimeout(idle.current);
  }, [desktop, closing]);

  useLayoutEffect(() => {
    const root = dialog.current;
    const layer = surface.current;
    if (!root || !layer) return;
    const stage = viewport.current;
    const origin = request.origin;
    const stageFrame = stage && bounds(stage);
    const canAnimate = !reduced && typeof layer.animate === 'function' && stageFrame && stageFrame.width > 0;
    if (!canAnimate) return;
    gestures.backdrop.jump(0);
    const dim = animate(gestures.backdrop, 1, { duration: viewerTiming.backdrop / 1000, ease: viewerEase });
    const item = request.images[request.initialIndex];
    const intrinsic = item.width && item.height ? { width: item.width, height: item.height } : origin?.natural;
    const desktop = window.matchMedia('(min-width: 768px) and (hover: hover) and (pointer: fine)').matches;
    const fit = intrinsic && fitImage(intrinsic, stageFrame, 'contain',
      desktop && (item.width || sameViewerSource(item.preview, item.original)) ? 1 : Infinity);
    const clip = fit && intersect(fit, stageFrame);
    const cleanupFlight = origin && fit && clip ? animateThumbnail(root, origin, fit, clip, true) : undefined;
    const motion = layer.animate(cleanupFlight
      ? [{ opacity: 0 }, { opacity: 0, offset: 0.72 }, { opacity: 1 }]
      : [{ opacity: 0, transform: 'scale(.985)' }, { opacity: 1, transform: 'none' }],
    { duration: viewerTiming.open, easing: cubic });
    const timer = window.setTimeout(() => cleanupFlight?.(), viewerTiming.open);
    return () => { window.clearTimeout(timer); motion.cancel(); dim.stop(); cleanupFlight?.(); };
  }, [request, reduced]);

  useLayoutEffect(() => {
    if (!closing) return;
    const root = dialog.current;
    const stage = viewport.current;
    const layer = surface.current;
    if (reduced || !root || !stage || !layer || typeof layer.animate !== 'function' || !request.owns()) {
      imageViewer.finish(request.id);
      return;
    }
    const selected = root.querySelector('[data-viewer-current] img');
    const current = selected && bounds(selected);
    const clip = current && intersect(current, bounds(stage));
    const destination = thumbnailFor(request.images, indexRef.current);
    const cleanup = destination && current && clip && animateThumbnail(root, destination, current, clip, false);
    // Stop an interrupted opening clone so only the selected slide animates out.
    root.querySelectorAll('.dlink-viewer-flight').forEach((flight, i, all) => {
      if (!cleanup || i < all.length - 1) flight.remove();
    });
    const fade = layer.animate([{ opacity: cleanup ? 0 : 1 }, { opacity: 0 }],
      { duration: viewerTiming.close, easing: cubic, fill: 'forwards' });
    const dim = animate(gestures.backdrop, 0, { duration: viewerTiming.backdrop / 1000, ease: viewerEase });
    const timer = window.setTimeout(() => imageViewer.finish(request.id), viewerTiming.close);
    return () => { window.clearTimeout(timer); fade.cancel(); dim.stop(); cleanup?.(); };
  }, [closing, reduced, request]);

  return (
    <dialog ref={dialog} className="dlink-viewer" aria-modal="true" aria-label="Image viewer"
      data-controls={controlsVisible && !closing} data-closing={closing}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onPointerDown={(event) => {
        backgroundPress.current = desktop && event.button === 0 && event.target === event.currentTarget
          ? { id: event.pointerId, x: event.clientX, y: event.clientY } : undefined;
      }}
      onPointerUp={(event) => {
        const start = backgroundPress.current;
        backgroundPress.current = undefined;
        if (start && start.id === event.pointerId && event.target === event.currentTarget &&
            Math.hypot(start.x - event.clientX, start.y - event.clientY) < 10 && gestures.scale.get() === 1) close();
      }}
      onPointerCancel={() => { backgroundPress.current = undefined; }}
      onPointerMove={() => { if (desktop && !closing) reveal(); }}>
      <motion.div className="dlink-viewer-backdrop" aria-hidden="true" style={{ opacity: gestures.backdrop }} />
      <div ref={viewport} className="dlink-viewer-viewport">
        <div className="dlink-viewer-surface" tabIndex={-1} ref={surface} {...gestures.handlers}>
          <motion.div className="dlink-viewer-track" style={{ x: gestures.track, y: gestures.down, scale: gestures.downScale }}>
            {request.images.map((item, position) => Math.abs(position - index) <= 1 && (
              <div key={item.id} className="dlink-viewer-slide" style={{ left: `${(position - index) * 100}%` }}
                aria-hidden={position !== index} data-viewer-current={position === index ? '' : undefined}>
                <motion.div className="dlink-viewer-photo" style={position === index
                  ? { x: gestures.panX, y: gestures.panY, scale: gestures.scale } : undefined}>
                  <Photo item={item} position={position} selected={position === index} closing={closing}
                    request={request} fallback={position === request.initialIndex ? request.origin : undefined}
                    frame={frame} desktop={desktop} onNatural={setFitted} />
                </motion.div>
              </div>
            ))}
          </motion.div>
        </div>
      </div>
      <button className="dlink-viewer-control dlink-viewer-close" data-viewer-close type="button"
        aria-label="Close image viewer" onClick={close}><X strokeWidth={1.7} size={24} /></button>
      {controls.dots > 0 && (
        <>
          <p className="dlink-viewer-counter dlink-viewer-control" aria-live="polite">{controls.counter}</p>
          <button className="dlink-viewer-control dlink-viewer-arrow dlink-viewer-previous" type="button"
            disabled={!controls.previous} aria-label="Previous image" onClick={() => go(index - 1)}>
            <ChevronLeft strokeWidth={1.7} size={22} />
          </button>
          <button className="dlink-viewer-control dlink-viewer-arrow dlink-viewer-next" type="button"
            disabled={!controls.next} aria-label="Next image" onClick={() => go(index + 1)}>
            <ChevronRight strokeWidth={1.7} size={22} />
          </button>
          <div className="dlink-viewer-dots dlink-viewer-control">
            {request.images.map((item, position) => (
              <button key={item.id} type="button" aria-label={`Show image ${position + 1}`}
                aria-current={index === position ? 'true' : undefined} onClick={() => go(position)}><span /></button>
            ))}
          </div>
        </>
      )}
    </dialog>
  );
}
