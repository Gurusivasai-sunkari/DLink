const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const path = require('node:path');
const { buildSync } = require('esbuild');

const frontend = path.resolve(__dirname, '..');
const source = [
  'sessionBoundary', 'resourceAccess', 'inFlightReads', 'feedReconciliation',
  'remoteSearch', 'api', 'mappers',
].map((file) => 'export * from "./src/services/' + file + '";').join('\n') +
  '\nexport { authStorage } from "./src/features/auth/mockAuth";';
const bundle = buildSync({
  absWorkingDir: frontend,
  stdin: { contents: source, resolveDir: frontend },
  bundle: true, platform: 'node', format: 'cjs', write: false,
  define: { 'import.meta.env': JSON.stringify({ VITE_API_URL: 'https://dlink.invalid' }) },
}).outputFiles[0].text;
const compiled = { exports: {} };
new Function('module', 'exports', 'require', bundle)(compiled, compiled.exports, require);
const {
  apiClient, authStorage, sessionBoundary, revokeRoom, currentRoomAccess, createLatestRequest,
  createInFlightReads, createRecoveryCycle, claimFeedPage, createRemoteSearch, normalizeSearchQuery,
  feedKey, feedReadArgs, normalizeFeedTag, ownFeedRequest, feedBoundary, emptyFeedBoundary,
  reconcileFeedPosts, wireFeedPage, mergeChatHistory, mergeRecoveryRecords, mapBackendPost,
  markReadBoundary, isCancelledRead,
} = compiled.exports;

function storage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const post = (id, extra = {}) => ({ id, createdAtMs: 0, tags: [], ...extra });
const ids = (items) => items.map((item) => item.id);

beforeEach(() => {
  sessionBoundary.invalidate();
  global.window = {
    location: { origin: 'https://app.dlink.invalid' }, localStorage: storage(), sessionStorage: storage(),
    setTimeout, clearTimeout,
  };
  sessionBoundary.identify('viewer-one');
  authStorage.setSession('test-token');
  global.fetch = () => { throw new Error('Use a mocked transport in tests'); };
});

test('equivalent community detail GETs share one transport', async () => {
  const response = deferred();
  let calls = 0;
  global.fetch = () => ++calls === 1 ? response.promise : Promise.resolve(json({ community: { id: 'A' } }));
  const first = apiClient.getCommunity('A');
  const second = apiClient.getCommunity('A');
  await tick();
  assert.equal(calls, 1);
  response.resolve(json({ community: { id: 'A' } }));
  assert.deepEqual(await first, await second);
  await apiClient.getCommunity('A');
  assert.equal(calls, 2, 'settled responses are not cached');
});

test('distinct community IDs and authorization variants are separate reads', async () => {
  let calls = 0;
  global.fetch = () => { calls++; return Promise.resolve(json({ community: {} })); };
  await Promise.all([
    apiClient.getCommunity('A', { scope: 'student' }), apiClient.getCommunity('B', { scope: 'student' }),
    apiClient.getCommunity('A', { scope: 'admin' }),
  ]);
  assert.equal(calls, 3);
});

test('different authenticated sessions cannot share a pending read', async () => {
  const old = deferred();
  const current = deferred();
  let calls = 0;
  global.fetch = () => (++calls === 1 ? old.promise : current.promise);
  const first = apiClient.listPosts({ page: 1 });
  const rejected = assert.rejects(first, isCancelledRead);
  await tick();
  sessionBoundary.invalidate();
  sessionBoundary.identify('viewer-two');
  authStorage.setSession('other-test-token');
  const next = apiClient.listPosts({ page: 1 });
  old.resolve(json({ posts: ['previous'] }));
  current.resolve(json({ posts: ['current'] }));
  await rejected;
  assert.deepEqual((await next).posts, ['current']);
  assert.equal(calls, 2);
});

test('access revocation invalidates the old community transport and membership generation', async () => {
  const old = deferred();
  let calls = 0;
  global.fetch = () => (++calls === 1 ? old.promise : Promise.resolve(json({ community: { id: 'fresh' } })));
  const first = apiClient.getCommunity('A');
  const rejected = assert.rejects(first, isCancelledRead);
  await tick();
  revokeRoom('A');
  currentRoomAccess().allow('A');
  assert.equal((await apiClient.getCommunity('A')).community.id, 'fresh');
  old.resolve(json({ community: { id: 'stale' } }));
  await rejected;
  assert.equal(calls, 2);
});

