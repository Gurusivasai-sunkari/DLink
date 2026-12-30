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
const loader = createTsLoader({
  './sessionBoundary': sessionMod,
  './api': { getApiBaseUrl: () => 'http://localhost:8000' },
  'socket.io-client': { io: () => { throw new Error('use fake socket factory'); } },
});

const policyMod = loader('src/services/realtimeEventPolicy.ts');
const realtimeMod = loader('src/services/realtime.ts');
const guardsMod = loader('src/services/feedEventGuards.ts');
const startupSyncMod = loader('src/services/startupSync.ts');
const chatMod = loader('src/services/communityChat.ts');

test('R02: planArchiveEventAction always removes on archive and suppresses unnecessary restore fetches', () => {
  // Archive/removal MUST run immediately even when tab is hidden or on another portal
  assert.deepEqual(
    policyMod.planArchiveEventAction({
      isArchived: true,
      alreadyPresent: false,
      alreadyPending: false,
      hasBackendAuth: true,
      activeSection: 'study-hub',
      isHidden: true,
    }),
    { action: 'remove' },
  );

  // Restore while already live updates locally without GET
  assert.deepEqual(
    policyMod.planArchiveEventAction({
      isArchived: false,
      alreadyPresent: true,
      alreadyPending: false,
      hasBackendAuth: true,
      activeSection: 'home',
      isHidden: false,
    }),
    { action: 'mark_restored_local' },
  );

  // Restore while already queued in pendingFeedPosts is a noop (0 GET)
  assert.deepEqual(
    policyMod.planArchiveEventAction({
      isArchived: false,
      alreadyPresent: false,
      alreadyPending: true,
      hasBackendAuth: true,
      activeSection: 'home',
      isHidden: false,
    }),
    { action: 'noop' },
  );

  // Restore while tab is hidden or viewing another portal is a noop (0 GET)
  assert.deepEqual(
    policyMod.planArchiveEventAction({
      isArchived: false,
      alreadyPresent: false,
      alreadyPending: false,
      hasBackendAuth: true,
      activeSection: 'home',
      isHidden: true,
    }),
    { action: 'noop' },
  );
  assert.deepEqual(
    policyMod.planArchiveEventAction({
      isArchived: false,
      alreadyPresent: false,
      alreadyPending: false,
      hasBackendAuth: true,
      activeSection: 'communities',
      isHidden: false,
    }),
    { action: 'noop' },
  );

  // Active visible Home viewer missing the post fetches without recording a view
  assert.deepEqual(
    policyMod.planArchiveEventAction({
      isArchived: false,
      alreadyPresent: false,
      alreadyPending: false,
      hasBackendAuth: true,
      activeSection: 'home',
      isHidden: false,
    }),
    { action: 'fetch_post_no_view' },
  );
});

test('R04: shouldRefreshModuleOnEvent prevents off-portal Fun Zone and Study Hub background GETs', () => {
  // User visited Fun Zone earlier (isLoaded=true) but is now on Home
  assert.equal(
    policyMod.shouldRefreshModuleOnEvent({
      isLoaded: true,
      isVisible: true,
      activeSection: 'home',
      relevantSections: ['fun-zone'],
    }),
    false,
  );
  assert.equal(
    policyMod.shouldRefreshModuleOnEvent({
      isLoaded: true,
      isVisible: true,
      activeSection: 'fun-zone',
      relevantSections: ['fun-zone'],
    }),
    true,
  );
  // Study notes fallback skips Home, refreshes on study-hub or saved
  assert.equal(
    policyMod.shouldRefreshModuleOnEvent({
      isLoaded: true,
      isVisible: true,
      activeSection: 'home',
      relevantSections: ['study-hub', 'saved'],
    }),
    false,
  );
  assert.equal(
    policyMod.shouldRefreshModuleOnEvent({
      isLoaded: true,
      isVisible: true,
      activeSection: 'saved',
      relevantSections: ['study-hub', 'saved'],
    }),
    true,
  );
  // Hidden tab always skips
  assert.equal(
    policyMod.shouldRefreshModuleOnEvent({
      isLoaded: true,
      isVisible: false,
      activeSection: 'fun-zone',
      relevantSections: ['fun-zone'],
    }),
    false,
  );
});

test('R05: createKeyedTimerRegistry coalesces duplicate keys, cancels on archive, and disposes cleanly', () => {
  const reg = policyMod.createKeyedTimerRegistry();
  let fired = [];
  reg.schedule('p1', 50, () => fired.push('first'));
  reg.schedule('p1', 50, () => fired.push('second'));
  assert.equal(reg.size(), 1, 'duplicate key must coalesce into a single timer');

  reg.schedule('p2', 50, () => fired.push('p2'));
  assert.equal(reg.size(), 2);

  reg.cancel('p1');
  assert.equal(reg.size(), 1);

  reg.dispose();
  assert.equal(reg.size(), 0);
  assert.deepEqual(fired, []);
});

