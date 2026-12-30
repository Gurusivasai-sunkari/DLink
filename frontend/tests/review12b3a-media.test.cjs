const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function createTsLoader(overrides = {}) {
  const cache = new Map();
  function load(absPath) {
    if (cache.has(absPath)) return cache.get(absPath).exports;
    const src = fs.readFileSync(absPath, 'utf8');
    const transpiled = ts.transpileModule(src, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;
    const mod = { exports: {} };
    cache.set(absPath, mod);
    const fn = new Function('require', 'module', 'exports', transpiled);
    fn((id) => {
      if (id in overrides) return overrides[id];
      if (id.startsWith('.')) {
        const base = path.resolve(path.dirname(absPath), id);
        for (const candidate of [base, `${base}.ts`, `${base}.tsx`]) {
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return load(candidate);
          }
        }
      }
      return require(id);
    }, mod, mod.exports);
    return mod.exports;
  }
  return (relPath) => load(path.resolve(__dirname, '..', relPath));
}

const sessionMod = createTsLoader()('src/services/sessionBoundary.ts');
const loader = createTsLoader({ './sessionBoundary': sessionMod });
const galleryMod = loader('src/services/galleryMedia.ts');
const compressMod = loader('src/utils/imageCompress.ts');
const schedulerMod = loader('src/services/uploadScheduler.ts');
const privateCacheMod = loader('src/services/privateMediaCache.ts');

// Extract normalizeUploadMimeType from api.ts without executing import.meta.env
function loadNormalizeMime() {
  const apiSrc = fs.readFileSync(path.resolve(__dirname, '../src/services/api.ts'), 'utf8');
  const match = apiSrc.match(/export function normalizeUploadMimeType[\s\S]*?\n\}/);
  assert.ok(match, 'normalizeUploadMimeType must be exported');
  const js = ts.transpileModule(match[0], {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  new Function('exports', js)(mod.exports);
  return mod.exports.normalizeUploadMimeType;
}
const normalizeUploadMimeType = loadNormalizeMime();

// =========================================================================
// M02 — Image variant selection
// =========================================================================

test('M02: galleryMedia selects feed for 1-2 images, thumb for 3-4/small, caps at 4, and skips documents', () => {
  const mk = (i, hasThumb = true) => ({
    id: `m${i}`,
    mediaId: `m${i}`,
    kind: 'image',
    url: `https://cdn/feed-${i}.webp`,
    thumbnailUrl: hasThumb ? `https://cdn/thumb-${i}.webp` : undefined,
    originalUrl: `https://cdn/orig-${i}.jpg`,
    width: 1080,
    height: 1350,
  });

  // Single image -> feed variant
  const one = galleryMod.galleryMedia([mk(1)], false);
  assert.equal(one.length, 1);
  assert.equal(one[0].variant, 'feed');
  assert.equal(one[0].url, 'https://cdn/feed-1.webp');
  assert.equal(one[0].origUrl, 'https://cdn/orig-1.jpg');

  // 2 images on desktop -> feed variant
  const two = galleryMod.galleryMedia([mk(1), mk(2)], false);
  assert.deepEqual(two.map((x) => x.variant), ['feed', 'feed']);

  // 5 images + 1 document -> capped at 4 images, document excluded, thumb variant used
  const five = galleryMod.galleryMedia([
    { id: 'doc1', kind: 'document', url: 'https://cdn/a.pdf' },
    mk(1), mk(2), mk(3), mk(4), mk(5),
  ], false);
  assert.equal(five.length, 4);
  assert.deepEqual(five.map((x) => x.variant), ['thumb', 'thumb', 'thumb', 'thumb']);

  // Missing thumbnail safely falls back to feed URL
  const missingThumb = galleryMod.galleryMedia([mk(1, false)], true);
  assert.equal(missingThumb[0].variant, 'feed');
  assert.equal(missingThumb[0].url, 'https://cdn/feed-1.webp');
});

// =========================================================================
// M03 — HEIC/HEIF normalization & browser decode fallback
// =========================================================================

test('M03: normalizeUploadMimeType handles empty, octet-stream, uppercase HEIC, multi-dot, unicode, and non-image extensions', () => {
  assert.equal(normalizeUploadMimeType('IMG_1234.HEIC', ''), 'image/heic');
  assert.equal(normalizeUploadMimeType('photo.v1.final.heif', 'application/octet-stream'), 'image/heif');
  assert.equal(normalizeUploadMimeType('कैंपस.JPG', ''), 'image/jpeg');
  assert.equal(normalizeUploadMimeType('shot.png', 'application/octet-stream'), 'image/png');
  assert.equal(normalizeUploadMimeType('banner.webp', ''), 'image/webp');
  assert.equal(normalizeUploadMimeType('photo.jpeg', 'image/jpeg'), 'image/jpeg');
  // Non-image / unsupported extensions remain untouched (backend authority enforces allowlist)
  assert.equal(normalizeUploadMimeType('icon.svg', 'image/svg+xml'), 'image/svg+xml');
  assert.equal(normalizeUploadMimeType('tool.exe', ''), '');
});

test('M03: compressImageToWebP passes HEIC/HEIF through when browser decode fails, while rejecting corrupt non-HEIC files', async () => {
  const prevBitmap = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async () => { throw new Error('decode failed'); };
  try {
    const heicFile = new File([new Uint8Array([1, 2, 3])], 'IMG_0001.HEIC', { type: '' });
    const result = await compressMod.compressImageToWebP(heicFile, compressMod.IMAGE_COMPRESS_PRESETS.post_image);
    assert.equal(result, heicFile, 'HEIC must pass through to backend converter on decode failure');

    const heifFile = new File([new Uint8Array([1, 2, 3])], 'campus.heif', { type: 'image/heif' });
    assert.equal(await compressMod.compressImageToWebP(heifFile), heifFile);

    const corruptJpg = new File([new Uint8Array([0, 0, 0])], 'broken.jpg', { type: 'image/jpeg' });
    await assert.rejects(
      () => compressMod.compressImageToWebP(corruptJpg),
      /Could not process this image/,
    );
  } finally {
    globalThis.createImageBitmap = prevBitmap;
  }
});

// =========================================================================
// M04 — Upload scheduler bounded concurrency & slot recovery
// =========================================================================

test('M04: uploadScheduler enforces max concurrency=2, releases slots on failure, and aborts queued tasks on session switch', async () => {
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('up-user-1');
  const scheduler = schedulerMod.createCompletionScheduler(2);
  let active = 0;
  let peak = 0;

  const task = (shouldFail = false) => () => new Promise((resolve, reject) => {
    active += 1;
    if (active > peak) peak = active;
    setTimeout(() => {
      active -= 1;
      if (shouldFail) reject(new Error('transient'));
      else resolve('ok');
    }, 15);
  });

  const results = await Promise.allSettled([
    scheduler.schedule(task(false)),
    scheduler.schedule(task(true)),
    scheduler.schedule(task(false)),
    scheduler.schedule(task(false)),
  ]);
  assert.equal(peak, 2, 'concurrency must never exceed 2');
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 3);
  assert.equal(results.filter((r) => r.status === 'rejected').length, 1);
  assert.deepEqual(scheduler.stats(), { active: 0, queued: 0, maxConcurrent: 2 });

  // Account switch aborts queued tasks cleanly
  const gate = new Promise(() => {});
  const p1 = scheduler.schedule(() => gate);
  const p2 = scheduler.schedule(() => gate);
  const queued = scheduler.schedule(() => Promise.resolve('late'));
  sessionMod.sessionBoundary.identify('up-user-2');
  await assert.rejects(() => queued, (err) => err.name === 'AbortError');
  void p1; void p2;
});