test('feed and profile reads do not share across a membership revision', async () => {
  let calls = 0;
  global.fetch = () => {
    calls++;
    return Promise.resolve(json({ posts: [] }));
  };
  const before = [apiClient.listPosts({ page: 1 }), apiClient.getPublicStudentProfile('p')];
  revokeRoom('room-that-may-contribute-posts');
  const after = [apiClient.listPosts({ page: 1 }), apiClient.getPublicStudentProfile('p')];
  await Promise.all([...before, ...after]);
  assert.equal(calls, 4);
});

test('rejected details release the pending entry and permit retry', async () => {
  let calls = 0;
  global.fetch = () => Promise.resolve(++calls === 1 ? json({}, 500) : json({ community: {} }));
  await assert.rejects(apiClient.getCommunity('A'), { status: 500 });
  await apiClient.getCommunity('A');
  assert.equal(calls, 2);
});

test('cancelling one shared consumer leaves the remaining consumer running', async () => {
  const source = deferred();
  let underlying;
  global.fetch = (_url, options) => { underlying = options.signal; return source.promise; };
  const client = new AbortController();
  const first = apiClient.getCommunity('A', { signal: client.signal });
  const second = apiClient.getCommunity('A');
  client.abort();
  await assert.rejects(first, isCancelledRead);
  assert.equal(underlying.aborted, false);
  source.resolve(json({ community: { id: 'A' } }));
  assert.equal((await second).community.id, 'A');
});

test('old finally cannot delete replacement in-flight entry', async () => {
  const reads = createInFlightReads();
  const old = deferred();
  const replacement = deferred();
  const first = reads.read('id', () => old.promise, { group: 'room' });
  await tick();
  reads.invalidate('room');
  const next = reads.read('id', () => replacement.promise, { group: 'room' });
  old.resolve('old');
  await assert.rejects(first, isCancelledRead);
  const same = reads.read('id', () => assert.fail('duplicate transport'));
  assert.equal(same, next);
  replacement.resolve('new');
  assert.equal(await same, 'new');
});

test('mutations have separate transports even with identical payloads', async () => {
  let calls = 0;
  global.fetch = (_url, options) => {
    assert.equal(options.method, 'POST');
    calls++;
    return Promise.resolve(json({ bookmarked: true }));
  };
  await Promise.all([apiClient.toggleBookmark('post'), apiClient.toggleBookmark('post')]);
  assert.equal(calls, 2);
});

test('feed transport identity separates filters, tags, pages, size, and reselection generations', async () => {
  const URLs = [];
  global.fetch = (url) => { URLs.push(url); return Promise.resolve(json({ posts: [] })); };
  const base = { page: 1, limit: 20, filter: 'for_you' };
  await Promise.all([
    apiClient.listPosts(base, { scope: '1' }), apiClient.listPosts(base, { scope: '1' }),
    apiClient.listPosts(base, { scope: '2' }), apiClient.listPosts({ ...base, filter: 'latest' }),
    apiClient.listPosts({ ...base, tag: 'campus' }), apiClient.listPosts({ ...base, page: 2 }),
    apiClient.listPosts({ ...base, limit: 10 }),
  ]);
  assert.equal(URLs.length, 6);
});

for (const [label, selections] of [
  ['slow For You after Latest', [['for_you', null], ['latest', null]]],
  ['For You to Latest to For You', [['for_you', null], ['latest', null], ['for_you', null]]],
  ['page two after filter switch', [['for_you', null], ['confessions', null]]],
  ['hashtag A after hashtag B', [['for_you', 'a'], ['for_you', 'b']]],
  ['hashtag results after clearing', [['for_you', 'a'], ['for_you', null]]],
]) {
  test('stale feed ownership: ' + label, () => {
    const sequence = { current: 0 };
    const identities = selections.map(([filter, tag]) => {
      sequence.current++;
      return { key: feedKey({ filter, tag: normalizeFeedTag(tag) }), owns: ownFeedRequest(sequence) };
    });
    assert.equal(identities.at(-1).owns(), true);
    assert.equal(identities.slice(0, -1).some((identity) => identity.owns()), false);
  });
}

