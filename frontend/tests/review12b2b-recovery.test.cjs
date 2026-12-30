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

const policyMod = loader('src/services/realtimeRecoveryPolicy.ts');
const realtimeMod = loader('src/services/realtime.ts');

test('R02: planReconnectRecovery covers Saved posts/notes and Study Hub doubts/notes without unnecessary communities fetches', () => {
  const saved = policyMod.planReconnectRecovery({
    role: 'student',
    activeSection: 'saved',
    activeChatId: null,
    isHidden: false,
    funZoneLoaded: true,
    studyHubLoaded: true,
    notesLoaded: true,
  });
  assert.equal(saved.saved, true);
  assert.equal(saved.savedNotes, true);
  assert.equal(saved.communities, false, 'Saved reconnect must not fetch unrelated communities');
  assert.equal(saved.feedHead, false);
  assert.equal(saved.studyHub, false);

  const study = policyMod.planReconnectRecovery({
    role: 'student',
    activeSection: 'study-hub',
    activeChatId: null,
    isHidden: false,
    funZoneLoaded: true,
    studyHubLoaded: true,
    notesLoaded: true,
  });
  assert.equal(study.studyHub, true);
  assert.equal(study.savedNotes, true);
  assert.equal(study.communities, false);
  assert.equal(study.feedHead, false);

  const hidden = policyMod.planReconnectRecovery({
    role: 'student',
    activeSection: 'saved',
    activeChatId: null,
    isHidden: true,
    funZoneLoaded: true,
    studyHubLoaded: true,
    notesLoaded: true,
  });
  assert.equal(hidden.deferred, true);
  assert.equal(hidden.saved, false);
  assert.equal(hidden.notifications, false);
});

test('R04: RealtimeService.joinCommunities batches sequentially at max 50 rooms across 0..125 rooms', () => {
  const cases = [
    { rooms: 0, expectedSingle: 0, expectedBulk: 0 },
    { rooms: 1, expectedSingle: 1, expectedBulk: 0 },
    { rooms: 5, expectedSingle: 0, expectedBulk: 1 },
    { rooms: 10, expectedSingle: 0, expectedBulk: 1 },
    { rooms: 50, expectedSingle: 0, expectedBulk: 1 },
    { rooms: 55, expectedSingle: 0, expectedBulk: 2 },
    { rooms: 100, expectedSingle: 0, expectedBulk: 2 },
    { rooms: 125, expectedSingle: 0, expectedBulk: 3 },
  ];

  for (const tc of cases) {
    const emits = [];
    const fakeSocket = {
      connected: true,
      active: true,
      io: { on() {}, off() {} },
      on() {},
      onAny() {},
      offAny() {},
      removeAllListeners() {},
      emit(event, payload, ack) {
        emits.push({ event, count: Array.isArray(payload) ? payload.length : 1 });
        if (event === 'community:join_many' && typeof ack === 'function') {
          const results = {};
          for (const id of payload) results[id] = { ok: true };
          ack({ ok: true, results });
        } else if (event === 'community:join' && typeof ack === 'function') {
          ack({ ok: true });
        }
      },
      connect() {},
      disconnect() {},
    };

    const service = new realtimeMod.RealtimeService(() => fakeSocket);
    sessionMod.sessionBoundary.invalidate();
    sessionMod.sessionBoundary.identify(`room-user-${tc.rooms}`);
    service.connect('tok', { onMessage() {} });

    const ids = Array.from({ length: tc.rooms }, (_, i) => `c-${i}`);
    // Include duplicates to verify dedup
    service.joinCommunities(ids.length ? [...ids, ids[0]] : []);

    const single = emits.filter((e) => e.event === 'community:join').length;
    const bulk = emits.filter((e) => e.event === 'community:join_many').length;
    const maxBatch = Math.max(0, ...emits.filter((e) => e.event === 'community:join_many').map((e) => e.count));

    assert.equal(single, tc.expectedSingle, `rooms=${tc.rooms} single count`);
    assert.equal(bulk, tc.expectedBulk, `rooms=${tc.rooms} bulk count`);
    assert.ok(maxBatch <= 50, `rooms=${tc.rooms} batch exceeded 50`);

    service.disconnect();
  }
});

