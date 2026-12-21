const assert = require('node:assert/strict');
const { beforeEach, test } = require('node:test');
const path = require('node:path');
const { buildSync } = require('esbuild');

const frontend = path.resolve(__dirname, '..');
const media = ['imageViewerGeometry', 'imageViewerState', 'imageViewerLoading', 'useViewerGestures'];
const services = ['sessionBoundary', 'resourceAccess', 'contentRevocation', 'privateMediaCache', 'api'];
const contents = [
  ...media.map((name) => `export * from "./src/components/media/${name}";`),
  ...services.map((name) => `export * from "./src/services/${name}";`),
].join('\n');
const { text } = buildSync({
  absWorkingDir: frontend, stdin: { contents, resolveDir: frontend },
  bundle: true, format: 'cjs', platform: 'node', write: false, external: ['react', 'framer-motion'],
  define: { 'import.meta.env': JSON.stringify({ VITE_API_URL: 'https://dlink.invalid' }) },
}).outputFiles[0];
const compiled = { exports: {} };
let hookHost;
const motionValue = (initial) => ({
  value: initial,
  get() { return this.value; },
  set(value) { this.value = value; },
  jump(value) { this.value = value; },
  stop() {},
});
const reactHooks = { useRef: (current) => hookHost.slot(() => ({ current })), useEffect: (body, deps) => hookHost.effect(body, deps) };
const motionHooks = {
  useMotionValue: (initial) => hookHost.slot(() => motionValue(initial)),
  animate: (value, next) => { value.set(next); },
};
new Function('module', 'exports', 'require', text)(compiled, compiled.exports, (name) =>
  name === 'react' ? reactHooks : name === 'framer-motion' ? motionHooks : require(name));
const {
  slideIndex, slideControls, fitImage, intersect, dragMode, releasedSlide, shouldDismiss,
  boundZoom, restingZoom, zoomAround, thumbnailFor, viewerDuration, viewerPhotoLabel,
  createViewerHistory, imageViewer, captureImageAccess, lockViewerScroll,
  sessionBoundary, markPostDeleted, revokeRoom, revokePrivateMedia, createPrivateMediaCache,
  loadViewerImage, decodeViewerImage, sameViewerSource, viewerImageRequests,
  slideSettleOffset, restoreViewerFocus, useViewerGestures, showViewerDialog,
} = compiled.exports;

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function navigation() {
  let url = 'https://app.dlink.invalid/communities?chat=room';
  const entries = [{ chatId: 'room', detailId: null }];
  let pushes = 0;
  let backs = 0;
  return {
    href: () => url,
    navigate: (next) => { url = next; },
    state: () => entries.at(-1),
    push: (state) => { pushes++; entries.push(state); },
    replace: (state) => { entries[entries.length - 1] = state; },
    back: () => { backs++; if (entries.length > 1) entries.pop(); },
    counts: () => ({ pushes, backs }),
  };
}

function installHistory() {
  const transport = navigation();
  global.window = {
    ...global.window,
    location: { get href() { return transport.href(); } },
    history: {
      get state() { return transport.state(); },
      pushState: transport.push, replaceState: transport.replace, back: transport.back,
    },
  };
  return transport;
}

const photo = (id, source = 'https://assets.invalid/photo.webp') => ({
  id, preview: source, original: source, thumbnail: () => undefined,
});
const assets = ['1', '2', '3', '4'].map((id) => photo(id));
const portrait = { width: 320, height: 580 };
const stage = { x: 0, y: 60, ...portrait };

beforeEach(() => {
  sessionBoundary.invalidate();
  sessionBoundary.identify('viewer-1');
  installHistory();
  imageViewer.pop();
  global.fetch = () => { throw new Error('Live transport disabled'); };
});

for (const index of [0, 1, 3]) {
  test('opening slide ' + index + ' keeps the provided order and counter', () => {
    const nav = installHistory();
    imageViewer.open(assets, index, {}, true);
    const { request } = imageViewer.snapshot();
    assert.equal(request.initialIndex, index);
    assert.equal(request.images[index].id, String(index + 1));
    assert.deepEqual(slideControls(index, request.images.length), {
      counter: `${index + 1} / 4`, dots: 4, previous: index > 0, next: index < 3,
    });
    assert.equal(nav.counts().pushes, 1);
  });
}

