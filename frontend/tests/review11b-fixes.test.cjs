const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const appSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'App.tsx'), 'utf8');
const apiSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'api.ts'), 'utf8');
const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'index.css'), 'utf8');

test('F02: hydrateFromBackend allows ordinary Admin to load Home feed while skipping on Admin portal and Super Admin', () => {
  assert.match(appSrc, /activeRole === 'super_admin' \|\|\s*\(activeRole === 'admin' && activeSectionRef\.current === 'admin'\)/);
});

test('RT03: verifySocketAuth resets checkingSocketAuth latch in finally block', () => {
  const idx = appSrc.indexOf('const verifySocketAuth = () =>');
  assert.ok(idx > 0);
  const block = appSrc.slice(idx, appSrc.indexOf('    };', idx) + 6);
  assert.match(block, /\.finally\(\(\) => \{[\s\S]*checkingSocketAuth = false;/);
});

test('M02: normalizeUploadMimeType normalizes empty and octet-stream HEIC/HEIF/image extensions', () => {
  const m = apiSrc.match(/export function normalizeUploadMimeType[\s\S]*?\n\}/);
  assert.ok(m, 'normalizeUploadMimeType should be exported from api.ts');
  const fn = new Function(
    'fileName',
    'rawType',
    m[0]
      .replace('export function normalizeUploadMimeType(fileName: string, rawType: string | undefined): string {', '')
      .replace(/\}$/, '')
  );
  assert.equal(fn('IMG_1234.HEIC', ''), 'image/heic');
  assert.equal(fn('photo.heif', 'application/octet-stream'), 'image/heif');
  assert.equal(fn('pic.JPG', ''), 'image/jpeg');
  assert.equal(fn('shot.png', undefined), 'image/png');
  assert.equal(fn('art.webp', ''), 'image/webp');
  assert.equal(fn('explicit.png', 'image/png'), 'image/png');
  assert.equal(fn('bad.svg', 'image/svg+xml'), 'image/svg+xml');
});

test('T02: index.css keeps scrollbar-gutter: stable from teammate UI fix', () => {
  assert.match(cssSrc, /scrollbar-gutter:\s*stable;/);
});
