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
  mergeRecoveredExperienceEngagement,
  reconcileVisibleExperiencesScoped,
} = loadTsModule('src/services/studyReconciliation.ts');
const {
  createReactionBaselineTracker,
  createReactionSequencer,
  createSerializedTargetQueue,
  isDefiniteReactionRejection,
  resolveReactionErrorOutcome,
} = loadTsModule('src/services/reactionOrdering.ts');
const {
  applyQotdReplyVisibilityResults,
  reconcileQotdRecovery,
} = loadTsModule('src/services/recoveryReconciliation.ts');

// =========================================================================
// F01: Study Experience realtime engagement freshness during recovery
// =========================================================================

test('F01-A: Realtime like increase (1 -> 2) survives delayed visibility recovery', () => {
  const incoming = { id: 'exp-b', title: 'B', content: 'body', likes: 1, likedByMe: false, replyCount: 0, isOwn: false };
  const current = { ...incoming, likes: 2 };
  const revs = {
    likesRev: new Map([['exp-b', 11]]), // newer than refreshStartEventSeq=10
    likedByMeRev: new Map(),
    replyCountRev: new Map(),
  };
  const merged = mergeRecoveredExperienceEngagement(incoming, current, 10, revs, 0, 'u1');
  assert.equal(merged.likes, 2);
});

test('F01-B: Realtime unlike (2 -> 1) survives delayed recovery', () => {
  const incoming = { id: 'exp-b', title: 'B', content: 'body', likes: 2, likedByMe: false, replyCount: 0, isOwn: false };
  const current = { ...incoming, likes: 1 };
  const revs = {
    likesRev: new Map([['exp-b', 12]]),
    likedByMeRev: new Map(),
    replyCountRev: new Map(),
  };
  const merged = mergeRecoveredExperienceEngagement(incoming, current, 10, revs, undefined, 'u1');
  assert.equal(merged.likes, 1);
});

test('F01-C/D: Newer realtime replyCount survives stale visibility replyCounts map', () => {
  const incoming = { id: 'exp-c', title: 'C', content: 'body', likes: 0, likedByMe: false, replyCount: 3, isOwn: false };
  const current = { ...incoming, replyCount: 4 };
  const revs = {
    likesRev: new Map(),
    likedByMeRev: new Map(),
    replyCountRev: new Map([['exp-c', 15]]),
  };
  const merged = mergeRecoveredExperienceEngagement(incoming, current, 10, revs, 3, 'u1');
  assert.equal(merged.replyCount, 4);
});

test('F01-E: Confirmed local like mutation (likes + likedByMe) survives stale recovery', () => {
  const incoming = { id: 'exp-e', title: 'E', content: 'body', likes: 1, likedByMe: false, replyCount: 0, isOwn: false };
  const current = { ...incoming, likes: 2, likedByMe: true };
  const revs = {
    likesRev: new Map([['exp-e', 21]]),
    likedByMeRev: new Map([['exp-e', 21]]),
    replyCountRev: new Map(),
  };
  const merged = mergeRecoveredExperienceEngagement(incoming, current, 20, revs, undefined, 'u1');
  assert.equal(merged.likes, 2);
  assert.equal(merged.likedByMe, true);
});

test('F01-K: Legitimately newer server recovery corrects stale local count when no newer event exists', () => {
  const incoming = { id: 'exp-k', title: 'K', content: 'body', likes: 7, likedByMe: true, replyCount: 5, isOwn: false };
  const current = { ...incoming, likes: 2, likedByMe: false, replyCount: 1 };
  const revs = {
    likesRev: new Map([['exp-k', 5]]), // older than refreshStartEventSeq=10
    likedByMeRev: new Map([['exp-k', 5]]),
    replyCountRev: new Map([['exp-k', 5]]),
  };
  const merged = mergeRecoveredExperienceEngagement(incoming, current, 10, revs, 5, 'u1');
  assert.equal(merged.likes, 7);
  assert.equal(merged.likedByMe, true);
  assert.equal(merged.replyCount, 5);
});

test('F01-M: Deleted Experience stays absent while sibling Experience keeps newer likes=2', () => {
  const deletedAt = new Map([['exp-a', 1000]]);
  const deletedSeq = new Map([['exp-a', 11]]);
  const filtered = filterExperiencesAgainstDeletions(
    [
      { id: 'exp-a', title: 'A', content: 'a', likes: 0, likedByMe: false, replyCount: 0, isOwn: false },
      { id: 'exp-b', title: 'B', content: 'b', likes: 1, likedByMe: false, replyCount: 0, isOwn: false },
    ],
    1000,
    10,
    deletedAt,
    deletedSeq,
  );
  assert.deepEqual(filtered.map((x) => x.id), ['exp-b']);
  const mergedB = mergeRecoveredExperienceEngagement(
    filtered[0],
    { ...filtered[0], likes: 2 },
    10,
    { likesRev: new Map([['exp-b', 12]]), likedByMeRev: new Map(), replyCountRev: new Map() },
    undefined,
    'u1',
  );
  assert.equal(mergedB.likes, 2);
});

