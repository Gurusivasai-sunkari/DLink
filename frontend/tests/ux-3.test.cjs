const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const path = require('node:path');
const { buildSync } = require('esbuild');
const frontend = path.resolve(__dirname, '..');
const source = buildSync({ absWorkingDir: frontend, stdin: { resolveDir: frontend, contents: [
  'export * from "./src/services/callbackProps";', 'export * from "./src/services/scrollAnchors";',
  'export * from "./src/services/galleryMedia";', 'export * from "./src/services/mediaVisibility";',
  'export * from "./src/services/funZoneMedia";', 'export * from "./src/services/funZoneUnseen";',
  'export * from "./src/services/funZoneContent";', 'export * from "./src/services/sessionBoundary";',
  'export * from "./src/services/privateMediaCache";', 'export * from "./src/services/feedReconciliation";',
  'export { apiClient } from "./src/services/api";',
].join('\n') }, bundle: true, platform: 'node', format: 'cjs', write: false,
  define: { 'import.meta.env': JSON.stringify({ VITE_API_URL: 'https://ux3.invalid' }) },
}).outputFiles[0].text;
const compiled = { exports: {} };
new Function('module', 'exports', 'require', source)(compiled, compiled.exports, require);
const { createCallbackProps, createScrollAnchors, galleryMedia, createMediaVisibility,
  FunZoneMediaController, createSessionMediaCleanup, createFunZoneUnseen, createFunPresentation, funZoneUnseen, listenFunZoneContent, loadFunZoneContent,
  sessionBoundary, apiClient, createPrivateMediaCache, reconcileFeedPosts } = compiled.exports;
let writes = 0;
beforeEach(() => {
  sessionBoundary.invalidate(); sessionBoundary.identify('ux3-viewer'); writes = 0;
  global.window = { innerHeight: 800, localStorage: { getItem: () => null, setItem: () => writes++ } };
  delete global.MutationObserver; delete global.IntersectionObserver;
});
const shallow = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((key) => Object.is(a[key], b[key]));
for (const count of [20, 100, 300]) test(`${count} cards: changing one post invalidates only that heavy card's memo props`, () => {
  const rows = Array.from({ length: count }, (_, id) => ({ id, likes: 0 }));
  const actions = rows.map(() => createCallbackProps());
  const previous = rows.map((post, i) => { const props = { post, onReact: () => 'old', allowed: true }; actions[i].commit(props); return actions[i].render(props); });
  const next = rows.map((post, i) => actions[i].render({ post: i === 3 ? { ...post, likes: 1 } : post, onReact: () => 'new', allowed: true }));
  assert.equal(next.filter((props, i) => !shallow(props, previous[i])).length, 1);
});
test('event bridges use only committed callbacks and preserve return values', () => {
  const bridge = createCallbackProps(); const first = { action: () => 'first' }; bridge.commit(first);
  const a = bridge.render(first); const next = { action: () => 'second' }; const b = bridge.render(next);
  assert.equal(a.action, b.action); assert.equal(b.action(), 'first'); bridge.commit(next); assert.equal(a.action(), 'second');
  bridge.dispose(); assert.equal(a.action(), undefined);
});
test('permission props and optional callback removal are never hidden from default memo comparison', () => {
  const bridge = createCallbackProps(); const old = bridge.render({ allowed: true, action: () => {} });
  assert.equal(shallow(old, bridge.render({ allowed: false, action: () => {} })), false);
  assert.equal(shallow(old, bridge.render({ allowed: true, action: undefined })), false);
});
test('old-account event bridges cannot invoke a newly captured action', () => {
  const { signal } = sessionBoundary.capture(); const bridge = createCallbackProps(() => !signal.aborted);
  const props = { action: () => assert.fail('old account callback executed') }; const stable = bridge.render(props); bridge.commit(props);
  sessionBoundary.invalidate(); sessionBoundary.identify('next'); assert.equal(stable.action(), undefined);
});