test('single photos have no counter, dots, or before/after navigation', () => {
  assert.deepEqual(slideControls(0, 1), { counter: '', dots: 0, previous: false, next: false });
  assert.equal(releasedSlide(0, 1, -200, -2, 360), 0);
});

test('indices are bounded and non-finite input falls back to the first image', () => {
  for (const input of [-5, NaN, Infinity]) assert.equal(slideIndex(input, 4), 0);
  assert.equal(slideIndex(99, 4), 3);
  assert.equal(slideIndex(2.9, 4), 2);
  imageViewer.open([], 5, {}, false);
  assert.equal(imageViewer.snapshot(), null);
});

const modes = [
  ['dominant horizontal', { x: -25, y: 4 }, 1, 1, true, 'slide'],
  ['dominant down', { x: 5, y: 24 }, 1, 1, true, 'dismiss'],
  ['small movement', { x: 4, y: 4 }, 1, 1, true, 'detect'],
  ['diagonal cancellation', { x: 24, y: 23 }, 1, 1, true, 'cancel'],
  ['pinch takes priority', { x: 30, y: 120 }, 1, 2, true, 'pinch'],
  ['zoomed horizontal pan', { x: 110, y: 5 }, 3, 1, true, 'pan'],
  ['zoomed downward pan', { x: 4, y: 110 }, 3, 1, true, 'pan'],
  ['mouse drag at normal zoom', { x: -70, y: 3 }, 1, 1, false, 'cancel'],
];
for (const [name, delta, scale, pointers, touch, want] of modes) {
  test(name, () => assert.equal(dragMode(delta, scale, pointers, touch), want));
}

test('swipes can advance or go back without wrapping or skipping', () => {
  assert.equal(releasedSlide(2, 4, -140, 0, 390), 3);
  assert.equal(releasedSlide(2, 4, 140, 0, 390), 1);
  assert.equal(releasedSlide(0, 4, 170, 1, 390), 0);
  assert.equal(releasedSlide(3, 4, -170, -1, 390), 3);
});

test('fast intentional flick changes slides while short or reversed flick returns', () => {
  assert.equal(releasedSlide(1, 4, -26, -0.8, 390), 2);
  assert.equal(releasedSlide(1, 4, -26, -0.2, 390), 1);
  assert.equal(releasedSlide(1, 4, -26, 0.8, 390), 1);
  assert.equal(releasedSlide(1, 4, -12, -2, 390), 1);
});

test('only deliberate downward distance or velocity dismisses', () => {
  assert.equal(shouldDismiss(120, 0.1, 550), true);
  assert.equal(shouldDismiss(36, 0.7, 550), true);
  assert.equal(shouldDismiss(90, 0.2, 550), false);
  assert.equal(shouldDismiss(-250, -2, 550), false);
});

test('zoom clamps at 1x and 4x and limits pan by fitted image size', () => {
  assert.deepEqual(boundZoom({ x: 100, y: 100, scale: 0.3 }, portrait, portrait), restingZoom);
  assert.deepEqual(boundZoom({ x: -1000, y: 1000, scale: 6 }, { width: 320, height: 200 }, portrait),
    { x: -480, y: 110, scale: 4 });
  assert.deepEqual(boundZoom({ x: 1000, y: 80, scale: 1.5 }, { width: 320, height: 100 }, portrait),
    { x: 80, y: 0, scale: 1.5 });
});

test('focal point stays under the tap and returning to 1x recenters', () => {
  const detail = { x: 40, y: -35 };
  const zoomed = zoomAround(restingZoom, detail, detail, 2.5, portrait, portrait);
  assert.deepEqual(zoomed, { x: -60, y: 52.5, scale: 2.5 });
  assert.deepEqual(zoomAround(zoomed, detail, detail, 1, portrait, portrait), restingZoom);
});

