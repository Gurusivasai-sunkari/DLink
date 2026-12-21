const assert = require('node:assert/strict');
const { beforeEach, test } = require('node:test');
const path = require('node:path');
const { buildSync } = require('esbuild');

const frontend = path.resolve(__dirname, '..');
const contents = ['mutationOwnership', 'api', 'contentRevocation', 'sessionBoundary',
  'feedReconciliation', 'funZoneMedia'].map((name) => 'export * from "./src/services/' + name + '";')
  .join('\n') + '\nexport { authStorage } from "./src/features/auth/mockAuth";';
const { text } = buildSync({
  absWorkingDir: frontend, stdin: { contents, resolveDir: frontend },
  bundle: true, format: 'cjs', platform: 'node', write: false,
  define: { 'import.meta.env': JSON.stringify({ VITE_API_URL: 'https://dlink.invalid' }) },
}).outputFiles[0];
const compiled = { exports: {} };
new Function('module', 'exports', 'require', text)(compiled, compiled.exports, require);
const {
  apiClient, authStorage, sessionBoundary, ApiError, createMutationLocks, createToggleIntents,
  deleteWithReconciliation, retainAtPosition, markPostDeleted, wasPostDeleted, currentPostAccess,
  reconcileFeedPosts, visibleMutationPosts, withReaction, projectInbox, insertConfirmed,
  insertConfirmedComment, findComment, validPostReply, clearSubmittedDraft, runOwnedSubmission,
  buildFunZoneMediaPayload,
} = compiled.exports;

const tick = () => new Promise((resolve) => setImmediate(resolve));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const post = (id, values = {}) => ({ id, likes: 0, reactions: {}, myReaction: null, comments: [], ...values });
const ids = (items) => items.map((item) => item.id);
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function storage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
}

beforeEach(() => {
  sessionBoundary.invalidate();
  sessionBoundary.identify('first');
  global.window = {
    location: { origin: 'https://app.dlink.invalid' },
    localStorage: storage(), sessionStorage: storage(), setTimeout, clearTimeout,
  };
  authStorage.setSession('unit-test-token');
  global.fetch = () => { throw new Error('No live transport in tests'); };
});

test('pending deletion is hidden across current and cached feed variants before DELETE settles', async () => {
  const deletion = deferred();
  const current = [post('a'), post('b'), post('c')];
  const latest = [post('c'), post('b')];
  const pending = new Set(['b']);
  const operations = createMutationLocks();
  const op = operations.begin('delete:b');
  let calls = 0;
  global.fetch = (url, request) => {
    calls++;
    assert.equal(new URL(url).pathname, '/api/posts/b');
    assert.equal(request.method, 'DELETE');
    return deletion.promise;
  };
  const work = deleteWithReconciliation(op.owns, () => apiClient.deletePost('b'), assert.fail);
  assert.equal(operations.begin('delete:b'), undefined);
  assert.deepEqual(ids(visibleMutationPosts(current, pending, () => true)), ['a', 'c']);
  assert.deepEqual(ids(visibleMutationPosts(latest, pending, () => true)), ['c']);
  assert.equal(calls, 1);
  deletion.resolve(json({ ok: true }));
  assert.equal((await work).kind, 'deleted');
  markPostDeleted('b');
  pending.clear();
  assert.deepEqual(ids(visibleMutationPosts(latest, pending, (item) => currentPostAccess().allows(item.id))), ['c']);
  op.release();
  assert.equal(operations.has('delete:b'), false);
});

test('a definitive error restores only the missing post near its original neighbors', async () => {
  const original = post('b');
  global.fetch = () => json({ detail: 'Try later' }, 429);
  const result = await deleteWithReconciliation(() => true, () => apiClient.deletePost('b'), assert.fail);
  assert.equal(result.kind, 'restore');
  const concurrent = [post('new'), post('a', { likes: 8 }), post('c')];
  assert.deepEqual(ids(retainAtPosition(concurrent, original, 1, 'a', 'c')), ['new', 'a', 'b', 'c']);
  const latest = [concurrent[1], post('b', { likes: 5, comments: [{ id: 'reply' }] })];
  assert.equal(retainAtPosition(latest, original, 1), latest);
});

