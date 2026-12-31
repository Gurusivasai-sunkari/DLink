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

const { mapBackendOpenMic } = loadTsModule('src/services/mappers.ts');
const { createExperienceLikeSequencer } = loadTsModule('src/services/studyReconciliation.ts');
const {
  createReactionSequencer,
  cursorFromHistoricalPreview,
  shouldShowLoadMoreReplies,
  resolveQotdDraftClear,
  canDispatchQueuedMutation,
} = loadTsModule('src/services/reactionOrdering.ts');

test('F03: mapBackendOpenMic preserves reactions and myReaction from backend payload', () => {
  const hydrated = mapBackendOpenMic({
    id: 'cr-1',
    title: 'Sunset Shot',
    type: 'Photography',
    authorLabel: 'Aarav',
    isAnonymous: false,
    caption: 'Golden hour at SRM AP',
    likes: 7,
    likedByMe: false,
    reactions: { laugh: 2, fire: 4, skull: 1 },
    myReaction: 'fire',
    createdAt: '2026-12-01T12:00:00Z',
  });
  assert.deepEqual(hydrated.reactions, { laugh: 2, fire: 4, skull: 1 });
  assert.equal(hydrated.myReaction, 'fire');

  const legacyFallback = mapBackendOpenMic({
    id: 'cr-2',
    title: 'Legacy Entry',
    type: 'Poetry',
    authorLabel: 'Anonymous Student',
    isAnonymous: true,
    caption: 'Lines from the library',
    likes: 3,
    likedByMe: true,
    createdAt: '2026-12-01T12:00:00Z',
  });
  assert.deepEqual(legacyFallback.reactions, { laugh: 3, fire: 0, skull: 0 });
  assert.equal(legacyFallback.myReaction, 'laugh');
});

test('H01: older failed Like completion CANNOT overwrite newer confirmed Fire state', () => {
  const seq = createReactionSequencer();
  let state = { like: 0, fire: 0, myReaction: '' };

  // Action 1: User clicks Like (stays pending)
  const opLike = seq.next('ans:a1');
  // Action 2: User clicks Fire and Fire succeeds
  const opFire = seq.next('ans:a1');
  assert.equal(seq.isCurrent('ans:a1', opFire), true);
  state = { like: 0, fire: 1, myReaction: 'fire' };
  seq.settle('ans:a1', opFire);

  // Action 3: Older Like fails — MUST be ignored
  assert.equal(seq.isCurrent('ans:a1', opLike), false);
  seq.settle('ans:a1', opLike);
  assert.deepEqual(state, { like: 0, fire: 1, myReaction: 'fire' });
  assert.equal(seq.trackingSize(), 0);
});

test('H01: older success completion and prior-session completions are rejected and bounded over 5,000 ops', () => {
  const seq = createReactionSequencer();
  const op1 = seq.next('om:1');
  const op2 = seq.next('om:1');
  assert.equal(seq.isCurrent('om:1', op1), false);
  assert.equal(seq.isCurrent('om:1', op2), true);

  // Session switch invalidates in-flight op2
  seq.advanceSession();
  assert.equal(seq.isCurrent('om:1', op2), false);
  assert.equal(seq.trackingSize(), 0);

  for (let i = 0; i < 5000; i += 1) {
    const key = `ans:${i}`;
    const op = seq.next(key);
    assert.equal(seq.isCurrent(key, op), true);
    seq.settle(key, op);
  }
  assert.equal(seq.trackingSize(), 0);
});

test('H02: zero-initial-preview replies expose Load more and preserve historical continuation cursor', () => {
  // Zero loaded replies, 20 eligible on server -> MUST show Load more
  assert.equal(shouldShowLoadMoreReplies(0, 20, true), true);
  assert.equal(shouldShowLoadMoreReplies(0, 10, false), true);
  assert.equal(shouldShowLoadMoreReplies(5, 5, false), false);
  assert.equal(shouldShowLoadMoreReplies(0, 0, false), false);

  // Empty preview yields null cursor (first page starts without cursor)
  assert.equal(cursorFromHistoricalPreview([]), null);

  // Historical preview of replies 1..50 anchors cursor at reply 50 (ignores later realtime 101)
  const preview = Array.from({ length: 50 }, (_, i) => ({
    id: `r-${i + 1}`,
    createdAt: `2026-12-01T12:00:${String(i).padStart(2, '0')}Z`,
  }));
  const anchor = cursorFromHistoricalPreview(preview);
  assert.deepEqual(anchor, { afterCreatedAt: '2026-12-01T12:00:49Z', afterId: 'r-50' });
});

