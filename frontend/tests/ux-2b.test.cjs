const assert = require('node:assert/strict');
const { test, beforeEach } = require('node:test');
const path = require('node:path');
const { buildSync } = require('esbuild');
const frontend = path.resolve(__dirname, '..');
const bundle = buildSync({ absWorkingDir: frontend, stdin: {
  contents: 'export * from "./src/services/navigationState"; export * from "./src/services/sessionBoundary"; export * from "./src/services/feedReconciliation"; export * from "./src/services/profilePagination";',
  resolveDir: frontend,
}, bundle: true, platform: 'node', format: 'cjs', write: false }).outputFiles[0].text;
const compiled = { exports: {} };
new Function('module', 'exports', 'require', bundle)(compiled, compiled.exports, require);
const { createNavigationState, createScrollRestoration, restorationTop, sessionBoundary,
  contentPhase, feedBoundary, retainProfilePages } = compiled.exports;
beforeEach(() => { sessionBoundary.invalidate(); sessionBoundary.identify('viewer-a'); });

test('independent tab selections and scroll positions survive returning to a view', () => {
  const state = createNavigationState();
  state.set('saved:tab', 'notes'); state.set('fun-zone:tab', 'shots');
  state.set('study-hub:tab', 'doubts'); state.set('notifications:category', 'Likes');
  state.save('home:latest', { top: 920, anchor: 'post:p1', offset: -30 });
  state.save('home:opinions', { top: 250 });
  assert.equal(state.get('saved:tab', 'posts'), 'notes');
  assert.equal(state.get('fun-zone:tab', 'all'), 'shots');
  assert.equal(state.get('study-hub:tab', 'experiences'), 'doubts');
  assert.equal(state.get('notifications:category', 'All'), 'Likes');
  assert.equal(state.position('home:latest').anchor, 'post:p1');
  assert.equal(state.position('home:opinions').top, 250);
});
test('anchors restore the same relative viewport offset after content above grows', () => {
  assert.equal(restorationTop({ top: 700, anchor: 'post:p', offset: -25 }, 120, 850), 995);
});
test('missing or deleted anchors fall back to the saved scroll position', () => {
  assert.equal(restorationTop({ top: 700, anchor: 'post:gone', offset: 10 }, undefined, 0), 700);
  assert.equal(restorationTop({ top: -10 }, undefined, 0), 0);
});
test('new navigation invalidates a deferred restoration before it can scroll', () => {
  const controller = createScrollRestoration(); const applied = [];
  const first = controller.begin(() => true); const second = controller.begin(() => true);
  assert.equal(first(() => applied.push('old')), false);
  assert.equal(second(() => applied.push('new')), true);
  assert.deepEqual(applied, ['new']);
});
test('a user gesture permanently cancels outstanding restoration work', () => {
  const controller = createScrollRestoration(); const pending = controller.begin(() => true);
  controller.cancel(); assert.equal(pending(() => assert.fail('fought user scrolling')), false);
});
test('session invalidation drops all view and scroll state and cancels pending restoration', () => {
  const state = createNavigationState(); state.set('saved:tab', 'notes'); state.save('home', { top: 400 });
  const pending = createScrollRestoration().begin(state.capture());
  sessionBoundary.invalidate(); sessionBoundary.identify('viewer-b');
  assert.equal(pending(() => assert.fail('previous account restored')), false);
  assert.equal(state.get('saved:tab', 'posts'), 'posts'); assert.equal(state.position('home'), undefined);
});
test('permission revocation rejects in-flight restoration and removes the resource anchor', () => {
  const state = createNavigationState(); state.save('feed', { top: 900, anchor: 'post:restricted' });
  const pending = createScrollRestoration().begin(state.capture()); state.revoke('restricted');
  assert.equal(state.position('feed'), undefined);
  assert.equal(pending(() => assert.fail('revoked restoration')), false);
});
test('tab signatures change only for their scope, not another page or doubt expansion', () => {
  const state = createNavigationState(); state.set('saved:tab', 'notes');
  const key = state.signature('saved:'); state.set('fun-zone:tab', 'memes');
  assert.equal(state.signature('saved:'), key);
  const study = state.signature('study-hub:'); state.set('study-hub:expanded', 'doubt-1');
  assert.equal(state.signature('study-hub:'), study);
});
test('retained navigation memory is bounded for both selections and positions', () => {
  const state = createNavigationState(3);
  for (let i = 0; i < 10; i++) { state.set('view' + i, i); state.save('view' + i, { top: i }); }
  assert.deepEqual(state.sizes(), { views: 3, positions: 3 }); assert.equal(state.position('view0'), undefined);
});
test('background refresh and a recoverable failure retain available content', () => {
  assert.equal(contentPhase(true, true, false), 'content');
  assert.equal(contentPhase(true, false, true), 'content');
  assert.equal(contentPhase(false, true, true), 'loading');
  assert.equal(contentPhase(false, false, false), 'empty');
  assert.equal(contentPhase(false, false, true), 'error');
});
test('returning to an equivalent head preserves the loaded pagination boundary', () => {
  const first = feedBoundary({ first: [], confirmed: [], page: 0, hasMore: false }, 1, ['a', 'b'], true);
  const paged = feedBoundary(first, 2, ['c', 'd'], true);
  const refreshed = feedBoundary(paged, 1, ['a', 'b'], true);
  assert.equal(refreshed, paged); assert.equal(refreshed.page, 2);
  assert.deepEqual(refreshed.confirmed, ['a', 'b', 'c', 'd']);
});
test('public-profile page retention preserves its cursor and never skips evicted pages', () => {
  const rows = Array.from({ length: 30 }, (_, id) => ({ id }));
  assert.deepEqual(retainProfilePages(rows, 3, true), { posts: rows, page: 3, hasMore: true });
  const many = Array.from({ length: 130 }, (_, id) => ({ id }));
  const retained = retainProfilePages(many, 13, false);
  assert.equal(retained.posts.length, 100); assert.equal(retained.page, 10); assert.equal(retained.hasMore, true);
});