test('post tombstones win against an older in-flight page and live snapshots', () => {
  const original = post('removed');
  markPostDeleted(original.id);
  const visible = reconcileFeedPosts([post('unrelated')], [original], new Map([[original.id, original]]),
    [original.id], (item) => currentPostAccess().allows(item.id));
  assert.deepEqual(ids(visible), ['unrelated']);
  assert.equal(wasPostDeleted(original.id), true);
  sessionBoundary.invalidate();
  assert.equal(wasPostDeleted(original.id), false);
});

test('realtime delete arriving first blocks HTTP failure recovery', async () => {
  const owned = currentPostAccess().capture('post');
  const server = deferred();
  const result = deleteWithReconciliation(owned, () => server.promise, assert.fail);
  markPostDeleted('post');
  server.reject(new ApiError('failed', 429));
  assert.equal((await result).kind, 'stale');
  assert.equal(currentPostAccess().allows('post'), false);
});

test('previous-account failure cannot restore data or release a current-account lock', async () => {
  const locks = createMutationLocks();
  const first = locks.begin('delete:same-id');
  const server = deferred();
  const result = deleteWithReconciliation(first.owns, () => server.promise, assert.fail);
  sessionBoundary.identify('second');
  const second = locks.begin('delete:same-id');
  server.reject(new ApiError('previous user', 429));
  assert.equal((await result).kind, 'stale');
  first.release();
  assert.equal(second.owns(), true);
});

for (const status of [403, 404]) {
  test('authoritative DELETE ' + status + ' stays removed without a success claim', async () => {
    global.fetch = () => json({}, status);
    const result = await deleteWithReconciliation(() => true, () => apiClient.deletePost('p'), assert.fail);
    assert.equal(result.kind, 'unavailable');
  });
}

test('ambiguous deletion makes one targeted GET and never automatically repeats DELETE', async () => {
  const calls = [];
  global.fetch = (url, request) => {
    calls.push([new URL(url).pathname, request.method ?? 'GET']);
    return request.method === 'DELETE' ? Promise.reject(new TypeError('connection lost')) : json({}, 404);
  };
  const result = await deleteWithReconciliation(() => true, () => apiClient.deletePost('p'),
    async () => (await apiClient.getPost('p')).post);
  assert.equal(result.kind, 'unavailable');
  assert.deepEqual(calls, [['/api/posts/p', 'DELETE'], ['/api/posts/p', 'GET']]);
});

test('targeted GET can restore a still-visible post or keep an unknown result hidden', async () => {
  const remove = async () => { throw new ApiError('Timed out', 408); };
  const fresh = post('p', { likes: 10 });
  assert.equal((await deleteWithReconciliation(() => true, remove, async () => fresh)).post, fresh);
  const unknown = await deleteWithReconciliation(() => true, remove, remove);
  assert.equal(unknown.kind, 'unknown');
});

test('rapid reaction switches paint instantly, serialize and ignore the intermediate selected state', async () => {
  const intents = createToggleIntents();
  let value = post('p');
  const painted = [];
  const pending = [];
  const options = {
    current: null, owns: () => true, paint: (reaction) => {
      value = withReaction(value, reaction);
      painted.push(value.myReaction);
    },
    send: (previous, desired) => {
      const request = deferred();
      pending.push({ previous, desired, request });
      return request.promise;
    },
    failed: assert.fail,
  };
  const work = intents.change('p', () => 'like', options);
  assert.equal(value.likes, 1);
  intents.change('p', () => 'love', options);
  assert.equal(value.myReaction, 'love');
  assert.equal(pending.length, 1);
  pending[0].request.resolve('like');
  await tick();
  assert.equal(painted.includes(null), false);
  assert.equal(value.myReaction, 'love');
  assert.equal(pending[1].previous, 'like');
  pending[1].request.resolve('love');
  await work;
  assert.equal(value.likes, 1);
  assert.equal(intents.has('p'), false);
});

