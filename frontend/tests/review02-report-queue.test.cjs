const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadReportQueue() {
  const filePath = path.resolve(__dirname, '../src/services/reportQueue.ts');
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const exports = {};
  const sandbox = { module: { exports }, exports };
  vm.runInNewContext(transpiled, sandbox, { filename: filePath });
  return exports;
}

const rq = loadReportQueue();

test('M03: event before HTTP response and duplicate replays decrement total exactly once', () => {
  const seen = new Set();
  const initialReports = [
    { id: 'r1', status: 'Pending' },
    { id: 'r2', status: 'Pending' },
  ];
  const resolved = {
    id: 'r1',
    status: 'Resolved',
    resolvedAt: '2026-12-29T00:00:00Z',
    resolutionAction: 'DISMISS',
  };

  // Socket event arrives first
  const step1 = rq.applyReportQueueTransition(initialReports, 10, resolved, 'ACTIVE', seen);
  assert.equal(step1.applied, true);
  assert.equal(step1.needsRefresh, false);
  assert.equal(step1.total, 9);
  assert.deepEqual(step1.reports.map((r) => r.id), ['r2']);

  // Matching HTTP response arrives second -> ignored (no double decrement)
  const step2 = rq.applyReportQueueTransition(step1.reports, step1.total, resolved, 'ACTIVE', seen);
  assert.equal(step2.applied, false);
  assert.equal(step2.total, 9);

  // Duplicate socket replay -> ignored
  const step3 = rq.applyReportQueueTransition(step2.reports, step2.total, resolved, 'ACTIVE', seen);
  assert.equal(step3.applied, false);
  assert.equal(step3.total, 9);
});

test('M03: HTTP response before event decrements total exactly once', () => {
  const seen = new Set();
  const initialReports = [{ id: 'r1', status: 'Pending' }];
  const dismissed = {
    id: 'r1',
    status: 'Dismissed',
    resolvedAt: '2026-12-29T00:01:00Z',
    resolutionAction: 'DISMISS',
  };

  const afterHttp = rq.applyReportQueueTransition(initialReports, 5, dismissed, 'PENDING', seen);
  assert.equal(afterHttp.total, 4);
  assert.equal(afterHttp.reports.length, 0);

  const afterSocket = rq.applyReportQueueTransition(afterHttp.reports, afterHttp.total, dismissed, 'PENDING', seen);
  assert.equal(afterSocket.applied, false);
  assert.equal(afterSocket.total, 4);
});

test('M03: unrelated/off-page terminal report does not decrement total and requests refresh', () => {
  const seen = new Set();
  const visible = [{ id: 'r1', status: 'Pending' }];
  const unrelated = {
    id: 'r-other-page',
    status: 'Resolved',
    resolvedAt: '2026-12-29T00:02:00Z',
  };

  const res = rq.applyReportQueueTransition(visible, 12, unrelated, 'ACTIVE', seen);
  assert.equal(res.applied, true);
  assert.equal(res.needsRefresh, true);
  assert.equal(res.total, 12);
  assert.equal(res.reports.length, 1);
});

test('M03: HISTORY filter requests refresh on terminal transition without guessing total', () => {
  const seen = new Set();
  const res = rq.applyReportQueueTransition([], 25, { id: 'r9', status: 'Resolved' }, 'HISTORY', seen);
  assert.equal(res.needsRefresh, true);
  assert.equal(res.total, 25);
});
