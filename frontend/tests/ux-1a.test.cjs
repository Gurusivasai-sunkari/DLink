const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const path = require('node:path');
const { buildSync } = require('esbuild');

const frontend = path.resolve(__dirname, '..');
const bundle = buildSync({
  absWorkingDir: frontend,
  stdin: {
    contents: [
      'export * from "./src/services/sessionBoundary";',
      'export * from "./src/services/sessionStoragePolicy";',
      'export * from "./src/services/resourceAccess";',
      'export * from "./src/services/contentRevocation";',
      'export * from "./src/services/privateMediaCache";',
      'export * from "./src/services/api";',
      'export { RealtimeService } from "./src/services/realtime";',
      'export * from "./src/services/mappers";',
      'export { authStorage } from "./src/features/auth/mockAuth";',
    ].join('\n'),
    resolveDir: frontend,
  },
  bundle: true, platform: 'node', format: 'cjs', write: false,
  define: {
    'import.meta.env': JSON.stringify({ VITE_API_URL: 'https://dlink.invalid', VITE_API_TIMEOUT_MS: '3000' }),
  },
}).outputFiles[0].text;
const compiled = { exports: {} };
new Function('module', 'exports', 'require', bundle)(compiled, compiled.exports, require);

const {
  apiClient, authStorage, sessionBoundary, createResourceAccess, createLatestRequest,
  authorizedPost, denialStatus, createViewerCache, createPrivateMediaCache,
  setUnauthorizedHandler, purgeLegacyUserStorage, readSessionCollection, writeSessionCollection,
  mapBackendDoubt, mapBackendPost, mapBackendNotification, revokeRoom, roomAllowsPost, RealtimeService,
} = compiled.exports;

function storage() {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
    removeItem: (key) => map.delete(key),
  };
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function login(id, token = 'test-token-' + id) {
  sessionBoundary.identify(id);
  authStorage.setSession(token);
}
function logout() {
  sessionBoundary.invalidate();
  authStorage.clearSession();
}
function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  sessionBoundary.invalidate();
  setUnauthorizedHandler(null);
  global.window = { location: { origin: 'https://app.dlink.invalid' }, localStorage: storage(), sessionStorage: storage(), setTimeout, clearTimeout };
  global.fetch = () => { throw new Error('Test must stub fetch'); };
});

test('session collections do not cross accounts or accept deferred old writes', () => {
  login('A');
  const previous = sessionBoundary.capture();
  writeSessionCollection('messages', ['A']);
  logout();
  login('B');
  assert.equal(readSessionCollection('messages'), undefined);
  writeSessionCollection('messages', ['late A'], previous.signal);
  assert.equal(readSessionCollection('messages'), undefined);
});

test('an old response is rejected even when the transport ignores cancellation', async () => {
  login('A');
  const pending = deferred();
  global.fetch = () => pending.promise;
  const request = apiClient.getNotifications();
  logout();
  login('B');
  pending.resolve(json({ notifications: [{ id: 'old' }] }));
  await assert.rejects(request, { name: 'AbortError' });
});

test('same-account login uses a new generation, even with the same token', async () => {
  login('A');
  const before = sessionBoundary.capture();
  const pending = deferred();
  global.fetch = () => pending.promise;
  const request = apiClient.getNotifications();
  logout();
  login('A');
  assert.notEqual(before.generation, sessionBoundary.capture().generation);
  pending.resolve(json({ notifications: [] }));
  await assert.rejects(request, { name: 'AbortError' });
});

for (const status of [403, 404]) {
  test('cached and fetched post cannot override HTTP ' + status, () => {
    const post = { id: 'post' };
    assert.ok(denialStatus(status));
    assert.equal(authorizedPost('post', post, post, 'post'), undefined);
  });
}

test('older detail success cannot supersede a newer denial', () => {
  login('A');
  const detail = createLatestRequest();
  const old = detail.start();
  const current = detail.start();
  assert.equal(current(), true);
  assert.equal(old(), false);
  assert.equal(authorizedPost('p', { id: 'p' }, null, 'p'), undefined);
});

test('temporary errors retain the matching authorized cached post', () => {
  const post = { id: 'p' };
  for (const status of [0, 408, 429, 500, 503]) assert.equal(denialStatus(status), false);
  assert.equal(authorizedPost('p', post, null, null), post);
  assert.equal(authorizedPost('other', post, null, null), undefined);
});

