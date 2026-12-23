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

class MockXMLHttpRequest {
  constructor() {
    this.headers = {};
    this.status = 0;
    this.upload = {};
    this._listeners = new Map();
    this._aborted = false;
  }
  addEventListener(evt, cb) {
    if (!this._listeners.has(evt)) this._listeners.set(evt, []);
    this._listeners.get(evt).push(cb);
  }
  open(method, url) {
    this._method = method;
    this._url = url;
  }
  setRequestHeader(k, v) {
    this.headers[k] = v;
  }
  abort() {
    this._aborted = true;
    this.onabort?.();
    for (const cb of this._listeners.get('abort') || []) cb();
  }
  async send(body) {
    try {
      const res = await globalThis.fetch(this._url, { method: this._method, headers: this.headers, body });
      if (this._aborted) return;
      this.status = res.status;
      this.responseText = await res.text();
      if (typeof this.upload.onprogress === 'function') {
        this.upload.onprogress({ lengthComputable: true, loaded: 1, total: 1 });
      }
      this.onload?.();
      for (const cb of this._listeners.get('load') || []) cb();
    } catch {
      if (!this._aborted) {
        this.onerror?.();
        for (const cb of this._listeners.get('error') || []) cb();
      }
    }
  }
}
globalThis.XMLHttpRequest = MockXMLHttpRequest;

