const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadAdminActions() {
  const filePath = path.resolve(__dirname, '../src/services/adminActions.ts');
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

const adminActions = loadAdminActions();

test('A01: explicit restore=false overrides missing parent directory row (never sends suspend=true)', () => {
  // Staff member absent from first 50 rows of parent studentDirectory
  assert.equal(adminActions.resolveExplicitSuspendState(false, undefined), false);
  assert.equal(adminActions.resolveExplicitSuspendState(true, undefined), true);
  // Missing explicit intent and missing row throws instead of guessing suspend=true
  assert.throws(() => adminActions.resolveExplicitSuspendState(undefined, undefined));
  // Present row fallback still works when explicit intent omitted
  assert.equal(adminActions.resolveExplicitSuspendState(undefined, { isSuspended: true }), false);
  assert.equal(adminActions.resolveExplicitSuspendState(undefined, { isSuspended: false }), true);
});

test('A05: shouldSurfaceAnnouncement restricts drafts to admins and deduplicates replays', () => {
  const seen = new Set();
  const draft = { id: 'a1', title: 'Secret Draft', status: 'DRAFT' };
  const pub = { id: 'a1', title: 'Campus Update', status: 'PUBLISHED' };

  // Non-admin never sees drafts
  assert.deepEqual(JSON.parse(JSON.stringify(adminActions.shouldSurfaceAnnouncement(draft, false, seen))), {
    show: false,
    reason: 'draft_restricted',
  });
  // Admin sees draft update once
  assert.deepEqual(JSON.parse(JSON.stringify(adminActions.shouldSurfaceAnnouncement(draft, true, seen))), {
    show: true,
    reason: 'admin_update',
  });
  // Duplicate draft suppressed
  assert.deepEqual(JSON.parse(JSON.stringify(adminActions.shouldSurfaceAnnouncement(draft, true, seen))), {
    show: false,
    reason: 'duplicate',
  });
  // Published announcement surfaces once without reshuffling feed
  assert.deepEqual(JSON.parse(JSON.stringify(adminActions.shouldSurfaceAnnouncement(pub, false, seen))), {
    show: true,
    reason: 'published',
  });
  assert.deepEqual(JSON.parse(JSON.stringify(adminActions.shouldSurfaceAnnouncement(pub, false, seen))), {
    show: false,
    reason: 'duplicate',
  });
  // Content-only edit (same title) MUST surface instead of being suppressed
  const edited = { id: 'a1', title: 'Campus Update', content: 'Updated room 302', status: 'PUBLISHED' };
  assert.deepEqual(JSON.parse(JSON.stringify(adminActions.shouldSurfaceAnnouncement(edited, false, seen))), {
    show: true,
    reason: 'published',
  });
});
