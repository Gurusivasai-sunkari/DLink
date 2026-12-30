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
const recoveryMod = loader('src/services/realtimeRecoveryPolicy.ts');
const inFlightMod = loader('src/services/inFlightReads.ts');
const feedErrorMod = loader('src/services/feedErrorRecovery.ts');
const portalCacheMod = loader('src/services/portalCache.ts');

function makeApiError(status, code, retryAfter = null) {
  const err = new Error(`HTTP ${status}`);
  err.status = status;
  err.code = code;
  err.retryAfter = retryAfter;
  return err;
}

test('R04: subtab-specific recovery avoids unnecessary Saved/Study Hub datasets and enables Admin report recovery', () => {
  // Saved Posts tab -> recovers saved posts only, skips notes
  const savedPosts = recoveryMod.planReconnectRecovery({
    role: 'student', activeSection: 'saved', activeChatId: null, isHidden: false,
    funZoneLoaded: true, studyHubLoaded: true, notesLoaded: true, savedSubTab: 'posts',
  });
  assert.equal(savedPosts.saved, true);
  assert.equal(savedPosts.savedNotes, false);

  // Saved Notes tab -> recovers notes only, skips saved posts
  const savedNotes = recoveryMod.planReconnectRecovery({
    role: 'student', activeSection: 'saved', activeChatId: null, isHidden: false,
    funZoneLoaded: true, studyHubLoaded: true, notesLoaded: true, savedSubTab: 'notes',
  });
  assert.equal(savedNotes.saved, false);
  assert.equal(savedNotes.savedNotes, true);

  // Study Hub Doubts tab -> recovers doubts only, skips notes
  const studyDoubts = recoveryMod.planReconnectRecovery({
    role: 'student', activeSection: 'study-hub', activeChatId: null, isHidden: false,
    funZoneLoaded: true, studyHubLoaded: true, notesLoaded: true, studySubTab: 'doubts',
  });
  assert.equal(studyDoubts.studyHub, true);
  assert.equal(studyDoubts.savedNotes, false);

  // Admin & Super Admin recover adminReports after genuine outage
  const admin = recoveryMod.planReconnectRecovery({
    role: 'admin', activeSection: 'admin', activeChatId: null, isHidden: false,
    funZoneLoaded: false, studyHubLoaded: false,
  });
  assert.equal(admin.adminReports, true);
  assert.equal(admin.notifications, true);
  assert.equal(admin.feedHead, false);

  const superAdmin = recoveryMod.planReconnectRecovery({
    role: 'super_admin', activeSection: 'admin', activeChatId: null, isHidden: false,
    funZoneLoaded: false, studyHubLoaded: false,
  });
  assert.equal(superAdmin.adminReports, true);
  assert.equal(superAdmin.notifications, true);
  assert.equal(superAdmin.communities, false);
});

test('R03: computeReconnectDelayMs prioritizes active chat [150, 1000ms] and spreads non-chat [200, 4200ms]', () => {
  assert.equal(recoveryMod.computeReconnectDelayMs(true, () => 0), 150);
  assert.equal(recoveryMod.computeReconnectDelayMs(true, () => 1), 1000);
  assert.equal(recoveryMod.computeReconnectDelayMs(false, () => 0), 200);
  assert.equal(recoveryMod.computeReconnectDelayMs(false, () => 1), 4200);
});

test('R05: createRecoveryCycle coalesces simultaneous reconnect + online + visibility triggers and disposes cleanly', async () => {
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('rc-user');
  let runs = 0;
  let scheduled = [];
  const cycle = inFlightMod.createRecoveryCycle(
    async () => { runs += 1; },
    (work) => {
      scheduled.push(work);
      return () => { scheduled = scheduled.filter((w) => w !== work); };
    },
  );

  // Trigger socket reconnect + online + visibilitychange in the same tick
  cycle.reconnect();
  cycle.reconnect();
  cycle.reconnect();
  assert.equal(scheduled.length, 1, 'simultaneous triggers must coalesce into 1 recovery cycle');

  // Execute scheduled cycle and flush microtasks (including .finally)
  const work = scheduled.shift();
  work();
  await new Promise((res) => setImmediate(res));
  assert.equal(runs, 1);

  // New outage after completion starts a fresh cycle
  cycle.reconnect();
  assert.equal(scheduled.length, 1);

  // Disposal cancels pending cycle cleanly
  cycle.dispose();
  assert.equal(scheduled.length, 0);
});

