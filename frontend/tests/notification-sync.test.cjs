const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { buildSync } = require('esbuild');

const frontend = path.resolve(__dirname, '..');
const source = buildSync({
  absWorkingDir: frontend,
  stdin: {
    resolveDir: frontend,
    contents: [
      'export * from "./src/services/mutationOwnership";',
      'export { mergeRecoveryRecords } from "./src/services/feedReconciliation";',
    ].join('\n'),
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
  define: { 'import.meta.env': JSON.stringify({ VITE_API_URL: 'https://test.invalid', DEV: false, PROD: false }) },
}).outputFiles[0].text;
const compiled = { exports: {} };
new Function('module', 'exports', 'require', source)(compiled, compiled.exports, require);
const {
  projectInbox,
  applyRemoteNotificationRead,
  applyRemoteNotificationDelete,
  mergeRecoveryRecords,
} = compiled.exports;

function makeNotif(id, read = false, createdAt = '2026-12-22T00:00:00.000Z') {
  return {
    id,
    category: 'moderation',
    title: `Title ${id}`,
    body: `Body ${id}`,
    targetSection: 'notifications',
    read,
    createdAt,
  };
}

test('cross-device notification:read and mark-all do not touch newer concurrent Notification C', () => {
  const confirmed = new Map();
  const cleared = new Map();
  let state = [makeNotif('n-c', false), makeNotif('n-b', false), makeNotif('n-a', false)];

  // Device A ran mark-all when only n-a and n-b existed; n-c arrived concurrently.
  state = applyRemoteNotificationRead(state, ['n-a', 'n-b'], confirmed);
  const projected = projectInbox(state, new Set(), confirmed, cleared);

  assert.equal(projected.find((n) => n.id === 'n-a').read, true);
  assert.equal(projected.find((n) => n.id === 'n-b').read, true);
  assert.equal(projected.find((n) => n.id === 'n-c').read, false);
  assert.equal(projected.filter((n) => !n.read).length, 1);
});

test('cross-device clear-all preserves concurrent Notification C and blocks stale refetch resurrection', () => {
  const confirmed = new Map();
  const cleared = new Map();
  let state = [makeNotif('n-c', false), makeNotif('n-b', false), makeNotif('n-a', false)];

  // Server committed deletion of n-a and n-b only.
  state = applyRemoteNotificationDelete(state, ['n-a', 'n-b'], cleared);
  assert.deepEqual(state.map((n) => n.id), ['n-c']);

  // Stale GET /api/users/notifications resolves with n-a, n-b, n-c.
  const staleServerList = [makeNotif('n-c', false), makeNotif('n-b', false), makeNotif('n-a', false)];
  const merged = mergeRecoveryRecords(state, staleServerList, new Map());
  const projected = projectInbox(merged, new Set(), confirmed, cleared);

  assert.deepEqual(projected.map((n) => n.id), ['n-c']);
});

test('out-of-order notification:read before notification:created and duplicate events are idempotent', () => {
  const confirmed = new Map();
  const cleared = new Map();
  let state = [];

  // notification:read arrives before notification:created
  state = applyRemoteNotificationRead(state, ['n-1'], confirmed);
  // duplicate notification:read
  state = applyRemoteNotificationRead(state, ['n-1'], confirmed);
  // notification:created arrives later with read=false
  state = [makeNotif('n-1', false), makeNotif('n-2', false)];

  const projected = projectInbox(state, new Set(), confirmed, cleared);
  assert.equal(projected.find((n) => n.id === 'n-1').read, true);
  assert.equal(projected.find((n) => n.id === 'n-2').read, false);
  assert.equal(projected.filter((n) => !n.read).length, 1);
});

test('read vs delete: deleted notification remains hidden even if read event arrives late', () => {
  const confirmed = new Map();
  const cleared = new Map();
  let state = [makeNotif('n-1', false)];

  state = applyRemoteNotificationDelete(state, ['n-1'], cleared);
  state = applyRemoteNotificationRead(state, ['n-1'], confirmed);

  const projected = projectInbox(state, new Set(), confirmed, cleared);
  assert.equal(projected.length, 0);
});
