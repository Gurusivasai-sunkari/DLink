import { animate, useMotionValue } from 'framer-motion';
import { useEffect, useRef, type PointerEvent } from 'react';
import {
  boundZoom, clamp, dragMode, releasedSlide, restingDrag, restingZoom, sameViewerTap, shouldDismiss, zoomAround,
  viewerEase, viewerDuration, type Box, type DragMode, type Point, type Size, type Zoom,
} from './imageViewerGeometry';

type Contact = Point & { touch: boolean };
const point = (event: PointerEvent): Point => ({ x: event.clientX, y: event.clientY });
const delta = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export function useViewerGestures(options: {
  index: number; count: number; frame: Box; fitted: Size; reduced: boolean; closing: boolean;
  moveTo: (index: number) => void; close: () => void; toggleControls: () => void;
}) {
  const track = useMotionValue(0);
  const panX = useMotionValue(0);
  const panY = useMotionValue(0);
  const scale = useMotionValue(1);
  const down = useMotionValue(0);
  const backdrop = useMotionValue(1);
  const downScale = useMotionValue(1);
  const active = useRef(options);
  active.current = options;
  const pointers = useRef(new Map<number, Contact>()).current;
  const drag = useRef<{
    mode: DragMode; start: Point; last: Point; at: number; velocity: Point; image: boolean;
    touch: boolean; zoom: Zoom; pinch?: { at: Point; span: number };
  } | null>(null);
  const tap = useRef<{ origin: Point; touch: boolean; timer: number } | undefined>(undefined);
  const firstLayout = useRef(true);
  const currentZoom = (): Zoom => ({ x: panX.get(), y: panY.get(), scale: scale.get() });
  const relative = (p: Point) => {
    const frame = active.current.frame;
    return { x: p.x - frame.x - frame.width / 2, y: p.y - frame.y - frame.height / 2 };
  };
  const timing = () => ({ duration: viewerDuration('settle', active.current.reduced) / 1000, ease: viewerEase });
  const clearTap = () => {
    if (tap.current) window.clearTimeout(tap.current.timer);
    tap.current = undefined;
  };
  const setZoom = (value: Zoom, smooth = false) => {
    if (smooth) {
      void animate(panX, value.x, timing());
      void animate(panY, value.y, timing());
      void animate(scale, value.scale, timing());
    } else {
      panX.jump(value.x);
      panY.jump(value.y);
      scale.jump(value.scale);
    }
  };
  const resetDrag = (smooth = true, preserveBackdrop = false) => {
    const rest = restingDrag();
    if (smooth) {
      void animate(track, rest.track, timing());
      void animate(down, rest.down, timing());
      void animate(downScale, rest.downScale, timing());
      if (!preserveBackdrop) void animate(backdrop, rest.backdrop, timing());
    } else {
      track.jump(rest.track);
      down.jump(rest.down);
      downScale.jump(rest.downScale);
      if (!preserveBackdrop) backdrop.jump(rest.backdrop);
    }
  };
  const forgetPointers = () => {
    pointers.clear();
    drag.current = null;
    clearTap();
  };
  useEffect(() => {
    const cancel = () => {
      if (active.current.closing) return;
      forgetPointers();
      resetDrag(false);
      setZoom(restingZoom);
    };
    document.addEventListener('visibilitychange', cancel);
    window.addEventListener('blur', cancel);
    return () => {
      document.removeEventListener('visibilitychange', cancel);
      window.removeEventListener('blur', cancel);
      clearTap();
      for (const value of [track, down, downScale, backdrop, panX, panY, scale]) value.stop();
    };
  }, []);
  useEffect(() => {
    if (!options.frame.width || !options.frame.height || options.closing) return;
    const preserveBackdrop = firstLayout.current;
    firstLayout.current = false;
    forgetPointers();
    resetDrag(false, preserveBackdrop);
    setZoom(restingZoom);
  }, [options.frame.width, options.frame.height]);
  useEffect(() => {
    if (!options.closing) return;
    forgetPointers();
    for (const value of [track, down, downScale, panX, panY, scale]) value.stop();
  }, [options.closing]);

  const moveTo = (index: number) => {
    forgetPointers();
    setZoom(restingZoom);
    resetDrag(false);
    active.current.moveTo(index);
  };

  const toggleZoom = (p: Point) => {
    const before = currentZoom();
    const { fitted, frame } = active.current;
    const focal = relative(p);
    setZoom(zoomAround(before, focal, focal, before.scale > 1.001 ? 1 : 2.5, fitted, frame), true);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (active.current.closing || event.button !== 0 || pointers.size >= 2) return;
    const p = point(event);
    const touch = event.pointerType === 'touch' || event.pointerType === 'pen';
    const image = event.target instanceof Element && Boolean(event.target.closest('[data-viewer-photo]'));
    pointers.set(event.pointerId, { ...p, touch });
    event.currentTarget.setPointerCapture(event.pointerId);
    for (const value of [track, down, downScale, backdrop, panX, panY, scale]) value.stop();
    if (pointers.size === 1) {
      // An interrupted opening or cancelled dismiss cannot leave the backdrop translucent.
      resetDrag(false);
      drag.current = { mode: 'detect', start: p, last: p, at: event.timeStamp,
        velocity: { x: 0, y: 0 }, image, touch, zoom: currentZoom() };
      return;
    }
    clearTap();
    resetDrag(false);
    const [a, b] = [...pointers.values()];
    drag.current = { mode: 'pinch', zoom: currentZoom(), start: p, last: p, at: event.timeStamp,
      velocity: { x: 0, y: 0 }, image, touch, pinch: { at: relative(middle(a, b)), span: Math.max(1, distance(a, b)) } };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = drag.current;
    const contact = pointers.get(event.pointerId);
    if (!gesture || !contact || active.current.closing) return;
    const p = point(event);
    pointers.set(event.pointerId, { ...p, touch: contact.touch });
    const { frame, fitted, index, count } = active.current;
    if (pointers.size === 2 && gesture.pinch) {
      const [a, b] = [...pointers.values()];
      setZoom(zoomAround(gesture.zoom, gesture.pinch.at, relative(middle(a, b)),
        gesture.zoom.scale * distance(a, b) / gesture.pinch.span, fitted, frame));
      return;
    }
    const movement = delta(p, gesture.start);
    if (gesture.mode === 'detect') {
      gesture.mode = dragMode(movement, gesture.zoom.scale, pointers.size, gesture.touch);
      if (gesture.mode !== 'detect') clearTap();
    }
    const ms = Math.max(8, event.timeStamp - gesture.at);
    gesture.velocity = { x: (p.x - gesture.last.x) / ms, y: (p.y - gesture.last.y) / ms };
    gesture.last = p;
    gesture.at = event.timeStamp;
    if (gesture.mode === 'pan') {
      setZoom(boundZoom({ ...gesture.zoom, x: gesture.zoom.x + movement.x, y: gesture.zoom.y + movement.y }, fitted, frame));
    } else if (gesture.mode === 'slide' && count > 1) {
      const edge = (index === 0 && movement.x > 0) || (index === count - 1 && movement.x < 0);
      track.set(edge ? movement.x * 0.25 : clamp(movement.x, -frame.width, frame.width));
    } else if (gesture.mode === 'dismiss') {
      const y = Math.max(0, movement.y);
      const fraction = clamp(y / Math.max(1, frame.height), 0, 1);
      down.set(y);
      backdrop.set(1 - fraction * 0.84);
      downScale.set(1 - fraction * 0.09);
    }
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = drag.current;
    if (!gesture || !pointers.delete(event.pointerId)) return;
    if (pointers.size) {
      const [remaining] = pointers.values();
      drag.current = { ...gesture, mode: scale.get() > 1.001 ? 'pan' : 'cancel',
        start: remaining, last: remaining, zoom: currentZoom(), pinch: undefined };
      return;
    }
    drag.current = null;
    const p = point(event);
    const movement = delta(p, gesture.start);
    const velocity = event.timeStamp - gesture.at < 85 ? gesture.velocity : { x: 0, y: 0 };
    const { index, count, frame, reduced, closing } = active.current;
    if (closing) return;
    if (gesture.mode === 'slide') {
      const next = releasedSlide(index, count, movement.x, velocity.x, frame.width);
      if (next === index || reduced) {
        if (next !== index) moveTo(next);
        else resetDrag();
      } else active.current.moveTo(next);
      return;
    }
    if (gesture.mode === 'dismiss' && shouldDismiss(movement.y, velocity.y, frame.height)) {
      active.current.close();
      return;
    }
    resetDrag();
    if (gesture.mode !== 'detect' || distance(p, gesture.start) >= 10) return;
    if (!gesture.image) {
      if (!gesture.touch && scale.get() === 1) active.current.close();
      return;
    }
    if (tap.current && sameViewerTap(tap.current, p, gesture.touch)) {
      clearTap();
      toggleZoom(p);
      return;
    }
    clearTap();
    tap.current = { origin: p, touch: gesture.touch, timer: window.setTimeout(() => {
      tap.current = undefined;
      if (gesture.touch && !active.current.closing) active.current.toggleControls();
    }, gesture.touch ? 245 : 430) };
  };

  const onPointerCancel = () => { forgetPointers(); resetDrag(); };
  return { track, down, downScale, backdrop, panX, panY, scale, moveTo,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture: (event: PointerEvent) => {
      if (pointers.has(event.pointerId)) onPointerCancel();
    } } };
}
