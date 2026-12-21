const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const path = require('node:path');
const { buildSync } = require('esbuild');
const frontend = path.resolve(__dirname, '..');
const bundle = buildSync({ absWorkingDir: frontend, stdin: {
  contents: 'export * from "./src/services/funZoneUnseen"; export * from "./src/services/sessionBoundary"; export * from "./src/services/sessionStoragePolicy"; export * from "./src/services/feedReconciliation"; export * from "./src/services/funZoneContent"; export * from "./src/services/communityUnread"; export { apiClient, ApiError } from "./src/services/api";',
  resolveDir: frontend,
}, bundle: true, platform: 'node', format: 'cjs', write: false,
  define: { 'import.meta.env': JSON.stringify({ VITE_API_URL: 'https://ux2bc.invalid' }) },
}).outputFiles[0].text;
const compiled = { exports: {} };
new Function('module', 'exports', 'require', bundle)(compiled, compiled.exports, require);
const { createFunZoneUnseen, sessionBoundary, isPresented, stableContentOrder, mergeRecoveryRecords,
  subscribeSessionCollection, writeSessionCollection, readSessionCollection, listenFunZoneContent,
  loadFunZoneContent, funZoneUnseen, apiClient, ApiError, claimChatArrival, isUnreadChatArrival } = compiled.exports;
