const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const { buildSync } = require('esbuild');

const frontend = path.resolve(__dirname, '..');
const source = [
  'sessionBoundary',
  'funZoneMedia',
  'inFlightReads',
].map((file) => 'export * from "./src/services/' + file + '";').join('\n');

const bundle = buildSync({
  absWorkingDir: frontend,
  stdin: { contents: source, resolveDir: frontend },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
  define: { 'import.meta.env': JSON.stringify({ VITE_API_URL: 'https://dlink.invalid' }) },
}).outputFiles[0].text;

const compiled = { exports: {} };
new Function('module', 'exports', 'require', bundle)(compiled, compiled.exports, require);
const {
  sessionBoundary,
  FunZoneMediaController,
  buildFunZoneMediaPayload,
  isDataUrl,
} = compiled.exports;

function makeFakeFile(name = 'shot.webp', size = 1024) {
  return { name, size, type: 'image/webp' };
}

beforeEach(() => {
  sessionBoundary.invalidate();
});

test('Campus Shot and Meme upload via R2 purpose and never emit Base64 in payload', async () => {
  const seenPurposes = [];
  const states = [];
  const shotCtrl = new FunZoneMediaController(
    'campus_shot',
    {
      compressImage: async (f, p) => { seenPurposes.push(p); return f; },
      readPreviewDataUrl: async () => 'data:image/webp;base64,PREVIEWONLY',
      uploadToR2: async (_f, p) => { seenPurposes.push(p); return { media: { id: 'media-shot-1' } }; },
    },
    (s) => states.push(s)
  );

  const ok = await shotCtrl.selectFile(makeFakeFile('sunset.webp'));
  assert.equal(ok, true);
  assert.deepEqual(seenPurposes, ['campus_shot', 'campus_shot']);
  const payload = buildFunZoneMediaPayload(shotCtrl.getState());
  assert.deepEqual(payload, { mediaIds: ['media-shot-1'] });
  assert.equal(JSON.stringify(payload).includes('data:image'), false);

  const memePurposes = [];
  const memeCtrl = new FunZoneMediaController(
    'fun_zone',
    {
      compressImage: async (f, p) => { memePurposes.push(p); return f; },
      readPreviewDataUrl: async () => 'data:image/webp;base64,MEMEPREVIEW',
      uploadToR2: async (_f, p) => { memePurposes.push(p); return { media: { id: 'media-meme-1' } }; },
    },
    () => {}
  );
  assert.equal(await memeCtrl.selectFile(makeFakeFile('meme.webp')), true);
  assert.deepEqual(memePurposes, ['fun_zone', 'fun_zone']);
  assert.deepEqual(buildFunZoneMediaPayload(memeCtrl.getState()), { mediaIds: ['media-meme-1'] });
});

test('Image replacement invalidates old mediaId and rejects external data URLs', async () => {
  const deleted = [];
  let seq = 0;
  const ctrl = new FunZoneMediaController(
    'campus_shot',
    {
      compressImage: async (f) => f,
      readPreviewDataUrl: async () => 'data:image/webp;base64,P',
      uploadToR2: async () => ({ media: { id: `m-${++seq}` } }),
      deleteMedia: async (id) => { deleted.push(id); },
    },
    () => {}
  );

  await ctrl.selectFile(makeFakeFile('a.webp'));
  assert.equal(ctrl.getState().mediaId, 'm-1');
  await ctrl.selectFile(makeFakeFile('b.webp'));
  assert.equal(ctrl.getState().mediaId, 'm-2');
  assert.deepEqual(deleted, ['m-1']);

  ctrl.setExternalUrl('data:image/png;base64,AAAA');
  assert.equal(isDataUrl('data:image/png;base64,AAAA'), true);
  assert.ok(ctrl.getState().error);
  assert.deepEqual(buildFunZoneMediaPayload({ ...ctrl.getState(), mediaId: null, externalUrl: 'data:image/png;base64,AAAA' }), {});
});

test('Logout/account switch cancels in-flight upload and prevents cross-account completion', async () => {
  const deleted = [];
  let resolveUpload;
  const ctrl = new FunZoneMediaController(
    'campus_shot',
    {
      compressImage: async (f) => f,
      readPreviewDataUrl: async () => 'data:image/webp;base64,P',
      uploadToR2: () => new Promise((res) => { resolveUpload = res; }),
      deleteMedia: async (id) => { deleted.push(id); },
    },
    () => {}
  );

  const pending = ctrl.selectFile(makeFakeFile('c.webp'));
  await new Promise((r) => setImmediate(r));
  // Simulate logout / account switch before R2 completes
  sessionBoundary.invalidate();
  resolveUpload({ media: { id: 'm-stale-acct' } });
  const ok = await pending;
  assert.equal(ok, false);
  assert.equal(ctrl.getState().mediaId, null);
  assert.deepEqual(deleted, ['m-stale-acct']);
});

test('Presign or R2 failure preserves pendingFile for retry without losing state', async () => {
  let failOnce = true;
  const ctrl = new FunZoneMediaController(
    'fun_zone',
    {
      compressImage: async (f) => f,
      readPreviewDataUrl: async () => 'data:image/webp;base64,P',
      uploadToR2: async () => {
        if (failOnce) {
          failOnce = false;
          throw new Error('Upload preparation failed: Database is currently unreachable.');
        }
        return { media: { id: 'm-retried' } };
      },
    },
    () => {}
  );

  assert.equal(await ctrl.selectFile(makeFakeFile('retry.webp')), false);
  assert.match(ctrl.getState().error, /Database is currently unreachable/);
  assert.ok(ctrl.getState().pendingFile);
  assert.equal(await ctrl.retry(), true);
  assert.equal(ctrl.getState().mediaId, 'm-retried');
  assert.equal(ctrl.getState().error, null);
});

test('CommunityChatView does not render empty state when loadError is active', () => {
  const src = fs.readFileSync(
    path.resolve(frontend, 'src/components/chat/CommunityChatView.tsx'),
    'utf8'
  );
  assert.match(src, /!\(isActive && loadError\) && messages\.length === 0/);
});