test('unlike is immediate and counts cannot become negative', () => {
  const value = withReaction(post('p', { myReaction: 'like', reactions: { like: 0 } }), null);
  assert.equal(value.likes, 0);
  assert.equal(value.reactions.like, 0);
  assert.equal(value.likedByMe, false);
});

test('reaction failure rolls back just its post and preserves unrelated updates', async () => {
  const intents = createToggleIntents();
  const items = new Map([['p', post('p')], ['q', post('q')]]);
  const errors = [];
  const options = (id, send) => ({
    current: null, owns: () => true, send,
    paint: (reaction) => items.set(id, withReaction(items.get(id), reaction)),
    failed: (error) => errors.push(error),
  });
  const first = deferred();
  const p = intents.change('p', () => 'like', options('p', () => first.promise));
  const q = intents.change('q', () => 'like', options('q', async () => 'like'));
  await q;
  first.reject(new ApiError('denied', 403));
  await p;
  assert.equal(items.get('p').likes, 0);
  assert.equal(items.get('q').likes, 1);
  assert.equal(errors.length, 1);
});

test('a rejected reaction cannot roll back a different queued choice', async () => {
  const intents = createToggleIntents();
  const rejected = deferred();
  const sent = [];
  let selected = null;
  const options = {
    current: null, owns: () => true, paint: (value) => { selected = value; },
    send: (_confirmed, desired) => {
      sent.push(desired);
      return sent.length === 1 ? rejected.promise : Promise.resolve(desired);
    },
    failed: assert.fail,
  };
  const result = intents.change('p', () => 'like', options);
  intents.change('p', () => 'love', options);
  rejected.reject(new ApiError('original choice rejected', 422));
  await result;
  assert.deepEqual(sent, ['like', 'love']);
  assert.equal(selected, 'love');
});

test('a feed read started during an optimistic reaction preserves intent and For You ordering', () => {
  const initial = [post('a'), post('b')];
  const selected = [withReaction(initial[0], 'like'), initial[1]];
  const result = reconcileFeedPosts(selected, [post('b'), post('a')], new Map(selected.map((item) => [item.id, item])),
    ['b', 'a'], () => true, { keepOrder: true, pendingReactions: new Set(['a']) });
  assert.deepEqual(ids(result), ['a', 'b']);
  assert.equal(result[0].myReaction, 'like');
});

test('a stale feed read preserves the pending reply like while merging other comments', async () => {
  const live = post('p', { comments: [{ id: 'root', replies: [{ id: 'reply', likedByMe: true, likes: 3 }] }] });
  const fresh = post('p', { comments: [
    { id: 'root', replies: [{ id: 'reply', likedByMe: false, likes: 2 }] },
    { id: 'new-comment', likes: 0 },
  ] });
  const result = reconcileFeedPosts([live], [fresh], new Map([['p', live]]), ['p'], () => true, {
    pendingCommentLikes: new Set([JSON.stringify(['p', 'reply'])]),
  });
  assert.deepEqual(ids(result[0].comments), ['root', 'new-comment']);
  assert.equal(findComment(result[0].comments, 'reply').likedByMe, true);
  assert.equal(findComment(result[0].comments, 'reply').likes, 3);
  global.fetch = (_url, request) => {
    assert.equal(request.method, 'POST');
    return json({ liked: true, likes: 3 });
  };
  assert.deepEqual(await apiClient.toggleCommentLike('p', 'reply'), { liked: true, likes: 3 });
});

test('reaction and Study upvote use the actual server response fields', async () => {
  const responses = [
    { reacted: 'like', reactions: { like: 3 }, likes: 3 },
    { answer: { id: 'reply', upvotes: 4 } },
  ];
  global.fetch = (_url, request) => {
    assert.equal(request.method, 'POST');
    return json(responses.shift());
  };
  assert.equal((await apiClient.reactPost('p', 'like')).reacted, 'like');
  assert.equal((await apiClient.upvoteDoubtAnswer('d', 'reply')).answer.upvotes, 4);
});