function anchors(count) {
  let top = 0; let reads = 0; let queries = 0; let mutation;
  global.Element = class Element {
    constructor(id) { this.dataset = { scrollAnchor: 'post:' + id }; this.id = id; }
    getBoundingClientRect() { reads++; return { top: this.id * 100 - top, bottom: this.id * 100 + 100 - top }; }
    matches() { return true; } querySelector() { return null; }
  };
  global.MutationObserver = class {
    constructor(callback) { mutation = callback; this.disconnected = false; }
    observe() {} disconnect() { this.disconnected = true; }
  };
  let rows = Array.from({ length: count }, (_, id) => new Element(id));
  const index = createScrollAnchors({ querySelectorAll() { queries++; return rows; } });
  return { index, rows, scroll(value) { top = value; reads = 0; }, stats: () => ({ reads, queries }),
    change(next) { rows = next; mutation([{ type: 'childList', addedNodes: next, removedNodes: [] }]); } };
}
for (const count of [20, 100, 300, 1000]) test(`scroll lookup reaches the visible row in ${count} anchors with logarithmic geometry work`, () => {
  const fixture = anchors(count); const row = count - 2; fixture.scroll(row * 100);
  assert.equal(fixture.index.visible(800).anchor, 'post:' + row);
  assert.ok(fixture.stats().reads <= Math.ceil(Math.log2(count)) + 2);
  fixture.scroll(row * 100); fixture.index.visible(800); assert.equal(fixture.stats().queries, 1);
  assert.equal(fixture.index.find('post:' + (count - 1)), fixture.rows[count - 1]); fixture.index.dispose();
});
test('anchor reference index invalidates after pagination and deletion without stale ownership', () => {
  const fixture = anchors(20); fixture.index.find('post:19'); const extra = new Element(400);
  fixture.change([...fixture.rows.slice(1), extra]); assert.equal(fixture.index.find('post:0'), undefined);
  assert.equal(fixture.index.find('post:400'), extra); assert.equal(fixture.stats().queries, 2);
  fixture.index.dispose(); assert.equal(fixture.index.find('post:400'), undefined);
});

const attachment = (id) => ({ id: String(id), mediaId: String(id), kind: 'image', url: 'feed-' + id,
  originalUrl: 'original-' + id, thumbnailUrl: 'thumb-' + id, width: 1600, height: 1200 });
