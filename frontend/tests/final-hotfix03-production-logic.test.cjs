const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const ts = require('typescript');

function loadTsModule(relPath) {
  const abs = path.resolve(__dirname, '..', relPath);
  const src = fs.readFileSync(abs, 'utf8');
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const dir = path.dirname(abs);
  const customRequire = (spec) => {
    if (spec.startsWith('.')) {
      const candidate = path.resolve(dir, spec + (spec.endsWith('.ts') ? '' : '.ts'));
      if (fs.existsSync(candidate)) {
        return loadTsModule(path.relative(path.resolve(__dirname, '..'), candidate));
      }
    }
    return require(spec);
  };
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', outputText);
  fn(mod.exports, customRequire, mod, abs, dir);
  return mod.exports;
}

const {
  filterExperiencesAgainstDeletions,
  reconcileVisibleExperiencesScoped,
} = loadTsModule('src/services/studyReconciliation.ts');
const {
  createReactionBaselineTracker,
  createReactionSequencer,
  createSerializedTargetQueue,
  canDispatchQueuedMutation,
} = loadTsModule('src/services/reactionOrdering.ts');
const { reconcileQotdRecovery } = loadTsModule('src/services/recoveryReconciliation.ts');

// =========================================================================
// P01 (S01): Study Experience deletion during async visibility recovery
// =========================================================================

test('P01-A: Deletion arriving during held checkExperienceVisibility prevents resurrection on applyMerge', () => {
  const requestedAt = 1000;
  const refreshStartEventSeq = 5;
  const deletedAtMap = new Map();
  const deletedSeqMap = new Map();

  const headIncoming = [
    { id: 'exp-1', title: 'Stale item deleted while visibility check pending' },
    { id: 'exp-2', title: 'Still visible item' },
  ];

  // Initial filter before checkExperienceVisibility passes both items through.
  const preCheck = filterExperiencesAgainstDeletions(
    headIncoming,
    requestedAt,
    refreshStartEventSeq,
    deletedAtMap,
    deletedSeqMap,
  );
  assert.deepEqual(preCheck.map((x) => x.id), ['exp-1', 'exp-2']);

  // Realtime study:experience_deleted arrives in the SAME millisecond (requestedAt === delAt)
  // while checkExperienceVisibility is pending. Monotonic seq increments to 6.
  deletedAtMap.set('exp-1', requestedAt);
  deletedSeqMap.set('exp-1', 6);

  // Re-filtering inside applyMerge drops exp-1 even if timestamp collided.
  const postCheck = filterExperiencesAgainstDeletions(
    preCheck,
    requestedAt,
    refreshStartEventSeq,
    deletedAtMap,
    deletedSeqMap,
  );
  assert.deepEqual(postCheck.map((x) => x.id), ['exp-2']);
});

test('P01-B: Same-millisecond deletion after recovery start still blocks resurrection via monotonic seq', () => {
  const requestedAt = 2000;
  const refreshStartEventSeq = 10;
  const deletedAtMap = new Map([['exp-race', 1999]]); // even with skewed clock < requestedAt
  const deletedSeqMap = new Map([['exp-race', 11]]);

  const result = filterExperiencesAgainstDeletions(
    [{ id: 'exp-race' }, { id: 'exp-keep' }],
    requestedAt,
    refreshStartEventSeq,
    deletedAtMap,
    deletedSeqMap,
  );
  assert.deepEqual(result.map((x) => x.id), ['exp-keep']);
});

test('P01-C: Newer authoritative create/restore clears deletion tombstone and allows recovery', () => {
  const requestedAt = 3000;
  const deletedAtMap = new Map([['exp-restored', 2500]]);
  const deletedSeqMap = new Map([['exp-restored', 20]]);

  // Simulate study:experience_created clearing tombstones
  deletedAtMap.delete('exp-restored');
  deletedSeqMap.delete('exp-restored');

  const result = filterExperiencesAgainstDeletions(
    [{ id: 'exp-restored' }],
    requestedAt,
    21,
    deletedAtMap,
    deletedSeqMap,
  );
  assert.deepEqual(result.map((x) => x.id), ['exp-restored']);
});

test('P01-D: Failed visibility batch never drops unchecked deep items', () => {
  const deep = [
    { id: 'deep-1', replyCount: 2 },
    { id: 'deep-2', replyCount: 0 },
  ];
  const retained = reconcileVisibleExperiencesScoped(deep, new Set(), new Set(), undefined);
  assert.deepEqual(retained.map((x) => x.id), ['deep-1', 'deep-2']);
});

// =========================================================================
// P02 (S02): Confirmed server baseline rollback on consecutive failures
// =========================================================================

