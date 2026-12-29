const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ts = require('typescript');

function loadTs(relPath) {
  const fullPath = path.join(__dirname, '..', relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn((id) => {
    if (id === './sessionBoundary') {
      return { sessionBoundary: { capture: () => ({ signal: { aborted: false } }) } };
    }
    return require(id);
  }, mod, mod.exports);
  return mod.exports;
}

const {
  matchesFeedScope,
  queueIncomingFeedPost,
  flushPendingFeedPosts,
} = loadTs('src/services/feedReconciliation.ts');

function makePost(overrides = {}) {
  return {
    id: overrides.id ?? 'p1',
    category: overrides.category ?? 'campus_voice',
    tags: overrides.tags ?? ['campus'],
    isArchived: overrides.isArchived ?? false,
    moderationStatus: overrides.moderationStatus ?? 'published',
    createdAtMs: overrides.createdAtMs ?? 1000,
    content: overrides.content ?? 'Hello campus',
  };
}

test('matchesFeedScope strictly isolates opinions, confessions, hashtags, and excludes study questions', () => {
  const opinion = makePost({ id: 'op1', category: 'opinion', tags: ['Exam'] });
  const confession = makePost({ id: 'cf1', category: 'confession', tags: ['love'] });
  const question = makePost({ id: 'q1', category: 'question', tags: ['dsa'] });
  const archived = makePost({ id: 'ar1', category: 'opinion', isArchived: true });
  const removed = makePost({ id: 'rm1', category: 'opinion', moderationStatus: 'removed' });

  assert.equal(matchesFeedScope(opinion, { filter: 'for_you', tag: null }), true);
  assert.equal(matchesFeedScope(opinion, { filter: 'opinions', tag: null }), true);
  assert.equal(matchesFeedScope(opinion, { filter: 'confessions', tag: null }), false);
  assert.equal(matchesFeedScope(opinion, { filter: 'latest', tag: '#exam' }), true);
  assert.equal(matchesFeedScope(opinion, { filter: 'latest', tag: 'other' }), false);

  assert.equal(matchesFeedScope(confession, { filter: 'confessions', tag: null }), true);
  assert.equal(matchesFeedScope(confession, { filter: 'opinions', tag: null }), false);

  assert.equal(matchesFeedScope(question, { filter: 'for_you', tag: null }), false);
  assert.equal(matchesFeedScope(question, { filter: 'latest', tag: null }), false);
  assert.equal(matchesFeedScope(archived, { filter: 'opinions', tag: null }), false);
  assert.equal(matchesFeedScope(removed, { filter: 'opinions', tag: null }), false);
});

test('queueIncomingFeedPost queues eligible posts without duplicates and rejects wrong-tab posts', () => {
  const live = [makePost({ id: 'p-existing', category: 'opinion' })];
  const allow = () => true;
  const feed = { filter: 'opinions', tag: null };

  // Wrong tab is rejected
  const afterWrongTab = queueIncomingFeedPost(live, [], makePost({ id: 'c1', category: 'confession' }), feed, allow);
  assert.equal(afterWrongTab.length, 0);

  // Already in live feed is ignored
  const afterExisting = queueIncomingFeedPost(live, [], makePost({ id: 'p-existing', category: 'opinion' }), feed, allow);
  assert.equal(afterExisting.length, 0);

  // New eligible post is queued
  const incoming = makePost({ id: 'p-new', category: 'opinion', createdAtMs: 2000 });
  const pending1 = queueIncomingFeedPost(live, [], incoming, feed, allow);
  assert.deepEqual(pending1.map((p) => p.id), ['p-new']);

  // Duplicate arrival is ignored
  const pending2 = queueIncomingFeedPost(live, pending1, incoming, feed, allow);
  assert.equal(pending2, pending1);

  // Disallowed post is ignored
  const pending3 = queueIncomingFeedPost(live, pending1, makePost({ id: 'p-denied', category: 'opinion' }), feed, () => false);
  assert.equal(pending3, pending1);
});

test('flushPendingFeedPosts preserves For You order below new posts and uses deterministic tie-breaking on Latest', () => {
  const liveForYou = [
    makePost({ id: 'p-rank-1', createdAtMs: 500 }),
    makePost({ id: 'p-rank-2', createdAtMs: 900 }),
    makePost({ id: 'p-rank-3', createdAtMs: 100 }),
  ];
  const pending = [
    makePost({ id: 'p-new-1', createdAtMs: 2000 }),
    makePost({ id: 'p-new-2', createdAtMs: 2000 }),
    makePost({ id: 'p-conf-only', category: 'confession', createdAtMs: 3000 }),
    makePost({ id: 'p-rank-2', createdAtMs: 900 }), // already live
  ];

  // For You: new posts prepend, existing ranked order stays untouched
  const fy = flushPendingFeedPosts(liveForYou, pending, { filter: 'for_you', tag: null }, () => true);
  assert.deepEqual(
    fy.nextPosts.map((p) => p.id),
    ['p-new-1', 'p-new-2', 'p-conf-only', 'p-rank-1', 'p-rank-2', 'p-rank-3'],
  );
  assert.equal(fy.remainingPending.length, 0);

  // Latest with equal timestamps: deterministic id desc tie-breaking
  const latest = flushPendingFeedPosts(
    [makePost({ id: 'a', createdAtMs: 2000 })],
    [makePost({ id: 'c', createdAtMs: 2000 }), makePost({ id: 'b', createdAtMs: 2000 })],
    { filter: 'latest', tag: null },
    () => true,
  );
  assert.deepEqual(latest.nextPosts.map((p) => p.id), ['c', 'b', 'a']);
});

test('App.tsx routes post:created through pendingFeedPosts instead of directly prepending to posts', () => {
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'App.tsx'), 'utf8');
  const marker = appSrc.indexOf("'post:created'");
  assert.ok(marker > 0, 'post:created subscription should exist');
  const handlerBlock = appSrc.slice(marker, marker + 900);
  assert.ok(handlerBlock.includes('queueIncomingFeedPost'), 'post:created must queue incoming posts via queueIncomingFeedPost');
  assert.ok(!handlerBlock.includes('setPosts('), 'post:created must not directly mutate live posts order');
});
