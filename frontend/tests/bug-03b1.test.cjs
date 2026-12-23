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
const {
  CreatePostUploadController,
  getVerifiedMediaIds,
  hasActivePostUploads,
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
  const f = new File([new Uint8Array(size)], name, { type });
  return f;
}

function makeHarness(overrides = {}) {
  let blobSeq = 0;
  const createdUrls = new Set();
  const revokedUrls = new Set();
  const counts = { compress: 0, presign: 0, put: 0, complete: 0, maxActiveComplete: 0 };
  let activeComplete = 0;
  let lastSnapshots = [];

  const ctrl = new CreatePostUploadController(
    {
      isBackendEnabled: () => true,
      compressImage: async (f) => {
        counts.compress += 1;
        if (overrides.compressFn) return overrides.compressFn(f);
        return f;
      },
      createPreviewUrl: () => {
        const u = `blob:dlink-test/${++blobSeq}`;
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
        activeComplete += 1;
        counts.maxActiveComplete = Math.max(counts.maxActiveComplete, activeComplete);
        try {
          if (opts.signal.aborted) throw new DOMException('Aborted', 'AbortError');
          const id = opts.existingMediaId || `m-${counts.presign}`;
          return { media: { id, publicUrl: `https://cdn.dlink.test/${id}.webp` } };
        } finally {
          activeComplete -= 1;
        }
      },
    },
    (items) => lastSnapshots.push(items)
  );

  return { ctrl, counts, createdUrls, revokedUrls, lastSnapshots };
}