test('F01-RefPreserve: Identical state preserves exact object reference', () => {
  const item = { id: 'exp-ref', title: 'R', content: 'r', likes: 3, likedByMe: false, replyCount: 1, isOwn: false };
  const merged = mergeRecoveredExperienceEngagement(
    { ...item },
    item,
    10,
    { likesRev: new Map(), likedByMeRev: new Map(), replyCountRev: new Map() },
    1,
    'u1',
  );
  assert.equal(merged, item);
});

// =========================================================================
// F02: Ambiguous reaction outcomes (committed-but-lost HTTP response)
// =========================================================================

test('F02-Classify: Definite 4xx vs ambiguous network/5xx errors', () => {
  assert.equal(isDefiniteReactionRejection({ status: 400 }), true);
  assert.equal(isDefiniteReactionRejection({ status: 401 }), true);
  assert.equal(isDefiniteReactionRejection({ status: 403 }), true);
  assert.equal(isDefiniteReactionRejection({ status: 404 }), true);
  assert.equal(isDefiniteReactionRejection({ status: 429 }), true);
  assert.equal(isDefiniteReactionRejection({ status: 500 }), false);
  assert.equal(isDefiniteReactionRejection({ status: 503 }), false);
  assert.equal(isDefiniteReactionRejection(new TypeError('Failed to fetch')), false);
  assert.equal(isDefiniteReactionRejection(new Error('Network abort')), false);
});

test('F02-A: Definite 400 rejection rolls back to baseline without extra GET', async () => {
  let reconcileCalls = 0;
  const fallback = { reactions: { like: 0, fire: 0, laugh: 0 }, myReaction: '' };
  const outcome = await resolveReactionErrorOutcome(
    { status: 400, message: 'Bad request' },
    async () => {
      reconcileCalls += 1;
      return { reactions: { like: 1, fire: 0, laugh: 0 }, myReaction: 'like' };
    },
    fallback,
  );
  assert.equal(outcome.status, 'rolled_back');
  assert.deepEqual(outcome.state, fallback);
  assert.equal(reconcileCalls, 0);
});

test('F02-E: Lost HTTP response after commit reconciles via single read-only GET to Fire', async () => {
  let reconcileCalls = 0;
  const serverCommitted = { reactions: { like: 0, fire: 1, laugh: 0 }, myReaction: 'fire' };
  const outcome = await resolveReactionErrorOutcome(
    new TypeError('Failed to fetch'),
    async () => {
      reconcileCalls += 1;
      return serverCommitted;
    },
    { reactions: { like: 0, fire: 0, laugh: 0 }, myReaction: '' },
  );
  assert.equal(outcome.status, 'reconciled');
  assert.deepEqual(outcome.state, serverCommitted);
  assert.equal(reconcileCalls, 1);
});

test('F02-J: Failed reconciliation GET returns uncertain without false rollback', async () => {
  const outcome = await resolveReactionErrorOutcome(
    new TypeError('Failed to fetch'),
    async () => {
      throw new Error('Offline');
    },
    { reactions: { like: 0, fire: 0, laugh: 0 }, myReaction: '' },
  );
  assert.equal(outcome.status, 'uncertain');
});

test('F02-O: 5,000 settled operations leave zero tracked entries across sequencer, queue, and baseline', async () => {
  const seq = createReactionSequencer();
  const queue = createSerializedTargetQueue();
  const baseline = createReactionBaselineTracker(500);
  for (let i = 0; i < 5000; i += 1) {
    const k = `ans:${i}`;
    const op = seq.next(k);
    baseline.ensure(k, { reactions: { like: 0, fire: 0, laugh: 0 }, myReaction: '' });
    await queue.enqueue(k, async () => {
      seq.settle(k, op);
      baseline.delete(k);
    });
  }
  await new Promise((r) => setImmediate(r));
  assert.equal(seq.trackingSize(), 0);
  assert.equal(queue.size(), 0);
  assert.equal(baseline.size(), 0);
});

// =========================================================================
// F03: Offline-deleted deep Daily Pulse reply visibility reconciliation
// =========================================================================