test('contain preserves portrait, landscape, square and panoramic dimensions', () => {
  const cases = [
    [{ width: 320, height: 640 }, [290, 580]],
    [{ width: 800, height: 400 }, [320, 160]],
    [{ width: 500, height: 500 }, [320, 320]],
    [{ width: 1600, height: 200 }, [320, 40]],
  ];
  for (const [img, [width, height]] of cases) {
    assert.deepEqual(fitImage(img, stage), {
      x: (320 - width) / 2, y: 60 + (580 - height) / 2, width, height,
    });
  }
});

test('desktop can cap upscale and a cover thumbnail retains its cropped source geometry', () => {
  assert.deepEqual(fitImage({ width: 100, height: 60 }, stage, 'contain', 1),
    { x: 110, y: 320, width: 100, height: 60 });
  const crop = { x: 20, y: 20, width: 100, height: 100 };
  const image = fitImage({ width: 800, height: 400 }, crop, 'cover');
  assert.deepEqual(image, { x: -30, y: 20, width: 200, height: 100 });
  assert.deepEqual(intersect(image, crop), crop);
});

test('return geometry resolves the selected thumbnail or falls back when it disappeared', () => {
  const items = [{ thumbnail: () => ({ x: 5 }) }, { thumbnail: () => undefined }, { thumbnail: () => ({ x: 40 }) }];
  assert.deepEqual(thumbnailFor(items, 2), { x: 40 });
  assert.equal(thumbnailFor(items, 1), undefined);
  assert.equal(thumbnailFor(items, 50), undefined);
});

test('the viewer owns exactly one history entry, retains route state, and reconciles repeated close', () => {
  const nav = installHistory();
  const original = nav.state();
  imageViewer.open(assets, 1, {}, true);
  imageViewer.open(assets, 3, {}, false);
  const { request } = imageViewer.snapshot();
  assert.equal(request.initialIndex, 1);
  for (const index of [2, 3, 1]) slideControls(index, request.images.length);
  assert.equal(nav.counts().pushes, 1);
  assert.equal(nav.state().chatId, 'room');
  assert.deepEqual(Object.keys(nav.state()).sort(), ['chatId', 'detailId', 'dlinkImageViewer']);
  imageViewer.close(request.id);
  imageViewer.close(request.id);
  assert.equal(nav.counts().backs, 1);
  assert.equal(imageViewer.pop(), true);
  imageViewer.finish(request.id);
  assert.equal(imageViewer.snapshot(), null);
  assert.deepEqual(nav.state(), original);
});

test('browser Back dismisses without a second traversal and preserves the current screen', () => {
  const nav = installHistory();
  imageViewer.open(assets, 2, {}, false);
  nav.back();
  assert.equal(imageViewer.pop(), true);
  assert.equal(imageViewer.snapshot().closing, true);
  assert.equal(nav.counts().backs, 1);
  assert.match(nav.href(), /communities/);
});

test('no blind Back call when history ownership was lost or pushState refused', () => {
  const nav = navigation();
  const denied = createViewerHistory({ ...nav, push: () => { throw new Error('denied'); } });
  denied.open(1);
  denied.close();
  assert.equal(nav.counts().backs, 0);
  const history = createViewerHistory(nav);
  history.open(7);
  nav.navigate('https://app.dlink.invalid/saved');
  history.close();
  assert.equal(nav.counts().backs, 0);
});

test('history fallback releases an interrupted traversal and its timer is cancelled on a normal Back', () => {
  const nav = navigation();
  let fallback;
  let cancelled = 0;
  const blocked = createViewerHistory({
    ...nav, back: () => {}, defer: (work) => { fallback = work; return () => { cancelled++; }; },
  });
  blocked.open(1);
  blocked.close();
  assert.equal(blocked.busy(), true);
  fallback();
  assert.equal(blocked.busy(), false);
  assert.equal(nav.state().dlinkImageViewer, undefined);
  const normal = createViewerHistory({
    ...nav, defer: (work) => { fallback = work; return () => { cancelled++; }; },
  });
  normal.open(2);
  normal.close();
  assert.equal(normal.pop(), true);
  assert.equal(cancelled, 1);
});

