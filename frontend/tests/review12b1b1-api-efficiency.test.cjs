const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function createTsLoader(overrides = {}) {
  const cache = new Map();
  function load(absPath) {
    if (cache.has(absPath)) return cache.get(absPath).exports;
    const src = fs.readFileSync(absPath, 'utf8');
    const transpiled = ts.transpileModule(src, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;
    const mod = { exports: {} };
    cache.set(absPath, mod);
    const fn = new Function('require', 'module', 'exports', transpiled);
    fn((id) => {
      if (id in overrides) return overrides[id];
      if (id.startsWith('.')) {
        const base = path.resolve(path.dirname(absPath), id);
        for (const candidate of [base, `${base}.ts`, `${base}.tsx`]) {
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return load(candidate);
          }
        }
      }
      return require(id);
    }, mod, mod.exports);
    return mod.exports;
  }
  return (relPath) => load(path.resolve(__dirname, '..', relPath));
}

if (typeof globalThis.window === 'undefined') {
  globalThis.window = {
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };
}

class StubApiError extends Error {
  constructor(message, status, options = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = options.code;
    this.retryAfter = options.retryAfter ?? null;
  }
}

const sessionMod = createTsLoader()('src/services/sessionBoundary.ts');
const loader = createTsLoader({
  './sessionBoundary': sessionMod,
  './api': { ApiError: StubApiError },
});

const feedErrorMod = loader('src/services/feedErrorRecovery.ts');
const inFlightMod = loader('src/services/inFlightReads.ts');
const searchMod = loader('src/services/remoteSearch.ts');
const mutationMod = loader('src/services/mutationOwnership.ts');

function makeApiError(status, code, retryAfter = null) {
  const err = new Error(`HTTP ${status}`);
  err.name = 'ApiError';
  err.status = status;
  err.code = code;
  err.retryAfter = retryAfter;
  return err;
}

// =========================================================================
// A03 — Long Retry-After disables auto-retry and retains full server cooldown
// =========================================================================

test('A03: Retry-After exceeding MAX_AUTO_RETRY_DELAY_MS disables auto-retry and preserves full cooldown', async () => {
  const coordinator = feedErrorMod.createFeedRetryCoordinator();
  let calls = 0;
  const events = [];
  const now = 10_000;

  await assert.rejects(
    () => coordinator.run('feed:long-cooldown', async () => {
      calls += 1;
      throw makeApiError(503, 'FEED_CAPACITY_BUSY', '60');
    }, {
      signal: new AbortController().signal,
      isHidden: () => false,
      jitterFn: () => 0,
      nowMs: () => now,
      sleep: async () => { throw new Error('must NOT auto-retry before 60s server Retry-After'); },
      onBusyCooldown: (ms, willAutoRetry) => events.push({ ms, willAutoRetry }),
    }),
    (err) => err.code === 'FEED_CAPACITY_BUSY',
  );

  assert.equal(calls, 1, 'must NOT retry before server-requested 60s');
  assert.deepEqual(events, [{ ms: 60_000, willAutoRetry: false }]);
  assert.equal(coordinator.remainingCooldownMs('feed:long-cooldown', now + 15_000), 45_000);
});

// =========================================================================
// A04 & A07 — Shared reads & viewer-scoped cache isolation
// =========================================================================

test('A04/A07: concurrent own-profile stats/posts reads coalesce via inFlightReads and isolate across accounts', async () => {
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('student-1');
  const reads = inFlightMod.createInFlightReads();
  let statsFetches = 0;
  let postsFetches = 0;

  const [s1, s2, p1, p2] = await Promise.all([
    reads.read('/api/users/me/stats', async () => { statsFetches += 1; return { myPostsCount: 5 }; }, { group: 'own-profile' }),
    reads.read('/api/users/me/stats', async () => { statsFetches += 1; return { myPostsCount: 5 }; }, { group: 'own-profile' }),
    reads.read('/api/users/me/posts?page=1&limit=20', async () => { postsFetches += 1; return { posts: ['a'] }; }, { group: 'own-profile' }),
    reads.read('/api/users/me/posts?page=1&limit=20', async () => { postsFetches += 1; return { posts: ['a'] }; }, { group: 'own-profile' }),
  ]);

  assert.equal(statsFetches, 1, 'concurrent stats GET must coalesce to 1 fetch');
  assert.equal(postsFetches, 1, 'concurrent posts GET must coalesce to 1 fetch');
  assert.deepEqual(s1, s2);
  assert.deepEqual(p1, p2);

  // Account switch invalidates viewer cache completely
  const cache = sessionMod.createViewerCache(4);
  const k1 = cache.key('own:student-1');
  cache.set(k1, { stats: { myPostsCount: 5 }, cachedAt: Date.now() });
  assert.ok(cache.get(k1));

  sessionMod.sessionBoundary.identify('student-2');
  assert.equal(cache.get(k1), undefined, 'account switch must clear prior account own-profile cache');
});

