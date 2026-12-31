const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const ts = require('typescript');

function loadTsModule(relPath) {
  const abs = path.resolve(__dirname, '..', relPath);
  const src = fs.readFileSync(abs, 'utf8');
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const dir = path.dirname(abs);
  const customRequire = (spec) => {
    if (spec.startsWith('.')) {
      const candidate = path.resolve(dir, spec + (spec.endsWith('.ts') ? '' : '.ts'));
      if (fs.existsSync(candidate)) {
        return loadTsModule(path.relative(path.resolve(__dirname, '..'), candidate));
      }
    }
    return require(spec);
  };
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', outputText);
  fn(mod.exports, customRequire, mod, abs, dir);
  return mod.exports;
}

const { mapBackendOpenMic } = loadTsModule('src/services/mappers.ts');
const { createExperienceLikeSequencer } = loadTsModule('src/services/studyReconciliation.ts');

test('F03: mapBackendOpenMic preserves reactions and myReaction from backend payload', () => {
  const hydrated = mapBackendOpenMic({
    id: 'cr-1',
    title: 'Sunset Shot',
    type: 'Photography',
    authorLabel: 'Aarav',
    isAnonymous: false,
    caption: 'Golden hour at SRM AP',
    likes: 7,
    likedByMe: false,
    reactions: { laugh: 2, fire: 4, skull: 1 },
    myReaction: 'fire',
    createdAt: '2026-12-01T12:00:00Z',
  });
  assert.deepEqual(hydrated.reactions, { laugh: 2, fire: 4, skull: 1 });
  assert.equal(hydrated.myReaction, 'fire');

  const legacyFallback = mapBackendOpenMic({
    id: 'cr-2',
    title: 'Legacy Entry',
    type: 'Poetry',
    authorLabel: 'Anonymous Student',
    isAnonymous: true,
    caption: 'Lines from the library',
    likes: 3,
    likedByMe: true,
    createdAt: '2026-12-01T12:00:00Z',
  });
  assert.deepEqual(legacyFallback.reactions, { laugh: 3, fire: 0, skull: 0 });
  assert.equal(legacyFallback.myReaction, 'laugh');
});

test('F09: createExperienceLikeSequencer.settle releases tracking across 5,000 mutations', () => {
  const seq = createExperienceLikeSequencer();
  for (let i = 0; i < 5000; i += 1) {
    const id = `exp-${i}`;
    const tok = seq.next(id);
    assert.equal(seq.isLatest(id, tok), true);
    seq.settle(id, tok);
  }
  assert.equal(seq.trackingSize(), 0);

  // Overlapping tokens for same item: older settle must NOT delete newer active token
  const t1 = seq.next('exp-overlap');
  const t2 = seq.next('exp-overlap');
  assert.equal(seq.trackingSize(), 2); // latestTokenByExp (1) + pendingCountByExp (1)
  seq.settle('exp-overlap', t1);
  assert.equal(seq.trackingSize(), 2);
  assert.equal(seq.isLatest('exp-overlap', t2), true);
  seq.settle('exp-overlap', t2);
  assert.equal(seq.trackingSize(), 0);
});

test('F01: FunZonePage makes handleReportQotd targetType mandatory and passes DailyQuestionReply explicitly', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../src/features/fun-zone/FunZonePage.tsx'), 'utf8');
  assert.match(
    src,
    /const handleReportQotd = \([\s\S]*?targetType:\s*'DailyQuestionResponse'\s*\|\s*'DailyQuestionReply',?\s*\)\s*=>/
  );
  assert.doesNotMatch(
    src,
    /targetType:\s*'DailyQuestionResponse'\s*\|\s*'DailyQuestionReply'\s*=\s*'DailyQuestionResponse'/
  );
  assert.match(src, /handleReportQotd\(\s*ans\.id,\s*ans\.text,\s*ans\.isAnonymous,\s*'DailyQuestionResponse'\s*\)/);
  assert.match(src, /handleReportQotd\(\s*rep\.id,\s*rep\.text,\s*rep\.isAnonymous,\s*'DailyQuestionReply'\s*\)/);
});

test('F02: FunZonePage guards legacy onToggleOpenMicLike behind !hasBackend', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../src/features/fun-zone/FunZonePage.tsx'), 'utf8');
  const calls = src.match(/onToggleOpenMicLike\(/g) || [];
  assert.ok(calls.length >= 3, `Expected at least 3 onToggleOpenMicLike call sites, got ${calls.length}`);
  const guarded = src.match(/if\s*\(\s*!hasBackend\b[^\n]*\)\s*\{\s*onToggleOpenMicLike\(/g) || [];
  assert.equal(guarded.length, calls.length, 'Every onToggleOpenMicLike call must be guarded with !hasBackend');
});

test('F04: Reaction rollback does not restore whole array snapshots in FunZonePage or App.tsx', () => {
  const fz = fs.readFileSync(path.resolve(__dirname, '../src/features/fun-zone/FunZonePage.tsx'), 'utf8');
  const app = fs.readFileSync(path.resolve(__dirname, '../src/App.tsx'), 'utf8');
  assert.doesNotMatch(fz, /setQotdAnswers\(prevSnapshot\)/);
  assert.doesNotMatch(app, /setOpenMic\(prevSnapshot\)/);
});