test('four-image grids select existing thumbnails in server order and retain originals only as viewer targets', () => {
  const rows = [3, 1, 4, 2].map(attachment); const selected = galleryMedia(rows, false);
  assert.deepEqual(selected.map((row) => row.id), ['3', '1', '4', '2']);
  assert.deepEqual(selected.map((row) => row.url), ['thumb-3', 'thumb-1', 'thumb-4', 'thumb-2']);
  assert.ok(selected.every((row) => row.variant === 'thumb' && row.origUrl.startsWith('original-')));
});
test('single feed images use feed variants, with safe fallback when a thumbnail is absent', () => {
  assert.equal(galleryMedia([attachment(1)], false)[0].url, 'feed-1');
  assert.equal(galleryMedia([attachment(1)], true)[0].url, 'thumb-1');
  assert.equal(galleryMedia([{ ...attachment(1), thumbnailUrl: null }, attachment(2)], false)[0].url, 'feed-1');
  assert.equal(galleryMedia(Array.from({ length: 6 }, (_, i) => attachment(i)), false).length, 4);
});
test('equivalent private thumbnail work shares one authorized lookup and never requests an original', async () => {
  const calls = []; const cache = createPrivateMediaCache(async (id, variant) => {
    calls.push([id, variant]); return { url: 'https://signed.invalid/thumb', expiresAt: null, expiresInSeconds: 120 };
  }, () => true);
  await Promise.all([cache.resolve('asset', 'thumb'), cache.resolve('asset', 'thumb')]);
  assert.deepEqual(calls, [['asset', 'thumb']]); sessionBoundary.invalidate(); sessionBoundary.identify('other');
  await cache.resolve('asset', 'thumb'); assert.equal(calls.length, 2);
});
test('distant media uses one shared observer, fires once and releases cancelled registrations', () => {
  const observers = [];
  global.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; this.disconnected = false; observers.push(this); }
    observe() {} unobserve() {} disconnect() { this.disconnected = true; }
  };
  const visibility = createMediaVisibility(); let ready = 0;
  const target = () => ({ getBoundingClientRect: () => ({ top: 30000, bottom: 30100, height: 100 }) });
  const a = target(), b = target(); const stopA = visibility.observe(a, () => ready++); const stopB = visibility.observe(b, () => ready++);
  assert.equal(ready, 0); assert.equal(observers.length, 1); assert.equal(visibility.size(), 2);
  observers[0].callback([{ target: a, isIntersecting: true }]); observers[0].callback([{ target: a, isIntersecting: true }]);
  assert.equal(ready, 1); stopA(); stopB(); assert.equal(visibility.size(), 0); assert.equal(observers[0].disconnected, true);
});
test('nearby private images can start immediately without waiting for an observer tick', () => {
  global.IntersectionObserver = class { constructor() { assert.fail('unnecessary observer'); } };
  const visibility = createMediaVisibility(); let ready = 0;
  visibility.observe({ getBoundingClientRect: () => ({ top: 400, bottom: 600, height: 200 }) }, () => ready++);
  assert.equal(ready, 1); assert.equal(visibility.size(), 0);
});

function uploadDeps(overrides = {}) {
  const revoked = [], deleted = [];
  return { revoked, deleted, deps: { compressImage: async (file) => file,
    readPreviewDataUrl: async () => assert.fail('production preview encoded as Base64'),
    createPreviewUrl: (file) => 'blob:' + file.name, revokePreviewUrl: (url) => revoked.push(url),
    uploadToR2: async (file) => ({ media: { id: file.name } }), deleteMedia: async (id) => deleted.push(id), ...overrides } };
}
const file = (name) => ({ name, size: 32, type: 'image/webp' });
test('object previews remain valid until the replacement consumer commits, and revoke exactly once', async () => {
  const fixture = uploadDeps(); const controller = new FunZoneMediaController('fun_zone', fixture.deps, () => {});
  await controller.selectFile(file('a')); await controller.selectFile(file('b')); assert.deepEqual(fixture.revoked, []);
  controller.releasePreviewsExcept('blob:b'); assert.deepEqual(fixture.revoked, ['blob:a']);
  controller.clear(false); assert.deepEqual(fixture.revoked, ['blob:a']); controller.releasePreviewsExcept(null);
  controller.dispose(); assert.deepEqual(fixture.revoked, ['blob:a', 'blob:b']);
});
test('unmount cancels upload work, releases owned URLs, and never publishes a late completion', async () => {
  let finish; const fixture = uploadDeps({ uploadToR2: () => new Promise((resolve) => { finish = resolve; }) });
  const changes = []; const controller = new FunZoneMediaController('fun_zone', fixture.deps, (state) => changes.push(state));
  const work = controller.selectFile(file('pending')); await Promise.resolve(); await Promise.resolve();
  controller.dispose(); const before = changes.length; finish({ media: { id: 'late' } });
  assert.equal(await work, false); assert.equal(changes.length, before); assert.deepEqual(fixture.revoked, ['blob:pending']);
  assert.equal(controller.getState().previewUrl, null);
});
test('account switching cannot send old-upload cleanup using the new account credentials', async () => {
  let finish; const fixture = uploadDeps({ uploadToR2: () => new Promise((resolve) => { finish = resolve; }) });
  fixture.deps.deleteMedia = createSessionMediaCleanup(fixture.deps.deleteMedia);
  const controller = new FunZoneMediaController('fun_zone', fixture.deps, () => {});
  const work = controller.selectFile(file('private')); await Promise.resolve(); await Promise.resolve();
  sessionBoundary.invalidate(); sessionBoundary.identify('new-account'); finish({ media: { id: 'old-private-id' } });
  assert.equal(await work, false); assert.deepEqual(fixture.deleted, []); assert.deepEqual(fixture.revoked, ['blob:private']);
});