test('R05: RealtimeService subscribe/unsubscribe across 100 mount cycles leaks zero listeners', () => {
  let onAnyHandler = null;
  const fakeSocket = {
    connected: true,
    active: true,
    io: { on() {}, off() {} },
    on() {},
    onAny(fn) { onAnyHandler = fn; },
    offAny() { onAnyHandler = null; },
    removeAllListeners() {},
    emit() {},
    connect() {},
    disconnect() {},
  };

  const service = new realtimeMod.RealtimeService(() => fakeSocket);
  sessionMod.sessionBoundary.invalidate();
  sessionMod.sessionBoundary.identify('life-user');
  service.connect('tok', { onMessage() {} });

  for (let cycle = 0; cycle < 100; cycle += 1) {
    const unsubs = [
      service.subscribe('post:created', () => {}),
      service.subscribe('post:archived', () => {}),
      service.subscribe('reaction:updated', () => {}),
      service.subscribe('fun_zone:schedule_updated', () => {}),
    ];
    unsubs.forEach((fn) => fn());
  }

  assert.equal(service.eventListeners.size, 0, 'all listeners must be removed after 100 dispose cycles');
  service.disconnect();
  assert.equal(onAnyHandler, null);
});

test('R03: chat reaction revision rejects older out-of-order realtime updates', () => {
  const older = chatMod.mergeChatReactionCounts({ '🔥': 3 }, { '🔥': 1 }, 5, 4);
  assert.equal(older, null, 'stale reaction revision must be ignored');
  const newer = chatMod.mergeChatReactionCounts({ '🔥': 3 }, { '🔥': 4 }, 5, 6);
  assert.deepEqual(newer, { reactions: { '🔥': 4 }, reactionRevision: 6 });
});

test('R06: deterministic 1,000-client simulation quantifies immediate GET elimination', () => {
  const cohorts = [
    ...Array.from({ length: 350 }, () => ({ section: 'home', hidden: false, funLoaded: true, notesLoaded: true })),
    ...Array.from({ length: 150 }, () => ({ section: 'communities', hidden: false, funLoaded: true, notesLoaded: true, inChat: true })),
    ...Array.from({ length: 100 }, () => ({ section: 'communities', hidden: false, funLoaded: true, notesLoaded: true })),
    ...Array.from({ length: 100 }, () => ({ section: 'study-hub', hidden: false, funLoaded: true, notesLoaded: true })),
    ...Array.from({ length: 100 }, () => ({ section: 'fun-zone', hidden: false, funLoaded: true, notesLoaded: true })),
    ...Array.from({ length: 50 }, () => ({ section: 'profile', hidden: false, funLoaded: true, notesLoaded: true })),
    ...Array.from({ length: 50 }, () => ({ section: 'admin', hidden: false, funLoaded: false, notesLoaded: false })),
    ...Array.from({ length: 100 }, () => ({ section: 'home', hidden: true, funLoaded: true, notesLoaded: true })),
  ];
  assert.equal(cohorts.length, 1000);

  // 1. fun_zone:schedule_updated (qotdChanged=true)
  // Previously: fired for ANY visible user who had funLoaded=true (all 850 visible users with funLoaded)
  const funBefore = cohorts.filter((c) => !c.hidden && c.funLoaded).length;
  const funAfter = cohorts.filter((c) => {
    const active = policyMod.shouldRefreshModuleOnEvent({
      isLoaded: c.funLoaded,
      isVisible: !c.hidden,
      activeSection: c.section,
      relevantSections: ['fun-zone'],
    });
    return startupSyncMod.resolveFunZoneScheduleRefresh({ qotdChanged: true, battleChanged: false }, active, !c.hidden).refreshQotd;
  }).length;
  assert.equal(funBefore, 850);
  assert.equal(funAfter, 100, 'only active visible Fun Zone viewers refresh immediately');

  // 2. study:note_created fallback (without embedded note payload)
  const notesBefore = cohorts.filter((c) => c.notesLoaded).length;
  const notesAfter = cohorts.filter((c) => policyMod.shouldRefreshModuleOnEvent({
    isLoaded: c.notesLoaded,
    isVisible: !c.hidden,
    activeSection: c.section,
    relevantSections: ['study-hub', 'saved'],
  })).length;
  assert.equal(notesBefore, 950);
  assert.equal(notesAfter, 100, 'only active visible Study Hub/Saved viewers refetch immediately');

  // 3. post:archived (restore) for a post already queued in pendingFeedPosts
  const restoreAlreadyPendingGets = cohorts.filter((c) => policyMod.planArchiveEventAction({
    isArchived: false,
    alreadyPresent: false,
    alreadyPending: true,
    hasBackendAuth: true,
    activeSection: c.section,
    isHidden: c.hidden,
  }).action === 'fetch_post_no_view').length;
  assert.equal(restoreAlreadyPendingGets, 0);

  // 4. Duplicate archive version rejected
  const archiveVersions = new Map([['p-1', 3]]);
  assert.equal(guardsMod.acceptArchiveEventVersion(archiveVersions, 'p-1', 2).accept, false);
});
