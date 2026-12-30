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
        const candidates = [base, `${base}.ts`, `${base}.tsx`];
        for (const candidate of candidates) {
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

const sessionMod = createTsLoader()('src/services/sessionBoundary.ts');
const loader = createTsLoader({
  './sessionBoundary': sessionMod,
});

const feedErrorMod = loader('src/services/feedErrorRecovery.ts');
const feedRecMod = loader('src/services/feedReconciliation.ts');
const inFlightMod = loader('src/services/inFlightReads.ts');
const guardsMod = loader('src/services/feedEventGuards.ts');

function makeApiError(status, code, retryAfter = null, message = `HTTP ${status}`) {
  const err = new Error(message);
  err.name = 'ApiError';
  err.status = status;
  err.code = code;
  err.retryAfter = retryAfter;
  return err;
}

function makePost(id, overrides = {}) {
  return {
    id,
    category: overrides.category ?? 'opinion',
    tags: overrides.tags ?? ['campus'],
    isArchived: overrides.isArchived ?? false,
    moderationStatus: overrides.moderationStatus ?? 'published',
    createdAtMs: overrides.createdAtMs ?? 1000,
    likes: overrides.likes ?? 0,
    myReaction: overrides.myReaction ?? null,
    likedByMe: overrides.likedByMe ?? false,
    reactions: overrides.reactions ?? {},
    comments: overrides.comments ?? [],
    content: overrides.content ?? `Post ${id}`,
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// =========================================================================
// F02 — Machine-readable feed error contracts
// =========================================================================

test('F02: classifyFeedError strictly keys off X-DLink-Error-Code and ignores unrelated 400/409/503', () => {
  assert.equal(feedErrorMod.classifyFeedError(makeApiError(400, 'FEED_CURSOR_INVALID')).kind, 'cursor_invalid');
  assert.equal(feedErrorMod.classifyFeedError(makeApiError(409, 'FEED_SESSION_EXPIRED')).kind, 'session_expired');
  const busy = feedErrorMod.classifyFeedError(makeApiError(503, 'FEED_CAPACITY_BUSY', '2'), () => 0);
  assert.equal(busy.kind, 'capacity_busy');
  assert.equal(busy.retryAfterMs, 2000);

  // Unrelated 400, 409, 503 must remain 'other'
  assert.equal(feedErrorMod.classifyFeedError(makeApiError(400, undefined)).kind, 'other');
  assert.equal(feedErrorMod.classifyFeedError(makeApiError(409, 'DUPLICATE_SUBMISSION')).kind, 'other');
  assert.equal(feedErrorMod.classifyFeedError(makeApiError(503, 'IMAGE_PROCESSING_BUSY', '1')).kind, 'other');
});

test('F02: parseFeedRetryAfterMs supports numeric seconds, HTTP-date, clamping, and bounded jitter', () => {
  assert.equal(feedErrorMod.parseFeedRetryAfterMs('1', () => 0), 1000);
  assert.equal(feedErrorMod.parseFeedRetryAfterMs('1', () => 1), 1250);
  assert.equal(feedErrorMod.parseFeedRetryAfterMs('0.1', () => 0), 500);
  assert.equal(feedErrorMod.parseFeedRetryAfterMs('999', () => 0), 300000);
  assert.equal(feedErrorMod.parseFeedRetryAfterMs(null, () => 0), 1500);
  const now = Date.UTC(2026, 11, 29, 12, 0, 0);
  const futureDate = new Date(now + 3000).toUTCString();
  assert.equal(feedErrorMod.parseFeedRetryAfterMs(futureDate, () => 0, () => now), 3000);
});

test('F02: createFeedCursorGuard blocks rejected cursors, resets per scope, and stays bounded', () => {
  const guard = feedErrorMod.createFeedCursorGuard(3);
  guard.block('scope-a', 'cur-1');
  guard.block('scope-a', 'cur-2');
  assert.equal(guard.isBlocked('scope-a', 'cur-1'), true);
  assert.equal(guard.isBlocked('scope-b', 'cur-1'), false);

  // Bounded eviction
  guard.block('scope-a', 'cur-3');
  guard.block('scope-a', 'cur-4');
  assert.equal(guard.size(), 3);
  assert.equal(guard.isBlocked('scope-a', 'cur-1'), false);
  assert.equal(guard.isBlocked('scope-a', 'cur-4'), true);

  // Reset scope clears only that scope
  guard.block('scope-b', 'cur-x');
  guard.resetScope('scope-a');
  assert.equal(guard.isBlocked('scope-a', 'cur-4'), false);
  assert.equal(guard.isBlocked('scope-b', 'cur-x'), true);
});

test('F02: FEED_CAPACITY_BUSY performs at most ONE bounded auto-retry honoring Retry-After and coalesces overlaps', async () => {
  const coordinator = feedErrorMod.createFeedRetryCoordinator();
  const controller = new AbortController();
  let calls = 0;
  let sleepCalls = [];
  const cooldownEvents = [];

  const runAttempt = () => coordinator.run('page:1:for_you', async () => {
    calls += 1;
    if (calls === 1) throw makeApiError(503, 'FEED_CAPACITY_BUSY', '2');
    return { posts: ['p1'] };
  }, {
    signal: controller.signal,
    isHidden: () => false,
    jitterFn: () => 0,
    nowMs: () => 1000,
    sleep: async (ms) => { sleepCalls.push(ms); },
    onBusyCooldown: (ms, willAutoRetry) => cooldownEvents.push({ ms, willAutoRetry }),
  });

  // Two overlapping calls coalesce into a single sequence (1 initial + 1 retry = 2 total)
  const [r1, r2] = await Promise.all([runAttempt(), runAttempt()]);
  assert.deepEqual(r1, { posts: ['p1'] });
  assert.deepEqual(r2, { posts: ['p1'] });
  assert.equal(calls, 2);
  assert.deepEqual(sleepCalls, [2000]);
  assert.deepEqual(cooldownEvents, [{ ms: 2000, willAutoRetry: true }]);
  assert.equal(coordinator.remainingCooldownMs('page:1:for_you', 1000), 0);
});

test('F02: FEED_CAPACITY_BUSY does not loop when still busy after 1 retry and enforces cooldown', async () => {
  const coordinator = feedErrorMod.createFeedRetryCoordinator();
  const controller = new AbortController();
  let calls = 0;
  const now = 5000;

  await assert.rejects(
    () => coordinator.run('page:1:latest', async () => {
      calls += 1;
      throw makeApiError(503, 'FEED_CAPACITY_BUSY', '3');
    }, {
      signal: controller.signal,
      isHidden: () => false,
      jitterFn: () => 0,
      nowMs: () => now,
      sleep: async () => {},
    }),
    (err) => err.code === 'FEED_CAPACITY_BUSY',
  );
  assert.equal(calls, 2, 'must perform exactly 1 automatic retry, never loop');
  assert.equal(coordinator.remainingCooldownMs('page:1:latest', now + 1000), 2000);
});

test('F02: FEED_CAPACITY_BUSY does not auto-retry while hidden or after cancellation', async () => {
  const coordinator = feedErrorMod.createFeedRetryCoordinator();
  let hiddenCalls = 0;
  await assert.rejects(
    () => coordinator.run('hidden-key', async () => {
      hiddenCalls += 1;
      throw makeApiError(503, 'FEED_CAPACITY_BUSY', '1');
    }, {
      signal: new AbortController().signal,
      isHidden: () => true,
      sleep: async () => { throw new Error('sleep must not run while hidden'); },
    }),
    (err) => err.code === 'FEED_CAPACITY_BUSY',
  );
  assert.equal(hiddenCalls, 1);

  // Cancel during wait aborts cleanly with AbortError
  const ac = new AbortController();
  let cancelCalls = 0;
  const waitStarted = deferred();
  const pending = coordinator.run('cancel-key', async () => {
    cancelCalls += 1;
    throw makeApiError(503, 'FEED_CAPACITY_BUSY', '3');
  }, {
    signal: ac.signal,
    isHidden: () => false,
    jitterFn: () => 0,
    sleep: (_ms, sig) => new Promise((_res, rej) => {
      waitStarted.resolve();
      sig.addEventListener('abort', () => rej(new DOMException('Aborted', 'AbortError')), { once: true });
    }),
  });
  await waitStarted.promise;
  ac.abort();
  await assert.rejects(() => pending, (err) => err.name === 'AbortError');
  assert.equal(cancelCalls, 1);
});

test('F02: FEED_SESSION_EXPIRED and FEED_CURSOR_INVALID are never automatically retried', async () => {
  const coordinator = feedErrorMod.createFeedRetryCoordinator();
  for (const [status, code] of [[409, 'FEED_SESSION_EXPIRED'], [400, 'FEED_CURSOR_INVALID']]) {
    let calls = 0;
    await assert.rejects(
      () => coordinator.run(`no-retry:${code}`, async () => {
        calls += 1;
        throw makeApiError(status, code);
      }, {
        signal: new AbortController().signal,
        isHidden: () => false,
        sleep: async () => { throw new Error('must not sleep/retry'); },
      }),
      (err) => err.code === code,
    );
    assert.equal(calls, 1);
  }
});

// =========================================================================
// F03 — Deduplication & duplicate load-more prevention
// =========================================================================

test('F03: inFlightReads coalesces identical GETs, isolates scopes/sessions, and protects peer consumers from abort', async () => {
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('student-a');
  const reads = inFlightMod.createInFlightReads();
  let fetchCount = 0;
  const d = deferred();

  const consumer1Abort = new AbortController();
  const p1 = reads.read('feed:for_you:p1', () => {
    fetchCount += 1;
    return d.promise;
  }, { signal: consumer1Abort.signal, group: 'feed:1' });

  const p2 = reads.read('feed:for_you:p1', () => {
    fetchCount += 1;
    return d.promise;
  }, { group: 'feed:1' });

  // Consumer 1 cancels; consumer 2 MUST still receive the result
  consumer1Abort.abort(new DOMException('Cancelled', 'AbortError'));
  await assert.rejects(() => p1, (err) => err.name === 'AbortError');

  d.resolve({ posts: ['p1'] });
  assert.deepEqual(await p2, { posts: ['p1'] });
  assert.equal(fetchCount, 1, 'shared logical GET must only hit network once');

  // Different account/session must never share cached/in-flight reads
  sessionMod.sessionBoundary.identify('student-b');
  let bFetches = 0;
  const bRes = await reads.read('feed:for_you:p1', async () => {
    bFetches += 1;
    return { posts: ['b1'] };
  });
  assert.equal(bFetches, 1);
  assert.deepEqual(bRes, { posts: ['b1'] });
});

test('F03: claimFeedPage blocks duplicate concurrent load-more triggers for the same generation', () => {
  const slot = { current: null };
  const first = feedRecMod.claimFeedPage(slot, 3);
  assert.ok(first);
  assert.equal(feedRecMod.claimFeedPage(slot, 3), null, 'second trigger in same frame must be suppressed');

  // New generation (filter switch) claims cleanly and invalidates stale owner
  const second = feedRecMod.claimFeedPage(slot, 4);
  assert.ok(second);
  assert.equal(first.isCurrent(), false);
  assert.equal(first.release(), false, 'stale finally block must not clear newer loading state');
  assert.equal(second.isCurrent(), true);
  assert.equal(second.release(), true);
  assert.equal(slot.current, null);
});

// =========================================================================
// F04 — Out-of-order races & session boundary isolation
// =========================================================================

test('F04: ownFeedRequest rejects stale filter and account responses completing out of order', () => {
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('user-1');
  const seq = { current: 10 };
  const ownsOldFilter = feedRecMod.ownFeedRequest(seq, 10);

  // Filter switched (For You -> Latest)
  seq.current = 11;
  const ownsNewFilter = feedRecMod.ownFeedRequest(seq, 11);
  assert.equal(ownsOldFilter(), false);
  assert.equal(ownsNewFilter(), true);

  // Account switch invalidates even the active filter generation
  sessionMod.sessionBoundary.identify('user-2');
  assert.equal(ownsNewFilter(), false);
});

// =========================================================================
// F05 — Optimistic updates, stable ordering & deletion guards
// =========================================================================

test('F05: reconcileFeedPosts preserves pending reactions, keeps deleted posts gone, and preserves For You order', () => {
  const p1 = makePost('p1', { likes: 10, myReaction: null, createdAtMs: 100 });
  const p2 = makePost('p2', { likes: 5, myReaction: null, createdAtMs: 200 });
  const baseline = new Map([['p1', p1], ['p2', p2]]);

  // User optimistically likes p1 and deletes p2 while refresh is in flight
  const live = [makePost('p1', { likes: 11, myReaction: 'love', likedByMe: true, createdAtMs: 100 })];
  const incoming = [
    makePost('p2', { likes: 5, createdAtMs: 200 }), // stale server still has p2
    makePost('p1', { likes: 10, myReaction: null, likedByMe: false, createdAtMs: 100 }),
  ];

  const reconciled = feedRecMod.reconcileFeedPosts(
    live,
    incoming,
    baseline,
    ['p2', 'p1'],
    () => true,
    { keepOrder: true, pendingReactions: new Set(['p1']) },
  );
  assert.deepEqual(reconciled.map((p) => p.id), ['p1'], 'deleted post must never resurrect');
  assert.equal(reconciled[0].myReaction, 'love');
  assert.equal(reconciled[0].likes, 11);
});

test('F05: archive event version guard and pending owned anonymous post handoff', () => {
  const archiveVersions = new Map();
  assert.equal(guardsMod.acceptArchiveEventVersion(archiveVersions, 'p1', 2).accept, true);
  assert.equal(guardsMod.acceptArchiveEventVersion(archiveVersions, 'p1', 1).accept, false);
  assert.equal(guardsMod.acceptArchiveEventVersion(archiveVersions, 'p1', 3).accept, true);

  const pendingOwned = new Set();
  guardsMod.recordPendingOwnedPost(pendingOwned, 'anon-1');
  assert.equal(guardsMod.consumePendingOwnedPost(pendingOwned, 'anon-1'), true);
  assert.equal(guardsMod.consumePendingOwnedPost(pendingOwned, 'anon-1'), false);

  const cache = new Map([['for_you', { posts: [makePost('p1'), makePost('p2')] }]]);
  guardsMod.purgePostFromFeedCache(cache, 'p1');
  assert.deepEqual(cache.get('for_you').posts.map((p) => p.id), ['p2']);
});

// =========================================================================
// F06 — Deterministic pagination across 0..675 posts & 200-ID transition
// =========================================================================

function simulateBackendPages(totalPosts) {
  const all = Array.from({ length: totalPosts }, (_, i) => ({
    id: `post-${String(totalPosts - i).padStart(4, '0')}`,
    createdAtMs: 1_000_000 - i * 10,
  }));
  const PAGE_SIZE = 20;
  const SNAPSHOT_LIMIT = 200;

  return (cursor) => {
    let offset = 0;
    let mode = 'snapshot';
    if (cursor) {
      if (cursor.startsWith('snap:')) {
        offset = Number(cursor.slice(5));
      } else if (cursor.startsWith('ks:')) {
        mode = 'keyset';
        offset = Number(cursor.slice(3));
      }
    }
    const slice = all.slice(offset, offset + PAGE_SIZE);
    const nextOffset = offset + slice.length;
    const hasMore = nextOffset < all.length;
    let nextCursor = null;
    if (hasMore) {
      nextCursor = nextOffset < SNAPSHOT_LIMIT ? `snap:${nextOffset}` : `ks:${nextOffset}`;
    }
    return { posts: slice, hasMore, cursor: nextCursor, mode };
  };
}

for (const total of [0, 1, 19, 20, 21, 199, 200, 201, 225, 450, 675]) {
  test(`F06: deterministic pagination simulation for ${total} posts (200-ID transition, no dups, no loops)`, () => {
    const fetchPage = simulateBackendPages(total);
    let boundary = feedRecMod.emptyFeedBoundary;
    let cursor = null;
    const seenIds = new Set();
    const seenCursors = new Set();
    let page = 0;
    let sawKeyset = false;

    do {
      page += 1;
      assert.ok(page <= 40, 'pagination must terminate without cursor loop');
      const res = fetchPage(cursor);
      if (res.mode === 'keyset') sawKeyset = true;

      for (const p of res.posts) {
        assert.equal(seenIds.has(p.id), false, `duplicate post id ${p.id}`);
        seenIds.add(p.id);
      }

      if (res.cursor) {
        assert.equal(seenCursors.has(res.cursor), false, `cursor loop detected: ${res.cursor}`);
        seenCursors.add(res.cursor);
      }

      boundary = feedRecMod.feedBoundary(
        boundary,
        page,
        res.posts.map((p) => p.id),
        Boolean(res.hasMore && res.cursor),
      );
      cursor = res.cursor;
    } while (boundary.hasMore);

    assert.equal(seenIds.size, total);
    assert.equal(cursor, null, 'terminal page must have null cursor');
    assert.equal(boundary.hasMore, false);
    if (total > 200) {
      assert.equal(sawKeyset, true, 'must transition to signed keyset cursor after 200 IDs');
    } else {
      assert.equal(sawKeyset, false);
    }
  });
}

test('F06: silent recovery preserves deep page number and cursor when preserveContinuation is true', () => {
  const deepBoundary = {
    first: ['p1', 'p2'],
    confirmed: ['p1', 'p2', 'p21', 'p41'],
    page: 3,
    hasMore: true,
  };
  const updated = feedRecMod.feedBoundary(
    deepBoundary,
    1,
    ['p0-new', 'p1'],
    true,
    ['p0-new', 'p1'],
    { preserveContinuation: true },
  );
  assert.equal(updated.page, 3, 'must not reset deep page number to 1 during silent recovery');
  assert.equal(updated.hasMore, true);
  assert.equal(guardsMod.resolveRecoveryCursor('ks:60', 'snap:20', true), 'ks:60');
});
