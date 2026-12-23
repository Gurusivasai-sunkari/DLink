const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { buildSync } = require('esbuild');

// Minimal browser globals for api.ts + uploadScheduler.ts in Node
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
const source = buildSync({
  absWorkingDir: frontend,
  stdin: {
    resolveDir: frontend,
    contents: [
      'export * from "./src/services/uploadScheduler";',
      'export { apiClient, ApiError } from "./src/services/api";',
      'export { sessionBoundary } from "./src/services/sessionBoundary";',
      'export { authStorage } from "./src/features/auth/mockAuth";',
    ].join('\n'),
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
  define: {
    'import.meta.env': JSON.stringify({
      VITE_API_URL: 'https://api.dlink.test',
      DEV: false,
      PROD: false,
    }),
  },
}).outputFiles[0].text;

const compiled = { exports: {} };
new Function('module', 'exports', 'require', source)(compiled, compiled.exports, require);
const {
  createCompletionScheduler,
  parseRetryAfterMs,
  sleepWithAbort,
  apiClient,
  ApiError,
  sessionBoundary,
  authStorage,
} = compiled.exports;

function makeMockResponse(status, bodyObj, headersObj = {}) {
  const lower = Object.fromEntries(
    Object.entries(headersObj).map(([k, v]) => [k.toLowerCase(), v])
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name) => lower[String(name).toLowerCase()] ?? null,
    },
    json: async () => bodyObj,
  };
}

function installMockXHR(onPut) {
  globalThis.XMLHttpRequest = class MockXHR {
    constructor() {
      this.headers = {};
      this.upload = {};
      this.status = 0;
      this.responseText = '';
    }
    open(method, url) {
      this.method = method;
      this.url = url;
    }
    setRequestHeader(k, v) {
      this.headers[k] = v;
    }
    abort() {
      this.aborted = true;
      this.onabort?.();
    }
    send(body) {
      Promise.resolve(onPut(this.url, body, this.headers)).then(
        (res) => {
          if (this.aborted) return;
          this.status = res?.status ?? 200;
          this.responseText = res?.bodyText ?? '';
          this.onload?.();
        },
        () => {
          if (!this.aborted) this.onerror?.();
        }
      );
    }
  };
}

function setupSession(viewer = 'u-test') {
  authStorage.setSession('tok-' + viewer);
  sessionBoundary.identify(viewer);
}

test('four-image upload schedules max 2 concurrent /complete requests and preserves order', async () => {
  setupSession('u-4img');
  let presignCount = 0;
  let putCount = 0;
  let activeComplete = 0;
  let maxActiveComplete = 0;
  let completeCount = 0;

  installMockXHR(() => {
    putCount += 1;
    return { status: 200 };
  });

  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/api/media/presign')) {
      presignCount += 1;
      const id = `m-${presignCount}`;
      return makeMockResponse(201, {
        mediaId: id,
        uploadUrl: `https://r2.dlink.test/${id}`,
        objectKey: `uploads/post_image/u/${id}.webp`,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        requiredHeaders: { 'Content-Type': 'image/webp' },
      });
    }
    if (String(url).includes('/complete')) {
      completeCount += 1;
      activeComplete += 1;
      maxActiveComplete = Math.max(maxActiveComplete, activeComplete);
      const id = String(url).split('/api/media/')[1].split('/complete')[0];
      await new Promise((r) => setTimeout(r, id === 'm-1' ? 40 : 15));
      activeComplete -= 1;
      return makeMockResponse(200, {
        media: { id, status: 'VERIFIED', publicUrl: `https://pub.dlink.test/${id}.webp`, objectKey: `k/${id}` },
      });
    }
    throw new Error('Unexpected URL: ' + url);
  };

  const files = [0, 1, 2, 3].map((i) => new File([new Uint8Array([1, 2, 3])], `img-${i}.webp`, { type: 'image/webp' }));
  const results = await Promise.all(files.map((f) => apiClient.uploadFileDirectToR2(f, 'post_image')));

  assert.equal(presignCount, 4);
  assert.equal(putCount, 4);
  assert.equal(completeCount, 4);
  assert.ok(maxActiveComplete <= 2, `Expected max 2 active /complete, got ${maxActiveComplete}`);
  assert.deepEqual(results.map((r) => r.media.id), ['m-1', 'm-2', 'm-3', 'm-4']);
});