test('bookmark save and unsave are optimistic and a rapid toggle sends only necessary writes', async () => {
  const intents = createToggleIntents();
  const first = deferred();
  let saved = false;
  let calls = 0;
  global.fetch = () => ++calls === 1 ? first.promise : json({ bookmarked: false });
  const options = { current: false, owns: () => true, paint: (value) => { saved = value; },
    send: async () => (await apiClient.toggleBookmark('p')).bookmarked, failed: assert.fail };
  const pending = intents.change('p', (value) => !value, options);
  assert.equal(saved, true);
  intents.change('p', (value) => !value, options);
  assert.equal(saved, false);
  assert.equal(calls, 1);
  first.resolve(json({ bookmarked: true }));
  await pending;
  assert.equal(saved, false);
  assert.equal(calls, 2);
});

test('bookmark failure rolls back and does not send a duplicate toggle', async () => {
  const intents = createToggleIntents();
  let saved = false;
  let calls = 0;
  let errors = 0;
  global.fetch = () => { calls++; return json({}, 429); };
  await intents.change('p', (value) => !value, { current: false, owns: () => true,
    paint: (value) => { saved = value; }, send: async () => (await apiClient.toggleBookmark('p')).bookmarked,
    failed: () => { errors++; } });
  assert.equal(saved, false);
  assert.equal(calls, 1);
  assert.equal(errors, 1);
});

test('late bookmark failure has no rollback or warning after account invalidation', async () => {
  const intents = createToggleIntents();
  const response = deferred();
  const owner = sessionBoundary.capture();
  const values = [];
  const result = intents.change('p', (value) => !value, {
    current: false, owns: () => !owner.signal.aborted, paint: (value) => values.push(value),
    send: () => response.promise, failed: assert.fail,
  });
  sessionBoundary.identify('second');
  response.reject(new ApiError('old account', 429));
  await result;
  assert.deepEqual(values, [true]);
  assert.equal(intents.has('p'), false);
});

test('comment submission is single-flight, failure keeps the draft and one image is allowed per reply', async () => {
  const locks = createMutationLocks();
  const pending = deferred();
  let captured;
  global.fetch = (_url, request) => { captured = JSON.parse(request.body); return pending.promise; };
  const sent = { content: 'draft', isAnonymous: true, parentId: 'parent', mediaIds: ['asset'] };
  const write = () => apiClient.addComment('post', sent);
  const work = runOwnedSubmission(locks, 'reply:parent', write, () => {});
  assert.equal(await runOwnedSubmission(locks, 'reply:parent', assert.fail, assert.fail), undefined);
  assert.equal(validPostReply('parent', ['asset']), true);
  assert.equal(validPostReply('parent', ['asset', 'second']), false);
  assert.equal(validPostReply('parent', undefined, [{}, {}]), false);
  pending.resolve(json({}, 429));
  assert.equal(await work, undefined);
  assert.deepEqual(captured, sent);
  assert.equal(locks.has('reply:parent'), false);
});

test('successful submission preserves a newer draft', () => {
  assert.equal(clearSubmittedDraft('draft with edits', 'draft', ''), 'draft with edits');
  assert.equal(clearSubmittedDraft('draft', 'draft', ''), '');
  const attachment = { id: 'asset' };
  const replacement = [{ id: 'new-asset' }];
  assert.equal(clearSubmittedDraft(replacement, [attachment], []), replacement);
});

test('realtime-first confirmation merges nested comments by ID and never by identical text', () => {
  const root = { id: 'root', replies: [] };
  const socket = { id: 'server', content: 'same words', likes: 2, isAnonymous: true };
  const unrelated = { ...socket, id: 'different' };
  const fromSocket = insertConfirmedComment([root, unrelated], socket, 'root');
  const result = insertConfirmedComment(fromSocket, { ...socket, likes: 0, isOwnComment: true }, 'root');
  assert.deepEqual(ids(result[0].replies), ['server']);
  assert.equal(result[0].replies[0].likes, 2);
  assert.equal(findComment(result, 'server').isOwnComment, true);
  assert.equal(findComment(result, 'server').author, undefined);
  assert.equal(findComment(result, 'different'), unrelated);
});

