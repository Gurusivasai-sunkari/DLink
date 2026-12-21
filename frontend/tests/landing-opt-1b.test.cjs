const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FRONTEND = path.resolve(__dirname, '..');

test('peeps/index.ts defers peepData via dynamic import and manages Blob URL lifecycle', () => {
  const indexSrc = fs.readFileSync(path.join(FRONTEND, 'src/assets/peeps/index.ts'), 'utf8');
  assert.equal(/peep-\d+\.svg\?raw/.test(indexSrc), false, 'index.ts must not statically import peep SVGs');
  assert.match(indexSrc, /import\(['"]\.\/peepData['"]\)/, 'index.ts must dynamically import ./peepData');
  assert.match(indexSrc, /export function releasePeepBlobs/, 'index.ts must export releasePeepBlobs');
  assert.match(indexSrc, /URL\.revokeObjectURL/, 'releasePeepBlobs must revoke created object URLs');

  const dataSrc = fs.readFileSync(path.join(FRONTEND, 'src/assets/peeps/peepData.ts'), 'utf8');
  for (let i = 1; i <= 20; i += 1) {
    const num = String(i).padStart(2, '0');
    assert.ok(dataSrc.includes(`peep-${num}.svg?raw`), `peepData.ts must include peep-${num}.svg`);
  }
});

test('all 20 peep SVGs preserve 🎨-Background hook and safe comment stripping leaves geometry intact', () => {
  const peepsDir = path.join(FRONTEND, 'src/assets/peeps');
  for (let i = 1; i <= 20; i += 1) {
    const num = String(i).padStart(2, '0');
    const raw = fs.readFileSync(path.join(peepsDir, `peep-${num}.svg`), 'utf8');
    const stripped = raw.replace(/<!--[\s\S]*?-->/g, '').trim();
    assert.ok(stripped.includes('id="🎨-Background"') || stripped.includes("id='🎨-Background'"), `peep-${num}.svg must keep 🎨-Background`);
    assert.ok(stripped.includes('<path'), `peep-${num}.svg must keep vector paths`);
  }
});

test('landing components reference optimized WebP derivatives and not oversized PNG/JPG originals', () => {
  const landingDir = path.join(FRONTEND, 'src/components/landing');
  const files = fs.readdirSync(landingDir).filter((f) => f.endsWith('.tsx'));
  const combined = files.map((f) => fs.readFileSync(path.join(landingDir, f), 'utf8')).join('\n');

  for (const legacy of [
    'funzone-avatar.png',
    'camera-avatar.png',
    'chandler-feed-hd.png',
    'campus-life-sunset.jpg',
    'campus-events-infinitus.jpg',
    'campus-gate-sunset.jpg',
  ]) {
    assert.equal(combined.includes(legacy), false, `Legacy unoptimized asset ${legacy} must not be imported`);
  }

  for (const webp of [
    'funzone-avatar.webp',
    'camera-avatar.webp',
    'chandler-feed-hd.webp',
    'campus-life-sunset.webp',
    'campus-events-infinitus.webp',
    'campus-gate-sunset.webp',
  ]) {
    assert.ok(combined.includes(webp), `Optimized WebP asset ${webp} must be imported`);
  }
});

test('StudentCrowdScene suspends rAF offscreen/hidden and releases Blob URLs on unmount', () => {
  const src = fs.readFileSync(path.join(FRONTEND, 'src/components/landing/StudentCrowdScene.tsx'), 'utf8');
  assert.match(src, /loadPeeps\(\)/, 'StudentCrowdScene must load peeps asynchronously');
  assert.match(src, /releasePeepBlobs\(\)/, 'StudentCrowdScene must release blob URLs on unmount');
  assert.match(src, /if \(document\.hidden \|\| !inViewRef\.current\)\s*\{\s*lastFrameRef\.current = null;\s*return;\s*\}/, 'frame() must stop scheduling rAF when hidden or offscreen');
  assert.match(src, /visibilitychange/, 'StudentCrowdScene must resume on visibilitychange');
});

test('LandingPage keeps hero/auth eager and defers heavy below-fold sections via React.lazy', () => {
  const src = fs.readFileSync(path.join(FRONTEND, 'src/pages/LandingPage.tsx'), 'utf8');
  assert.match(src, /import \{ DLinkAuthDialog \}/, 'Auth dialog must remain immediately available');
  assert.match(src, /import \{ HeroProximityHeading \}/, 'Hero heading must remain eager');
  assert.match(src, /import chaiAvatarUrl from '\.\.\/assets\/stickers\/chai-avatar\.webp'/, 'Hero sticker must remain eager');
  assert.match(src, /const FeatureCarouselSection = lazy/, 'FeatureCarouselSection must be lazy-loaded');
  assert.match(src, /const MoreThanFeedSection = lazy/, 'MoreThanFeedSection must be lazy-loaded');
  assert.match(src, /const StudentCrowdScene = lazy/, 'StudentCrowdScene must be lazy-loaded');
  assert.match(src, /const TinctureSloshButton = lazy/, 'TinctureSloshButton must be lazy-loaded');
  assert.match(src, /const DeferredMount:/, 'DeferredMount must gate below-fold lazy chunks via IntersectionObserver');
});
