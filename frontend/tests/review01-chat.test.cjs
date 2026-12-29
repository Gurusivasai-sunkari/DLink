const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadCommunityChat() {
  const filePath = path.resolve(__dirname, '../src/services/communityChat.ts');
  const source = fs.readFileSync(filePath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const exports = {};
  const sandbox = { module: { exports }, exports };
  vm.runInNewContext(transpiled, sandbox, { filename: filePath });
  return exports;
}

const chat = loadCommunityChat();

test('P01: clearDeletedChatMessage removes target and clears reply previews referencing it', () => {
  const prev = [
    { id: 'parent', communityId: 'c1', moderationStatus: 'published', text: 'secret' },
    { id: 'child', communityId: 'c1', moderationStatus: 'published', text: 'reply', replyTo: { id: 'parent', authorLabel: 'Alice', text: 'secret' } },
    { id: 'other', communityId: 'c1', moderationStatus: 'published', text: 'other', replyTo: { id: 'keep', authorLabel: 'Bob', text: 'safe' } },
  ];
  const next = chat.clearDeletedChatMessage(prev, 'parent');
  assert.equal(next[0].moderationStatus, 'removed');
  assert.equal(next[1].replyTo, undefined);
  assert.deepEqual(next[2].replyTo, { id: 'keep', authorLabel: 'Bob', text: 'safe' });
});

test('C01: identical foreign text never matches pending optimistic message', () => {
  const pendingOwn = {
    id: 'msg-tmp-1-abc',
    communityId: 'c1',
    isAnonymous: false,
    isOwnMessage: true,
    text: 'hello',
    moderationStatus: 'published',
    timestamp: 'Sending...',
  };
  const foreignIncoming = {
    id: 'srv-foreign-1',
    communityId: 'c1',
    isAnonymous: false,
    isOwnMessage: false,
    text: 'hello',
    moderationStatus: 'published',
    timestamp: 'Just now',
  };

  const afterForeign = chat.applyIncomingChatMessage([pendingOwn], foreignIncoming);
  assert.equal(afterForeign.length, 2);
  assert.equal(afterForeign[0].id, 'msg-tmp-1-abc');
  assert.equal(afterForeign[0].isOwnMessage, true);
  assert.equal(afterForeign[1].id, 'srv-foreign-1');
  assert.equal(afterForeign[1].isOwnMessage, false);

  // Own ACK arrives later -> reconciles only pendingOwn, leaving foreign untouched
  const afterAck = chat.reconcileSentChatAck(afterForeign, 'msg-tmp-1-abc', {
    id: 'srv-own-1',
    isOwnMessage: true,
    heldForReview: false,
  });
  assert.equal(afterAck.length, 2);
  assert.equal(afterAck.find((m) => m.id === 'srv-own-1').isOwnMessage, true);
  assert.equal(afterAck.find((m) => m.id === 'srv-foreign-1').isOwnMessage, false);
});

test('C01: anonymous message ACK arriving after broadcast promotes server row to own', () => {
  const pendingAnon = {
    id: 'msg-tmp-2-xyz',
    communityId: 'c1',
    isAnonymous: true,
    isOwnMessage: true,
    text: '',
    attachments: [{ id: 'a1' }],
    moderationStatus: 'published',
    timestamp: 'Sending...',
  };
  // Shared broadcast for anonymous message has no author => isOwnMessage: false initially
  const anonBroadcast = {
    id: 'srv-anon-9',
    communityId: 'c1',
    isAnonymous: true,
    isOwnMessage: false,
    text: '',
    attachments: [{ id: 'a1' }],
    moderationStatus: 'published',
    timestamp: 'Just now',
  };

  const afterBroadcast = chat.applyIncomingChatMessage([pendingAnon], anonBroadcast);
  assert.equal(afterBroadcast.length, 2);
  assert.equal(afterBroadcast.find((m) => m.id === 'srv-anon-9').isOwnMessage, false);

  const afterAck = chat.reconcileSentChatAck(afterBroadcast, 'msg-tmp-2-xyz', {
    id: 'srv-anon-9',
    isOwnMessage: true,
    heldForReview: false,
  });
  assert.equal(afterAck.length, 1);
  assert.equal(afterAck[0].id, 'srv-anon-9');
  assert.equal(afterAck[0].isOwnMessage, true);
});

test('C02: heldForReview marks message pending_review for both initial and deduplicated ACK', () => {
  const pending = [
    { id: 'msg-tmp-3', communityId: 'c1', isOwnMessage: true, moderationStatus: 'published', timestamp: 'Sending...' },
  ];
  const initial = chat.reconcileSentChatAck(pending, 'msg-tmp-3', {
    id: 'srv-held-1',
    isOwnMessage: true,
    heldForReview: true,
  });
  assert.equal(initial[0].moderationStatus, 'pending_review');
  assert.equal(initial[0].timestamp, 'Pending review');

  const dedup = chat.reconcileSentChatAck(pending, 'msg-tmp-3', {
    id: 'srv-held-1',
    isOwnMessage: true,
    heldForReview: true,
    deduplicated: true,
  });
  assert.equal(dedup[0].moderationStatus, 'pending_review');
  assert.equal(dedup[0].timestamp, 'Pending review');
});

test('C03: mergeChatReactionCounts ignores stale revisions and merges distinct emojis monotonically', () => {
  // Newer revision arrives first (e.g. from worker 2)
  const afterNewer = chat.mergeChatReactionCounts({ '👍': 1 }, { '👍': 2 }, 1, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(afterNewer)), { reactions: { '👍': 2 }, reactionRevision: 2 });

  // Stale revision arrives later (e.g. from worker 1) -> ignored
  const afterStale = chat.mergeChatReactionCounts(afterNewer.reactions, { '👍': 1 }, afterNewer.reactionRevision, 1);
  assert.equal(afterStale, null);

  // Concurrent distinct emoji increment without losing either count
  const merged = chat.mergeChatReactionCounts({ '👍': 2 }, { '👍': 1, '❤️': 1 }, 2, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(merged)), { reactions: { '👍': 2, '❤️': 1 }, reactionRevision: 3 });
});

test('C03: per-room trim preserves active room messages and optimistic items', () => {
  const roomA = Array.from({ length: 10 }, (_, i) => ({
    id: `a-${i}`,
    communityId: 'roomA',
    isOwnMessage: false,
  }));
  const pendingB = { id: 'msg-tmp-b', communityId: 'roomB', isOwnMessage: true };
  const roomB = Array.from({ length: 300 }, (_, i) => ({
    id: `b-${i}`,
    communityId: 'roomB',
    isOwnMessage: false,
  }));

  const next = chat.applyIncomingChatMessage(
    [...roomA, pendingB, ...roomB],
    { id: 'b-300', communityId: 'roomB', isOwnMessage: false },
    300
  );
  // All 10 messages from roomA survive untouched
  assert.equal(next.filter((m) => m.communityId === 'roomA').length, 10);
  // Pending optimistic item in roomB survives
  assert.equal(next.some((m) => m.id === 'msg-tmp-b'), true);
  // roomB capped at 300 total (299 settled + 1 pending)
  assert.equal(next.filter((m) => m.communityId === 'roomB').length, 300);
  assert.equal(next.some((m) => m.id === 'b-300'), true);
  assert.equal(next.some((m) => m.id === 'b-0'), false);
});
