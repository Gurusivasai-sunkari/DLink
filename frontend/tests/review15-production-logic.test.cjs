const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function loadRealProductionModule(relPath) {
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
    console, Date, Math, Number, String, Boolean, Array, Object, Map, Set, JSON, Error, RegExp,
  });
  fn(mod.exports, () => { throw new Error('Unexpected require'); }, mod);
  return mod.exports;
}

const {
  applyExperienceReplyDelta,
  captureLikeRollbackTarget,
  mergeExperienceReply,
  reconcileExperiencesWithVisibility,
} = loadRealProductionModule('src/services/studyReconciliation.ts');

test('F02: reconcileExperiencesWithVisibility drops deleted deep items and retains verified deep items', () => {
  const current = [
    { id: 'h1', replyCount: 1, isOwn: true },
    { id: 'deep-keep', replyCount: 2, isOwn: false },
    { id: 'deep-del', replyCount: 0, isOwn: false },
  ];
  const head = [{ id: 'h1', replyCount: 1, isOwn: false }];
  const visibleDeep = new Set(['deep-keep']);
  const merged = reconcileExperiencesWithVisibility(
    current, head, visibleDeep, { h1: 3, 'deep-keep': 4 }, 'viewer-1',
  );
  assert.deepEqual(merged.map((x) => x.id), ['h1', 'deep-keep']);
  assert.equal(merged[0].isOwn, true);
  assert.equal(merged[0].replyCount, 3);
  assert.equal(merged[1].replyCount, 4);
});

test('F03 & F04: mergeExperienceReply preserves isOwn=true when Socket event arrives before HTTP response', () => {
  // Socket event arrives first with isOwn=false
  const afterSocket = mergeExperienceReply([], {
    id: 'rep-1', experienceId: 'exp-1', content: 'Anon tip', isAnonymous: true, isOwn: false, createdAt: '2026-12-31T00:00:00Z',
  });
  assert.equal(afterSocket.added, true);
  assert.equal(afterSocket.replies[0].isOwn, false);

  // HTTP response arrives second with isOwn=true
  const afterHttp = mergeExperienceReply(afterSocket.replies, {
    id: 'rep-1', experienceId: 'exp-1', content: 'Anon tip', isAnonymous: true, isOwn: true, createdAt: '2026-12-31T00:00:00Z',
  });
  assert.equal(afterHttp.added, false);
  assert.equal(afterHttp.replies.length, 1);
  assert.equal(afterHttp.replies[0].isOwn, true);
  assert.equal(afterHttp.replies[0].author, undefined);
});

test('F03: applyExperienceReplyDelta prevents negative counts', () => {
  const list = [{ id: 'e1', replyCount: 0 }];
  const dec = applyExperienceReplyDelta(list, 'e1', -1);
  assert.equal(dec[0].replyCount, 0);
  const inc = applyExperienceReplyDelta(dec, 'e1', 1);
  assert.equal(inc[0].replyCount, 1);
});

test('F08: captureLikeRollbackTarget preserves deep-linked experience outside loaded list (likes=17, likedByMe=true)', () => {
  const list = [{ id: 'other', likes: 2, likedByMe: false }];
  const selected = { id: 'deep-link-exp', likes: 17, likedByMe: true };
  const target = captureLikeRollbackTarget('deep-link-exp', list, selected);
  assert.equal(target.likes, 17);
  assert.equal(target.likedByMe, true);
});