test('A. Modal lifecycle: reset clears prior verified mediaIds, cancels in-flight uploads, and isolates accounts', async () => {
  sessionBoundary.identify('u-a');
  const { ctrl, counts, createdUrls, revokedUrls } = makeHarness();

  // 01-02: Successful upload followed by close/reset -> text-only post has 0 mediaIds
  await ctrl.addFiles([makeFile('a.png')]);
  assert.deepEqual(getVerifiedMediaIds(ctrl.getItems()), ['m-1']);
  ctrl.reset();
  assert.deepEqual(ctrl.getItems(), []);
  assert.deepEqual(getVerifiedMediaIds(ctrl.getItems()), []);
  assert.equal(revokedUrls.size, createdUrls.size);

  // 03-09: Close during in-flight upload -> old completion cannot repopulate newer composer
  let releaseOld;
  const h2 = makeHarness({
    uploadFn: async (_f, opts) => {
      await new Promise((r) => { releaseOld = r; });
      if (opts.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      return { media: { id: 'stale-m', publicUrl: 'https://cdn.dlink.test/stale.webp' } };
    },
  });
  const p = h2.ctrl.addFiles([makeFile('slow.png')]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(hasActivePostUploads(h2.ctrl.getItems()), true);
  h2.ctrl.reset(); // Modal closed and reopened
  releaseOld?.();
  await p;
  assert.deepEqual(h2.ctrl.getItems(), []);
  assert.deepEqual(getVerifiedMediaIds(h2.ctrl.getItems()), []);
  assert.equal(h2.ctrl.getActiveControllerCount(), 0);

  // 12-13: Account A upload aborted on Account B replacement
  let releaseCross;
  const h3 = makeHarness({
    uploadFn: async (_f, opts) => {
      await new Promise((r) => { releaseCross = r; });
      if (opts.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      return { media: { id: 'cross-m', publicUrl: 'https://cdn.dlink.test/cross.webp' } };
    },
  });
  const pCross = h3.ctrl.addFiles([makeFile('cross.png')]);
  await new Promise((r) => setTimeout(r, 10));
  sessionBoundary.identify('u-b');
  releaseCross?.();
  await pCross;
  assert.deepEqual(h3.ctrl.getItems(), []);
  assert.equal(counts.presign, 1);
});

test('B. Attachment consistency: max 4, duplicate filenames, order preservation, and removals', async () => {
  sessionBoundary.identify('u-a');
  const delays = { 'dup.png': [40, 5, 25, 1] };
  let callIdx = 0;
  const { ctrl } = makeHarness({
    uploadFn: async (f, opts, counts) => {
      const idx = callIdx++;
      counts.presign += 1;
      counts.put += 1;
      counts.complete += 1;
      await new Promise((r) => setTimeout(r, delays['dup.png'][idx % 4]));
      if (opts.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      return { media: { id: `m-${idx}`, publicUrl: `https://cdn.dlink.test/m-${idx}.webp` } };
    },
  });

  // 14-15 & 21-22: 5 files passed -> capped at 4, duplicate filenames get unique localIds, order preserved
  await ctrl.addFiles([
    makeFile('dup.png'),
    makeFile('dup.png'),
    makeFile('dup.png'),
    makeFile('dup.png'),
    makeFile('fifth.png'),
  ]);
  assert.equal(ctrl.getItems().length, 4);
  assert.deepEqual(getVerifiedMediaIds(ctrl.getItems()), ['m-0', 'm-1', 'm-2', 'm-3']);

  // 16-17: Remove middle, then first -> remaining mediaIds stay aligned
  const items = ctrl.getItems();
  ctrl.removeItem(items[1].localId);
  assert.deepEqual(getVerifiedMediaIds(ctrl.getItems()), ['m-0', 'm-2', 'm-3']);
  ctrl.removeItem(ctrl.getItems()[0].localId);
  assert.deepEqual(getVerifiedMediaIds(ctrl.getItems()), ['m-2', 'm-3']);

  // 20: Replace attachment invalidates previous mediaId
  await ctrl.replaceItem(ctrl.getItems()[0].localId, makeFile('new.png'));
  assert.deepEqual(getVerifiedMediaIds(ctrl.getItems()), ['m-4', 'm-3']);
});

test('C. Retry and scheduler: reusable mediaId skips presign and PUT on manual retry', async () => {
  sessionBoundary.identify('u-a');
  let shouldFail = true;
  const { ctrl, counts } = makeHarness({
    uploadFn: async (_f, opts, c) => {
      if (!opts.existingMediaId) {
        c.presign += 1;
        c.put += 1;
      }
      c.complete += 1;
      if (shouldFail) {
        throw new ApiError('Busy', 503, { code: 'IMAGE_PROCESSING_BUSY', mediaId: 'res-99', mediaReusable: true });
      }
      return { media: { id: opts.existingMediaId || 'unexpected', publicUrl: 'https://cdn.dlink.test/res-99.webp' } };
    },
  });

  await ctrl.addFiles([makeFile('retry.png')]);
  assert.equal(ctrl.getItems()[0].status, 'error');
  assert.equal(ctrl.getItems()[0].reusableMediaId, 'res-99');
  assert.equal(ctrl.getItems()[0].mediaId, undefined);
  assert.deepEqual(getVerifiedMediaIds(ctrl.getItems()), []);
  assert.equal(counts.presign, 1);
  assert.equal(counts.put, 1);

  shouldFail = false;
  const ok = await ctrl.retryItem(ctrl.getItems()[0].localId);
  assert.equal(ok, true);
  assert.equal(counts.presign, 1); // No duplicate presign
  assert.equal(counts.put, 1);     // No duplicate PUT
  assert.equal(counts.complete, 2);
  assert.deepEqual(getVerifiedMediaIds(ctrl.getItems()), ['res-99']);
  assert.equal(ctrl.getActiveControllerCount(), 0);
});

test('D. Fun Zone: Campus Shot & Meme preserve reusable mediaId on recoverable failure and reuse on retry', async () => {
  sessionBoundary.identify('u-a');
  for (const purpose of ['campus_shot', 'fun_zone']) {
    let presign = 0;
    let put = 0;
    let complete = 0;
    let failComplete = true;
    const states = [];
    const ctrl = new FunZoneMediaController(
      purpose,
      {
        compressImage: async (f) => f,
        readPreviewDataUrl: async () => 'data:image/webp;base64,AAAA',
        createPreviewUrl: (f) => `blob:fz/${f.name}`,
        revokePreviewUrl: () => {},
        uploadToR2: async (_f, _p, opts) => {
          if (!opts.existingMediaId) {
            presign += 1;
            put += 1;
          }
          complete += 1;
          if (failComplete) {
            throw new ApiError('Busy', 503, { code: 'IMAGE_PROCESSING_BUSY', mediaId: `fz-${purpose}-1`, mediaReusable: true });
          }
          return { media: { id: opts.existingMediaId || 'new' } };
        },
      },
      (s) => states.push(s)
    );

    const ok1 = await ctrl.selectFile(makeFile(`${purpose}.png`));
    assert.equal(ok1, false);
    assert.equal(ctrl.getState().reusableMediaId, `fz-${purpose}-1`);
    assert.equal(ctrl.getState().mediaId, null);
    assert.deepEqual(buildFunZoneMediaPayload(ctrl.getState()), {}); // Never submits pending reservation or blob URL

    failComplete = false;
    const ok2 = await ctrl.retry();
    assert.equal(ok2, true);
    assert.equal(presign, 1);
    assert.equal(put, 1);
    assert.equal(complete, 2);
    assert.equal(ctrl.getState().mediaId, `fz-${purpose}-1`);
    assert.equal(ctrl.getState().reusableMediaId, null);
    assert.deepEqual(buildFunZoneMediaPayload(ctrl.getState()), { mediaIds: [`fz-${purpose}-1`] });

    // Replacement invalidates previous reservation
    await ctrl.selectFile(makeFile('other.png'));
    assert.equal(presign, 2);
    ctrl.dispose();
  }
});

test('E. Resource lifecycle: 100 composer open/close cycles and 100 replacements leak zero object URLs or controllers', async () => {
  sessionBoundary.identify('u-a');
  const { ctrl, createdUrls, revokedUrls } = makeHarness();

  for (let i = 0; i < 100; i++) {
    await ctrl.addFiles([makeFile(`cycle-${i}.png`)]);
    ctrl.reset();
  }
  assert.equal(ctrl.getItems().length, 0);
  assert.equal(ctrl.getActiveControllerCount(), 0);
  assert.equal(ctrl.getOwnedObjectUrlCount(), 0);
  assert.equal(revokedUrls.size, createdUrls.size);

  await ctrl.addFiles([makeFile('base.png')]);
  const id = ctrl.getItems()[0].localId;
  for (let i = 0; i < 100; i++) {
    await ctrl.replaceItem(id, makeFile(`rep-${i}.png`));
  }
  assert.equal(ctrl.getItems().length, 1);
  assert.equal(ctrl.getOwnedObjectUrlCount(), 0);
  ctrl.dispose();
  assert.equal(ctrl.getOwnedObjectUrlCount(), 0);
  assert.equal(revokedUrls.size, createdUrls.size);
});