test('F03-E: Deep reply confirmed removed by visibility endpoint is dropped and count updated', () => {
  const answers = [
    {
      id: 'ans-1',
      authorLabel: 'A',
      isAnonymous: false,
      text: 'Answer',
      timestamp: 'Today',
      reactions: { like: 0, fire: 0, laugh: 0 },
      myReaction: '',
      replyCount: 5,
      repliesHasMore: true,
      replies: [
        { id: 'rep-preview', text: 'p' },
        { id: 'rep-deep-ok', text: 'ok' },
        { id: 'rep-deep-del', text: 'deleted offline' },
      ],
    },
  ];
  const out = applyQotdReplyVisibilityResults(
    answers,
    new Set(['rep-deep-ok', 'rep-deep-del']),
    new Set(['rep-deep-del']),
    { 'ans-1': 4 },
    1000,
    new Map(),
  );
  assert.deepEqual(out[0].replies.map((r) => r.id), ['rep-preview', 'rep-deep-ok']);
  assert.equal(out[0].replyCount, 4);
  assert.equal(out[0].repliesHasMore, true);
});

test('F03-N: Partial middle-batch failure across 501 IDs never drops unchecked replies', () => {
  const allIds = Array.from({ length: 501 }, (_, i) => `r-${i}`);
  const checkedIds = new Set([...allIds.slice(0, 250), ...allIds.slice(500)]); // middle 250-499 failed!
  const removedIds = new Set(['r-5', 'r-500']); // 2 confirmed removed, middle untouched
  const answers = [
    {
      id: 'ans-big',
      authorLabel: 'A',
      isAnonymous: false,
      text: 'Big',
      timestamp: 'Today',
      reactions: { like: 0, fire: 0, laugh: 0 },
      myReaction: '',
      replyCount: 501,
      repliesHasMore: false,
      replies: allIds.map((id) => ({ id, text: id })),
    },
  ];
  const out = applyQotdReplyVisibilityResults(answers, checkedIds, removedIds, {}, 1000, new Map());
  assert.equal(out[0].replies.length, 499);
  assert.equal(out[0].replies.some((r) => r.id === 'r-5'), false);
  assert.equal(out[0].replies.some((r) => r.id === 'r-500'), false);
  assert.equal(out[0].replies.some((r) => r.id === 'r-300'), true); // unchecked middle preserved!
});

test('F03-H: Realtime reply created AFTER requestedAt is never removed by stale visibility check', () => {
  const answers = [
    {
      id: 'ans-1',
      authorLabel: 'A',
      isAnonymous: false,
      text: 'A',
      timestamp: 'Today',
      reactions: { like: 0, fire: 0, laugh: 0 },
      myReaction: '',
      replyCount: 2,
      repliesHasMore: true,
      replies: [
        { id: 'r-old', text: 'old' },
        { id: 'r-rt', text: 'realtime new' },
      ],
    },
  ];
  const out = applyQotdReplyVisibilityResults(
    answers,
    new Set(['r-old', 'r-rt']),
    new Set(['r-old', 'r-rt']),
    { 'ans-1': 1 },
    1000,
    new Map([['r-rt', 1500]]),
  );
  assert.deepEqual(out[0].replies.map((r) => r.id), ['r-rt']);
});

test('F03-S: Uneven distribution (500 / 20 / 10) keeps limited preview reconciliation accurate', () => {
  const prev = [
    {
      id: 'a-500',
      authorLabel: 'A',
      isAnonymous: false,
      text: 'A',
      timestamp: 'Today',
      reactions: { like: 0, fire: 0, laugh: 0 },
      myReaction: '',
      replyCount: 500,
      repliesHasMore: true,
      replies: [{ id: 'a-r1', text: '1' }],
    },
    {
      id: 'b-20',
      authorLabel: 'B',
      isAnonymous: false,
      text: 'B',
      timestamp: 'Today',
      reactions: { like: 0, fire: 0, laugh: 0 },
      myReaction: '',
      replyCount: 20,
      repliesHasMore: true,
      replies: [],
    },
  ];
  const incoming = [
    { id: 'a-500', authorLabel: 'A', isAnonymous: false, text: 'A', replyCount: 500, repliesHasMore: true, replies: [{ id: 'a-r1', text: '1' }] },
    { id: 'b-20', authorLabel: 'B', isAnonymous: false, text: 'B', replyCount: 20, repliesHasMore: true, replies: [] },
    { id: 'c-10', authorLabel: 'C', isAnonymous: false, text: 'C', replyCount: 10, repliesHasMore: true, replies: [] },
  ];
  const out = reconcileQotdRecovery(prev, incoming, true, 1000, new Map(), new Map(), new Set(), new Map());
  assert.equal(out.length, 3);
  assert.equal(out.find((x) => x.id === 'b-20').repliesHasMore, true);
  assert.equal(out.find((x) => x.id === 'c-10').replyCount, 10);
  assert.equal(out.find((x) => x.id === 'c-10').repliesHasMore, true);
});