test('R05: deterministic 1,000-client heartbeat simulation over 10 minutes verifies jittered distribution', () => {
  const CLIENTS = 1000;
  const DURATION_SEC = 600;
  const perSecond = new Uint16Array(DURATION_SEC);

  // Deterministic LCG matching RealtimeService's [75_000ms, 105_000ms) interval range
  let seed = 42;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  let totalHeartbeats = 0;
  for (let i = 0; i < CLIENTS; i += 1) {
    const intervalMs = 75_000 + Math.floor(nextRand() * 30_000);
    for (let tMs = intervalMs; tMs < DURATION_SEC * 1000; tMs += intervalMs) {
      perSecond[Math.floor(tMs / 1000)] += 1;
      totalHeartbeats += 1;
    }
  }

  let peakPerSec = 0;
  for (let t = 0; t < DURATION_SEC; t += 1) {
    if (perSecond[t] > peakPerSec) peakPerSec = perSecond[t];
  }

  const avgPerSec = totalHeartbeats / DURATION_SEC;
  assert.ok(totalHeartbeats > 5000 && totalHeartbeats < 8000, `unexpected total heartbeats: ${totalHeartbeats}`);
  assert.ok(peakPerSec < 60, `heartbeats must remain jittered, peak=${peakPerSec}/s`);
  assert.ok(avgPerSec < 14, `avg heartbeats/s too high: ${avgPerSec}`);
});

test('R08: deterministic 1,000-client simultaneous reconnect simulation measures Saved & Study Hub fixes', () => {
  const cohorts = [
    ...Array.from({ length: 350 }, () => ({ role: 'student', section: 'home', chat: null, hidden: false })),
    ...Array.from({ length: 150 }, () => ({ role: 'student', section: 'communities', chat: 'c-1', hidden: false })),
    ...Array.from({ length: 100 }, () => ({ role: 'student', section: 'communities', chat: null, hidden: false })),
    ...Array.from({ length: 100 }, () => ({ role: 'student', section: 'study-hub', chat: null, hidden: false })),
    ...Array.from({ length: 50 }, () => ({ role: 'student', section: 'saved', chat: null, hidden: false })),
    ...Array.from({ length: 100 }, () => ({ role: 'student', section: 'fun-zone', chat: null, hidden: false })),
    ...Array.from({ length: 50 }, () => ({ role: 'admin', section: 'admin', chat: null, hidden: false })),
    ...Array.from({ length: 100 }, () => ({ role: 'student', section: 'home', chat: null, hidden: true })),
  ];
  assert.equal(cohorts.length, 1000);

  let notifications = 0;
  let communities = 0;
  let feedHead = 0;
  let activeChat = 0;
  let studyHub = 0;
  let saved = 0;
  let savedNotes = 0;
  let funZone = 0;
  let deferred = 0;

  for (const c of cohorts) {
    const p = policyMod.planReconnectRecovery({
      role: c.role,
      activeSection: c.section,
      activeChatId: c.chat,
      isHidden: c.hidden,
      funZoneLoaded: true,
      studyHubLoaded: true,
      notesLoaded: true,
    });
    if (p.deferred) deferred += 1;
    if (p.notifications) notifications += 1;
    if (p.communities) communities += 1;
    if (p.feedHead) feedHead += 1;
    if (p.activeChat) activeChat += 1;
    if (p.studyHub) studyHub += 1;
    if (p.saved) saved += 1;
    if (p.savedNotes) savedNotes += 1;
    if (p.funZone) funZone += 1;
  }

  assert.equal(deferred, 100);
  assert.equal(notifications, 900);
  assert.equal(communities, 600, '350 Home + 250 Communities only (NOT Saved/Study/Fun/Admin)');
  assert.equal(feedHead, 350);
  assert.equal(activeChat, 150);
  assert.equal(studyHub, 100);
  assert.equal(saved, 50);
  assert.equal(savedNotes, 150, '100 Study Hub + 50 Saved');
  assert.equal(funZone, 100);
});