for (const kind of ['doubt', 'answer', 'creative']) {
  test(kind + ' failure leaves the submitted draft available without a fake record', async () => {
    const locks = createMutationLocks();
    const errors = [];
    const draft = { title: 'Draft', content: 'Keep me', isAnonymous: true };
    const write = {
      doubt: () => apiClient.createDoubt({ ...draft, details: draft.content }),
      answer: () => apiClient.addDoubtAnswer('d', draft),
      creative: () => apiClient.createCreativeEntry({ ...draft, kind: 'Poetry' }),
    }[kind];
    let calls = 0;
    global.fetch = (_url, request) => {
      calls++;
      assert.equal(JSON.parse(request.body).isAnonymous, true);
      assert.equal(request.method, 'POST');
      return json({}, 422);
    };
    const result = await runOwnedSubmission(locks, kind, write, (error) => errors.push(error));
    assert.equal(result, undefined);
    assert.equal(calls, 1);
    assert.equal(errors.length, 1);
    assert.equal(locks.has(kind), false);
  });
}

test('realtime-first Study creation preserves the single newer server row', () => {
  const first = [{ id: 'doubt', answers: [{ id: 'answer', upvotes: 5 }] }];
  assert.equal(insertConfirmed(first, { id: 'doubt', answers: [] }, true), first);
  assert.equal(insertConfirmed(first[0].answers, { id: 'answer', upvotes: 0 }), first[0].answers);
});

test('a failed creative write can reuse the exact same ready media asset without upload', async () => {
  const draft = { mediaId: 'ready-r2-media', previewUrl: 'blob:preview' };
  const media = buildFunZoneMediaPayload(draft);
  const seen = [];
  global.fetch = (url, request) => {
    assert.match(new URL(url).pathname, /creative$/);
    seen.push(JSON.parse(request.body).mediaIds);
    return seen.length === 1 ? json({}, 422) : json({ entry: { id: 'entry' } });
  };
  const locks = createMutationLocks();
  const write = () => apiClient.createCreativeEntry({ kind: 'Photography', title: 'Campus', content: 'draft', isAnonymous: true, ...media });
  assert.equal(await runOwnedSubmission(locks, 'create', write, () => {}), undefined);
  assert.equal((await runOwnedSubmission(locks, 'create', write, assert.fail)).value.entry.id, 'entry');
  assert.deepEqual(seen, [['ready-r2-media'], ['ready-r2-media']]);
});

test('a pending Campus Battle vote suppresses repeat submission and reports denied eligibility', async () => {
  const locks = createMutationLocks();
  const response = deferred();
  const calls = [];
  global.fetch = (_url, request) => { calls.push(JSON.parse(request.body)); return response.promise; };
  const errors = [];
  const vote = runOwnedSubmission(locks, 'vote:one', () => apiClient.voteBattle('one', 'left'), (err) => errors.push(err));
  assert.equal(await runOwnedSubmission(locks, 'vote:one', assert.fail, assert.fail), undefined);
  assert.equal(calls.length, 1);
  response.resolve(json({}, 403));
  assert.equal(await vote, undefined);
  assert.equal(errors[0].status, 403);
});

test('notification read overlay applies to a single row and reverses when its request fails', async () => {
  const inbox = [{ id: 'first', read: false }, { id: 'other', read: false }];
  const empty = new Set();
  const pending = new Set(['first']);
  global.fetch = () => json({}, 429);
  assert.deepEqual(projectInbox(inbox, pending, empty, empty).map((item) => item.read), [true, false]);
  await assert.rejects(apiClient.markNotificationRead('first'), { status: 429 });
  pending.clear();
  assert.deepEqual(projectInbox(inbox, pending, empty, empty).map((item) => item.read), [false, false]);
});

test('mark-all projects its captured rows while a new notification stays unread', async () => {
  const pending = new Set(['one', 'two']);
  const inbox = [{ id: 'new', read: false }, { id: 'one', read: false }, { id: 'two', read: false }];
  const empty = new Set();
  global.fetch = (_url, request) => {
    assert.equal(request.method, 'POST');
    return json({ ok: true });
  };
  await apiClient.markAllNotificationsRead();
  assert.deepEqual(projectInbox(inbox, empty, pending, empty).map((item) => item.read), [false, true, true]);
});