test('repeat Load More, stale finally, and failed pagination retry use the same ownership slot', () => {
  const slot = { current: null };
  const first = claimFeedPage(slot, 1);
  assert.equal(claimFeedPage(slot, 1), null);
  const next = claimFeedPage(slot, 2);
  assert.equal(first.release(), false);
  assert.equal(next.isCurrent(), true);
  assert.equal(next.release(), true);
  assert.ok(claimFeedPage(slot, 2));
});

test('same first page preserves the loaded offset and tail', () => {
  const head = feedBoundary(emptyFeedBoundary, 1, ['a', 'b'], true);
  const loaded = feedBoundary(head, 2, ['c', 'd'], false);
  assert.equal(feedBoundary(loaded, 1, ['a', 'b'], true), loaded);
  const original = ['a', 'b', 'c', 'd'].map((id) => post(id));
  const result = reconcileFeedPosts(original, [post('a'), post('b')], new Map(original.map((p) => [p.id, p])), ['a', 'b'], () => true);
  assert.deepEqual(ids(result), ['a', 'b', 'c', 'd']);
  assert.equal(result[3], original[3]);
});

test('shifted head restarts the verified offset without dropping tail or duplicating overlap', () => {
  const loaded = feedBoundary(feedBoundary(emptyFeedBoundary, 1, ['a', 'b'], true), 2, ['c', 'd'], true);
  const refreshed = feedBoundary(loaded, 1, ['new', 'a'], true);
  assert.equal(refreshed.page, 1);
  const rechecked = feedBoundary(refreshed, 2, ['b', 'c'], true);
  const posts = ['a', 'b', 'c', 'd'].map((id) => post(id));
  const live = reconcileFeedPosts(posts, ['new', 'a', 'b', 'c'].map((id) => post(id)),
    new Map(posts.map((item) => [item.id, item])), rechecked.confirmed, () => true);
  assert.deepEqual(ids(live), ['new', 'a', 'b', 'c', 'd']);
});

test('For You takes activity slots into account when determining whether a page is full', () => {
  const withActivity = wireFeedPage(
    Array.from({ length: 19 }, (_, id) => post(String(id))),
    [{ id: 'q', sourceType: 'daily_question', slotIndex: 4 }],
  );
  assert.equal(withActivity.full, true);
  assert.equal(withActivity.ids.length, 19);
  assert.equal(withActivity.slots[4], 'highlight:daily_question:q');
});

test('denied and locally removed posts cannot return through a stale refresh', () => {
  const baseline = new Map([['removed', post('removed')]]);
  const visible = reconcileFeedPosts([], [post('removed'), post('denied'), post('allowed')], baseline,
    ['removed', 'denied', 'allowed'], (item) => item.id !== 'denied');
  assert.deepEqual(ids(visible), ['allowed']);
});

test('reconciliation preserves newer optimistic state while applying unrelated server changes', () => {
  const before = post('a', { bookmarked: false, myReaction: null, content: 'old' });
  const current = { ...before, bookmarked: true, myReaction: 'like' };
  const updated = reconcileFeedPosts([current], [{ ...before, content: 'edited' }],
    new Map([['a', before]]), ['a'], () => true);
  assert.equal(updated[0].bookmarked, true);
  assert.equal(updated[0].myReaction, 'like');
  assert.equal(updated[0].content, 'edited');
});

test('a revalidation started during an optimistic reaction or reply keeps pending intent', () => {
  const pending = post('a', { myReaction: 'like', likes: 2, comments: [{ id: 'r-123', replies: [] }] });
  const stale = post('a', { myReaction: null, likes: 1, comments: [], content: 'server edit' });
  const [visible] = reconcileFeedPosts([pending], [stale], new Map([['a', pending]]), ['a'], () => true, {
    pendingReactions: new Set(['a']),
  });
  assert.equal(visible.myReaction, 'like');
  assert.equal(visible.likes, 2);
  assert.equal(visible.comments[0].id, 'r-123');
  assert.equal(visible.content, 'server edit');
});

test('chronological feeds use server date and ID order', () => {
  const first = post('a', { createdAtMs: 3 });
  const second = post('b', { createdAtMs: 3 });
  const older = post('c', { createdAtMs: 1 });
  const result = reconcileFeedPosts([older, first], [second], new Map(), ['b'], () => true, { chronological: true });
  assert.deepEqual(ids(result), ['b', 'a', 'c']);
});