test('repeated open and close cycles release the owned viewer and reject stale finish calls', () => {
  const nav = installHistory();
  for (let cycle = 0; cycle < 3; cycle++) {
    imageViewer.open(assets, 1, {}, false);
    const { id } = imageViewer.snapshot().request;
    imageViewer.finish(id - 1);
    assert.equal(imageViewer.snapshot().request.id, id);
    imageViewer.close(id);
    assert.equal(imageViewer.pop(), true);
    imageViewer.finish(id);
  }
  assert.deepEqual(nav.counts(), { pushes: 3, backs: 3 });
  assert.equal(imageViewer.snapshot(), null);
});

test('session invalidation drops private references without putting sources in history', () => {
  const nav = installHistory();
  const privatePath = '/api/media/secret/access';
  imageViewer.open([photo('item', privatePath)], 0, {}, false);
  assert.equal(JSON.stringify(nav.state()).includes(privatePath), false);
  const owned = imageViewer.snapshot().request;
  sessionBoundary.identify('viewer-2');
  assert.equal(owned.owns(), false);
  assert.equal(imageViewer.snapshot(), null);
  assert.equal(nav.counts().backs, 0);
});

test('optimistic deletion removes an open post image without animating or refocusing its thumbnail', () => {
  const nav = installHistory();
  imageViewer.open(assets, 1, {}, false, { postId: 'current-post' });
  const { request } = imageViewer.snapshot();
  imageViewer.postDeletionPending('unrelated-post');
  assert.equal(imageViewer.snapshot().request, request);
  imageViewer.postDeletionPending('current-post');
  assert.equal(imageViewer.snapshot(), null);
  assert.equal(request.authorized(), false);
  assert.equal(request.owns(), false);
  assert.equal(nav.counts().backs, 1);
  assert.equal(imageViewer.pop(), true);
  imageViewer.finish(request.id);
  assert.equal(imageViewer.snapshot(), null);
});

for (const [name, resource, revoke] of [
  ['post', { postId: 'post' }, () => markPostDeleted('post')],
  ['room', { roomId: 'room' }, () => revokeRoom('room')],
  ['media', {}, () => revokePrivateMedia('private-photo')],
  ['comment', { commentId: 'comment' }, () => imageViewer.revokedItem('commentId', 'comment')],
  ['message', { messageId: 'message' }, () => imageViewer.revokedItem('messageId', 'message')],
  ['Study answer', { studyId: 'doubt', answerId: 'answer' }, () => imageViewer.checkStudyAccess([{ id: 'doubt', answers: [] }])],
]) {
  test(name + ' revocation immediately removes the viewer', () => {
    imageViewer.open([photo('1', '/api/media/private-photo/access')], 0, {}, false, resource);
    assert.ok(imageViewer.snapshot());
    revoke();
    assert.equal(imageViewer.snapshot(), null);
  });
}

test('a previous-session URL result is discarded before image decoding', async () => {
  const access = captureImageAccess();
  const url = deferred();
  const controller = new AbortController();
  const load = loadViewerImage('/api/media/id/access', 'original', controller.signal, access.owns, {
    resolve: () => url.promise, decode: assert.fail, invalidate: assert.fail,
  });
  sessionBoundary.identify('new-viewer');
  url.resolve('https://signed.invalid/old');
  assert.equal(await load, undefined);
});

test('cancelled decode or an obsolete selected image cannot be published', async () => {
  const image = deferred();
  const controller = new AbortController();
  const load = loadViewerImage('https://assets.invalid/photo', 'feed', controller.signal, () => true, {
    resolve: async (source) => source, decode: () => image.promise, invalidate: assert.fail,
  });
  await Promise.resolve();
  controller.abort();
  image.resolve({ url: 'https://assets.invalid/photo', width: 10, height: 20 });
  assert.equal(await load, undefined);
});

