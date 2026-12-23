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
const { apiClient, authStorage, sessionBoundary } = (() => {
  const res = buildSync({
    absWorkingDir: frontend,
    stdin: {
      resolveDir: frontend,
      contents: [
        'export { apiClient } from "./src/services/api";',
        'export { authStorage } from "./src/features/auth/mockAuth";',
        'export { sessionBoundary } from "./src/services/sessionBoundary";',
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

test('createPost forwards clientSubmissionId in request payload', async () => {
  sessionBoundary.identify('u-sec01');
  authStorage.setSession('tok-initial');
  let capturedBody = null;
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (_url, init = {}) => {
      capturedBody = JSON.parse(String(init.body || '{}'));
      return new Response(JSON.stringify({ post: { id: 'p-1' } }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    await apiClient.createPost({
      category: 'GENERAL',
      isAnonymous: false,
      content: 'Hello idempotency',
      clientSubmissionId: 'post-uuid-12345678',
    });
    assert.equal(capturedBody.clientSubmissionId, 'post-uuid-12345678');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('changeAdminPassword installs returned fresh token into authStorage', async () => {
  sessionBoundary.identify('u-admin');
  authStorage.setSession('tok-old-admin');
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ ok: true, token: 'tok-fresh-admin' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    const res = await apiClient.changeAdminPassword({
      currentPassword: 'OldPassword#1',
      newPassword: 'NewPassword#2',
    });
    assert.equal(res.ok, true);
    assert.equal(authStorage.getToken(), 'tok-fresh-admin');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('logout sends POST /api/auth/logout with keepalive and current bearer token', async () => {
  sessionBoundary.identify('u-logout');
  authStorage.setSession('tok-logout-1');
  let seen = null;
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init = {}) => {
      seen = { url: String(url), method: init.method, keepalive: init.keepalive, auth: init.headers?.Authorization || init.headers?.authorization };
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    await apiClient.logout();
    assert.ok(seen.url.endsWith('/api/auth/logout'));
    assert.equal(seen.method, 'POST');
    assert.equal(seen.keepalive, true);
    assert.equal(seen.auth, 'Bearer tok-logout-1');
  } finally {
    globalThis.fetch = origFetch;
  }
});
