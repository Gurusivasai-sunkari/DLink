const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadRealtimeService(mockWindow, mockDocument, timerOverrides = {}) {
  const filePath = path.resolve(__dirname, '../src/services/realtime.ts');
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const abortController = new AbortController();
  const exports = {};
  const sandbox = {
    module: { exports },
    exports,
    window: mockWindow,
    document: mockDocument,
    setTimeout: timerOverrides.setTimeout || setTimeout,
    clearTimeout: timerOverrides.clearTimeout || clearTimeout,
    setInterval: timerOverrides.setInterval || setInterval,
    clearInterval: timerOverrides.clearInterval || clearInterval,
    require(id) {
      if (id === 'socket.io-client') return { io: () => { throw new Error('use injected createSocket'); } };
      if (id === './api') return { getApiBaseUrl: () => 'https://api.example.test' };
      if (id === './sessionBoundary') return { sessionBoundary: { capture: () => ({ signal: abortController.signal }) } };
      throw new Error(`Unexpected import: ${id}`);
    },
  };
  vm.runInNewContext(transpiled, sandbox, { filename: filePath });
  return exports;
}

function makeFakeSocket() {
  const handlers = new Map();
  const emits = [];
  const sock = {
    connected: false,
    active: false,
    emits,
    on(event, fn) { handlers.set(event, fn); },
    off() {},
    offAny() {},
    onAny() {},
    removeAllListeners() { handlers.clear(); },
    emit(event, payload, ack) {
      emits.push({ event, payload, ack });
    },
    connect() { sock.connected = true; },
    disconnect() { sock.connected = false; },
    io: { on() {}, off() {} },
    trigger(event, payload) {
      const fn = handlers.get(event);
      if (fn) fn(payload);
    },
  };
  return sock;
}

function makeFakeTimers() {
  let nextId = 1;
  const scheduled = new Map();
  return {
    scheduled,
    setTimeout(fn, delay) {
      const id = nextId++;
      scheduled.set(id, { fn, delay, type: 'timeout' });
      return id;
    },
    clearTimeout(id) {
      scheduled.delete(id);
    },
    setInterval(fn, delay) {
      const id = nextId++;
      scheduled.set(id, { fn, delay, type: 'interval' });
      return id;
    },
    clearInterval(id) {
      scheduled.delete(id);
    },
    runAllTimeouts() {
      const entries = [...scheduled.entries()].filter(([, v]) => v.type === 'timeout');
      for (const [id, entry] of entries) {
        if (scheduled.has(id)) {
          scheduled.delete(id);
          entry.fn();
        }
      }
    },
  };
}

function makeMockWindow() {
  return { addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout };
}

function makeMockDocument(visibility = 'visible') {
  return { visibilityState: visibility, addEventListener() {}, removeEventListener() {} };
}

test('P09: leaving a room during bulk retry backoff cancels further join attempts', () => {
  const timers = makeFakeTimers();
  const { RealtimeService } = loadRealtimeService(makeMockWindow(), makeMockDocument(), timers);
  const sock = makeFakeSocket();
  const svc = new RealtimeService(() => sock);

  svc.connect('tok', { onMessage: () => {} });
  sock.connected = true;
  sock.trigger('connect');

  svc.joinCommunities(['r1', 'r2']);
  const firstBatch = sock.emits.find((e) => e.event === 'community:join_many');
  assert.ok(firstBatch);
  // Fail r1 transiently, succeed r2
  firstBatch.ack({
    ok: true,
    results: {
      r1: { ok: false, code: 'TEMPORARY_BACKEND_FAILURE', error: 'temporarily unavailable' },
      r2: { ok: true, room: 'community:r2' },
    },
  });

  // User leaves r1 during backoff window
  svc.leaveCommunity('r1');
  const emitsBeforeRetry = sock.emits.length;
  timers.runAllTimeouts();

  const joinsAfterLeave = sock.emits
    .slice(emitsBeforeRetry)
    .filter((e) => e.event === 'community:join' || e.event === 'community:join_many');
  assert.equal(joinsAfterLeave.length, 0);
  svc.disconnect();
});

