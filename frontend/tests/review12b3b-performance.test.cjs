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
const feedRecMod = loader('src/services/feedReconciliation.ts');
const portalCacheMod = loader('src/services/portalCache.ts');
const callbackMod = loader('src/services/callbackProps.ts');
const eventPolicyMod = loader('src/services/realtimeEventPolicy.ts');

function makePost(i, overrides = {}) {
  return {
    id: `post-${i}`,
    category: 'opinion',
    tags: ['campus'],
    isArchived: false,
    moderationStatus: 'published',
    createdAtMs: 1_000_000 - i * 10,
    likes: 10,
    myReaction: null,
    likedByMe: false,
    reactions: { like: 10 },
    comments: [],
    content: `Post ${i} తెలుగు 🎉`,
    ...overrides,
  };
}

// =========================================================================
// B02 / B03 — Structural sharing & no-op preservation up to 500 posts
// =========================================================================

test('B03: reconcileFeedPosts returns exact same array reference on no-op and preserves 499/500 object refs when 1 changes', () => {
  const posts = Array.from({ length: 500 }, (_, i) => makePost(i));
  const baseline = new Map(posts.map((p) => [p.id, p]));
  const order = posts.map((p) => p.id);

  // Genuine no-op: identical clone of all 500 posts returns exact same array reference
  const incomingNoop = posts.map((p) => ({ ...p }));
  const sameRef = feedRecMod.reconcileFeedPosts(posts, incomingNoop, baseline, order, () => true, { keepOrder: true });
  assert.equal(sameRef, posts, 'no-op reconcile must return previous array reference');

  // Single entity change (post-250 likes 10 -> 11): 499 other items keep identical object refs
  const incomingOne = posts.map((p, i) => (i === 250 ? { ...p, likes: 11, reactions: { like: 11 } } : { ...p }));
  const updated = feedRecMod.reconcileFeedPosts(posts, incomingOne, baseline, order, () => true, { keepOrder: true });
  assert.notEqual(updated, posts);
  let unchangedRefs = 0;
  for (let i = 0; i < 500; i += 1) {
    if (updated[i] === posts[i]) unchangedRefs += 1;
  }
  assert.equal(unchangedRefs, 499, 'all 499 unchanged posts must preserve object identity');
  assert.equal(updated[250].likes, 11);
});

// =========================================================================
// B02 / B05 — Stable callback bridges across 100 commits + dispose safety
// =========================================================================

test('B02/B05: createCallbackProps preserves stable function identity across 100 commits and stops after dispose', () => {
  let live = true;
  const bridges = callbackMod.createCallbackProps(() => live);
  const firstRender = bridges.render({ onReact: () => 'v0', count: 0 });
  bridges.commit({ onReact: () => 'v0', count: 0 });

  for (let i = 1; i <= 100; i += 1) {
    const fn = () => `v${i}`;
    const nextRender = bridges.render({ onReact: fn, count: i });
    assert.equal(nextRender.onReact, firstRender.onReact, 'callback bridge identity must remain stable');
    bridges.commit({ onReact: fn, count: i });
  }
  assert.equal(firstRender.onReact(), 'v100');

  bridges.dispose();
  assert.equal(firstRender.onReact(), undefined, 'disposed bridge must not invoke stale handler');
  live = false;
  assert.equal(firstRender.onReact(), undefined);
});

// =========================================================================
// B08 / B09 — 1,000 unique invalidations & 25 account-switch stress cycles
// =========================================================================

test('B08/B09: portal caches keep O(1) bounded memory across 1,000 unique invalidations and 25 account switches', () => {
  const cache = portalCacheMod.createGenerationCache(24, 30_000);
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('stress-0');

  const staleGen = cache.captureGeneration();
  for (let i = 0; i < 1000; i += 1) {
    const gen = cache.captureGeneration();
    cache.setIfCurrent(cache.key(`comm-${i}`), { community: { id: `comm-${i}` }, cachedAt: Date.now() }, gen);
    cache.invalidate((e) => e.community.id === `comm-${i}`);
  }
  assert.ok([...cache.entries()].length <= 24, 'cache must remain bounded at 24 entries');
  assert.equal(
    cache.setIfCurrent(cache.key('late'), { community: { id: 'late' }, cachedAt: Date.now() }, staleGen),
    false,
    'stale generation token must remain rejected after 1,000 invalidations',
  );

  for (let s = 1; s <= 25; s += 1) {
    const gen = cache.captureGeneration();
    cache.setIfCurrent(cache.key(`user-item-${s}`), { community: { id: `u-${s}` }, cachedAt: Date.now() }, gen);
    sessionMod.sessionBoundary.identify(`stress-${s}`);
    assert.equal([...cache.entries()].length, 0, 'account switch must clear all cached entries immediately');
  }
});

test('B09: 100 keyed timer schedule/cancel/dispose cycles leave zero active timers', () => {
  const registry = eventPolicyMod.createKeyedTimerRegistry();
  for (let i = 0; i < 100; i += 1) {
    registry.schedule(`t-${i}`, 60_000, () => {});
    if (i % 2 === 0) registry.cancel(`t-${i}`);
  }
  registry.dispose();
  assert.equal(registry.size(), 0);
});
