const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadStartupSync() {
  const filePath = path.resolve(__dirname, '../src/services/startupSync.ts');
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

const sync = loadStartupSync();

test('U02: resolveFunZoneScheduleRefresh targets only changed QOTD/battle flags and defers hidden/unloaded', () => {
  // Hidden tab marks idle without fetching anything
  assert.deepEqual(
    JSON.parse(JSON.stringify(sync.resolveFunZoneScheduleRefresh({ qotdChanged: true }, true, false))),
    { markIdle: true, refreshQotd: false, refreshBattles: false }
  );
  // Unloaded section marks idle
  assert.deepEqual(
    JSON.parse(JSON.stringify(sync.resolveFunZoneScheduleRefresh({ battleChanged: true }, false, true))),
    { markIdle: true, refreshQotd: false, refreshBattles: false }
  );
  // Only QOTD changed while loaded & visible
  assert.deepEqual(
    JSON.parse(JSON.stringify(sync.resolveFunZoneScheduleRefresh({ qotdChanged: true, battleChanged: false }, true, true))),
    { markIdle: false, refreshQotd: true, refreshBattles: false }
  );
  // Only battle changed while loaded & visible
  assert.deepEqual(
    JSON.parse(JSON.stringify(sync.resolveFunZoneScheduleRefresh({ qotdChanged: false, battleChanged: true }, true, true))),
    { markIdle: false, refreshQotd: false, refreshBattles: true }
  );
});

test('U05: truncated bulk clear-all drops older baseline items while preserving concurrent new arrivals', () => {
  const current = [
    { id: 'new-arrival', read: false },
    { id: 'n-1', read: false },
    { id: 'n-older-than-50', read: false },
  ];
  const baselineIds = new Set(['n-1', 'n-older-than-50']);
  const serverAfterClear = [];

  const result = sync.applyBulkNotificationFallback(current, serverAfterClear, baselineIds, 'deleted');
  assert.deepEqual(Array.from(result, (n) => n.id), ['new-arrival']);
});

test('U05: truncated bulk mark-all-read marks baseline items older than 50 read while keeping new arrivals unread', () => {
  const current = [
    { id: 'new-arrival', read: false },
    { id: 'n-1', read: false },
    { id: 'n-older-than-50', read: false },
  ];
  const baselineIds = new Set(['n-1', 'n-older-than-50']);
  const server = [{ id: 'n-1', read: true }];

  const result = sync.applyBulkNotificationFallback(current, server, baselineIds, 'read');
  const byId = new Map(result.map((n) => [n.id, n.read]));
  assert.equal(byId.get('new-arrival'), false);
  assert.equal(byId.get('n-1'), true);
  assert.equal(byId.get('n-older-than-50'), true);
});
