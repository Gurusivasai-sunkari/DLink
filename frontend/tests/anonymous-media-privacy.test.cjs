const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { buildSync } = require('esbuild');

const store = new Map();
globalThis.window = {
  location: { origin: 'https://dlink.test', href: 'https://dlink.test/' },
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
  sessionStorage: {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  },
};

const frontend = path.resolve(__dirname, '..');
const { createViewerCache, ownerKey, sessionBoundary } = (() => {
  const res = buildSync({
    absWorkingDir: frontend,
    stdin: {
      resolveDir: frontend,
      contents: [
        'export { createViewerCache, ownerKey, sessionBoundary } from "./src/services/sessionBoundary";',
      ].join('\n'),
    },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    define: {
      'import.meta.env.VITE_API_URL': '"https://api.dlink.test"',
      'import.meta.env.PROD': 'false',
      'import.meta.env.DEV': 'true',
      'import.meta.env.VITE_ENABLE_DEMO_MODE': '"false"',
      'import.meta.env.VITE_API_TIMEOUT_MS': '"20000"',
    },
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', res.outputFiles[0].text)(mod, mod.exports, require);
  return mod.exports;
})();

test('sessionBoundary advances generation and aborts prior signal when switching accounts', () => {
  sessionBoundary.invalidate();
  sessionBoundary.identify('student-a');
  const capA = sessionBoundary.capture();
  assert.equal(capA.viewer, 'student-a');
  assert.equal(capA.signal.aborted, false);

  sessionBoundary.identify('student-b');
  const capB = sessionBoundary.capture();
  assert.equal(capB.viewer, 'student-b');
  assert.notEqual(capA.generation, capB.generation);
  assert.equal(capA.signal.aborted, true);
  assert.notEqual(ownerKey(capA, '/api/media/m1/access'), ownerKey(capB, '/api/media/m1/access'));
});

test('createViewerCache evicts cached anonymous media entries on account switch and logout', () => {
  sessionBoundary.invalidate();
  sessionBoundary.identify('student-a');
  const cache = createViewerCache(10);
  const keyA = cache.key('/api/posts/p1/media/m1/access');
  cache.set(keyA, { url: 'blob:student-a-secret' });
  assert.deepEqual(cache.get(keyA), { url: 'blob:student-a-secret' });

  // Switching to student-b clears student-a's cached entry immediately.
  sessionBoundary.identify('student-b');
  assert.equal(cache.get(keyA), undefined);
  assert.equal([...cache.entries()].length, 0);

  // Logout invalidates again and clears student-b's cached entry.
  const keyB = cache.key('/api/posts/p2/media/m2/access');
  cache.set(keyB, { url: 'blob:student-b-secret' });
  sessionBoundary.invalidate();
  assert.equal(sessionBoundary.capture().viewer, undefined);
  assert.equal(cache.get(keyB), undefined);
});
