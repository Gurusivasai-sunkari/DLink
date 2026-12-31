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
  reconcileAdminReportsList,
  reconcileQotdRecovery,
} = loadTsModule('src/services/recoveryReconciliation.ts');
const {
  chunkVisibilityIds,
  createExperienceLikeSequencer,
  mergeExperienceReplyList,
  reconcileVisibleExperiencesScoped,
} = loadTsModule('src/services/studyReconciliation.ts');

test('A03: reconcileAdminReportsList removes stale terminal reports on ACTIVE default tab', () => {
  const resolved = new Map([['X', 'Dismissed'], ['Y', 'Resolved']]);
  const incoming = [
    { id: 'X', status: 'Pending' },
    { id: 'Y', status: 'Escalated' },
    { id: 'Z', status: 'Pending' },
  ];
  for (const activeFilter of ['ACTIVE', 'PENDING', 'ESCALATED', 'REVIEWED']) {
    const out = reconcileAdminReportsList(incoming, resolved, activeFilter);
    assert.deepEqual(out.map((r) => r.id), ['Z'], `filter=${activeFilter}`);
  }
  const historyOut = reconcileAdminReportsList(incoming, resolved, 'HISTORY');
  assert.equal(historyOut.find((r) => r.id === 'X').status, 'Dismissed');
  assert.equal(historyOut.find((r) => r.id === 'Y').status, 'Resolved');
  assert.equal(historyOut.find((r) => r.id === 'Z').status, 'Pending');
});

test('B02: chunkVisibilityIds handles exact boundary sizes cleanly', () => {
  const sizes = [0, 1, 249, 250, 251, 499, 500, 501, 750, 1000];
  for (const n of sizes) {
    const ids = Array.from({ length: n }, (_, i) => `e-${i}`);
    const chunks = chunkVisibilityIds(ids, 250);
    assert.equal(chunks.reduce((s, c) => s + c.length, 0), n);
    for (const c of chunks) {
      assert.ok(c.length <= 250);
    }
  }
  // Duplicates are stripped
  assert.equal(chunkVisibilityIds(['a', 'a', 'b'], 250)[0].length, 2);
});

test('B02: reconcileVisibleExperiencesScoped preserves unchecked arrivals and failed batches', () => {
  const current = [
    { id: 'kept', replyCount: 1 },
    { id: 'removed', replyCount: 0 },
    { id: 'new-arrival', replyCount: 0 },
    { id: 'failed-batch-item', replyCount: 2 },
  ];
  const checked = new Set(['kept', 'removed']);
  const confirmedRemoved = new Set(['removed']);
  const out = reconcileVisibleExperiencesScoped(current, checked, confirmedRemoved, { kept: 4 });
  assert.deepEqual(out.map((x) => x.id), ['kept', 'new-arrival', 'failed-batch-item']);
  assert.equal(out.find((x) => x.id === 'kept').replyCount, 4);
  assert.equal(out.find((x) => x.id === 'failed-batch-item').replyCount, 2);
});

test('B04: createExperienceLikeSequencer prevents sequence reuse across rapid taps', () => {
  const seq = createExperienceLikeSequencer();
  const t1 = seq.next('exp-1');
  const t2 = seq.next('exp-1');
  const t3 = seq.next('exp-1');
  assert.ok(t1 < t2 && t2 < t3);
  assert.equal(seq.isLatest('exp-1', t1), false);
  assert.equal(seq.isLatest('exp-1', t2), false);
  assert.equal(seq.isLatest('exp-1', t3), true);
  // Even after clearAll and re-add, token monotonically increases
  seq.clearAll();
  const t4 = seq.next('exp-1');
  assert.ok(t4 > t3);
  assert.equal(seq.isLatest('exp-1', t3), false);
  assert.equal(seq.isLatest('exp-1', t4), true);
});

test('B05: mergeExperienceReplyList preserves newer realtime replies and skips deleted IDs', () => {
  const current = [
    { id: 'r1', content: 'old', isOwn: true, isAnonymous: false },
    { id: 'r-rt', content: 'arrived during GET', isOwn: false, isAnonymous: false },
    { id: 'r-del', content: 'deleted', isOwn: false, isAnonymous: false },
  ];
  const incoming = [
    { id: 'r1', content: 'old', isOwn: false, isAnonymous: false },
    { id: 'r-del', content: 'deleted', isOwn: false, isAnonymous: false },
    { id: 'r2', content: 'from server', isOwn: false, isAnonymous: false },
  ];
  const merged = mergeExperienceReplyList(current, incoming, new Set(['r-del']));
  assert.deepEqual(merged.map((r) => r.id), ['r1', 'r2', 'r-rt']);
  assert.equal(merged.find((r) => r.id === 'r1').isOwn, true);
});

test('C02: reconcileQotdRecovery prevents stale GET resurrection of deleted answers', () => {
  const prev = [
    {
      id: 'a-live',
      authorLabel: 'A',
      isAnonymous: false,
      text: 'hi',
      timestamp: 'Today',
      reactions: { like: 1, fire: 0, laugh: 0 },
      myReaction: 'like',
      replies: [],
    },
    {
      id: 'a-new-rt',
      authorLabel: 'B',
      isAnonymous: false,
      text: 'fresh',
      timestamp: 'Just now',
      reactions: { like: 0, fire: 0, laugh: 0 },
      myReaction: '',
      replies: [],
    },
    {
      id: 'a-offline-deleted',
      authorLabel: 'C',
      isAnonymous: false,
      text: 'gone',
      timestamp: 'Today',
      reactions: { like: 0, fire: 0, laugh: 0 },
      myReaction: '',
      replies: [],
    },
  ];
  const updatedAt = new Map([['a-new-rt', 2000], ['a-offline-deleted', 500]]);
  const deletedAt = new Map([['a-deleted', 1500]]);
  const incoming = [
    { id: 'a-deleted', authorLabel: 'X', isAnonymous: false, text: 'should not return' },
    {
      id: 'a-live',
      authorLabel: 'A',
      isAnonymous: false,
      text: 'hi',
      reactions: { like: 2, fire: 1, laugh: 0 },
      myReaction: 'like',
      replies: [{ id: 'rp1', text: 'persisted reply' }],
    },
  ];
  const out = reconcileQotdRecovery(prev, incoming, true, 1000, updatedAt, deletedAt);
  assert.deepEqual(out.map((x) => x.id), ['a-new-rt', 'a-live']);
  assert.equal(out.find((x) => x.id === 'a-live').reactions.fire, 1);
  assert.equal(out.find((x) => x.id === 'a-live').replies.length, 1);
});