// =========================================================================
// A05 — Search empty/duplicate/cancellation & notification mutation guards
// =========================================================================

test('A05: createRemoteSearch suppresses empty/whitespace queries, deduplicates identical query, and aborts superseded reads', async () => {
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('search-user');
  const calls = [];
  const aborted = [];
  const results = [];

  const search = searchMod.createRemoteSearch(
    async (query, signal) => {
      calls.push(query);
      signal.addEventListener('abort', () => aborted.push(query), { once: true });
      await new Promise((res) => setTimeout(res, 15));
      return { students: [query] };
    },
    (query, result) => results.push({ query, result }),
    10,
  );

  // Empty & whitespace queries must never trigger a network call
  search.start(searchMod.normalizeSearchQuery(''));
  search.start(searchMod.normalizeSearchQuery('   '));
  assert.equal(calls.length, 0);

  // Duplicate query while already in flight must only dispatch once
  search.start('dbms', true);
  search.start('dbms', false);
  search.start('dbms', true);
  await Promise.resolve();
  assert.deepEqual(calls, ['dbms']);

  // New query supersedes and aborts the previous one
  search.start('os', true);
  await new Promise((res) => setTimeout(res, 40));
  assert.deepEqual(aborted, ['dbms']);
  assert.deepEqual(calls, ['dbms', 'os']);
  assert.deepEqual(results, [{ query: 'os', result: { students: ['os'] } }]);
  search.dispose();
});

test('A05: notification read/delete mutation helpers reconcile authoritatively without clobbering newer arrivals', () => {
  const confirmedReads = new Map();
  const clearedIds = new Map();
  const current = [
    { id: 'n-new', read: false },
    { id: 'n-1', read: false },
    { id: 'n-2', read: false },
  ];

  // Mark n-1 read directly from authoritative server IDs
  const afterRead = mutationMod.applyRemoteNotificationRead(current, ['n-1'], confirmedReads);
  assert.equal(afterRead.find((n) => n.id === 'n-1').read, true);
  assert.equal(afterRead.find((n) => n.id === 'n-new').read, false);
  assert.equal(afterRead.find((n) => n.id === 'n-2').read, false);

  // Clear-all response carrying only older baseline IDs preserves concurrent n-new
  const afterClear = mutationMod.applyRemoteNotificationDelete(afterRead, ['n-1', 'n-2'], clearedIds);
  assert.deepEqual(afterClear.map((n) => n.id), ['n-new']);
});

// =========================================================================
// A06 — Community detail viewer cache eviction & independent cancellation
// =========================================================================

test('A06: communityDetail viewer cache serves warm entries and evicts cleanly on logout/account switch', () => {
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('comm-user-1');
  const cache = sessionMod.createViewerCache(24);
  const key = cache.key(JSON.stringify(['student', 'comm-a', 0]));
  cache.set(key, { community: { id: 'comm-a', name: 'CSE Club' }, version: 0, cachedAt: Date.now() });
  assert.equal(cache.get(key).community.id, 'comm-a');

  // Account switch immediately evicts cached community detail
  sessionMod.sessionBoundary.identify('comm-user-2');
  assert.equal(cache.get(key), undefined);
});

test('A07: shared inFlightReads supports independent consumer cancellation without aborting peer', async () => {
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('shared-user');
  const reads = inFlightMod.createInFlightReads();
  let dispatches = 0;
  let release;
  const barrier = new Promise((res) => { release = res; });

  const c1 = new AbortController();
  const p1 = reads.read('shared:comm-a', async () => {
    dispatches += 1;
    await barrier;
    return { ok: true };
  }, { signal: c1.signal });

  const p2 = reads.read('shared:comm-a', async () => {
    dispatches += 1;
    await barrier;
    return { ok: true };
  });

  c1.abort(new DOMException('Navigated away', 'AbortError'));
  await assert.rejects(() => p1, (err) => err.name === 'AbortError');
  release();
  assert.deepEqual(await p2, { ok: true });
  assert.equal(dispatches, 1);
});