test('selective completion retry reuses same mediaId without repeating presign or PUT', async () => {
  setupSession('u-retry');
  let presignCount = 0;
  let putCount = 0;
  let completeAttempts = 0;

  installMockXHR(() => {
    putCount += 1;
    return { status: 200 };
  });

  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/api/media/presign')) {
      presignCount += 1;
      return makeMockResponse(201, {
        mediaId: 'm-reuse-1',
        uploadUrl: 'https://r2.dlink.test/m-reuse-1',
        objectKey: 'uploads/post_image/u/m-reuse-1.webp',
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        requiredHeaders: { 'Content-Type': 'image/webp' },
      });
    }
    if (String(url).endsWith('/api/media/m-reuse-1/complete')) {
      completeAttempts += 1;
      if (completeAttempts === 1) {
        return makeMockResponse(
          503,
          { detail: 'Image processing queue is full. Please retry shortly.' },
          { 'Retry-After': '0.5', 'X-DLink-Error-Code': 'IMAGE_PROCESSING_BUSY' }
        );
      }
      return makeMockResponse(200, {
        media: { id: 'm-reuse-1', status: 'VERIFIED', publicUrl: 'https://pub.dlink.test/m-reuse-1.webp', objectKey: 'k' },
      });
    }
    throw new Error('Unexpected URL: ' + url);
  };

  const f = new File([new Uint8Array([1, 2, 3])], 'a.webp', { type: 'image/webp' });
  const res = await apiClient.uploadFileDirectToR2(f, 'post_image');

  assert.equal(res.media.id, 'm-reuse-1');
  assert.equal(presignCount, 1);
  assert.equal(putCount, 1);
  assert.equal(completeAttempts, 2);
});

test('non-retryable errors and generic 503 are never retried on /complete', async () => {
  setupSession('u-nonretry');
  for (const [status, headers] of [
    [400, {}],
    [401, {}],
    [403, {}],
    [422, {}],
    [503, {}], // DB unreachable (no X-DLink-Error-Code: IMAGE_PROCESSING_BUSY)
  ]) {
    let completeAttempts = 0;
    installMockXHR(() => ({ status: 200 }));
    globalThis.fetch = async (url) => {
      if (String(url).endsWith('/api/media/presign')) {
        return makeMockResponse(201, {
          mediaId: `m-${status}`,
          uploadUrl: `https://r2.dlink.test/m-${status}`,
          objectKey: 'k',
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
          requiredHeaders: { 'Content-Type': 'image/webp' },
        });
      }
      if (String(url).includes('/complete')) {
        completeAttempts += 1;
        return makeMockResponse(status, { detail: 'Rejected' }, headers);
      }
      throw new Error('Unexpected URL: ' + url);
    };

    const f = new File([new Uint8Array([1])], 'x.webp', { type: 'image/webp' });
    await assert.rejects(() => apiClient.uploadFileDirectToR2(f, 'post_image'), (err) => err instanceof ApiError);
    assert.equal(completeAttempts, 1, `status ${status} should not retry`);
  }
});

test('retry exhaustion preserves mediaId for manual retry without repeating presign or PUT', async () => {
  setupSession('u-exhaust');
  let presigns = 0;
  let puts = 0;
  let completes = 0;
  installMockXHR(() => {
    puts += 1;
    return { status: 200 };
  });
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/api/media/presign')) {
      presigns += 1;
      return makeMockResponse(201, {
        mediaId: 'm-exh',
        uploadUrl: 'https://r2.dlink.test/m-exh',
        objectKey: 'k',
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        requiredHeaders: { 'Content-Type': 'image/webp' },
      });
    }
    if (String(url).includes('/complete')) {
      completes += 1;
      if (completes <= 3) {
        return makeMockResponse(
          503,
          { detail: 'Busy' },
          { 'Retry-After': '0.5', 'X-DLink-Error-Code': 'IMAGE_PROCESSING_BUSY' }
        );
      }
      return makeMockResponse(200, {
        media: { id: 'm-exh', status: 'VERIFIED', publicUrl: 'https://pub.dlink.test/m-exh.webp', objectKey: 'k' },
      });
    }
    throw new Error('Unexpected URL: ' + url);
  };

  const f = new File([new Uint8Array([1])], 'exh.webp', { type: 'image/webp' });
  let caughtErr;
  try {
    await apiClient.uploadFileDirectToR2(f, 'post_image');
    assert.fail('Expected retry exhaustion error');
  } catch (err) {
    caughtErr = err;
  }
  assert.equal(caughtErr.status, 503);
  assert.equal(caughtErr.mediaReusable, true);
  assert.equal(caughtErr.mediaId, 'm-exh');
  assert.equal(presigns, 1);
  assert.equal(puts, 1);
  assert.equal(completes, 3);

  // Manual retry reuses existingMediaId without repeating presign or PUT
  const recovered = await apiClient.uploadFileDirectToR2(f, 'post_image', {
    existingMediaId: caughtErr.mediaId,
  });
  assert.equal(recovered.media.id, 'm-exh');
  assert.equal(presigns, 1);
  assert.equal(puts, 1);
  assert.equal(completes, 4);
});

