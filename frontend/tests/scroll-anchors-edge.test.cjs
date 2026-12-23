const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { buildSync } = require('esbuild');

const frontend = path.resolve(__dirname, '..');
const source = buildSync({
  absWorkingDir: frontend,
  stdin: {
    resolveDir: frontend,
    contents: 'export * from "./src/services/scrollAnchors";',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false,
}).outputFiles[0].text;
const compiled = { exports: {} };
new Function('module', 'exports', 'require', source)(compiled, compiled.exports, require);
const { createScrollAnchors } = compiled.exports;

function makeMockSurface(rects) {
  const nodes = rects.map((r, i) => ({
    dataset: { scrollAnchor: `item-${i}` },
    getBoundingClientRect: () => ({
      top: r.top,
      bottom: r.bottom,
      width: r.width ?? 320,
      height: r.height ?? Math.max(0, r.bottom - r.top),
    }),
  }));
  return {
    querySelectorAll: () => nodes,
  };
}

test('createScrollAnchors skips more than 6 consecutive hidden anchors before finding visible item', () => {
  const rects = [];
  for (let i = 0; i < 4; i++) rects.push({ top: -400 + i * 100, bottom: -300 + i * 100 });
  // 9 consecutive hidden anchors (width=0, height=0, top=0, bottom=0)
  for (let i = 0; i < 9; i++) rects.push({ top: 0, bottom: 0, width: 0, height: 0 });
  rects.push({ top: 110, bottom: 260, width: 320, height: 150 });
  rects.push({ top: 270, bottom: 420, width: 320, height: 150 });

  const anchors = createScrollAnchors(makeMockSurface(rects));
  const found = anchors.visible(800, 80);
  assert.equal(found?.anchor, 'item-13');
  assert.equal(found?.offset, 110);
});

test('createScrollAnchors handles 1000-item list with hidden anchors in the middle without misdirecting binary search', () => {
  const rects = [];
  for (let i = 0; i < 1000; i++) {
    if (i === 500 || i === 501 || i === 750) {
      rects.push({ top: 0, bottom: 0, width: 0, height: 0 });
    } else {
      const top = (i - 700) * 120;
      rects.push({ top, bottom: top + 100, width: 360, height: 100 });
    }
  }
  const anchors = createScrollAnchors(makeMockSurface(rects));
  const found = anchors.visible(900, 80);
  assert.ok(found, 'expected a visible anchor in 1000-item list');
  assert.equal(found.anchor, 'item-700');
});