test('P10: 101 rooms emit sequentially (50 -> ACK -> 50 -> ACK -> 1) with peak in-flight = 1', () => {
  const timers = makeFakeTimers();
  const { RealtimeService } = loadRealtimeService(makeMockWindow(), makeMockDocument(), timers);
  const sock = makeFakeSocket();
  const svc = new RealtimeService(() => sock);

  svc.connect('tok', { onMessage: () => {} });
  sock.connected = true;
  sock.trigger('connect');

  const ids = Array.from({ length: 101 }, (_, i) => `room-${i}`);
  svc.joinCommunities(ids);

  const batches = () => sock.emits.filter((e) => e.event === 'community:join_many');
  // Only FIRST batch of 50 is sent before ACK
  assert.equal(batches().length, 1);
  assert.equal(batches()[0].payload.length, 50);

  // ACK batch 1 -> batch 2 of 50 sent
  batches()[0].ack({
    ok: true,
    results: Object.fromEntries(batches()[0].payload.map((id) => [id, { ok: true }])),
  });
  assert.equal(batches().length, 2);
  assert.equal(batches()[1].payload.length, 50);

  // ACK batch 2 -> batch 3 of 1 sent
  batches()[1].ack({
    ok: true,
    results: Object.fromEntries(batches()[1].payload.map((id) => [id, { ok: true }])),
  });
  assert.equal(batches().length, 3);
  assert.equal(batches()[2].payload.length, 1);

  // Missing results must NOT fan out to N individual community:join calls
  batches()[2].ack({ ok: false });
  assert.equal(sock.emits.filter((e) => e.event === 'community:join').length, 0);
  svc.disconnect();
});

test('P11: repeated identical roster hydration emits zero extra joins; reconnect rejoins once', () => {
  const timers = makeFakeTimers();
  const { RealtimeService } = loadRealtimeService(makeMockWindow(), makeMockDocument(), timers);
  const sock = makeFakeSocket();
  const svc = new RealtimeService(() => sock);

  svc.connect('tok', { onMessage: () => {} });
  sock.connected = true;
  sock.trigger('connect');

  svc.joinCommunities(['r1', 'r2']);
  const first = sock.emits.filter((e) => e.event === 'community:join_many');
  assert.equal(first.length, 1);
  first[0].ack({ ok: true, results: { r1: { ok: true }, r2: { ok: true } } });

  // Identical roster -> ZERO extra joins
  svc.joinCommunities(['r1', 'r2']);
  assert.equal(sock.emits.filter((e) => e.event.startsWith('community:join')).length, 1);

  // Add one room -> only r3 emitted
  svc.joinCommunities(['r1', 'r2', 'r3']);
  const added = sock.emits.filter((e) => e.event === 'community:join');
  assert.equal(added.length, 1);
  assert.equal(added[0].payload, 'r3');
  added[0].ack({ ok: true });

  // Reconnect -> rejoins desired set ['r1','r2','r3'] exactly once
  sock.trigger('connect');
  const rejoin = sock.emits.filter((e) => e.event === 'community:join_many');
  assert.equal(rejoin.length, 2);
  assert.deepEqual(Array.from(rejoin[1].payload).sort(), ['r1', 'r2', 'r3']);
  svc.disconnect();
});

test('S01: foreground heartbeat runs while visible and stops on idle disconnect', () => {
  const timers = makeFakeTimers();
  const { RealtimeService } = loadRealtimeService(makeMockWindow(), makeMockDocument('visible'), timers);
  const sock = makeFakeSocket();
  const svc = new RealtimeService(() => sock);

  svc.connect('tok', { onMessage: () => {} });
  sock.connected = true;
  sock.trigger('connect');

  const intervals = [...timers.scheduled.values()].filter((v) => v.type === 'interval');
  assert.equal(intervals.length, 1);
  intervals[0].fn();
  assert.equal(sock.emits.filter((e) => e.event === 'presence:heartbeat').length, 1);

  sock.trigger('session:idle_disconnect');
  assert.equal([...timers.scheduled.values()].filter((v) => v.type === 'interval').length, 0);
  svc.disconnect();
});