test('unseen count snapshots are stable and duplicate ownership causes no repeated writes or notifications', () => {
  const store = createFunZoneUnseen(); let notifications = 0; store.subscribe(() => notifications++);
  store.publish('meme', [{ key: 'meme:1', categories: ['memes'] }]); assert.equal(writes, 0);
  const snapshot = store.counts(); for (let i = 0; i < 1000; i++) assert.equal(store.counts(), snapshot);
  store.own('meme:1'); const after = notifications; for (let i = 0; i < 1000; i++) store.own('meme:1');
  assert.equal(writes, 1); assert.equal(notifications, after); assert.equal(store.counts().all, 0);
});
function hub() { const handlers = new Map(); return { subscribe(name, handler) { handlers.set(name, handler); return () => handlers.delete(name); },
  fire(name, value) { handlers.get(name)?.(value); }, size: () => handlers.size }; }
for (const order of ['public-first', 'owner-first']) test(`publication ownership converges without duplicates or identity disclosure: ${order}`, () => {
  const events = hub(); const stop = listenFunZoneContent(events);
  const publish = () => events.fire('fun_zone:content_created', { kind: 'meme', item: { id: 'anonymous', isAnonymous: true } });
  const own = () => events.fire('fun_zone:content_owned', { kind: 'meme', id: 'anonymous' });
  if (order === 'public-first') { publish(); own(); } else { own(); publish(); }
  publish(); own(); assert.equal(funZoneUnseen.counts().all, 0); assert.equal(writes, 1); stop(); assert.equal(events.size(), 0);
});
test('missing private ownership marker is repaired by reconciliation even when its public event races the read', async () => {
  const previousMeme = apiClient.listMemes, previousCreative = apiClient.listCreativeEntries; let resolve;
  apiClient.listMemes = () => new Promise((done) => { resolve = done; }); apiClient.listCreativeEntries = async () => ({ entries: [] });
  const events = hub(); const stop = listenFunZoneContent(events);
  try {
    const recovery = loadFunZoneContent();
    events.fire('fun_zone:content_created', { kind: 'meme', item: { id: 'racing', isAnonymous: true } });
    funZoneUnseen.acknowledge(['meme:racing']);
    events.fire('fun_zone:content_created', { kind: 'meme', item: { id: 'other' } });
    resolve({ memes: [{ id: 'racing', isOwn: true }] }); await recovery;
    assert.equal(funZoneUnseen.hasSeen('meme:racing'), true); assert.equal(funZoneUnseen.counts().all, 1);
  } finally { stop(); apiClient.listMemes = previousMeme; apiClient.listCreativeEntries = previousCreative; }
});
test('trusted ownership from a read clears an unread public event without a marker', async () => {
  const previousMeme = apiClient.listMemes, previousCreative = apiClient.listCreativeEntries; let resolve;
  apiClient.listMemes = () => new Promise((done) => { resolve = done; }); apiClient.listCreativeEntries = async () => ({ entries: [] });
  const events = hub(); const stop = listenFunZoneContent(events);
  try {
    const recovery = loadFunZoneContent(); events.fire('fun_zone:content_created', { kind: 'meme', item: { id: 'mine', isAnonymous: true } });
    resolve({ memes: [{ id: 'mine', isOwn: true }] }); await recovery; assert.equal(funZoneUnseen.counts().all, 0);
  } finally { stop(); apiClient.listMemes = previousMeme; apiClient.listCreativeEntries = previousCreative; }
});
test('large-list reconciliation preserves every unrelated object and permission filtering', () => {
  const rows = Array.from({ length: 300 }, (_, i) => ({ id: String(i), likes: 0, createdAtMs: i, comments: [] }));
  const baseline = new Map(rows.map((row) => [row.id, row])); const incoming = rows.map((row, i) => i === 7 ? { ...row, likes: 1 } : row);
  const result = reconcileFeedPosts(rows, incoming, baseline, rows.map((row) => row.id), (row) => row.id !== '8');
  assert.equal(result.length, 299); assert.equal(result.filter((row) => row !== rows[Number(row.id)]).length, 1);
  assert.equal(result.find((row) => row.id === '7').likes, 1);
});
test('an observer callback queued before a tab switch cannot acknowledge a new off-screen arrival', () => {
  const store = createFunZoneUnseen();
  store.publish('creative', [{ key: 'creative:old', categories: ['shots'] }]);
  const previousTab = createFunPresentation(store.acknowledge, store.capture());
  previousTab.dispose();
  store.publish('creative', [{ key: 'creative:old', categories: ['shots'] }, { key: 'creative:new', categories: ['shots'] }]);
  previousTab.acknowledge(['creative:old', 'creative:new']); assert.equal(store.counts().all, 2);
  const currentTab = createFunPresentation(store.acknowledge, store.capture());
  currentTab.acknowledge(['creative:old']); assert.equal(store.counts().all, 1); currentTab.dispose();
});