// Exercise the production hook with deterministic layout/effect and geometry
// adapters. No browser, browser engine or automation package is involved.
function scrollHarness() {
  const slots = []; const effects = []; const observers = []; const listeners = new Map();
  let index = 0; let nodes = []; let height = 3000;
  global.__navigationHooks = {
    ref(value) { const i = index++; return slots[i] ??= { current: value }; },
    effect(create, deps) {
      const i = index++; const previous = slots[i];
      if (previous?.deps && deps.every((value, n) => Object.is(value, previous.deps[n]))) return;
      effects.push(() => { previous?.cleanup?.(); slots[i] = { deps, cleanup: create() }; });
    },
  };
  global.KeyboardEvent = class KeyboardEvent {};
  global.window = { scrollY: 0, innerHeight: 800, history: { scrollRestoration: 'auto' },
    scrollTo({ top }) { this.scrollY = Math.max(0, Math.min(height, top)); },
    addEventListener(name, callback) { listeners.set(name, callback); },
    removeEventListener(name, callback) { if (listeners.get(name) === callback) listeners.delete(name); },
  };
  global.document = { querySelector: () => ({ querySelectorAll: () => nodes }) };
  global.ResizeObserver = class {
    constructor(callback) { this.callback = callback; this.active = false; observers.push(this); }
    observe() { this.active = true; }
    disconnect() { this.active = false; }
  };
  global.requestAnimationFrame = () => 1; global.cancelAnimationFrame = () => {};
  const source = buildSync({ absWorkingDir: frontend, stdin: { resolveDir: frontend,
    contents: 'export * from "./src/hooks/useNavigationState"; export * from "./src/services/navigationState"; export { sessionBoundary } from "./src/services/sessionBoundary";' },
    external: ['react'], bundle: true, platform: 'node', format: 'cjs', write: false }).outputFiles[0].text;
  const hooks = { useRef: (value) => global.__navigationHooks.ref(value),
    useLayoutEffect: (create, deps) => global.__navigationHooks.effect(create, deps),
    useSyncExternalStore: (_subscribe, get) => get(), useCallback: (fn) => fn };
  const module = { exports: {} }; new Function('module', 'exports', 'require', source)(module, module.exports,
    (name) => name === 'react' ? hooks : require(name));
  const logic = module.exports; logic.sessionBoundary.identify('hook-viewer');
  return {
    ...logic, observers,
    render(route, ready = true) { index = 0; logic.useNavigationScroll(route, 'home:', ready); effects.splice(0).forEach((effect) => effect()); },
    save(route, position) { logic.navigationState.save(JSON.stringify([route, logic.navigationState.signature('home:')]), position); },
    content(top, max = 3000) { height = max; nodes = top === null ? [] : [{ dataset: { scrollAnchor: 'post:a' },
      getBoundingClientRect: () => ({ top: top - window.scrollY, bottom: top - window.scrollY + 400 }) }]; },
    interrupt() { listeners.get('wheel')?.({}); },
    unmount() { slots.forEach((slot) => slot?.cleanup?.()); },
  };
}
test('production scroll hook restores a cached anchor before scheduling a frame', () => {
  const hook = scrollHarness(); hook.content(1100); hook.save('home', { top: 900, anchor: 'post:a', offset: 25 });
  hook.render('home'); assert.equal(window.scrollY, 1075); assert.equal(window.history.scrollRestoration, 'manual');
  hook.unmount(); assert.equal(window.history.scrollRestoration, 'auto');
});
test('production scroll hook waits for late content, restores once, and disconnects its observer', () => {
  const hook = scrollHarness(); hook.content(null, 0); hook.save('home', { top: 900, anchor: 'post:a', offset: 25 });
  hook.render('home'); assert.equal(hook.observers[0].active, true);
  hook.content(1600); hook.observers[0].callback(); assert.equal(window.scrollY, 1575);
  assert.equal(hook.observers[0].active, false); hook.unmount();
});
test('production scroll hook cannot fight a gesture or a newer route when content arrives late', () => {
  const hook = scrollHarness(); hook.content(null, 0); hook.save('home', { top: 900, anchor: 'post:a', offset: 25 });
  hook.render('home', false); const old = hook.observers[0]; hook.interrupt();
  hook.content(1600); old.callback(); assert.equal(window.scrollY, 0);
  hook.render('different-page'); old.callback(); assert.equal(window.scrollY, 0); hook.unmount();
});
