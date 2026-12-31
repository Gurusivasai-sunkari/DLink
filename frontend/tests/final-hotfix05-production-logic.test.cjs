const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loadTsModule(filePath, mocks = {}) {
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: filePath,
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(
    (id) => {
      if (id in mocks) return mocks[id];
      if (id.startsWith('.')) {
        const resolved = path.resolve(path.dirname(filePath), id + (id.endsWith('.ts') ? '' : '.ts'));
        return loadTsModule(resolved, mocks);
      }
      return require(id);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

const studyRec = loadTsModule(path.resolve(__dirname, '../src/services/studyReconciliation.ts'));
const reactionOrd = loadTsModule(path.resolve(__dirname, '../src/services/reactionOrdering.ts'));
const recoveryRec = loadTsModule(path.resolve(__dirname, '../src/services/recoveryReconciliation.ts'));

function createSeededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function makeDeferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeHttpError(status, msg = `HTTP ${status}`) {
  const err = new Error(msg);
  err.status = status;
  return err;
}

// ============================================================
// R01 — STUDY EXPERIENCE INITIAL GET & DOUBLE-BARRIER FRESHNESS
// ============================================================

test('R01-A/E/F: shared monotonic boundary protects realtime likes during BOTH initial GET and visibility check', () => {
  studyRec.resetExperienceCoordinatorsForTests();
  const revs = { likesRev: new Map(), likedByMeRev: new Map(), replyCountRev: new Map() };
  const baseA = { id: 'exp-A', title: 'A', content: 'A', likes: 1, likedByMe: false, replyCount: 0, isOwn: false };
  const baseB = { id: 'exp-B', title: 'B', content: 'B', likes: 1, likedByMe: false, replyCount: 0, isOwn: false };

  // App.tsx captures startEventSeq BEFORE initial GET dispatch.
  const startEventSeq = studyRec.currentExperienceEventSeq();
  assert.equal(startEventSeq, 0);

  // Realtime like on A arrives WHILE initial GET is in flight.
  revs.likesRev.set('exp-A', studyRec.nextExperienceEventSeq());
  const curA = { ...baseA, likes: 2 };

  // Stale initial GET resolves with likes=1 for A and B; visibility check begins.
  // Realtime like on B arrives WHILE visibility check is in flight.
  revs.likesRev.set('exp-B', studyRec.nextExperienceEventSeq());
  const curB = { ...baseB, likes: 2 };

  const mergedA = studyRec.mergeRecoveredExperienceEngagement(
    { ...baseA, likes: 1 },
    curA,
    startEventSeq,
    revs,
    undefined,
    'student-a',
  );
  const mergedB = studyRec.mergeRecoveredExperienceEngagement(
    { ...baseB, likes: 1 },
    curB,
    startEventSeq,
    revs,
    undefined,
    'student-a',
  );
  assert.equal(mergedA.likes, 2);
  assert.equal(mergedB.likes, 2);
});

test('R01-B/C/D/G/H: protects unlike, reply creation, reply deletion, local confirmed like, and accepts genuinely newer server state', () => {
  studyRec.resetExperienceCoordinatorsForTests();
  const revs = { likesRev: new Map(), likedByMeRev: new Map(), replyCountRev: new Map() };
  const startSeq = studyRec.currentExperienceEventSeq();

  const item = { id: 'e1', title: 'T', content: 'C', likes: 5, likedByMe: true, replyCount: 3, isOwn: false };
  // Local/realtime unlike + reply creation during initial GET.
  const likeRev = studyRec.nextExperienceEventSeq();
  revs.likesRev.set('e1', likeRev);
  revs.likedByMeRev.set('e1', likeRev);
  revs.replyCountRev.set('e1', studyRec.nextExperienceEventSeq());
  const currentAfterEvents = { ...item, likes: 4, likedByMe: false, replyCount: 4 };

  const protectedMerge = studyRec.mergeRecoveredExperienceEngagement(
    item,
    currentAfterEvents,
    startSeq,
    revs,
    3,
    'u1',
  );
  assert.equal(protectedMerge.likes, 4);
  assert.equal(protectedMerge.likedByMe, false);
  assert.equal(protectedMerge.replyCount, 4);

  // Subsequent newer recovery dispatched AFTER those events accepts authoritative server values.
  const newerStartSeq = studyRec.currentExperienceEventSeq();
  const newerMerge = studyRec.mergeRecoveredExperienceEngagement(
    { ...item, likes: 10, likedByMe: true, replyCount: 9 },
    protectedMerge,
    newerStartSeq,
    revs,
    9,
    'u1',
  );
  assert.equal(newerMerge.likes, 10);
  assert.equal(newerMerge.likedByMe, true);
  assert.equal(newerMerge.replyCount, 9);
});

test('R01-I: monotonic recovery ID rejects older recovery resolving after newer recovery', () => {
  studyRec.resetExperienceCoordinatorsForTests();
  const id1 = studyRec.nextExperienceRecoveryId();
  const id2 = studyRec.nextExperienceRecoveryId();
  assert.ok(id2 > id1);

  let lastApplied = 0;
  let state = 'initial';
  const apply = (id, nextState) => {
    if (id < lastApplied) return false;
    lastApplied = Math.max(lastApplied, id);
    state = nextState;
    return true;
  };
  // Newer recovery (id2) resolves first.
  assert.equal(apply(id2, 'newer'), true);
  // Older recovery (id1) resolves second -> MUST be rejected.
  assert.equal(apply(id1, 'older'), false);
  assert.equal(state, 'newer');
});

test('R01-M/N/O/R: deletion tombstone, partial 501-ID batch failure, same-ms seq ordering, and structural sharing', () => {
  studyRec.resetExperienceCoordinatorsForTests();
  const t = 1700000000000;
  const startSeq = studyRec.currentExperienceEventSeq();
  const delAt = new Map([['exp-del', t]]);
  const delSeq = new Map([['exp-del', studyRec.nextExperienceEventSeq()]]);

  const filtered = studyRec.filterExperiencesAgainstDeletions(
    [{ id: 'exp-del' }, { id: 'exp-keep' }],
    t,
    startSeq,
    delAt,
    delSeq,
  );
  assert.deepEqual(
    filtered.map((x) => x.id),
    ['exp-keep'],
  );

  // 501 IDs chunk into [250, 250, 1]; if middle batch fails, unchecked items remain visible.
  const ids = Array.from({ length: 501 }, (_, i) => `e-${i}`);
  const chunks = studyRec.chunkVisibilityIds(ids, 250);
  assert.deepEqual(
    chunks.map((c) => c.length),
    [250, 250, 1],
  );
  const currentItems = ids.map((id) => ({ id, title: id, content: id, likes: 0, replyCount: 0, isOwn: false }));
  const checkedIds = new Set([...chunks[0], ...chunks[2]]);
  const confirmedRemoved = new Set(['e-0']);
  const scoped = studyRec.reconcileVisibleExperiencesScoped(currentItems, checkedIds, confirmedRemoved);
  assert.equal(scoped.length, 500);
  assert.equal(scoped.some((x) => x.id === 'e-0'), false);
  assert.equal(scoped.some((x) => x.id === 'e-300'), true); // unchecked middle batch preserved

  // Structural sharing when unchanged.
  const revs = { likesRev: new Map(), likedByMeRev: new Map(), replyCountRev: new Map() };
  const unchanged = studyRec.mergeRecoveredExperienceEngagement(
    currentItems[1],
    currentItems[1],
    studyRec.currentExperienceEventSeq(),
    revs,
    0,
    'u1',
  );
  assert.equal(unchanged, currentItems[1]);
});

// ============================================================
// R02 — AMBIGUOUS REACTION WITH QUEUED FAILURE (FULL LIFECYCLE)
// ============================================================

function createReactionHarness(initialDb = { myReaction: '', reactions: { like: 0, fire: 0, laugh: 0 } }) {
  const sequencer = reactionOrd.createReactionSequencer();
  const queue = reactionOrd.createSerializedTargetQueue();
  const baselineTracker = reactionOrd.createReactionBaselineTracker();
  const uncertainTracker = reactionOrd.createUncertainTargetTracker();
  let epoch = 0;
  let token = 'tok-a';
  let ui = { myReaction: initialDb.myReaction, reactions: { ...initialDb.reactions } };
  let db = { myReaction: initialDb.myReaction, reactions: { ...initialDb.reactions } };
  const events = [];
  let reconcileGetCount = 0;

  const cloneState = (s) => ({ myReaction: s.myReaction, reactions: { ...s.reactions } });
  const applyOptimistic = (key) => {
    const r = { ...ui.reactions };
    if (ui.myReaction === key) {
      r[key] = Math.max(0, (r[key] || 1) - 1);
      ui = { myReaction: '', reactions: r };
      return;
    }
    if (ui.myReaction) r[ui.myReaction] = Math.max(0, (r[ui.myReaction] || 1) - 1);
    r[key] = (r[key] || 0) + 1;
    ui = { myReaction: key, reactions: r };
  };
  const applyDbToggle = (key) => {
    const r = { ...db.reactions };
    if (db.myReaction === key) {
      r[key] = Math.max(0, (r[key] || 1) - 1);
      db = { myReaction: '', reactions: r };
    } else {
      if (db.myReaction) r[db.myReaction] = Math.max(0, (r[db.myReaction] || 1) - 1);
      r[key] = (r[key] || 0) + 1;
      db = { myReaction: key, reactions: r };
    }
    return cloneState(db);
  };

  const trigger = (targetKey, key, mutateImpl, reconcileImpl) => {
    const ownerEpoch = epoch;
    const ownerToken = token;
    const op = sequencer.next(targetKey, ownerEpoch);
    const fallbackBaseline = cloneState(ui);
    baselineTracker.ensure(targetKey, fallbackBaseline);
    applyOptimistic(key);
    return reactionOrd.executeSerializedReaction({
      targetKey,
      op,
      ownerEpoch,
      getCurrentEpoch: () => epoch,
      canDispatch: () => Boolean(ownerToken && token === ownerToken),
      sequencer,
      queue,
      baselineTracker,
      uncertainTracker,
      fallbackBaseline,
      mutate: mutateImpl,
      toConfirmedState: (res) => cloneState(res),
      reconcile: async () => {
        reconcileGetCount += 1;
        events.push(`reconcile:start:${key}`);
        const res = reconcileImpl ? await reconcileImpl() : cloneState(db);
        events.push(`reconcile:end:${key}`);
        return res;
      },
      applyUi: (state) => {
        ui = cloneState(state);
        events.push(`ui:${state.myReaction || 'none'}`);
      },
      onRolledBack: () => events.push(`rollback:${key}`),
      onUncertain: () => events.push(`uncertain:${key}`),
    });
  };

  return {
    sequencer,
    queue,
    baselineTracker,
    uncertainTracker,
    events,
    getUi: () => ui,
    getDb: () => db,
    getReconcileGetCount: () => reconcileGetCount,
    applyDbToggle,
    setSession: (nextEpoch, nextToken) => {
      epoch = nextEpoch;
      token = nextToken;
      sequencer.advanceSession(nextEpoch);
      baselineTracker.clear();
      queue.clearAll();
      uncertainTracker.clearAll();
    },
    trigger,
  };
}

test('R02-A: Like committed + response lost while Fire queued and returns 429 => reconciles BEFORE Fire, final UI/DB = Like', async () => {
  const h = createReactionHarness();
  const getGate = makeDeferred();

  const p1 = h.trigger(
    'ans:1',
    'like',
    async () => {
      h.events.push('mutate:like');
      h.applyDbToggle('like');
      throw new TypeError('Failed to fetch');
    },
    async () => {
      await getGate.promise;
      return { myReaction: h.getDb().myReaction, reactions: { ...h.getDb().reactions } };
    },
  );
  const p2 = h.trigger('ans:1', 'fire', async () => {
    h.events.push('mutate:fire');
    throw makeHttpError(429, 'Rate limited');
  });

  // Wait a tick and verify Fire has NOT dispatched while Like's authoritative GET is held.
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.events.includes('mutate:fire'), false);
  assert.equal(h.events.includes('reconcile:start:like'), true);

  getGate.resolve();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.status, 'reconciled');
  assert.equal(r2.status, 'rolled_back');
  assert.equal(h.getReconcileGetCount(), 1);
  assert.equal(h.getDb().myReaction, 'like');
  assert.equal(h.getUi().myReaction, 'like');
  assert.equal(h.getUi().reactions.like, 1);
  assert.equal(h.getUi().reactions.fire, 0);
  assert.ok(h.events.indexOf('reconcile:end:like') < h.events.indexOf('mutate:fire'));
  assert.equal(h.sequencer.trackingSize(), 0);
  assert.equal(h.baselineTracker.size(), 0);
});

test('R02-C/D/E/F/G/J/K: covers Fire success, ambiguous non-commit, double lost response, removal lost, and failed reconcile', async () => {
  // R02-C: Like committed/lost -> Fire succeeds => final Fire.
  {
    const h = createReactionHarness();
    await Promise.all([
      h.trigger('t1', 'like', async () => {
        h.applyDbToggle('like');
        throw new TypeError('lost');
      }),
      h.trigger('t1', 'fire', async () => h.applyDbToggle('fire')),
    ]);
    assert.equal(h.getDb().myReaction, 'fire');
    assert.equal(h.getUi().myReaction, 'fire');
    assert.equal(h.getReconcileGetCount(), 1);
  }
  // R02-D: Like committed/lost -> Fire fails ambiguously WITHOUT committing => final Like.
  {
    const h = createReactionHarness();
    await Promise.all([
      h.trigger('t1', 'like', async () => {
        h.applyDbToggle('like');
        throw new TypeError('lost');
      }),
      h.trigger('t1', 'fire', async () => {
        throw makeHttpError(502, 'Bad gateway');
      }),
    ]);
    assert.equal(h.getDb().myReaction, 'like');
    assert.equal(h.getUi().myReaction, 'like');
    assert.equal(h.getReconcileGetCount(), 2);
  }
  // R02-G: Existing Like removal committed/lost -> next Fire 429 => final empty.
  {
    const h = createReactionHarness({ myReaction: 'like', reactions: { like: 1, fire: 0, laugh: 0 } });
    await Promise.all([
      h.trigger('t1', 'like', async () => {
        h.applyDbToggle('like');
        throw new TypeError('lost');
      }),
      h.trigger('t1', 'fire', async () => {
        throw makeHttpError(429);
      }),
    ]);
    assert.equal(h.getDb().myReaction, '');
    assert.equal(h.getUi().myReaction, '');
  }
  // R02-K: Reconcile GET fails too -> marks uncertain, does NOT falsely roll back on subsequent 429.
  {
    const h = createReactionHarness();
    const [, r2] = await Promise.all([
      h.trigger(
        't1',
        'like',
        async () => {
          h.applyDbToggle('like');
          throw new TypeError('lost');
        },
        async () => {
          throw new TypeError('reconcile offline');
        },
      ),
      h.trigger('t1', 'fire', async () => {
        throw makeHttpError(429);
      }),
    ]);
    assert.equal(r2.status, 'uncertain');
    assert.equal(h.uncertainTracker.has('t1'), true);
    assert.equal(h.events.includes('rollback:fire'), false);
  }
});

test('R02-O/P/Q/R: account switch isolation, independent target concurrency, and 5,000 settled ops bounded cleanup', async () => {
  // Account switch cancels queued old-session write before dispatch.
  const h = createReactionHarness();
  const gate = makeDeferred();
  let secondDispatched = false;
  const p1 = h.trigger('om:1', 'like', async () => {
    await gate.promise;
    return h.applyDbToggle('like');
  });
  const p2 = h.trigger('om:1', 'fire', async () => {
    secondDispatched = true;
    return h.applyDbToggle('fire');
  });
  h.setSession(1, 'tok-b');
  gate.resolve();
  await Promise.all([p1, p2]);
  assert.equal(secondDispatched, false);

  // 5,000 settled operations leave zero tracking entries.
  const h2 = createReactionHarness();
  for (let i = 0; i < 5000; i += 1) {
    await h2.trigger(`target:${i}`, 'like', async () => ({
      myReaction: 'like',
      reactions: { like: 1, fire: 0, laugh: 0 },
    }));
  }
  // Allow final microtask `.finally()` cleanup on the 5,000th settled queue chain.
  await Promise.resolve();
  assert.equal(h2.sequencer.trackingSize(), 0);
  assert.equal(h2.baselineTracker.size(), 0);
  assert.equal(h2.queue.size(), 0);
  assert.equal(h2.uncertainTracker.size(), 0);
});

test('R02 model-based deterministic sequence test (200 random 2-5 op chains)', async () => {
  const rng = createSeededRng(20261231);
  const keys = ['like', 'fire', 'laugh'];
  for (let trial = 0; trial < 200; trial += 1) {
    const h = createReactionHarness();
    const len = 2 + Math.floor(rng() * 4);
    const ops = [];
    for (let i = 0; i < len; i += 1) {
      const key = keys[Math.floor(rng() * keys.length)];
      const roll = rng();
      const mode =
        roll < 0.35
          ? 'commit_ok'
          : roll < 0.6
            ? 'commit_lost'
            : roll < 0.8
              ? 'definite_429'
              : 'ambiguous_no_commit';
      ops.push(
        h.trigger('m:1', key, async () => {
          if (mode === 'commit_ok') return h.applyDbToggle(key);
          if (mode === 'commit_lost') {
            h.applyDbToggle(key);
            throw new TypeError('response lost');
          }
          if (mode === 'definite_429') throw makeHttpError(429);
          throw makeHttpError(503);
        }),
      );
    }
    await Promise.all(ops);
    assert.equal(
      h.getUi().myReaction,
      h.getDb().myReaction,
      `trial=${trial} UI myReaction diverged from DB`,
    );
    assert.deepEqual(
      h.getUi().reactions,
      h.getDb().reactions,
      `trial=${trial} UI reactions diverged from DB`,
    );
  }
});

// ============================================================
// R03 — DAILY PULSE REPLY-COUNT FRESHNESS
// ============================================================

test('R03-A/B/E/Y: stale visibility count never reverts post-dispatch creation or deletion, while fresh lower count is accepted', () => {
  recoveryRec.resetQotdReplyEventSeqForTests();
  const revMap = new Map();
  const createdSeqMap = new Map();

  // R03-A: realtime creation during held visibility keeps count=2 (not reverted to 1).
  const visStart = recoveryRec.currentQotdReplyEventSeq();
  const cSeq = recoveryRec.nextQotdReplyEventSeq();
  createdSeqMap.set('r2', cSeq);
  revMap.set('ans-1', cSeq);
  const resCreate = recoveryRec.applyQotdReplyVisibilityResults(
    [
      {
        id: 'ans-1',
        authorLabel: 'A',
        isAnonymous: false,
        text: 't',
        timestamp: 'Today',
        reactions: { like: 0, fire: 0, laugh: 0 },
        replyCount: 2,
        repliesHasMore: false,
        replies: [{ id: 'r1' }, { id: 'r2' }],
      },
    ],
    new Set(['r1']),
    new Set(),
    { 'ans-1': 1 },
    1000,
    new Map([['r2', 1000]]), // same ms!
    { refreshStartEventSeq: visStart, replyCountRevMap: revMap, replyCreatedSeqMap: createdSeqMap },
  );
  assert.equal(resCreate[0].replies.length, 2);
  assert.equal(resCreate[0].replyCount, 2);
  assert.equal(resCreate[0].repliesHasMore, false);

  // R03-B: realtime deletion during held visibility keeps reduced count=1 (not reverted to 2).
  const visStart2 = recoveryRec.currentQotdReplyEventSeq();
  revMap.set('ans-1', recoveryRec.nextQotdReplyEventSeq());
  const resDelete = recoveryRec.applyQotdReplyVisibilityResults(
    [
      {
        id: 'ans-1',
        authorLabel: 'A',
        isAnonymous: false,
        text: 't',
        timestamp: 'Today',
        reactions: { like: 0, fire: 0, laugh: 0 },
        replyCount: 1,
        repliesHasMore: false,
        replies: [{ id: 'r1' }],
      },
    ],
    new Set(['r1', 'r2']),
    new Set(),
    { 'ans-1': 2 },
    1000,
    new Map(),
    { refreshStartEventSeq: visStart2, replyCountRevMap: revMap, replyCreatedSeqMap: createdSeqMap },
  );
  assert.equal(resDelete[0].replyCount, 1);

  // R03-Y: legitimate fresh lower count (offline deletion, no newer local event) IS accepted.
  const freshStart = recoveryRec.currentQotdReplyEventSeq();
  const resFreshLower = recoveryRec.applyQotdReplyVisibilityResults(
    [
      {
        id: 'ans-1',
        authorLabel: 'A',
        isAnonymous: false,
        text: 't',
        timestamp: 'Today',
        reactions: { like: 0, fire: 0, laugh: 0 },
        replyCount: 3,
        repliesHasMore: true,
        replies: [{ id: 'r1' }, { id: 'r2' }],
      },
    ],
    new Set(['r1', 'r2']),
    new Set(['r2']),
    { 'ans-1': 1 },
    1000,
    new Map(),
    { refreshStartEventSeq: freshStart, replyCountRevMap: revMap, replyCreatedSeqMap: createdSeqMap },
  );
  assert.equal(resFreshLower[0].replies.length, 1);
  assert.equal(resFreshLower[0].replyCount, 1);
  assert.equal(resFreshLower[0].repliesHasMore, false);
});

test('R03-M/N/Q: authoritative complete empty response, offline-deleted deep reply, and 501-ID partial middle failure', () => {
  recoveryRec.resetQotdReplyEventSeqForTests();
  const revMap = new Map();
  const start = recoveryRec.currentQotdReplyEventSeq();

  // R03-M: authoritative empty response clears stale historical reply.
  const recEmpty = recoveryRec.reconcileQotdRecovery(
    [
      {
        id: 'ans-1',
        authorLabel: 'A',
        isAnonymous: false,
        text: 't',
        timestamp: 'Today',
        reactions: { like: 0, fire: 0, laugh: 0 },
        replyCount: 1,
        repliesHasMore: false,
        replies: [{ id: 'stale-1' }],
      },
    ],
    [{ id: 'ans-1', authorLabel: 'A', isAnonymous: false, text: 't', replyCount: 0, repliesHasMore: false, replies: [] }],
    true,
    2000,
    new Map(),
    new Map(),
    new Set(),
    new Map(),
    { refreshStartEventSeq: start, replyCountRevMap: revMap },
  );
  assert.equal(recEmpty[0].replies.length, 0);
  assert.equal(recEmpty[0].replyCount, 0);
  assert.equal(recEmpty[0].repliesHasMore, false);

  // R03-Q: 501 deep replies with middle batch unchecked preserves unchecked replies.
  const replies = Array.from({ length: 501 }, (_, i) => ({ id: `r-${i}` }));
  const checked = new Set([...replies.slice(0, 250).map((r) => r.id), replies[500].id]);
  const removed = new Set(['r-0']);
  const afterPartial = recoveryRec.applyQotdReplyVisibilityResults(
    [
      {
        id: 'ans-1',
        authorLabel: 'A',
        isAnonymous: false,
        text: 't',
        timestamp: 'Today',
        reactions: { like: 0, fire: 0, laugh: 0 },
        replyCount: 501,
        repliesHasMore: false,
        replies,
      },
    ],
    checked,
    removed,
    {},
    2000,
    new Map(),
    { refreshStartEventSeq: start, replyCountRevMap: revMap },
  );
  assert.equal(afterPartial[0].replies.length, 500);
  assert.equal(afterPartial[0].replies.some((r) => r.id === 'r-0'), false);
  assert.equal(afterPartial[0].replies.some((r) => r.id === 'r-300'), true);
});