test('P02-A: Consecutive Like(fail) -> Fire(fail) rolls back to confirmed None(0), never optimistic Like', async () => {
  const seq = createReactionSequencer();
  const queue = createSerializedTargetQueue();
  const baseline = createReactionBaselineTracker();

  const key = 'ans:a1';
  let ui = { reactions: { like: 0, fire: 0, laugh: 0 }, myReaction: '' };

  const trigger = (reaction, runServer) => {
    const op = seq.next(key);
    baseline.ensure(key, {
      reactions: { ...ui.reactions },
      myReaction: ui.myReaction,
    });
    // Optimistic update
    const next = { ...ui.reactions };
    if (ui.myReaction) next[ui.myReaction] = Math.max(0, next[ui.myReaction] - 1);
    next[reaction] += 1;
    ui = { reactions: next, myReaction: reaction };

    return queue
      .enqueue(key, runServer)
      .then((res) => {
        baseline.confirm(key, { reactions: { ...res.reactions }, myReaction: res.myReaction });
        if (!seq.isCurrent(key, op)) return;
        seq.settle(key, op);
        baseline.delete(key);
        ui = res;
      })
      .catch(() => {
        if (!seq.isCurrent(key, op)) return;
        const confirmed = baseline.get(key);
        seq.settle(key, op);
        baseline.delete(key);
        ui = confirmed;
      });
  };

  const p1 = trigger('like', () => Promise.reject(new Error('500 like failed')));
  const p2 = trigger('fire', () => Promise.reject(new Error('500 fire failed')));
  await Promise.all([p1, p2]);

  assert.deepEqual(ui, { reactions: { like: 0, fire: 0, laugh: 0 }, myReaction: '' });
  assert.equal(seq.trackingSize(), 0);
  assert.equal(baseline.size(), 0);
  assert.equal(queue.size(), 0);
});

test('P02-B: Like(success) -> Fire(fail) rolls back to confirmed server Like(1)', async () => {
  const seq = createReactionSequencer();
  const queue = createSerializedTargetQueue();
  const baseline = createReactionBaselineTracker();

  const key = 'rep:r1';
  let ui = { reactions: { like: 0, fire: 0, laugh: 0 }, myReaction: '' };

  const trigger = (reaction, runServer) => {
    const op = seq.next(key);
    baseline.ensure(key, {
      reactions: { ...ui.reactions },
      myReaction: ui.myReaction,
    });
    const next = { ...ui.reactions };
    if (ui.myReaction) next[ui.myReaction] = Math.max(0, next[ui.myReaction] - 1);
    next[reaction] += 1;
    ui = { reactions: next, myReaction: reaction };

    return queue
      .enqueue(key, runServer)
      .then((res) => {
        baseline.confirm(key, { reactions: { ...res.reactions }, myReaction: res.myReaction });
        if (!seq.isCurrent(key, op)) return;
        seq.settle(key, op);
        baseline.delete(key);
        ui = res;
      })
      .catch(() => {
        if (!seq.isCurrent(key, op)) return;
        const confirmed = baseline.get(key);
        seq.settle(key, op);
        baseline.delete(key);
        ui = confirmed;
      });
  };

  const p1 = trigger('like', () =>
    Promise.resolve({ reactions: { like: 1, fire: 0, laugh: 0 }, myReaction: 'like' }),
  );
  const p2 = trigger('fire', () => Promise.reject(new Error('500 fire failed')));
  await Promise.all([p1, p2]);

  assert.deepEqual(ui, { reactions: { like: 1, fire: 0, laugh: 0 }, myReaction: 'like' });
  assert.equal(baseline.size(), 0);
});

test('P02-C: Realtime aggregate update during pending failures preserves other users counts', async () => {
  const baseline = createReactionBaselineTracker();
  const key = 'om:entry-1';
  baseline.ensure(key, {
    reactions: { laugh: 1, fire: 0, skull: 0 },
    myReaction: '',
    likes: 1,
    likedByMe: false,
  });
  // Another student reacts with fire while our reaction is in flight
  baseline.update(key, (cur) => ({
    ...cur,
    reactions: { laugh: 1, fire: 3, skull: 0 },
    likes: 1,
  }));
  const confirmed = baseline.get(key);
  assert.deepEqual(confirmed.reactions, { laugh: 1, fire: 3, skull: 0 });
  assert.equal(confirmed.myReaction, '');
});

test('P02-D: Bounded tracker handles 5,000 sequential targets without unbounded growth', () => {
  const baseline = createReactionBaselineTracker(500);
  const seq = createReactionSequencer();
  for (let i = 0; i < 5000; i += 1) {
    const k = `ans:${i}`;
    const op = seq.next(k);
    baseline.ensure(k, { reactions: { like: 0, fire: 0, laugh: 0 }, myReaction: '' });
    assert.ok(baseline.size() <= 500);
    seq.settle(k, op);
    baseline.delete(k);
  }
  assert.equal(seq.trackingSize(), 0);
  assert.equal(baseline.size(), 0);
});

// =========================================================================
// P03 (S03): Offline-deleted Daily Pulse replies vs. limited previews
// =========================================================================