// =========================================================================
// M05 & M06 — Protected media coalescing + 100-cycle Blob URL cleanup
// =========================================================================

test('M05/M06: privateMediaCache coalesces identical reads, denies on 403, and disposes 100% of Blob URLs across 120 cycles', async () => {
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('media-u1');

  let created = 0;
  let revoked = 0;
  const active = new Set();
  let loads = 0;

  const cache = privateCacheMod.createPrivateMediaCache(
    async (asset, variant) => {
      loads += 1;
      if (asset === 'denied-asset') {
        const err = new Error('Forbidden');
        err.status = 403;
        throw err;
      }
      const url = `blob:dlink/${++created}/${asset}/${variant}`;
      active.add(url);
      return {
        url,
        expiresAt: null,
        expiresInSeconds: 120,
        dispose: () => {
          if (active.delete(url)) revoked += 1;
        },
      };
    },
    (url) => url.startsWith('blob:'),
  );

  // Coalesce concurrent requests for identical private asset/variant
  const [u1, u2] = await Promise.all([
    cache.resolve('chat-img-1', 'thumb'),
    cache.resolve('chat-img-1', 'thumb'),
  ]);
  assert.equal(u1, u2);
  assert.equal(loads, 1);

  // 403 denial notifies revocation subscribers
  const deniedAssets = [];
  const unsub = cache.subscribe((asset) => deniedAssets.push(asset));
  await assert.rejects(() => cache.resolve('denied-asset', 'feed'), (e) => e.status === 403);
  assert.deepEqual(deniedAssets, ['denied-asset']);
  unsub();

  // 120 create/dispose cycles leave 0 active Blob URLs after session invalidation
  for (let i = 0; i < 120; i += 1) {
    await cache.resolve(`asset-${i}`, 'feed');
  }
  sessionMod.sessionBoundary.invalidate();
  assert.equal(active.size, 0, 'all Blob URLs must be revoked on logout/invalidation');
  assert.equal(created, revoked, `created=${created} must equal revoked=${revoked}`);
});