test('R05: logout during delayed recovery cancels pending work and prevents stale callbacks', async () => {
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('logout-user');
  let executed = 0;
  let cancelled = false;
  const cycle = inFlightMod.createRecoveryCycle(
    async () => { executed += 1; },
    () => () => { cancelled = true; },
  );

  cycle.reconnect();
  sessionMod.sessionBoundary.invalidate();
  assert.equal(cancelled, true, 'logout must cancel pending recovery timer');
  assert.equal(executed, 0);
});

test('R02: deterministic 1,000-client reconnect simulation verifies peak GET/sec reduction with spread jitter', () => {
  const buildCohorts = (n) => {
    const scale = n / 1000;
    const make = (count, spec) => Array.from({ length: Math.round(count * scale) }, () => spec);
    return [
      ...make(350, { role: 'student', section: 'home', chat: null, hidden: false }),
      ...make(150, { role: 'student', section: 'communities', chat: 'c-1', hidden: false }),
      ...make(100, { role: 'student', section: 'communities', chat: null, hidden: false }),
      ...make(100, { role: 'student', section: 'study-hub', chat: null, hidden: false, studySubTab: 'doubts' }),
      ...make(50, { role: 'student', section: 'saved', chat: null, hidden: false, savedSubTab: 'posts' }),
      ...make(100, { role: 'student', section: 'fun-zone', chat: null, hidden: false }),
      ...make(50, { role: 'admin', section: 'admin', chat: null, hidden: false }),
      ...make(100, { role: 'student', section: 'home', chat: null, hidden: true }),
    ];
  };

  const countHttpDispatches = (plan) => {
    let n = 0;
    if (plan.notifications) n += 1;
    if (plan.communities) n += 1;
    if (plan.feedHead) n += 1;
    if (plan.activeChat) n += 1;
    if (plan.funZone) n += 2; // listMemes + listCreativeEntries
    if (plan.studyHub) n += 1;
    if (plan.saved) n += 1;
    if (plan.savedNotes) n += 1;
    if (plan.adminReports) n += 1;
    return n;
  };

  const simulate = (clients, useSpread) => {
    let seed = 1337;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };
    const buckets = new Uint16Array(6); // 1s buckets across 0-6s
    let totalGets = 0;
    for (const c of clients) {
      const plan = recoveryMod.planReconnectRecovery({
        role: c.role,
        activeSection: c.section,
        activeChatId: c.chat,
        isHidden: c.hidden,
        funZoneLoaded: true,
        studyHubLoaded: true,
        notesLoaded: true,
        savedSubTab: useSpread ? c.savedSubTab : undefined,
        studySubTab: useSpread ? c.studySubTab : undefined,
      });
      const gets = countHttpDispatches(plan);
      if (gets === 0) continue;
      const delayMs = useSpread
        ? recoveryMod.computeReconnectDelayMs(Boolean(c.chat), rand)
        : 200 + Math.floor(rand() * 1400);
      buckets[Math.floor(delayMs / 1000)] += gets;
      totalGets += gets;
    }
    const peakPerSec = Math.max(...buckets);
    return { totalGets, peakPerSec };
  };

  const c1000 = buildCohorts(1000);
  const before = simulate(c1000, false);
  const after = simulate(c1000, true);
  assert.ok(after.peakPerSec < before.peakPerSec * 0.6,
    `expected >=40% peak GET/s reduction: before=${before.peakPerSec}, after=${after.peakPerSec}`);
});

test('R05: feed error contracts (503/400/409) & portalCache stale generation guard remain intact', () => {
  assert.equal(feedErrorMod.classifyFeedError(makeApiError(503, 'FEED_CAPACITY_BUSY', '2'), () => 0).kind, 'capacity_busy');
  assert.equal(feedErrorMod.classifyFeedError(makeApiError(400, 'FEED_CURSOR_INVALID')).kind, 'cursor_invalid');
  assert.equal(feedErrorMod.classifyFeedError(makeApiError(409, 'FEED_SESSION_EXPIRED')).kind, 'session_expired');

  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('cache-u');
  const cache = portalCacheMod.createGenerationCache(4, 30_000);
  const g0 = cache.captureGeneration();
  cache.invalidate();
  assert.equal(cache.setIfCurrent(cache.key('x'), { cachedAt: Date.now() }, g0), false);
});