test('preview and original reuse the same public image without a second request', () => {
  assert.equal(sameViewerSource('https://assets.invalid/photo', 'https://assets.invalid/photo'), true);
  assert.equal(sameViewerSource('/api/media/a/access', '/api/media/a/access'), false);
});

test('failed signed image decode refreshes authorization once, then leaves preview available', async () => {
  const attempts = [];
  const expires = new Error('CDN access expired');
  let refreshes = 0;
  await assert.rejects(loadViewerImage('/api/media/a/access', 'original', new AbortController().signal, () => true, {
    resolve: async (source, variant) => {
      attempts.push([source, variant]);
      return 'https://signed.invalid/download';
    },
    decode: async () => { throw expires; },
    invalidate: () => refreshes++,
  }), expires);
  assert.equal(refreshes, 1);
  assert.deepEqual(attempts, [['/api/media/a/access', 'original'], ['/api/media/a/access', 'original']]);
  assert.equal(sameViewerSource('/api/media/a/access', '/api/media/b/access'), false);
});

test('private cache reuses a fresh variant, respects expiry, and isolates accounts', async () => {
  let now = 0;
  let calls = 0;
  const cache = createPrivateMediaCache(async () => ({
    url: 'https://signed.invalid/' + ++calls, expiresAt: null, expiresInSeconds: 60,
  }), () => true, () => now);
  assert.equal(await cache.resolve('x', 'original'), await cache.resolve('x', 'original'));
  assert.equal(calls, 1);
  now = 31000;
  assert.equal(await cache.resolve('x', 'original'), 'https://signed.invalid/2');
  sessionBoundary.identify('viewer-2');
  assert.equal(await cache.resolve('x', 'original'), 'https://signed.invalid/3');
});

test('image decode abort removes the pending source and settles the promise', async () => {
  const pending = deferred();
  let removed = false;
  global.Image = class {
    decode() { return pending.promise; }
    removeAttribute(attribute) { removed = attribute === 'src'; }
  };
  const controller = new AbortController();
  const decode = decodeViewerImage('https://assets.invalid/photo', controller.signal);
  controller.abort();
  await assert.rejects(decode, { name: 'AbortError' });
  assert.equal(removed, true);
  pending.resolve();
});

test('scroll lock restores prior CSS values and scroll position without touching a parent lock', () => {
  const prior = new Map([['overflow-y', ['clip', 'important']], ['color', ['black', '']]]);
  const style = {
    getPropertyValue: (key) => prior.get(key)?.[0] ?? '',
    getPropertyPriority: (key) => prior.get(key)?.[1] ?? '',
    setProperty: (key, value, priority = '') => prior.set(key, [value, priority]),
    removeProperty: (key) => prior.delete(key),
  };
  global.document = { documentElement: { style, clientWidth: 780 }, body: { style: { overflow: 'hidden' } } };
  global.getComputedStyle = () => ({ getPropertyValue: () => 'auto' });
  Object.assign(window, { innerWidth: 800, scrollX: 3, scrollY: 510, scrollTo: (position) => {
    assert.deepEqual(position, { left: 3, top: 510, behavior: 'instant' });
  } });
  const unlock = lockViewerScroll(() => true);
  assert.equal(style.getPropertyValue('overflow-y'), 'hidden');
  assert.equal(style.getPropertyValue('scrollbar-gutter'), 'stable');
  window.scrollY = 0;
  unlock();
  assert.deepEqual([...prior.entries()].sort(), [['color', ['black', '']], ['overflow-y', ['clip', 'important']]]);
  assert.equal(document.body.style.overflow, 'hidden');
});

test('reduced motion leaves gallery navigation available and labels expose position only', () => {
  assert.equal(viewerDuration('open', false), 220);
  assert.equal(viewerDuration('close', false), 200);
  for (const animation of ['open', 'close', 'settle', 'controls', 'backdrop']) {
    assert.equal(viewerDuration(animation, true), 0);
  }
  assert.equal(releasedSlide(0, 4, -110, -0.3, 320), 1);
  assert.equal(viewerPhotoLabel(1, 4), 'Photo 2 of 4');
});

