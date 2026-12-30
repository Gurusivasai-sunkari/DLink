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
const portalCacheMod = loader('src/services/portalCache.ts');
const startupSyncMod = loader('src/services/startupSync.ts');

test('P06: createGenerationCache enforces 30s TTL expiry and cleans up expired entries', () => {
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('u-ttl');
  const cache = portalCacheMod.createGenerationCache(4, 30_000);
  const key = cache.key('own:u-ttl');
  const gen = cache.captureGeneration();

  assert.equal(cache.setIfCurrent(key, { value: 'fresh', cachedAt: 1_000 }, gen), true);
  assert.deepEqual(cache.get(key, 30_999), { value: 'fresh', cachedAt: 1_000 });
  assert.equal(cache.get(key, 31_000), undefined, 'entry must expire at TTL boundary');
  assert.equal([...cache.entries()].length, 0, 'expired entry must be deleted on read');
});

test('P06: createGenerationCache blocks late in-flight responses from repopulating after invalidation', () => {
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('u-race');
  const cache = portalCacheMod.createGenerationCache(4, 30_000);
  const key = cache.key('own:u-race');

  // Request A starts before mutation
  const genBeforeMutation = cache.captureGeneration();

  // Mutation completes and invalidates cache
  cache.invalidate();

  // Stale response A finishes late — must NOT repopulate cache
  assert.equal(cache.setIfCurrent(key, { value: 'stale', cachedAt: 2_000 }, genBeforeMutation), false);
  assert.equal(cache.get(key, 2_000), undefined);

  // Fresh request B starts after invalidation — succeeds
  const genAfterMutation = cache.captureGeneration();
  assert.equal(cache.setIfCurrent(key, { value: 'fresh', cachedAt: 2_500 }, genAfterMutation), true);
  assert.deepEqual(cache.get(key, 2_500), { value: 'fresh', cachedAt: 2_500 });
});

test('P06: communityDetailPortalCache supports targeted invalidation and evicts on account switch', () => {
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('comm-u1');
  const cache = portalCacheMod.communityDetailPortalCache;
  const kA = cache.key('comm-a');
  const kB = cache.key('comm-b');
  const gen = cache.captureGeneration();

  cache.setIfCurrent(kA, { community: { id: 'comm-a' }, version: 0, cachedAt: Date.now() }, gen);
  cache.setIfCurrent(kB, { community: { id: 'comm-b' }, version: 0, cachedAt: Date.now() }, gen);

  // Admin edits comm-a -> only comm-a is evicted
  cache.invalidate((entry) => entry.community.id === 'comm-a');
  assert.equal(cache.get(kA), undefined);
  assert.equal(cache.get(kB).community.id, 'comm-b');

  // Account switch evicts everything for the previous viewer
  sessionMod.sessionBoundary.identify('comm-u2');
  assert.equal(cache.get(kB), undefined);
});

test('P06: createGenerationCache enforces bounded memory limit', () => {
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('u-bound');
  const cache = portalCacheMod.createGenerationCache(2, 30_000);
  const gen = cache.captureGeneration();

  cache.setIfCurrent(cache.key('k1'), { id: 1, cachedAt: 100 }, gen);
  cache.setIfCurrent(cache.key('k2'), { id: 2, cachedAt: 100 }, gen);
  cache.setIfCurrent(cache.key('k3'), { id: 3, cachedAt: 100 }, gen);

  assert.equal([...cache.entries()].length, 2);
  assert.equal(cache.get(cache.key('k1'), 100), undefined);
  assert.equal(cache.get(cache.key('k3'), 100).id, 3);
});

test('P03: Fun Zone schedule update skips hidden/unloaded portals and targets only changed datasets', () => {
  assert.deepEqual(
    startupSyncMod.resolveFunZoneScheduleRefresh({ qotdChanged: true, battleChanged: false }, true, false),
    { markIdle: true, refreshQotd: false, refreshBattles: false },
  );
  assert.deepEqual(
    startupSyncMod.resolveFunZoneScheduleRefresh({ qotdChanged: false, battleChanged: true }, false, true),
    { markIdle: true, refreshQotd: false, refreshBattles: false },
  );
  assert.deepEqual(
    startupSyncMod.resolveFunZoneScheduleRefresh({ qotdChanged: true, battleChanged: false }, true, true),
    { markIdle: false, refreshQotd: true, refreshBattles: false },
  );
});

test('P05: SuperAdminConsole Student Directory effect strictly guards inactive modules even with non-empty search', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../src/pages/SuperAdminConsole.tsx'), 'utf8');
  const idx = src.indexOf('const q = studentSearch.trim();');
  assert.ok(idx > 0);
  const guardBlock = src.slice(idx, idx + 320);
  assert.ok(
    guardBlock.includes("if (activeModule !== 'staff' && activeModule !== 'communities')"),
    'Student Directory effect must bail out whenever module is inactive regardless of non-empty search term',
  );
});