test('H04: resolveQotdDraftClear protects identical text across answers and nested target switches (A1 -> A2)', () => {
  // Failure A: Submit "same" under A, switch to B, type identical "same" -> MUST NOT clear B
  assert.deepEqual(
    resolveQotdDraftClear(
      { accountId: 'u1', questionId: 'q1', answerId: 'A', targetId: 'A', draftRevision: 1 },
      { accountId: 'u1', questionId: 'q1', target: { answerId: 'B', targetId: 'B' }, draftRevision: 2 },
    ),
    { clearText: false, clearTarget: false },
  );

  // Failure B: Submit under nested reply A1, switch to A2 under SAME answer A -> MUST NOT clear A2 target or text
  assert.deepEqual(
    resolveQotdDraftClear(
      { accountId: 'u1', questionId: 'q1', answerId: 'A', targetId: 'A1', draftRevision: 3 },
      { accountId: 'u1', questionId: 'q1', target: { answerId: 'A', targetId: 'A2' }, draftRevision: 4 },
    ),
    { clearText: false, clearTarget: false },
  );

  // Newer draft typed on SAME target -> clearTarget=true, clearText=false
  assert.deepEqual(
    resolveQotdDraftClear(
      { accountId: 'u1', questionId: 'q1', answerId: 'A', targetId: 'A1', draftRevision: 3 },
      { accountId: 'u1', questionId: 'q1', target: { answerId: 'A', targetId: 'A1' }, draftRevision: 5 },
    ),
    { clearText: false, clearTarget: true },
  );

  // Account switch -> MUST NOT clear anything
  assert.deepEqual(
    resolveQotdDraftClear(
      { accountId: 'u1', questionId: 'q1', answerId: 'A', targetId: 'A1', draftRevision: 3 },
      { accountId: 'u2', questionId: 'q1', target: { answerId: 'A', targetId: 'A1' }, draftRevision: 3 },
    ),
    { clearText: false, clearTarget: false },
  );

  // Exact match -> clears both text and target
  assert.deepEqual(
    resolveQotdDraftClear(
      { accountId: 'u1', questionId: 'q1', answerId: 'A', targetId: 'A1', draftRevision: 3 },
      { accountId: 'u1', questionId: 'q1', target: { answerId: 'A', targetId: 'A1' }, draftRevision: 3 },
    ),
    { clearText: true, clearTarget: true },
  );
});

test('H05: canDispatchQueuedMutation prevents queued Student A mutation after account switch or logout', () => {
  assert.equal(canDispatchQueuedMutation('stu-a', 1, 'stu-a', 1), true);
  assert.equal(canDispatchQueuedMutation('stu-a', 1, 'stu-b', 1), false);
  assert.equal(canDispatchQueuedMutation('stu-a', 1, 'stu-a', 2), false);
  assert.equal(canDispatchQueuedMutation('stu-a', 1, '', 2), false);
});

test('F09: createExperienceLikeSequencer.settle releases tracking across 5,000 mutations', () => {
  const seq = createExperienceLikeSequencer();
  for (let i = 0; i < 5000; i += 1) {
    const id = `exp-${i}`;
    const tok = seq.next(id);
    assert.equal(seq.isLatest(id, tok), true);
    seq.settle(id, tok);
  }
  assert.equal(seq.trackingSize(), 0);

  const t1 = seq.next('exp-overlap');
  const t2 = seq.next('exp-overlap');
  assert.equal(seq.trackingSize(), 2);
  seq.settle('exp-overlap', t1);
  assert.equal(seq.trackingSize(), 2);
  assert.equal(seq.isLatest('exp-overlap', t2), true);
  seq.settle('exp-overlap', t2);
  assert.equal(seq.trackingSize(), 0);
});