test('pagination jumps do not translate through unmounted slides', () => {
  assert.equal(slideSettleOffset(-80, 0, 1, 320), 240);
  assert.equal(slideSettleOffset(90, 2, 1, 320), -230);
  assert.equal(slideSettleOffset(0, 0, 3, 320), 0);
});

test('only the selected image can request an original and existing previews are retained', () => {
  const gallery = Array.from({ length: 4 }, (_, i) => ({
    preview: `/api/media/${i}/access`, original: `/api/media/${i}/access`,
  }));
  const requests = gallery.map((item, index) => viewerImageRequests(item, {
    selected: index === 1, closing: false, previewAvailable: index !== 2, originalSettled: false,
  }));
  assert.deepEqual(requests.map(({ original }) => original), [false, true, false, false]);
  assert.deepEqual(requests.map(({ preview }) => preview), [false, false, true, false]);
  assert.deepEqual(viewerImageRequests(gallery[1], {
    selected: true, closing: true, previewAvailable: false, originalSettled: false,
  }), { preview: false, original: false });
  assert.equal(viewerImageRequests(gallery[1], {
    selected: true, closing: false, previewAvailable: true, originalSettled: true,
  }).original, false);
});

test('a route change clears the overlay and drops old thumbnail authorization', () => {
  const nav = installHistory();
  imageViewer.open(assets, 0, {}, false);
  const request = imageViewer.snapshot().request;
  nav.navigate('https://app.dlink.invalid/study#answers');
  imageViewer.routeChanged();
  assert.equal(imageViewer.snapshot(), null);
  assert.equal(request.authorized(), false);
  assert.equal(nav.counts().backs, 0);
});

test('native dialog remembers a disposable focus anchor instead of a deleted post trigger', () => {
  const calls = [];
  const anchor = { style: {}, focus: () => calls.push('focus-anchor'), remove: () => calls.push('remove-anchor') };
  const parent = { append: (value) => { assert.equal(value, anchor); calls.push('append'); } };
  global.document = { createElement: () => anchor };
  const trigger = { closest: () => parent, focus: () => assert.fail('Trigger must not get native focus') };
  showViewerDialog({ showModal: () => calls.push('show') }, trigger);
  assert.deepEqual(calls, ['append', 'focus-anchor', 'show', 'remove-anchor']);
});

test('focus restoration skips deleted, unauthorized and inert triggers', () => {
  const nav = installHistory();
  let focused = 0;
  let inert = false;
  const trigger = {
    isConnected: true, closest: () => inert, getClientRects: () => [{}],
    focus: () => focused++,
  };
  const restore = (authorized) => restoreViewerFocus({ href: nav.href(), authorized: () => authorized, trigger });
  restore(false);
  inert = true;
  restore(true);
  inert = false;
  trigger.isConnected = false;
  restore(true);
  assert.equal(focused, 0);
  trigger.isConnected = true;
  restore(true);
  assert.equal(focused, 1);
});

// Drive the real hook's pointer handlers with deterministic motion values.
// DOM pointer dispatch, native focus behavior and animation playback require a browser.
function gestureHarness() {
  const slots = [];
  const effects = [];
  const queued = [];
  const timers = new Map();
  let cursor = 0;
  let timerId = 0;
  let index = 0;
  const actions = { close: 0, controls: 0, moves: [] };
  const target = new class {
    closest() { return this; }
    setPointerCapture() {}
  }();
  global.Element = target.constructor;
  global.document = { addEventListener() {}, removeEventListener() {} };
  Object.assign(window, {
    addEventListener() {}, removeEventListener() {},
    setTimeout: (callback) => { timers.set(++timerId, callback); return timerId; },
    clearTimeout: (id) => timers.delete(id),
  });
  const slot = (init) => {
    const current = cursor++;
    return slots[current] ??= init();
  };
  const render = (options = {}) => {
    cursor = 0;
    hookHost = {
      slot,
      effect(body, deps) {
        const at = cursor++;
        if (!effects[at] || deps.some((dep, i) => dep !== effects[at].deps[i])) {
          queued.push(() => {
            effects[at]?.cleanup?.();
            effects[at] = { deps, cleanup: body() };
          });
        }
      },
    };
    const result = useViewerGestures({
      index, count: 4, frame: stage, fitted: portrait, reduced: true, closing: false,
      moveTo: (next) => { index = next; actions.moves.push(next); },
      close: () => actions.close++, toggleControls: () => actions.controls++, ...options,
    });
    while (queued.length) queued.shift()();
    return result;
  };
  return {
    render, actions, timers, dispose: () => effects.forEach(({ cleanup }) => cleanup?.()),
    event: (x, y, timeStamp, pointerId = 1) => ({
      pointerId, clientX: x, clientY: y, timeStamp, button: 0, pointerType: 'touch',
      currentTarget: target, target,
    }),
  };
}