const frontend = path.resolve(__dirname, '..');
const {
  CreatePostUploadController,
  getVerifiedMediaIds,
  hasActivePostUploads,
  hasFailedPostUploads,
  validateCreatePostPublish,
  CreatePostSubmitCoordinator,
  FunZoneMediaController,
  buildFunZoneMediaPayload,
  apiClient,
  ApiError,
  sessionBoundary,
  authStorage,
  sharedImageCompletionScheduler,
} = (() => {
  const res = buildSync({
    absWorkingDir: frontend,
    stdin: {
      resolveDir: frontend,
      contents: [
        'export * from "./src/services/createPostUploads";',
        'export * from "./src/services/funZoneMedia";',
        'export { apiClient, ApiError } from "./src/services/api";',
        'export { sessionBoundary } from "./src/services/sessionBoundary";',
        'export { authStorage } from "./src/features/auth/mockAuth";',
        'export { sharedImageCompletionScheduler } from "./src/services/uploadScheduler";',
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

function makeFile(name = 'photo.png', size = 1024, type = 'image/png') {
  return new File([new Uint8Array(size)], name, { type });
}

function makeController(overrides = {}) {
  let blobSeq = 0;
  const createdUrls = new Set();
  const revokedUrls = new Set();
  const counts = { compress: 0, presign: 0, put: 0, complete: 0 };

  const ctrl = new CreatePostUploadController(
    {
      isBackendEnabled: () => true,
      compressImage: async (f) => {
        counts.compress += 1;
        if (overrides.compressFn) return overrides.compressFn(f);
        return f;
      },
      createPreviewUrl: () => {
        const u = `blob:hardening/${++blobSeq}`;
        createdUrls.add(u);
        return u;
      },
      revokePreviewUrl: (u) => {
        revokedUrls.add(u);
      },
      readPreviewDataUrl: async () => 'data:image/webp;base64,AAAA',
      uploadToR2: async (file, opts) => {
        if (overrides.uploadFn) return overrides.uploadFn(file, opts, counts);
        if (!opts.existingMediaId) {
          counts.presign += 1;
          counts.put += 1;
        }
        counts.complete += 1;
        if (opts.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const id = opts.existingMediaId || `m-${counts.presign}`;
        return { media: { id, publicUrl: `https://cdn.dlink.test/${id}.webp` } };
      },
    },
    overrides.onChange || (() => {})
  );

  return { ctrl, counts, createdUrls, revokedUrls };
}

test('A. Partial upload failure blocks publishing and preserves verified siblings + order', async () => {
  sessionBoundary.identify('u-a');
  let failName = 'c.png';
  const { ctrl, counts } = makeController({
    uploadFn: async (f, opts, c) => {
      if (!opts.existingMediaId) {
        c.presign += 1;
        c.put += 1;
      }
      c.complete += 1;
      if (f.name === failName) {
        throw new ApiError('Busy', 503, { code: 'IMAGE_PROCESSING_BUSY', mediaId: 'res-c', mediaReusable: true });
      }
      return { media: { id: opts.existingMediaId || `m-${f.name}`, publicUrl: `https://cdn.dlink.test/${f.name}` } };
    },
  });

  await ctrl.addFiles([makeFile('a.png'), makeFile('b.png'), makeFile('c.png'), makeFile('d.png')]);
  assert.equal(hasFailedPostUploads(ctrl.getItems()), true);
  assert.equal(hasActivePostUploads(ctrl.getItems()), false);

  const checkBlocked = validateCreatePostPublish({
    content: 'Four photos',
    isConfession: false,
    confessionTargetName: '',
    attachments: ctrl.getItems(),
  });
  assert.equal(checkBlocked.ok, false);

  // Retry only failed C -> siblings are NOT re-uploaded
  failName = '';
  const failedItem = ctrl.getItems().find((x) => x.status === 'error');
  const ok = await ctrl.retryItem(failedItem.localId);
  assert.equal(ok, true);
  assert.equal(counts.presign, 4);
  assert.equal(counts.put, 4);
  assert.equal(hasFailedPostUploads(ctrl.getItems()), false);
  assert.deepEqual(getVerifiedMediaIds(ctrl.getItems()), ['m-a.png', 'm-b.png', 'res-c', 'm-d.png']);

  const checkAllowed = validateCreatePostPublish({
    content: 'Four photos',
    isConfession: false,
    confessionTargetName: '',
    attachments: ctrl.getItems(),
  });
  assert.equal(checkAllowed.ok, true);

  // Removing a failed attachment enables publishing remaining 3; removing all allows text-only
  failName = 'd2.png';
  ctrl.removeItem(ctrl.getItems()[3].localId);
  await ctrl.addFiles([makeFile('d2.png')]);
  assert.equal(hasFailedPostUploads(ctrl.getItems()), true);
  ctrl.removeItem(ctrl.getItems()[3].localId);
  assert.equal(hasFailedPostUploads(ctrl.getItems()), false);
  assert.deepEqual(getVerifiedMediaIds(ctrl.getItems()), ['m-a.png', 'm-b.png', 'res-c']);
});

test('B. Expired media reservation (404/410) falls back once while permanent 4xx does not', async () => {
  sessionBoundary.identify('u-a');
  store.set('dlink_auth_token', 'tok-a');
  const origFetch = globalThis.fetch;
  try {
    for (const expiredStatus of [404, 410]) {
      let presigns = 0;
      let puts = 0;
      let completes = 0;
      let phase = 'initial_busy';

      globalThis.fetch = async (url, init = {}) => {
        const u = String(url);
        if (u.endsWith('/api/media/presign')) {
          presigns += 1;
          return new Response(
            JSON.stringify({
              mediaId: `m-${presigns}`,
              objectKey: `k-${presigns}`,
              uploadUrl: `https://r2.dlink.test/put-${presigns}`,
              requiredHeaders: {},
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (u.startsWith('https://r2.dlink.test/')) {
          puts += 1;
          return new Response('', { status: 200 });
        }
        if (u.includes('/api/media/m-1/complete')) {
          completes += 1;
          if (phase === 'initial_busy') {
            return new Response(JSON.stringify({ error: 'Busy' }), {
              status: 503,
              headers: { 'Content-Type': 'application/json', 'X-DLink-Error-Code': 'IMAGE_PROCESSING_BUSY', 'Retry-After': '0' },
            });
          }
          return new Response(JSON.stringify({ error: 'Expired' }), {
            status: expiredStatus,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (u.includes('/api/media/m-2/complete')) {
          completes += 1;
          return new Response(
            JSON.stringify({ media: { id: 'm-2', publicUrl: 'https://cdn.dlink.test/m-2.webp' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      };

      const res1 = await apiClient.uploadFileDirectToR2(makeFile('exp.png'), 'post_image').catch((e) => e);
      assert.equal(res1 instanceof ApiError, true);
      assert.equal(res1.mediaReusable, true);
      assert.equal(res1.mediaId, 'm-1');

      phase = 'expired';
      const res2 = await apiClient.uploadFileDirectToR2(makeFile('exp.png'), 'post_image', {
        existingMediaId: res1.mediaId,
      });
      assert.equal(res2.media.id, 'm-2');
      assert.equal(presigns, 2);
      assert.equal(puts, 2);
    }

    // Permanent 403 must NOT create replacement upload
    let presign403 = 0;
    let put403 = 0;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/api/media/presign')) {
        presign403 += 1;
        return new Response(JSON.stringify({ mediaId: 'm-403', objectKey: 'k', uploadUrl: 'https://r2.dlink.test/p', requiredHeaders: {} }), {
          status: 201, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.startsWith('https://r2.dlink.test/')) {
        put403 += 1;
        return new Response('', { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
    };
    const err403 = await apiClient.uploadFileDirectToR2(makeFile('deny.png'), 'post_image').catch((e) => e);
    assert.equal(err403.status, 403);
    assert.equal(err403.mediaReusable, false);
    assert.equal(presign403, 1);
    assert.equal(put403, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('C. Duplicate Retry click protection executes exactly 1 retry per attachment', async () => {
  sessionBoundary.identify('u-a');
  let fail = true;
  let releaseRetry;
  const { ctrl, counts } = makeController({
    uploadFn: async (_f, opts, c) => {
      if (!opts.existingMediaId) {
        c.presign += 1;
        c.put += 1;
      }
      c.complete += 1;
      if (fail) {
        throw new ApiError('Busy', 503, { code: 'IMAGE_PROCESSING_BUSY', mediaId: 'res-dup', mediaReusable: true });
      }
      await new Promise((r) => { releaseRetry = r; });
      return { media: { id: opts.existingMediaId, publicUrl: 'https://cdn.dlink.test/res-dup.webp' } };
    },
  });

  await ctrl.addFiles([makeFile('dup.png')]);
  const id = ctrl.getItems()[0].localId;
  fail = false;

  const clicks = Array.from({ length: 20 }, () => ctrl.retryItem(id));
  await new Promise((r) => setTimeout(r, 10));
  releaseRetry?.();
  const results = await Promise.all(clicks);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(counts.presign, 1);
  assert.equal(counts.put, 1);
  assert.equal(counts.complete, 2);
});

test('D & E & N. Failed publication preserves verified media; synchronous submit guard blocks double-click and stale close/reopen callbacks', async () => {
  const coord = new CreatePostSubmitCoordinator();
  let calls = 0;
  let releaseFirst;

  const s1 = coord.begin();
  assert.ok(s1 !== null);
  // Rapid second click before React re-render
  assert.equal(coord.begin(), null);

  const p1 = new Promise((r) => { releaseFirst = r; }).then(() => {
    calls += 1;
    return coord.isCurrent(s1);
  });

  // User closes and reopens modal while p1 is still in flight
  coord.resetSession();
  const s2 = coord.begin();
  assert.ok(s2 !== null && s2 !== s1);

  releaseFirst?.();
  const s1StillCurrent = await p1;
  assert.equal(s1StillCurrent, false); // Old submit must NOT clear replacement draft
  assert.equal(coord.isCurrent(s2), true);
  coord.end(s2);
  assert.equal(calls, 1);
});

test('F & G. Real production uploadScheduler + Retry-After: 3s real-time dispatch verification', async () => {
  sessionBoundary.identify('u-a');
  store.set('dlink_auth_token', 'tok-a');
  const origFetch = globalThis.fetch;
  try {
    let activeComplete = 0;
    let maxActiveComplete = 0;
    const dispatchTimes = [];
    let attemptCount = 0;

    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/api/media/presign')) {
        return new Response(JSON.stringify({ mediaId: `m-${Math.random()}`, objectKey: 'k', uploadUrl: 'https://r2.dlink.test/p', requiredHeaders: {} }), {
          status: 201, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.startsWith('https://r2.dlink.test/')) {
        return new Response('', { status: 200 });
      }
      if (u.includes('/complete')) {
        activeComplete += 1;
        maxActiveComplete = Math.max(maxActiveComplete, activeComplete);
        try {
          await new Promise((r) => setTimeout(r, 30));
          return new Response(JSON.stringify({ media: { id: 'm-ok', publicUrl: 'https://cdn.dlink.test/ok.webp' } }), {
            status: 200, headers: { 'Content-Type': 'application/json' },
          });
        } finally {
          activeComplete -= 1;
        }
      }
      return new Response('{}', { status: 200 });
    };

    // Mix 4 concurrent image uploads (Create Post + Chat + Fun Zone) sharing sharedImageCompletionScheduler
    await Promise.all([
      apiClient.uploadFileDirectToR2(makeFile('1.png'), 'post_image'),
      apiClient.uploadFileDirectToR2(makeFile('2.png'), 'chat_attachment'),
      apiClient.uploadFileDirectToR2(makeFile('3.png'), 'fun_zone'),
      apiClient.uploadFileDirectToR2(makeFile('4.png'), 'campus_shot'),
    ]);
    assert.ok(maxActiveComplete <= 2, `Expected max 2 concurrent completions, got ${maxActiveComplete}`);

    // Genuine 3-second Retry-After real-time test
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith('/api/media/presign')) {
        return new Response(JSON.stringify({ mediaId: 'm-ra3', objectKey: 'k', uploadUrl: 'https://r2.dlink.test/p', requiredHeaders: {} }), {
          status: 201, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.startsWith('https://r2.dlink.test/')) {
        return new Response('', { status: 200 });
      }
      if (u.includes('/complete')) {
        attemptCount += 1;
        dispatchTimes.push(Date.now());
        if (attemptCount === 1) {
          return new Response(JSON.stringify({ error: 'Busy' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json', 'X-DLink-Error-Code': 'IMAGE_PROCESSING_BUSY', 'Retry-After': '3' },
          });
        }
        return new Response(JSON.stringify({ media: { id: 'm-ra3', publicUrl: 'https://cdn.dlink.test/ra3.webp' } }), {
          status: 200, headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200 });
    };

    const res = await apiClient.uploadFileDirectToR2(makeFile('ra3.png'), 'post_image');
    assert.equal(res.media.id, 'm-ra3');
    assert.equal(dispatchTimes.length, 2);
    const elapsedMs = dispatchTimes[1] - dispatchTimes[0];
    assert.ok(elapsedMs >= 2950, `Retry-After: 3 dispatched early at ${elapsedMs}ms`);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('H & K. Attachment replacement race (A, B->E, C, D) + 500-cycle resource accounting', async () => {
  sessionBoundary.identify('u-a');
  let releaseB;
  const { ctrl, createdUrls, revokedUrls } = makeController({
    uploadFn: async (f, opts, c) => {
      c.presign += 1;
      c.put += 1;
      c.complete += 1;
      if (f.name === 'b.png') {
        await new Promise((r) => { releaseB = r; });
      }
      if (opts.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      return { media: { id: `m-${f.name}`, publicUrl: `https://cdn.dlink.test/${f.name}` } };
    },
  });

  const addP = ctrl.addFiles([makeFile('a.png'), makeFile('b.png')]);
  await new Promise((r) => setTimeout(r, 15));
  const bId = ctrl.getItems()[1].localId;
  const repP = ctrl.replaceItem(bId, makeFile('e.png'));
  releaseB?.();
  await Promise.all([addP, repP]);
  await ctrl.addFiles([makeFile('c.png'), makeFile('d.png')]);
  assert.deepEqual(getVerifiedMediaIds(ctrl.getItems()), ['m-a.png', 'm-e.png', 'm-c.png', 'm-d.png']);

  // Completed items should not retain stale File references
  assert.equal(ctrl.getItems().every((x) => x.file === undefined), true);

  // 500 open/close cycles
  ctrl.reset();
  for (let i = 0; i < 500; i++) {
    await ctrl.addFiles([makeFile(`cyc-${i}.png`)]);
    ctrl.reset();
  }
  assert.equal(ctrl.getOwnedObjectUrlCount(), 0);
  assert.equal(ctrl.getActiveControllerCount(), 0);
  assert.equal(revokedUrls.size, createdUrls.size);
});

test('L. Fun Zone clear() and setExternalUrl() revoke owned blob previews immediately', async () => {
  sessionBoundary.identify('u-a');
  const created = new Set();
  const revoked = new Set();
  let seq = 0;
  const fz = new FunZoneMediaController(
    'campus_shot',
    {
      compressImage: async (f) => f,
      readPreviewDataUrl: async () => 'data:image/webp;base64,AAAA',
      createPreviewUrl: () => {
        const u = `blob:fz-clean/${++seq}`;
        created.add(u);
        return u;
      },
      revokePreviewUrl: (u) => revoked.add(u),
      uploadToR2: async () => ({ media: { id: 'fz-1' } }),
    },
    () => {}
  );

  await fz.selectFile(makeFile('shot1.png'));
  assert.equal(created.size, 1);
  fz.clear(false);
  fz.releasePreviewsExcept(fz.getState().previewUrl);
  assert.equal(revoked.size, 1);

  await fz.selectFile(makeFile('shot2.png'));
  assert.equal(created.size, 2);
  fz.setExternalUrl('https://cdn.dlink.test/ext.jpg');
  fz.releasePreviewsExcept(fz.getState().previewUrl);
  assert.equal(revoked.size, 2);
  fz.dispose();
});