const values = new Map();
const item = (key, category = 'shots', own = false) => ({ key, categories: [category], own });
beforeEach(() => {
  sessionBoundary.invalidate(); values.clear();
  global.window = { localStorage: { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) } };
  sessionBoundary.identify('a');
});
test('viewing Shots immediately clears Shots and decrements All while Memes remains unread', () => {
  const store = createFunZoneUnseen();
  store.publish('creative', ['1', '2', '3'].map((id) => item('creative:' + id)));
  store.publish('meme', ['1', '2'].map((id) => item('meme:' + id, 'memes')));
  assert.deepEqual(store.counts(), { all: 5, memes: 2, shots: 3, creativity: 0 });
  store.acknowledge(['creative:1', 'creative:2', 'creative:3']);
  assert.deepEqual(store.counts(), { all: 2, memes: 2, shots: 0, creativity: 0 });
  store.acknowledge(['meme:1', 'meme:2']); assert.equal(store.counts().all, 0);
});
test('opening All does not acknowledge unloaded or invisible categories', () => {
  const store = createFunZoneUnseen(); store.publish('creative', [item('creative:visible'), item('creative:below')]);
  store.acknowledge(['creative:visible', 'creative:unloaded']);
  assert.equal(store.counts().all, 1); assert.equal(store.hasSeen('creative:unloaded'), false);
});
test('duplicate realtime items and repeated acknowledgements count exactly once', () => {
  const store = createFunZoneUnseen(); const row = item('meme:1', 'memes');
  store.publish('meme', [row, row]); store.publish('meme', [row]); assert.equal(store.counts().all, 1);
  store.acknowledge(['meme:1', 'meme:1']); store.acknowledge(['meme:1']); assert.equal(store.counts().all, 0);
});
test('own public and anonymous submissions never contribute an unseen count', () => {
  const store = createFunZoneUnseen(); store.own('creative:anonymous');
  store.publish('creative', [item('creative:anonymous'), item('creative:own', 'shots', true)]);
  assert.equal(store.counts().all, 0);
});
test('a new arrival during acknowledgement is not cleared by the older snapshot', () => {
  const store = createFunZoneUnseen(); store.publish('creative', [item('creative:old')]);
  const captured = ['creative:old']; store.publish('creative', [item('creative:old'), item('creative:new')]);
  store.acknowledge(captured); assert.equal(store.counts().shots, 1); assert.equal(store.hasSeen('creative:new'), false);
});
test('a late refresh cannot restore an acknowledged badge', () => {
  const store = createFunZoneUnseen(); const row = item('creative:1'); store.publish('creative', [row]);
  store.acknowledge([row.key]); store.publish('creative', [{ ...row }]); assert.equal(store.counts().all, 0);
});
test('deleted and moderated rows are removed and cannot be resurrected by stale data', () => {
  const store = createFunZoneUnseen(); const row = item('creative:1'); store.publish('creative', [row]);
  store.remove(row.key); store.publish('creative', [row]); assert.equal(store.counts().all, 0); assert.equal(store.isRemoved(row.key), true);
});
test('the same server content in multiple categories counts once in All', () => {
  const store = createFunZoneUnseen(); store.publish('creative', [{ key: 'creative:1', categories: ['shots', 'creativity', 'shots'] }]);
  assert.deepEqual(store.counts(), { all: 1, shots: 1, creativity: 1, memes: 0 });
  store.acknowledge(['creative:1']); assert.equal(store.counts().all, 0);
});
test('different server types with the same ID remain independent', () => {
  const store = createFunZoneUnseen(); store.publish('creative', [item('creative:1')]); store.publish('meme', [item('meme:1', 'memes')]);
  store.acknowledge(['creative:1']); assert.equal(store.counts().memes, 1);
});
test('a denied local-storage write does not delay or roll back the visible acknowledgement', () => {
  window.localStorage.setItem = () => { throw new Error('disabled'); };
  const store = createFunZoneUnseen(); store.publish('creative', [item('creative:1')]); store.acknowledge(['creative:1']);
  assert.equal(store.counts().all, 0);
});
test('ID-only persistence survives refresh and is isolated between authenticated accounts', () => {
  const first = createFunZoneUnseen(); first.publish('creative', [item('creative:1')]); first.acknowledge(['creative:1']);
  const reloaded = createFunZoneUnseen(); reloaded.publish('creative', [item('creative:1')]); assert.equal(reloaded.counts().all, 0);
  const owns = first.capture(); sessionBoundary.invalidate(); sessionBoundary.identify('b');
  assert.equal(owns(), false); reloaded.publish('creative', [item('creative:1')]); assert.equal(reloaded.counts().all, 1);
  assert.deepEqual(JSON.parse([...values.values()][0]), ['creative:1']);
});
test('all retained acknowledgement structures stay bounded', () => {
  const store = createFunZoneUnseen(3);
  store.publish('creative', Array.from({ length: 10 }, (_, i) => item('creative:' + i)));
  for (let i = 0; i < 10; i++) { store.own('creative:' + i); store.remove('meme:' + i); }
  assert.deepEqual(store.sizes(), { records: 3, seen: 3, removed: 3 });
});
test('only actual visible content in a visible document meets presentation semantics', () => {
  assert.equal(isPresented(true, 200, 900, true), true);
  assert.equal(isPresented(true, 40, 400, true), false);
  assert.equal(isPresented(true, 200, 400, false), false);
  assert.equal(isPresented(false, 200, 400, true), false);
});
test('refresh and reactions keep existing cards in place, appending new arrivals', () => {
  const first = [{ id: 'b' }, { id: 'a' }];
  const next = stableContentOrder(first.map((item) => item.id), [{ id: 'new' }, { id: 'a' }, { id: 'b', likes: 2 }]);
  assert.deepEqual(next.map((item) => item.id), ['b', 'a', 'new']); assert.equal(next[0].likes, 2);
});
test('reconnect reconciliation preserves a new realtime arrival and a concurrent deletion', () => {
  const old = { id: 'old' }; const deleted = { id: 'deleted' }; const arrival = { id: 'new' };
  const result = mergeRecoveryRecords([old, arrival], [old, deleted], new Map([['old', old], ['deleted', deleted]]));
  assert.deepEqual(result.map((item) => item.id), ['new', 'old']);
});
test('session collections notify same-page subscribers without browser storage events', () => {
  const changes = []; const stop = subscribeSessionCollection('collection', () => changes.push(readSessionCollection('collection')));
  const rows = [{ id: 'one' }]; writeSessionCollection('collection', rows); writeSessionCollection('collection', rows); stop();
  writeSessionCollection('collection', []); assert.equal(changes.length, 1); assert.equal(changes[0], rows);
});