test('a short downward drag and a pointer cancellation restore the actual viewer state', () => {
  const harness = gestureHarness();
  const viewer = harness.render();
  viewer.handlers.onPointerDown(harness.event(150, 150, 0));
  viewer.handlers.onPointerMove(harness.event(150, 185, 160));
  assert.equal(viewer.down.get(), 35);
  assert.ok(viewer.backdrop.get() < 1);
  viewer.handlers.onPointerUp(harness.event(150, 185, 260));
  assert.equal(harness.actions.close, 0);
  assert.equal(viewer.backdrop.get(), 1);
  assert.equal(viewer.down.get(), 0);
  viewer.handlers.onPointerDown(harness.event(150, 150, 300));
  viewer.handlers.onPointerMove(harness.event(150, 300, 350));
  viewer.handlers.onPointerCancel();
  assert.equal(viewer.down.get(), 0);
  assert.equal(viewer.downScale.get(), 1);
  assert.equal(viewer.backdrop.get(), 1);
  harness.dispose();
});

test('pinch takes over a live swipe, one remaining pointer pans, and changing images resets zoom', () => {
  const harness = gestureHarness();
  const viewer = harness.render();
  viewer.handlers.onPointerDown(harness.event(200, 320, 0));
  viewer.handlers.onPointerMove(harness.event(140, 320, 100));
  assert.equal(viewer.track.get(), -60);
  viewer.handlers.onPointerDown(harness.event(180, 320, 110, 2));
  assert.equal(viewer.track.get(), 0);
  viewer.handlers.onPointerMove(harness.event(260, 320, 120, 2));
  assert.equal(viewer.scale.get(), 3);
  viewer.handlers.onPointerUp(harness.event(260, 320, 130, 2));
  const pan = viewer.panX.get();
  viewer.handlers.onPointerMove(harness.event(160, 350, 150));
  assert.equal(viewer.panX.get(), pan + 20);
  viewer.handlers.onPointerUp(harness.event(160, 350, 160));
  assert.deepEqual(harness.actions.moves, []);
  assert.equal(harness.actions.close, 0);
  viewer.moveTo(1);
  assert.equal(viewer.scale.get(), 1);
  assert.equal(viewer.panX.get(), 0);
  assert.equal(viewer.panY.get(), 0);
  assert.deepEqual(harness.actions.moves, [1]);
  harness.dispose();
});

test('rotation restores the backdrop and unmount cancels a pending single-tap action', () => {
  const harness = gestureHarness();
  const viewer = harness.render();
  viewer.handlers.onPointerDown(harness.event(150, 150, 0));
  viewer.handlers.onPointerMove(harness.event(150, 230, 100));
  assert.ok(viewer.backdrop.get() < 1);
  const rotated = harness.render({ frame: { ...stage, width: 580, height: 320 } });
  assert.equal(rotated.backdrop.get(), 1);
  assert.equal(rotated.down.get(), 0);
  rotated.handlers.onPointerDown(harness.event(150, 150, 150));
  rotated.handlers.onPointerUp(harness.event(150, 150, 200));
  assert.equal(harness.timers.size, 1);
  harness.dispose();
  assert.equal(harness.timers.size, 0);
  assert.deepEqual(harness.actions, { close: 0, controls: 0, moves: [] });
});
