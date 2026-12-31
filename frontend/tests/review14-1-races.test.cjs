const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function loadRealModule(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;
  const mod = { exports: {} };
  const dir = path.dirname(fullPath);
  const fn = vm.runInNewContext(`(function(exports, require, module) {\n${transpiled}\n})`, {
    console, Date, Math, Number, String, Boolean, Array, Object, Map, Set, JSON, Error, RegExp,
  });
  fn(mod.exports, (spec) => {
    if (spec.startsWith('.')) {
      const candidate = path.resolve(dir, spec + (spec.endsWith('.ts') ? '' : '.ts'));
      if (fs.existsSync(candidate)) {
        return loadRealModule(path.relative(ROOT, candidate));
      }
    }
    throw new Error('Unexpected require: ' + spec);
  }, mod);
  return mod.exports;
}

// V03: Imports and executes the REAL production recoveryReconciliation.ts module (no copied logic!).
const {
  reconcileBattlesRecovery,
  reconcileAdminReportsList,
} = loadRealModule('src/services/recoveryReconciliation.ts');

test('V03/F05 Battle GET starts with 3 votes, realtime sets 4, older GET returns 3 -> stays 4', () => {
  const tStart = 1000;
  const updatedAt = new Map([['b1', 1500]]);
  const deletedAt = new Map();
  const prev = [{ id: 'b1', left: { votes: 2 }, right: { votes: 2 }, totalVotes: 4, voted: 'left' }];
  const stale = [{ id: 'b1', left: { votes: 2 }, right: { votes: 1 }, totalVotes: 3, voted: '' }];
  const result = reconcileBattlesRecovery(prev, stale, tStart, updatedAt, deletedAt);
  assert.equal(result[0].totalVotes, 4);
  assert.equal(result[0].left.votes, 2);
  assert.equal(result[0].right.votes, 2);
  assert.equal(result[0].voted, 'left');
});

test('V03/F05 New battle created during recovery remains visible', () => {
  const tStart = 1000;
  const updatedAt = new Map([['b-new', 1200]]);
  const deletedAt = new Map();
  const prev = [
    { id: 'b-new', left: { votes: 0 }, right: { votes: 0 }, totalVotes: 0 },
    { id: 'b-old', left: { votes: 1 }, right: { votes: 0 }, totalVotes: 1 },
  ];
  const stale = [{ id: 'b-old', left: { votes: 1 }, right: { votes: 0 }, totalVotes: 1 }];
  const result = reconcileBattlesRecovery(prev, stale, tStart, updatedAt, deletedAt);
  assert.ok(result.some((b) => b.id === 'b-new'));
  assert.ok(result.some((b) => b.id === 'b-old'));
});

test('V03/F05 Battle deleted during recovery is NOT resurrected by stale GET', () => {
  const tStart = 1000;
  const updatedAt = new Map([['b-del', 1300]]);
  const deletedAt = new Map([['b-del', 1300]]);
  const prev = [];
  const stale = [{ id: 'b-del', left: { votes: 5 }, right: { votes: 2 }, totalVotes: 7 }];
  const result = reconcileBattlesRecovery(prev, stale, tStart, updatedAt, deletedAt);
  assert.equal(result.length, 0);
});

test('V03/F06 Admin stale Pending GET drops resolved reports from PENDING queue and preserves status in history', () => {
  const resolvedMap = new Map([
    ['r-res', 'Resolved'],
    ['r-dis', 'Dismissed'],
  ]);
  const staleIncoming = [
    { id: 'r-res', status: 'Pending' },
    { id: 'r-dis', status: 'Pending' },
    { id: 'r-open', status: 'Pending' },
  ];
  const activeQueue = reconcileAdminReportsList(staleIncoming, resolvedMap, 'PENDING');
  assert.equal(activeQueue.length, 1);
  assert.equal(activeQueue[0].id, 'r-open');

  const historyQueue = reconcileAdminReportsList(staleIncoming, resolvedMap, 'ALL');
  const byId = new Map(historyQueue.map((r) => [r.id, r]));
  assert.equal(byId.get('r-res').status, 'Resolved');
  assert.equal(byId.get('r-dis').status, 'Dismissed');
  assert.equal(byId.get('r-open').status, 'Pending');
});