function eventHub() {
  const listeners = new Map();
  return { subscribe(event, handler) { listeners.set(event, handler); return () => listeners.delete(event); },
    fire(event, payload) { listeners.get(event)?.(payload); } };
}
const meme = (id) => ({ id, caption: id, reactions: {}, moderationStatus: 'PUBLISHED' });
test('production publication handlers deduplicate arrivals, honour private ownership, and remove moderated rows', () => {
  const hub = eventHub(); const stop = listenFunZoneContent(hub);
  hub.fire('fun_zone:content_created', { kind: 'meme', item: meme('one') });
  hub.fire('fun_zone:content_created', { kind: 'meme', item: meme('one') });
  assert.equal(readSessionCollection('dlink_v1_memes').length, 1); assert.equal(funZoneUnseen.counts().all, 1);
  hub.fire('fun_zone:content_owned', { kind: 'meme', id: 'own' });
  hub.fire('fun_zone:content_created', { kind: 'meme', item: meme('own') });
  assert.equal(funZoneUnseen.counts().all, 1);
  hub.fire('fun_zone:content_created', { kind: 'meme', item: { ...meme('held'), moderationStatus: 'PENDING_REVIEW' } });
  assert.equal(readSessionCollection('dlink_v1_memes').length, 2);
  hub.fire('fun_zone:content_removed', { kind: 'meme', id: 'one' });
  hub.fire('fun_zone:content_created', { kind: 'meme', item: meme('one') });
  assert.deepEqual(readSessionCollection('dlink_v1_memes').map((item) => item.id), ['own']);
  assert.equal(funZoneUnseen.counts().all, 0); stop();
});
test('production reconnect reads retain a concurrent event and never resurrect a deleted item', async () => {
  const previousMeme = apiClient.listMemes; const previousCreative = apiClient.listCreativeEntries;
  let resolve; apiClient.listMemes = () => new Promise((done) => { resolve = done; });
  apiClient.listCreativeEntries = async () => ({ entries: [] });
  const hub = eventHub(); const stop = listenFunZoneContent(hub);
  try {
    hub.fire('fun_zone:content_created', { kind: 'meme', item: meme('old') });
    const loading = loadFunZoneContent(10);
    hub.fire('fun_zone:content_created', { kind: 'meme', item: meme('new') });
    hub.fire('fun_zone:content_removed', { kind: 'meme', id: 'old' });
    resolve({ memes: [meme('old')] }); await loading;
    assert.deepEqual(readSessionCollection('dlink_v1_memes').map((row) => row.id), ['new']);
    assert.equal(funZoneUnseen.counts().all, 1);
  } finally { stop(); apiClient.listMemes = previousMeme; apiClient.listCreativeEntries = previousCreative; }
});
test('an old account response and an old account subscription cannot populate the next account', async () => {
  const previousMeme = apiClient.listMemes; const previousCreative = apiClient.listCreativeEntries;
  let resolve; apiClient.listMemes = () => new Promise((done) => { resolve = done; });
  apiClient.listCreativeEntries = async () => ({ entries: [] });
  const hub = eventHub(); const stop = listenFunZoneContent(hub);
  try {
    const loading = loadFunZoneContent(); sessionBoundary.invalidate(); sessionBoundary.identify('next-account');
    hub.fire('fun_zone:content_created', { kind: 'meme', item: meme('stale-event') });
    resolve({ memes: [meme('stale-response')] }); await loading;
    assert.equal(readSessionCollection('dlink_v1_memes'), undefined); assert.equal(funZoneUnseen.counts().all, 0);
  } finally { stop(); apiClient.listMemes = previousMeme; apiClient.listCreativeEntries = previousCreative; }
});
test('chat replay already present in history does not increment another unread badge', () => {
  const seen = new Set();
  assert.equal(claimChatArrival('history', [{ id: 'history' }], seen), false);
  assert.equal(claimChatArrival('new', [], seen), true); assert.equal(claimChatArrival('new', [], seen), false);
  assert.equal(isUnreadChatArrival('home', 'room-a', 'room-a', false), true);
  assert.equal(isUnreadChatArrival('communities', 'room-a', 'room-a', false), false);
  assert.equal(isUnreadChatArrival('communities', 'room-a', 'room-b', false), true);
  assert.equal(isUnreadChatArrival('home', null, 'room-b', true), false);
});
test('access denial clears cached content and blocks a later response or arrival in the same session', async () => {
  const previousMeme = apiClient.listMemes; const previousCreative = apiClient.listCreativeEntries;
  let resolve; apiClient.listMemes = async () => { throw new ApiError('access denied', 403); };
  apiClient.listCreativeEntries = () => new Promise((done) => { resolve = done; });
  const hub = eventHub(); const stop = listenFunZoneContent(hub);
  try {
    hub.fire('fun_zone:content_created', { kind: 'meme', item: meme('cached') });
    const loading = loadFunZoneContent();
    await Promise.resolve(); await Promise.resolve();
    resolve({ entries: [{ id: 'late', kind: 'Photography', createdAt: '2026-01-01T00:00:00Z' }] });
    await assert.rejects(loading, /access unavailable/);
    hub.fire('fun_zone:content_created', { kind: 'meme', item: meme('late-event') });
    assert.deepEqual(readSessionCollection('dlink_v1_memes'), []);
    assert.deepEqual(readSessionCollection('dlink_v1_open_mic'), []);
    assert.equal(funZoneUnseen.counts().all, 0);
  } finally { stop(); apiClient.listMemes = previousMeme; apiClient.listCreativeEntries = previousCreative; }
});