test('profile ownership keys separate viewers, roles, and same-account re-login; cache is bounded', () => {
  const records = createViewerCache(2);
  login('A');
  const key = records.key('student:target:1:10');
  records.set(key, { bookmarked: true });
  assert.equal(records.get(key).bookmarked, true);
  assert.equal(records.get(records.key('admin:target:1:10')), undefined);
  logout();
  login('B');
  const keyB = records.key('student:target:1:10');
  assert.notEqual(keyB, key);
  assert.equal(records.get(key), undefined);
  records.set(keyB, { bookmarked: false });
  logout();
  login('A');
  const nextA = records.key('student:target:1:10');
  assert.notEqual(nextA, key);
  assert.equal(records.get(keyB), undefined);
  records.set(nextA, {});
  records.set(records.key('student:second:1:10'), {});
  records.set(records.key('student:third:1:10'), {});
  assert.equal(records.get(nextA), undefined);
});

const signed = (url, expiresInSeconds = 300) => ({ url, expiresAt: null, expiresInSeconds });
test('media shares same-session work but never URLs or promises across accounts', async () => {
  const requests = [];
  const cache = createPrivateMediaCache(() => {
    const pending = deferred();
    requests.push(pending);
    return pending.promise;
  }, () => true);
  login('A');
  const a = cache.resolve('asset', 'feed');
  const sharedA = cache.resolve('asset', 'feed');
  assert.equal(requests.length, 1);
  logout();
  login('B');
  const b = cache.resolve('asset', 'feed');
  requests[0].resolve(signed('https://dlink.invalid/a'));
  await Promise.all([assert.rejects(a, { name: 'AbortError' }), assert.rejects(sharedA, { name: 'AbortError' })]);
  const sharedB = cache.resolve('asset', 'feed');
  assert.equal(requests.length, 2);
  requests[1].resolve(signed('https://dlink.invalid/b'));
  assert.equal(await b, 'https://dlink.invalid/b');
  assert.equal(await sharedB, 'https://dlink.invalid/b');
  assert.equal(await cache.resolve('asset', 'feed'), 'https://dlink.invalid/b');
});

test('media expiry uses server expiry and a safety margin', async () => {
  login('A');
  let now = Date.parse('2030-01-01T12:00:00Z');
  let count = 0;
  const cache = createPrivateMediaCache(async () => ({
    ...signed('https://dlink.invalid/' + ++count),
    expiresAt: new Date(now + 60_000).toISOString(),
  }), () => true, () => now);
  await cache.resolve('asset', 'thumb');
  now += 15_000;
  await cache.resolve('asset', 'thumb');
  assert.equal(count, 1);
  now += 25_000;
  await cache.resolve('asset', 'thumb');
  assert.equal(count, 2);
});

test('room revocation rejects pending history even after rejoin and keeps unrelated room access', async () => {
  login('A');
  const rooms = createResourceAccess();
  const old = rooms.capture('room');
  rooms.deny('room');
  assert.equal(old(), false);
  rooms.allow('room');
  assert.equal(old(), false);
  assert.equal(rooms.capture('room')(), true);
  assert.equal(rooms.capture('other')(), true);
  revokeRoom('private');
  revokeRoom('public', true);
  assert.equal(roomAllowsPost('private', true), false);
  assert.equal(roomAllowsPost('public', true), true);
  assert.equal(roomAllowsPost('public', false), false);
});

test('asset revocation rejects pending resolution and notifies active owners', async () => {
  login('A');
  const pending = deferred();
  const cache = createPrivateMediaCache(() => pending.promise, () => true);
  const events = [];
  const stop = cache.subscribe((asset) => events.push(asset));
  const result = cache.resolve('asset', 'original');
  cache.invalidate('asset', undefined, true);
  pending.resolve(signed('https://dlink.invalid/stale'));
  await assert.rejects(result, { name: 'AbortError' });
  assert.deepEqual(events, ['asset']);
  stop();
});

test('targeted cleanup and repeated invalidation preserve unrelated preferences', () => {
  login('A');
  window.localStorage.setItem('dlink_v1_messages', 'old');
  window.localStorage.setItem('dlink_user', 'old');
  window.localStorage.setItem('theme', 'dark');
  logout();
  logout();
  purgeLegacyUserStorage(window.localStorage);
  purgeLegacyUserStorage(window.localStorage);
  assert.equal(window.localStorage.getItem('dlink_v1_messages'), null);
  assert.equal(window.localStorage.getItem('dlink_user'), null);
  assert.equal(window.localStorage.getItem('theme'), 'dark');
});

test('late mutation failure is an abandoned request, not a failure owned by the next session', async () => {
  login('A');
  const pending = deferred();
  global.fetch = () => pending.promise;
  const origin = sessionBoundary.capture();
  const mutation = apiClient.toggleBookmark('post');
  logout();
  login('B');
  pending.resolve(json({ detail: 'Failed' }, 500));
  await assert.rejects(mutation, { name: 'AbortError' });
  assert.equal(origin.signal.aborted, true);
});