test('a thousand-message history preserves unrelated memo props while updating reaction and permission flags', () => {
  const rows = Array.from({ length: 1000 }, (_, id) => ({ id: String(id), reactions: [] }));
  const bridges = rows.map(() => createCallbackProps());
  const props = (msg, index) => ({ msg, isMine: index % 2 === 0, isGroupedWithPrev: index > 0,
    alreadyReported: false, isStaff: false, animateEntry: false, onReact: () => msg.id });
  const previous = rows.map((msg, index) => { const value = props(msg, index); bridges[index].commit(value); return bridges[index].render(value); });
  const next = rows.map((msg, index) => bridges[index].render(props(index === 700 ? { ...msg, reactions: ['like'] } : msg, index)));
  assert.equal(next.filter((value, index) => !shallow(value, previous[index])).length, 1);
  const revoked = bridges[700].render({ ...props(rows[700], 700), isStaff: true });
  assert.equal(shallow(revoked, previous[700]), false);
  bridges.forEach((bridge) => bridge.dispose());
  assert.equal(previous[700].onReact(), undefined);
});

test('two-image desktop posts use feed variants for sharpness while 3-4 image grids and small tiles use thumb', () => {
  const two = [1, 2].map(attachment);
  assert.deepEqual(galleryMedia(two, false).map((g) => g.variant), ['feed', 'feed']);
  assert.deepEqual(galleryMedia(two, true).map((g) => g.variant), ['thumb', 'thumb']);
  const three = [1, 2, 3].map(attachment);
  assert.deepEqual(galleryMedia(three, false).map((g) => g.variant), ['thumb', 'thumb', 'thumb']);
});

test('scrollAnchors skips zero-size hidden anchors before selecting a visible row', () => {
  global.Element = class Element {
    constructor(id, hidden = false) { this.dataset = { scrollAnchor: 'post:' + id }; this.id = id; this.hidden = hidden; }
    getBoundingClientRect() {
      return this.hidden ? { top: 0, bottom: 0, width: 0, height: 0 } : { top: 120, bottom: 320, width: 600, height: 200 };
    }
    matches() { return true; } querySelector() { return null; }
  };
  global.MutationObserver = class { observe() {} disconnect() {} };
  const rows = [new global.Element(0, true), new global.Element(1, false)];
  const index = createScrollAnchors({ querySelectorAll: () => rows });
  assert.equal(index.visible(800).anchor, 'post:1');
  index.dispose();
});
