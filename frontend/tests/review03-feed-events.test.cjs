const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadGuards() {
  const filePath = path.resolve(__dirname, '../src/services/feedEventGuards.ts');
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

const guards = loadGuards();

test('P06: silent recovery preserves page-3 continuation cursor instead of resetting to page-1 cursor', () => {
  assert.equal(
    guards.resolveRecoveryCursor('cursor-offset-60', 'cursor-offset-20', true),
    'cursor-offset-60'
  );
  // Deliberate refresh (deferNewPosts=false) accepts the fresh cursor.
  assert.equal(
    guards.resolveRecoveryCursor('cursor-offset-60', 'cursor-offset-20', false),
    'cursor-offset-20'
  );
  // Missing current cursor adopts the new cursor even on recovery.
  assert.equal(
    guards.resolveRecoveryCursor(null, 'cursor-offset-20', true),
    'cursor-offset-20'
  );
});

test('P12: acceptArchiveEventVersion rejects older archive event after newer restore', () => {
  const versions = new Map();
  // Newer restore arrives first (v=20)
  assert.equal(guards.acceptArchiveEventVersion(versions, 'p1', 20).accept, true);
  // Older archive arrives late (v=10) -> rejected
  assert.equal(guards.acceptArchiveEventVersion(versions, 'p1', 10).accept, false);
  // Replay of v=20 is accepted idempotently; newer v=30 advances
  assert.equal(guards.acceptArchiveEventVersion(versions, 'p1', 20).accept, true);
  assert.equal(guards.acceptArchiveEventVersion(versions, 'p1', 30).accept, true);
  assert.equal(versions.get('p1'), 30);
});

test('P13: purgePostFromFeedCache removes archived post from every cached tab', () => {
  const cache = new Map([
    ['for_you', { posts: [{ id: 'p1' }, { id: 'p2' }] }],
    ['latest', { posts: [{ id: 'p1' }, { id: 'p3' }] }],
    ['opinions', { posts: [{ id: 'p4' }] }],
  ]);
  guards.purgePostFromFeedCache(cache, 'p1');
  assert.deepEqual(Array.from(cache.get('for_you').posts, (p) => p.id), ['p2']);
  assert.deepEqual(Array.from(cache.get('latest').posts, (p) => p.id), ['p3']);
  assert.deepEqual(Array.from(cache.get('opinions').posts, (p) => p.id), ['p4']);
});

test('F01: pending owned post survives post:owned arriving before post:created', () => {
  const pending = new Set();
  guards.recordPendingOwnedPost(pending, 'anon-1', 200);
  assert.equal(guards.consumePendingOwnedPost(pending, 'anon-1'), true);
  // Consumed once so duplicate consumption returns false
  assert.equal(guards.consumePendingOwnedPost(pending, 'anon-1'), false);
});