test('old 401 does not invoke the unauthorized handler for a new session', async () => {
  login('A', 'same-token');
  let calls = 0;
  setUnauthorizedHandler(() => { calls++; });
  const pending = deferred();
  global.fetch = () => pending.promise;
  const request = apiClient.getMe();
  logout();
  login('A', 'same-token');
  pending.resolve(json({ detail: 'Expired' }, 401));
  await assert.rejects(request, { name: 'AbortError' });
  assert.equal(calls, 0);
  await assert.rejects(apiClient.getMe(), { status: 401 });
  assert.equal(calls, 1);
});

test('caller cancellation and timeout remain distinct with both signals installed', async () => {
  login('A');
  const caller = new AbortController();
  const timers = [];
  window.setTimeout = (callback, timeout) => {
    assert.equal(timeout, 3000);
    timers.push(callback);
    return timers.length;
  };
  window.clearTimeout = () => {};
  global.fetch = (_url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  const first = apiClient.getPost('post', caller.signal);
  caller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  const second = apiClient.getPost('post', new AbortController().signal);
  timers[1]();
  await assert.rejects(second, { status: 408 });
});

test('anonymous post, doubt and notification mapping ignores supplied actor identity', () => {
  const author = { id: 'viewer', displayName: 'Public name', avatarId: 'avatar_01' };
  assert.equal(mapBackendPost({ id: 'p', isAnonymous: true, author }, 'viewer').author, undefined);
  const doubt = mapBackendDoubt({ id: 'd', isAnonymous: true, author, answers: [{ isAnonymous: true, author }] });
  assert.equal(doubt.author, undefined);
  assert.equal(doubt.answers[0].author, undefined);
  assert.equal(mapBackendNotification({ isAnonymous: true, publicActor: author }).publicActor, undefined);
});

test('logout transport is allowed to finish without mutating the expired session', async () => {
  login('A');
  const pending = deferred();
  let transport;
  global.fetch = (_url, options) => { transport = options; return pending.promise; };
  const request = apiClient.logout();
  logout();
  assert.equal(transport.signal.aborted, false);
  pending.resolve(json({ ok: true }));
  await assert.rejects(request, { name: 'AbortError' });
});


test('callbacks from the previous socket cannot update a new session', () => {
  const sockets = [];
  const service = new RealtimeService(() => {
    const handlers = new Map();
    const socket = {
      handlers, connected: true, io: { on() {}, off() {} },
      on: (name, callback) => handlers.set(name, callback),
      onAny(callback) { this.any = callback; },
      offAny() {}, removeAllListeners() {}, disconnect() {},
    };
    sockets.push(socket);
    return socket;
  });
  const events = [];
  service.subscribe('notification:created', (item) => events.push(item.id));
  login('A');
  service.connect('test-token-A', { onMessage: (item) => events.push(item.id) });
  const previous = sockets[0];
  logout();
  login('B');
  service.connect('test-token-B', { onMessage: (item) => events.push(item.id) });
  previous.handlers.get('community:message')({ id: 'old message' });
  previous.any('notification:created', { id: 'old notification' });
  sockets[1].any('notification:created', { id: 'new notification' });
  assert.deepEqual(events, ['new notification']);
});


test('cross-tab auth removal cannot fall back to the previous session mirror', () => {
  login('A');
  const previousToken = authStorage.getToken();
  const authKey = 'dlink_auth_token';
  window.localStorage.removeItem(authKey);
  assert.equal(authStorage.getToken(), previousToken);
  assert.equal(authStorage.reconcileStorageChange(authKey, previousToken), true);
  assert.equal(authStorage.getToken(), null);
});

test('cross-tab token replacement preserves the new credential for revalidation', () => {
  login('A');
  const previousToken = authStorage.getToken();
  const authKey = 'dlink_auth_token';
  window.localStorage.setItem(authKey, 'test-token-B');
  assert.equal(authStorage.reconcileStorageChange(authKey, previousToken), true);
  assert.equal(authStorage.getToken(), 'test-token-B');
  assert.equal(window.sessionStorage.getItem(authKey), null);
});

test('a denied room acknowledgment removes the room from reconnect restoration', () => {
  login('A');
  const events = new Map();
  const attempts = [];
  const denied = [];
  const service = new RealtimeService(() => ({
    connected: true, io: { on() {}, off() {} },
    on: (name, fn) => events.set(name, fn), onAny() {}, offAny() {}, removeAllListeners() {}, disconnect() {},
    emit: (event, id, ack) => { if (event === 'community:join') attempts.push({ id, ack }); },
  }));
  service.connect('test-token-A', { onMessage() {}, onRoomDenied: (id) => denied.push(id) });
  service.joinCommunity('room');
  attempts[0].ack({ ok: false, error: 'Community membership required' });
  events.get('connect')();
  assert.deepEqual(denied, ['room']);
  assert.equal(attempts.length, 1);
});