test('25-second completion deadline stops further retries when elapsed time exceeds budget', async () => {
  setupSession('u-deadline');
  let fakeNow = 1_000_000;
  const origNow = Date.now;
  Date.now = () => fakeNow;
  let completes = 0;

  installMockXHR(() => ({ status: 200 }));
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/api/media/presign')) {
      return makeMockResponse(201, {
        mediaId: 'm-dl',
        uploadUrl: 'https://r2.dlink.test/m-dl',
        objectKey: 'k',
        expiresAt: new Date(fakeNow + 300_000).toISOString(),
        requiredHeaders: { 'Content-Type': 'image/webp' },
      });
    }
    if (String(url).includes('/complete')) {
      completes += 1;
      fakeNow += 26_000; // Exceeds 25s completion deadline on first attempt
      return makeMockResponse(
        503,
        { detail: 'Busy' },
        { 'Retry-After': '3', 'X-DLink-Error-Code': 'IMAGE_PROCESSING_BUSY' }
      );
    }
    throw new Error('Unexpected URL: ' + url);
  };

  try {
    const f = new File([new Uint8Array([1])], 'dl.webp', { type: 'image/webp' });
    await assert.rejects(() => apiClient.uploadFileDirectToR2(f, 'post_image'), (err) => err.status === 503);
    assert.equal(completes, 1);
  } finally {
    Date.now = origNow;
  }
});

test('scheduler supports queued cancellation, active cancellation, and session replacement without slot leaks', async () => {
  setupSession('u-sched-1');
  const sched = createCompletionScheduler(2);
  let release1;
  let release2;
  const p1 = sched.schedule(() => new Promise((r) => { release1 = () => r('ok1'); }));
  const p2 = sched.schedule(() => new Promise((r) => { release2 = () => r('ok2'); }));

  const queuedCancel = new AbortController();
  let p3Ran = false;
  const p3 = sched.schedule(async () => { p3Ran = true; return 'ok3'; }, queuedCancel.signal);
  assert.equal(sched.stats().active, 2);
  assert.equal(sched.stats().queued, 1);

  queuedCancel.abort();
  await assert.rejects(() => p3, { name: 'AbortError' });
  assert.equal(p3Ran, false);
  assert.equal(sched.stats().queued, 0);

  const p4 = sched.schedule(async () => 'ok4');
  release1();
  release2();
  assert.deepEqual(await Promise.all([p1, p2, p4]), ['ok1', 'ok2', 'ok4']);
  assert.equal(sched.stats().active, 0);

  // Session replacement aborts queued work from old session
  let holdRelease;
  const pOldActive = sched.schedule(() => new Promise((r) => { holdRelease = () => r('old'); }));
  const pOldActive2 = sched.schedule(() => new Promise(() => {}));
  const pOldQueued = sched.schedule(async () => 'never');
  sessionBoundary.identify('u-sched-2');
  await assert.rejects(() => pOldQueued, { name: 'AbortError' });
  holdRelease();
  await pOldActive;
});

test('document uploads bypass image completion scheduler even when image slots are full', async () => {
  setupSession('u-doc');
  let activeImages = 0;
  let docCompletedWhileImagesBlocked = false;
  let releaseImages;
  const gatePromise = new Promise((r) => { releaseImages = r; });

  installMockXHR(() => ({ status: 200 }));
  let seq = 0;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith('/api/media/presign')) {
      seq += 1;
      const id = `m-doc-${seq}`;
      return makeMockResponse(201, {
        mediaId: id,
        uploadUrl: `https://r2.dlink.test/${id}`,
        objectKey: 'k',
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        requiredHeaders: { 'Content-Type': 'application/octet-stream' },
      });
    }
    if (String(url).includes('/complete')) {
      const id = String(url).split('/api/media/')[1].split('/complete')[0];
      if (id === 'm-doc-1' || id === 'm-doc-2') {
        activeImages += 1;
        await gatePromise;
        activeImages -= 1;
      } else {
        docCompletedWhileImagesBlocked = activeImages === 2;
      }
      return makeMockResponse(200, {
        media: { id, status: 'VERIFIED', publicUrl: null, accessUrl: `/api/media/${id}/access`, objectKey: 'k' },
      });
    }
    throw new Error('Unexpected URL: ' + url);
  };

  const img1 = new File([new Uint8Array([1])], '1.webp', { type: 'image/webp' });
  const img2 = new File([new Uint8Array([1])], '2.webp', { type: 'image/webp' });
  const pdf = new File([new Uint8Array([37, 80, 68, 70])], 'note.pdf', { type: 'application/pdf' });

  const pImg1 = apiClient.uploadFileDirectToR2(img1, 'post_image');
  const pImg2 = apiClient.uploadFileDirectToR2(img2, 'post_image');
  await new Promise((r) => setTimeout(r, 20));
  const docRes = await apiClient.uploadFileDirectToR2(pdf, 'study_note');
  assert.equal(docRes.media.id, 'm-doc-3');
  assert.equal(docCompletedWhileImagesBlocked, true);
  releaseImages();
  await Promise.all([pImg1, pImg2]);
});

test('sleepWithAbort cancels timer immediately on abort and parseRetryAfterMs clamps bounds', async () => {
  const ac = new AbortController();
  const p = sleepWithAbort(10_000, ac.signal);
  ac.abort();
  await assert.rejects(() => p, { name: 'AbortError' });

  assert.equal(parseRetryAfterMs('3', 0, () => 0), 3000);
  assert.equal(parseRetryAfterMs('999', 0, () => 0), 10_000);
  assert.equal(parseRetryAfterMs('0.1', 0, () => 0), 500);
});