test('P03-A: Authoritative complete response (replies=[], replyCount=0, hasMore=false) drops offline-deleted R1', () => {
  const prev = [
    {
      id: 'ans-1',
      authorLabel: 'Aarav',
      isAnonymous: false,
      text: 'Hello',
      timestamp: 'Today',
      reactions: { like: 1, fire: 0, laugh: 0 },
      myReaction: 'like',
      replyCount: 1,
      repliesHasMore: false,
      replies: [{ id: 'rep-1', text: 'Offline deleted reply' }],
    },
  ];
  const incomingRaw = [
    {
      id: 'ans-1',
      authorLabel: 'Aarav',
      isAnonymous: false,
      text: 'Hello',
      reactions: { like: 0, fire: 0, laugh: 0 },
      myReaction: '',
      replyCount: 0,
      repliesHasMore: false,
      replies: [],
    },
  ];
  const out = reconcileQotdRecovery(
    prev,
    incomingRaw,
    true,
    1000,
    new Map(),
    new Map(),
    new Set(),
    new Map(),
  );
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].replies, []);
  assert.equal(out[0].replyCount, 0);
  assert.equal(out[0].repliesHasMore, false);
  // Explicit cleared server myReaction: '' must override stale local 'like'.
  assert.equal(out[0].myReaction, '');
});

test('P03-B: Authoritative complete response retains a realtime reply created AFTER requestedAt', () => {
  const prev = [
    {
      id: 'ans-1',
      authorLabel: 'Aarav',
      isAnonymous: false,
      text: 'Hello',
      timestamp: 'Today',
      reactions: { like: 0, fire: 0, laugh: 0 },
      myReaction: '',
      replyCount: 2,
      repliesHasMore: false,
      replies: [
        { id: 'rep-old', text: 'Deleted offline' },
        { id: 'rep-new', text: 'Arrived via socket while GET pending' },
      ],
    },
  ];
  const incomingRaw = [
    {
      id: 'ans-1',
      authorLabel: 'Aarav',
      isAnonymous: false,
      text: 'Hello',
      reactions: { like: 0, fire: 0, laugh: 0 },
      myReaction: '',
      replyCount: 0,
      repliesHasMore: false,
      replies: [],
    },
  ];
  const replyCreatedAtMap = new Map([
    ['rep-old', 500],
    ['rep-new', 1500],
  ]);
  const out = reconcileQotdRecovery(
    prev,
    incomingRaw,
    true,
    1000,
    new Map(),
    new Map(),
    new Set(),
    replyCreatedAtMap,
  );
  assert.deepEqual(out[0].replies.map((r) => r.id), ['rep-new']);
  assert.equal(out[0].replyCount, 1);
  assert.equal(out[0].repliesHasMore, false);
});

test('P03-C: Limited preview (repliesHasMore=true) preserves loaded deep replies and excludes confirmed deletedReplyIds', () => {
  const prev = [
    {
      id: 'ans-1',
      authorLabel: 'Aarav',
      isAnonymous: false,
      text: 'Hello',
      timestamp: 'Today',
      reactions: { like: 0, fire: 0, laugh: 0 },
      myReaction: '',
      replyCount: 5,
      repliesHasMore: true,
      replies: [
        { id: 'rep-1', text: 'Preview 1' },
        { id: 'rep-deep-keep', text: 'Deep reply kept' },
        { id: 'rep-deep-deleted', text: 'Deleted via socket' },
      ],
    },
  ];
  const incomingRaw = [
    {
      id: 'ans-1',
      authorLabel: 'Aarav',
      isAnonymous: false,
      text: 'Hello',
      reactions: { like: 0, fire: 0, laugh: 0 },
      myReaction: '',
      replyCount: 4,
      repliesHasMore: true,
      replies: [{ id: 'rep-1', text: 'Preview 1 updated', myReaction: '' }],
    },
  ];
  const out = reconcileQotdRecovery(
    prev,
    incomingRaw,
    true,
    1000,
    new Map(),
    new Map(),
    new Set(['rep-deep-deleted']),
    new Map(),
  );
  assert.deepEqual(out[0].replies.map((r) => r.id), ['rep-1', 'rep-deep-keep']);
  assert.equal(out[0].replyCount, 4);
  assert.equal(out[0].repliesHasMore, true);
  assert.equal(out[0].replies[0].text, 'Preview 1 updated');
  assert.equal(out[0].replies[0].myReaction, '');
});

// =========================================================================
// P04 (S07): Session-bound queued mutation isolation across account switches
// =========================================================================

test('P04-A: Queued mutation from Student A cannot dispatch after switch to Student B or same-account re-login', () => {
  assert.equal(canDispatchQueuedMutation('stu-a', 1, 'stu-a', 1), true);
  assert.equal(canDispatchQueuedMutation('stu-a', 1, 'stu-b', 2), false);
  assert.equal(canDispatchQueuedMutation('stu-a', 1, '', 2), false);
  assert.equal(canDispatchQueuedMutation('stu-a', 1, 'stu-a', 2), false);
});