test('failed clear does not discard rows and a confirmed clear masks stale responses', async () => {
  const inbox = [{ id: 'old', read: true }, { id: 'new', read: false }];
  const empty = new Set();
  global.fetch = () => json({}, 503);
  await assert.rejects(apiClient.clearNotifications(), { status: 503 });
  assert.deepEqual(ids(projectInbox(inbox, empty, empty, empty)), ['old', 'new']);
  assert.deepEqual(ids(projectInbox(inbox, empty, empty, new Set(['old']))), ['new']);
});


for (const outcome of ['success', 'rejected', 'ambiguous-present', 'ambiguous-absent', 'denied',
  'session', 'realtime', 'parent-deleted', 'post-deleted', 'unknown']) {
  test('reply deletion preserves concurrent state: ' + outcome, async () => {
    const { createReplyDeletions, withoutReplies, settleReplyDeletion } = compiled.exports;
    const hidden = createReplyDeletions();
    const other = post('unrelated');
    const reply = { id: 'r' };
    const parent = { id: 'parent', replies: [{ id: 'before' }, reply, { id: 'after' }] };
    let live = post('p', { comments: [parent] });
    const locks = createMutationLocks();
    const op = locks.begin('delete-reply:p:r', () => currentPostAccess().allows('p'));
    const response = deferred();
    let reads = 0, writes = 0;
    const owns = op.owns;
    hidden.hide('p', 'r');
    const work = settleReplyDeletion('r', owns, () => { writes++; return response.promise; }, async () => {
      reads++;
      if (outcome === 'unknown') throw Error('offline');
      return outcome === 'ambiguous-present' ? live : post('p');
    }, () => hidden.reveal('p', 'r'), () => { live = withoutReplies(live, new Set(['r'])); });
    assert.equal(locks.begin('delete-reply:p:r'), undefined);
    assert.deepEqual(ids(hidden.project(live).comments[0].replies), ['before', 'after']);
    const freshReply = { ...reply, likes: 5 };
    live = { ...live, likes: 9, bookmarked: true, comments: [
      { ...parent, replies: [{ id: 'before' }, freshReply, { id: 'sibling' }, { id: 'after' }] }, { id: 'new' }] };
    if (outcome === 'realtime') {
      locks.invalidate('delete-reply:p:r');
      live = withoutReplies(live, new Set(['r']));
    }
    if (outcome === 'parent-deleted') live = withoutReplies(live, new Set(['parent']));
    if (outcome === 'post-deleted') markPostDeleted('p');
    if (outcome === 'session') sessionBoundary.invalidate();
    if (outcome === 'success') response.resolve({});
    else if (outcome.startsWith('ambiguous') || outcome === 'unknown') response.reject(Error('timeout'));
    else response.reject(new ApiError('failure', outcome === 'denied' ? 403 : 422));
    const result = await work;
    op.release();
    assert.equal(writes, 1);
    assert.equal(reads, Number(outcome.startsWith('ambiguous') || outcome === 'unknown'));
    assert.equal(hidden.project(other), other);
    if (['post-deleted', 'session', 'realtime'].includes(outcome)) assert.equal(result, undefined);
    if (outcome === 'session') return;
    const projected = hidden.project(live);
    assert.equal(projected.likes, 9);
    assert.equal(projected.bookmarked, true);
    assert.equal(projected.comments.at(-1).id, 'new');
    if (outcome === 'parent-deleted') assert.deepEqual(ids(projected.comments), ['new']);
    else {
      const restored = ['rejected', 'ambiguous-present'].includes(outcome);
      assert.deepEqual(ids(projected.comments[0].replies),
        restored ? ['before', 'r', 'sibling', 'after'] : ['before', 'sibling', 'after']);
      if (restored) assert.equal(projected.comments[0].replies[1], freshReply);
    }
  });
}
