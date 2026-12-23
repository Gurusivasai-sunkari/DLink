const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadRealtimeService(mockWindow) {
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
  const ioHandlers = new Map();
  const sock = {
    connected: false,
    active: false,
    connectCalls: 0,
    disconnectCalls: 0,
    on(event, fn) { handlers.set(event, fn); },
    off() {},
    offAny() {},
    onAny() {},
    removeAllListeners() { handlers.clear(); },
    emit() {},
    connect() { sock.connectCalls += 1; },
    disconnect() { sock.disconnectCalls += 1; },
    io: {
      on(event, fn) { ioHandlers.set(event, fn); },
      off() { ioHandlers.clear(); },
    },
    trigger(event, payload) {
      const fn = handlers.get(event);
      if (fn) fn(payload);
    },
    triggerIo(event, payload) {
      const fn = ioHandlers.get(event);
      if (fn) fn(payload);
    },
  };
  return sock;
}

function makeMockWindow() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) listeners.delete(type);
    },
    dispatch(type) {
      const fn = listeners.get(type);
      if (fn) fn();
    },
    hasListener(type) {
      return listeners.has(type);
    },
  };
}

test('RealtimeService reconnects on browser online event after reconnect exhaustion', () => {
  const win = makeMockWindow();
  const { RealtimeService } = loadRealtimeService(win);
  const fakeSock = makeFakeSocket();
  const svc = new RealtimeService(() => fakeSock);

  svc.connect('tok-1', { onMessage() {} });
  assert.equal(win.hasListener('online'), true);

  // Simulate offline exhaustion (connected=false, active=false)
  fakeSock.connected = false;
  fakeSock.active = false;
  fakeSock.triggerIo('reconnect_failed');
  win.dispatch('online');
  assert.equal(fakeSock.connectCalls, 1);

  // Already connected or actively reconnecting: no redundant connect()
  fakeSock.connected = true;
  win.dispatch('online');
  assert.equal(fakeSock.connectCalls, 1);

  // Disconnect cleans up online listener
  svc.disconnect();
  assert.equal(win.hasListener('online'), false);
});

test('RealtimeService does NOT reconnect on online event after auth rejection', () => {
  const win = makeMockWindow();
  const { RealtimeService } = loadRealtimeService(win);
  const fakeSock = makeFakeSocket();
  const svc = new RealtimeService(() => fakeSock);

  let authErrSeen = false;
  svc.connect('tok-expired', {
    onMessage() {},
    onError(_msg, meta) {
      if (meta?.isAuthError) authErrSeen = true;
    },
  });

  fakeSock.trigger('connect_error', { message: '401 Unauthorized' });
  assert.equal(authErrSeen, true);

  fakeSock.connected = false;
  fakeSock.active = false;
  win.dispatch('online');
  assert.equal(fakeSock.connectCalls, 0);

  svc.disconnect();
});