function searchFixture() {
  const jobs = new Map();
  const calls = [];
  const results = [];
  let id = 0;
  window.setTimeout = (callback, delay) => {
    assert.equal(delay, 250);
    jobs.set(++id, callback);
    return id;
  };
  window.clearTimeout = (job) => jobs.delete(job);
  const search = createRemoteSearch((query, signal) => {
    const task = deferred();
    calls.push({ query, signal, task });
    return task.promise;
  }, (query, value) => results.push({ query, value }));
  return {
    search, jobs, calls, results,
    flush() { for (const [key, callback] of jobs) { jobs.delete(key); callback(); } },
  };
}

test('rapid remote typing sends only the settled normalized query', async () => {
  const fixture = searchFixture();
  for (const query of ['c', 'cs', 'cse', 'CSE student', ' cse STUDENT ']) {
    fixture.search.start(normalizeSearchQuery(query));
  }
  fixture.flush();
  await tick();
  assert.deepEqual(fixture.calls.map((call) => call.query), ['cse student']);
  fixture.search.dispose();
});

test('obsolete delayed search cannot overwrite the current query', async () => {
  const { search, calls, results } = searchFixture();
  search.start('old', true);
  await tick();
  search.start('new', true);
  await tick();
  assert.equal(calls[0].signal.aborted, true);
  calls[1].task.resolve('new result');
  calls[0].task.resolve('old result');
  await tick();
  assert.deepEqual(results, [{ query: 'new', value: 'new result' }]);
  search.dispose();
});

test('clear cancels active search; unmount clears the next timer', async () => {
  const fixture = searchFixture();
  fixture.search.start('old', true);
  await tick();
  fixture.search.start('');
  fixture.calls[0].task.resolve('old result');
  fixture.search.start('queued');
  fixture.search.dispose();
  await tick();
  assert.equal(fixture.jobs.size, 0);
  assert.equal(fixture.calls[0].signal.aborted, true);
  assert.deepEqual(fixture.results, []);
});

test('explicit submit sends immediately and does not leave a duplicate debounce', async () => {
  const fixture = searchFixture();
  fixture.search.start('submit');
  fixture.search.start('submit', true);
  fixture.search.start('submit', true);
  fixture.flush();
  await tick();
  assert.equal(fixture.calls.length, 1);
  fixture.search.dispose();
});

test('search cancellation remains silent; unexpected errors deliver the existing empty state', async () => {
  const fixture = searchFixture();
  fixture.search.start('cancelled', true);
  await tick();
  fixture.search.start('failed', true);
  await tick();
  fixture.calls[0].task.reject(new DOMException('Cancelled', 'AbortError'));
  fixture.calls[1].task.reject(new Error('offline'));
  await tick();
  assert.deepEqual(fixture.results, [{ query: 'failed', value: null }]);
  fixture.search.dispose();
});

test('anonymous posts are still mapped without a public actor for local search', () => {
  const item = mapBackendPost({ id: 'p', author: { id: 'actor' }, isAnonymous: true }, 'viewer-one');
  assert.equal(item.author, undefined);
});

test('rapid community selection invalidates the earlier consumer, even before its GET completes', async () => {
  const requests = new Map();
  global.fetch = (url) => {
    const pending = deferred();
    requests.set(url.split('/').at(-1), pending);
    return pending.promise;
  };
  const selected = createLatestRequest();
  const received = [];
  const consumers = ['A', 'B', 'C'].map((id) => {
    const owns = selected.start();
    return apiClient.getCommunity(id).then(({ community }) => { if (owns()) received.push(community.id); });
  });
  await tick();
  for (const id of ['C', 'A', 'B']) requests.get(id).resolve(json({ community: { id } }));
  await Promise.all(consumers);
  assert.deepEqual(received, ['C']);
});

test('history shares compatible requests but recovers again after a newer reconnect boundary', async () => {
  const reads = createInFlightReads();
  const history = deferred();
  let calls = 0;
  const load = () => ++calls === 1 ? history.promise : Promise.resolve('recovered');
  const first = reads.read('room:100', load);
  assert.equal(reads.read('room:100', load), first);
  await tick();
  const after = markReadBoundary();
  const recovery = reads.read('room:100', load, { after });
  const sameRecovery = reads.read('room:100', load, { after });
  history.resolve('original');
  assert.deepEqual(await Promise.all([first, recovery, sameRecovery]), ['original', 'recovered', 'recovered']);
  assert.equal(calls, 2);
});

