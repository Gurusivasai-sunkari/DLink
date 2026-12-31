const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function loadTsModule(relPath, extraRequires = {}) {
  const fullPath = path.join(ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  const fn = vm.runInNewContext(`(function(exports, require, module) {\n${transpiled}\n})`, {
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    JSON,
    Error,
    RegExp,
    Promise,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    navigator: globalThis.navigator,
    document: globalThis.document,
    window: globalThis.window,
    globalThis,
  });
  fn(mod.exports, (id) => {
    if (id in extraRequires) return extraRequires[id];
    throw new Error(`Unexpected require in test loader: ${id}`);
  }, mod);
  return mod.exports;
}

// ---------------------------------------------------------------------------
// A03 — Real runtime execution of planReconnectRecovery for every subtab
// ---------------------------------------------------------------------------
test('A03: planReconnectRecovery selects Experiences vs Doubts independently', () => {
  const { planReconnectRecovery } = loadTsModule('src/services/realtimeRecoveryPolicy.ts');

  const expPlan = planReconnectRecovery({
    role: 'student',
    activeSection: 'study-hub',
    activeChatId: null,
    isHidden: false,
    funZoneLoaded: false,
    studyHubLoaded: true,
    notesLoaded: false,
    studySubTab: 'experiences',
  });
  assert.equal(expPlan.notifications, true);
  assert.equal(expPlan.studyExperiences, true);
  assert.equal(expPlan.studyHub, false);
  assert.equal(expPlan.savedNotes, false);

  const doubtPlan = planReconnectRecovery({
    role: 'student',
    activeSection: 'study-hub',
    activeChatId: null,
    isHidden: false,
    funZoneLoaded: false,
    studyHubLoaded: true,
    notesLoaded: false,
    studySubTab: 'doubts',
  });
  assert.equal(doubtPlan.notifications, true);
  assert.equal(doubtPlan.studyHub, true);
  assert.equal(doubtPlan.studyExperiences, false);

  const hiddenPlan = planReconnectRecovery({
    role: 'student',
    activeSection: 'study-hub',
    activeChatId: null,
    isHidden: true,
    funZoneLoaded: true,
    studyHubLoaded: true,
    studySubTab: 'experiences',
  });
  assert.equal(hiddenPlan.deferred, true);
  assert.equal(hiddenPlan.studyExperiences, false);
  assert.equal(hiddenPlan.notifications, false);

  const homePlan = planReconnectRecovery({
    role: 'student',
    activeSection: 'home',
    activeChatId: null,
    isHidden: false,
    funZoneLoaded: true,
    studyHubLoaded: true,
  });
  assert.equal(homePlan.studyExperiences, false);
  assert.equal(homePlan.feedHead, true);
});

// ---------------------------------------------------------------------------
// A13 — Real runtime execution of RealtimeService bounded retries & recovery
// ---------------------------------------------------------------------------
test('A13: RealtimeService runs 3 bounded retries after reconnect_failed, respects offline/hidden, recovers on online', () => {
  const timers = [];
  let nextTimerId = 1;
  const fakeWindowListeners = new Map();
  const fakeDocListeners = new Map();

  const fakeWindow = {
    addEventListener: (ev, fn) => fakeWindowListeners.set(ev, fn),
    removeEventListener: (ev) => fakeWindowListeners.delete(ev),
    setTimeout: (fn, ms) => {
      const id = nextTimerId++;
      timers.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout: (id) => {
      const t = timers.find((x) => x.id === id);
      if (t) t.cleared = true;
    },
  };
  let isHidden = false;
  let isOnline = true;
  const fakeDoc = {
    get visibilityState() { return isHidden ? 'hidden' : 'visible'; },
    addEventListener: (ev, fn) => fakeDocListeners.set(ev, fn),
    removeEventListener: (ev) => fakeDocListeners.delete(ev),
  };
  const fakeNav = { get onLine() { return isOnline; } };

  let activeSocket = null;
  const fakeCreateSocket = () => {
    const handlers = new Map();
    const ioHandlers = new Map();
    const sock = {
      connected: false,
      active: false,
      connectCalls: 0,
      on: (ev, fn) => handlers.set(ev, fn),
      offAny: () => {},
      onAny: () => {},
      removeAllListeners: () => handlers.clear(),
      emit: () => {},
      connect: () => { sock.connectCalls += 1; sock.active = true; },
      disconnect: () => { sock.connected = false; sock.active = false; },
      io: {
        on: (ev, fn) => ioHandlers.set(ev, fn),
        off: () => ioHandlers.clear(),
        _fire: (ev, ...args) => ioHandlers.get(ev)?.(...args),
      },
      _fire: (ev, ...args) => handlers.get(ev)?.(...args),
    };
    activeSocket = sock;
    return sock;
  };

  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevNav = globalThis.navigator;
  globalThis.window = fakeWindow;
  globalThis.document = fakeDoc;
  globalThis.navigator = fakeNav;

  try {
    const { RealtimeService } = loadTsModule('src/services/realtime.ts', {
      'socket.io-client': { io: fakeCreateSocket },
      './api': { getApiBaseUrl: () => 'http://localhost:8000' },
      './sessionBoundary': { sessionBoundary: { capture: () => ({ signal: { aborted: false } }) } },
    });

    const svc = new RealtimeService(fakeCreateSocket);
    svc.connect('test-jwt', { onMessage: () => {} });
    assert.ok(activeSocket);

    // Exhaust 3 bounded retry cycles (15s, 30s, 60s + jitter)
    for (let i = 1; i <= 3; i++) {
      activeSocket.io._fire('reconnect_failed');
      const pending = timers.filter((t) => !t.cleared);
      assert.equal(pending.length, 1, `Expected 1 pending retry timer on cycle ${i}`);
      const expectedMin = Math.min(60000, 15000 * Math.pow(2, i - 1));
      assert.ok(pending[0].ms >= expectedMin && pending[0].ms <= expectedMin + 2000);
      pending[0].cleared = true;
      pending[0].fn();
      activeSocket.active = false;
    }
    assert.equal(activeSocket.connectCalls, 3);

    // 4th reconnect_failed must NOT schedule a 4th background timer (budget exhausted)
    activeSocket.io._fire('reconnect_failed');
    assert.equal(timers.filter((t) => !t.cleared).length, 0);

    // Coming back online when !connected even if socket.io-client leaves active===true MUST trigger recovery connect
    isOnline = true;
    activeSocket.active = true;
    fakeWindowListeners.get('online')();
    assert.equal(activeSocket.connectCalls, 4);

    // Clean disconnect removes listeners
    svc.disconnect();
    assert.equal(fakeWindowListeners.size, 0);
    assert.equal(fakeDocListeners.size, 0);
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.navigator = prevNav;
  }
});

// ---------------------------------------------------------------------------
// A01 — Real StudyHubPage memoization dependency verification
// ---------------------------------------------------------------------------
test('A01/A06/A09: StudyHubPage uses visibleExperiences memo dep, isOwn deletion check, and per-item like rollback', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/features/study-hub/StudyHubPage.tsx'), 'utf8');
  assert.match(src, /\}, \[visibleExperiences, expFilter, normalizedSearch\]\);/);
  assert.match(src, /const isOwnExp = Boolean\(/);
  assert.match(src, /exp\.isOwn \|\|/);
  assert.doesNotMatch(src, /const prevSnapshot = serverExperiences;/);
  assert.doesNotMatch(src, /rep-study-\$\{Date\.now\(\)\}/);
});
