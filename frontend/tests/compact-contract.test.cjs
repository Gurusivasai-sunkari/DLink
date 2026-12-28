const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const ts = require('typescript');

function loadMappers() {
  const file = path.join(__dirname, '..', 'src', 'services', 'mappers.ts');
  const source = fs.readFileSync(file, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', outputText);
  fn((spec) => {
    if (spec === './media') return { normalizeMediaUrl: (u) => u };
    return {};
  }, mod, mod.exports);
  return mod.exports;
}

test('mapBackendPost achieves full v1 vs compact v2 contract parity', () => {
  const { mapBackendPost } = loadMappers();
  const base = {
    id: 'post-parity-1',
    category: 'campus_voice',
    isAnonymous: false,
    isArchived: false,
    isOwnPost: false,
    author: { id: 'u1', displayName: 'Alice', handle: '@alice', department: 'CSE', year: '3 Year' },
    title: 'Parity Title',
    content: 'Parity body',
    imageUrls: [],
    attachments: [],
    tags: ['campus'],
    bookmarked: true,
    poll: { question: 'Q?', options: [{ id: 'a', text: 'A', votes: 3, percentage: 100 }], totalVotes: 3, myVote: 'a' },
    createdAt: '2026-12-28T08:00:00+00:00',
    comments: [
      { id: 'c1', postId: 'post-parity-1', isAnonymous: false, isOwnComment: false, content: 'Nice!', likes: 1, likedByMe: false, createdAt: '2026-12-28T08:01:00+00:00', replies: [] },
    ],
    moderationStatus: 'PUBLISHED',
  };

  const fullMapped = mapBackendPost({
    ...base,
    reactions: [
      { userId: 'u1', type: 'love' },
      { userId: 'u2', type: 'fire' },
      { userId: 'u3', type: 'love' },
    ],
  }, 'u2');

  const compactMapped = mapBackendPost({
    ...base,
    responseVersion: 2,
    reactionCounts: { love: 2, fire: 1 },
    likes: 3,
    myReaction: 'fire',
    commentCount: 80,
    replyCount: 12,
  }, 'u2');

  assert.equal(compactMapped.likes, fullMapped.likes);
  assert.deepEqual(compactMapped.reactions, fullMapped.reactions);
  assert.equal(compactMapped.myReaction, fullMapped.myReaction);
  assert.equal(compactMapped.likedByMe, fullMapped.likedByMe);
  assert.equal(compactMapped.bookmarked, fullMapped.bookmarked);
  assert.equal(compactMapped.isArchived, false);
  assert.equal(compactMapped.commentCount, 80);
  assert.equal(compactMapped.replyCount, 12);
});