test('history reconciliation keeps rooms separate, deduplicates IDs, and retains pending and new realtime', () => {
  const message = (id, communityId = 'A') => ({ id, communityId });
  const live = [message('other', 'B'), message('older'), message('queued'),
    message('realtime'), message('msg-tmp-1'), { ...message('deleted'), moderationStatus: 'removed' }];
  const server = [message('older'), message('queued'), message('queued'), message('wrong room', 'B'), message('deleted')];
  const merged = mergeChatHistory(live, 'A', server,
    new Set(['older', 'queued', 'deleted']));
  assert.deepEqual(ids(merged), ['other', 'older', 'queued', 'realtime', 'msg-tmp-1']);
});

test('invalidating a room cancels its queued follow-up before it can fetch', async () => {
  const reads = createInFlightReads();
  const transport = deferred();
  const old = reads.read('room', () => transport.promise, { group: 'room' });
  await tick();
  const followUp = reads.read('room', () => assert.fail('revoked room must not read'), {
    after: markReadBoundary(), group: 'room',
  });
  const checks = [assert.rejects(old, isCancelledRead), assert.rejects(followUp, isCancelledRead)];
  await tick();
  reads.invalidate('room');
  transport.resolve('stale');
  await Promise.all(checks);
});

function recoveryFixture() {
  const scheduled = new Set();
  const batches = [];
  const cycle = createRecoveryCycle((boundary) => {
    const work = deferred();
    batches.push({ boundary, work });
    return work.promise;
  }, (work) => {
    scheduled.add(work);
    return () => scheduled.delete(work);
  });
  return {
    cycle, scheduled, batches,
    flush() { for (const work of scheduled) { scheduled.delete(work); work(); } },
  };
}

test('recovery coalesces overlapping schedules and runs one newer follow-up', async () => {
  const fixture = recoveryFixture();
  fixture.cycle.reconnect();
  fixture.cycle.reconnect();
  assert.equal(fixture.scheduled.size, 1);
  fixture.flush();
  await tick();
  assert.equal(fixture.batches.length, 1);
  fixture.cycle.reconnect();
  fixture.cycle.reconnect();
  assert.equal(fixture.scheduled.size, 0);
  fixture.batches[0].work.resolve();
  await tick();
  assert.equal(fixture.scheduled.size, 1);
  fixture.flush();
  await tick();
  assert.equal(fixture.batches.length, 2);
  assert.ok(fixture.batches[1].boundary > fixture.batches[0].boundary);
  fixture.batches[1].work.resolve();
  await tick();
  assert.equal(fixture.scheduled.size, 0);
  fixture.cycle.dispose();
});

test('logout cancels scheduled recovery and the old feed ownership', () => {
  const fixture = recoveryFixture();
  const owns = ownFeedRequest({ current: 3 });
  fixture.cycle.reconnect();
  sessionBoundary.invalidate();
  fixture.flush();
  assert.equal(fixture.scheduled.size, 0);
  assert.equal(fixture.batches.length, 0);
  assert.equal(owns(), false);
});

test('recovery sends the current selected filter and hashtag as the page-one request', async () => {
  const seen = [];
  global.fetch = (url) => { seen.push(new URL(url)); return Promise.resolve(json({ posts: [] })); };
  const fixture = recoveryFixture();
  fixture.cycle.reconnect();
  fixture.flush();
  await tick();
  const activeFeed = { filter: 'opinions', tag: normalizeFeedTag('#Campus') };
  await apiClient.listPosts(feedReadArgs(activeFeed, 1), { after: fixture.batches[0].boundary, scope: '2' });
  fixture.batches[0].work.resolve();
  fixture.cycle.dispose();
  assert.equal(seen.length, 1);
  assert.equal(seen[0].searchParams.get('filter'), 'opinions');
  assert.equal(seen[0].searchParams.get('tag'), 'campus');
  assert.equal(seen[0].searchParams.get('page'), '1');
});

test('reconnect snapshot cannot erase newer notifications, undo read state, or restore cleared rows', () => {
  const before = [{ id: 'read', read: false }, { id: 'cleared', read: false }];
  const current = [{ id: 'realtime' }, { id: 'read', read: true }];
  const server = [{ id: 'read', read: false }, { id: 'cleared', read: false }, { id: 'missed' }];
  const recovered = mergeRecoveryRecords(current, server, new Map(before.map((item) => [item.id, item])));
  assert.deepEqual(ids(recovered), ['realtime', 'read', 'missed']);
  assert.equal(recovered[1].read, true);
});
