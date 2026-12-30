const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function loadTsModule(relPath) {
  const full = path.join(ROOT, relPath);
  const src = fs.readFileSync(full, 'utf8');
  const ts = require('typescript');
  const out = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', out.outputText);
  fn(require, mod, mod.exports);
  return mod.exports;
}

test('REVIEW-11B.1 Item 07: role-, route-, and visibility-aware reconnect recovery policy', () => {
  const { planReconnectRecovery } = loadTsModule('src/services/realtimeRecoveryPolicy.ts');

  // Hidden tab defers everything
  const hidden = planReconnectRecovery({
    role: 'student',
    activeSection: 'home',
    activeChatId: 'c1',
    isHidden: true,
    funZoneLoaded: true,
    studyHubLoaded: true,
  });
  assert.equal(hidden.deferred, true);
  assert.equal(hidden.notifications, false);
  assert.equal(hidden.communities, false);
  assert.equal(hidden.feedHead, false);
  assert.equal(hidden.activeChat, false);
  assert.equal(hidden.saved, false);

  // Super Admin skips student feed and communities
  const superAdmin = planReconnectRecovery({
    role: 'super_admin',
    activeSection: 'admin',
    activeChatId: null,
    isHidden: false,
    funZoneLoaded: false,
    studyHubLoaded: false,
  });
  assert.equal(superAdmin.feedHead, false);
  assert.equal(superAdmin.communities, false);
  assert.equal(superAdmin.notifications, true);

  // Admin on admin portal skips student feed; Admin on home recovers home
  const adminPortal = planReconnectRecovery({
    role: 'admin',
    activeSection: 'admin',
    activeChatId: null,
    isHidden: false,
    funZoneLoaded: false,
    studyHubLoaded: false,
  });
  assert.equal(adminPortal.feedHead, false);
  assert.equal(adminPortal.notifications, true);

  const adminHome = planReconnectRecovery({
    role: 'admin',
    activeSection: 'home',
    activeChatId: null,
    isHidden: false,
    funZoneLoaded: false,
    studyHubLoaded: false,
  });
  assert.equal(adminHome.feedHead, true);
  assert.equal(adminHome.communities, true);
  assert.equal(adminHome.notifications, true);

  // Student on Chat prioritizes active chat + membership, skips heavy Home feed
  const studentChat = planReconnectRecovery({
    role: 'student',
    activeSection: 'communities',
    activeChatId: 'comm-1',
    isHidden: false,
    funZoneLoaded: true,
    studyHubLoaded: true,
  });
  assert.equal(studentChat.activeChat, true);
  assert.equal(studentChat.communities, true);
  assert.equal(studentChat.notifications, true);
  assert.equal(studentChat.feedHead, false);
  assert.equal(studentChat.funZone, false);

  // Student on Study Hub skips Home feed & Fun Zone
  const studentStudy = planReconnectRecovery({
    role: 'student',
    activeSection: 'study-hub',
    activeChatId: null,
    isHidden: false,
    funZoneLoaded: true,
    studyHubLoaded: true,
  });
  assert.equal(studentStudy.studyHub, true);
  assert.equal(studentStudy.feedHead, false);
  assert.equal(studentStudy.funZone, false);

  // Student on Profile recovers saved collection
  const studentProfile = planReconnectRecovery({
    role: 'student',
    activeSection: 'profile',
    activeChatId: null,
    isHidden: false,
    funZoneLoaded: false,
    studyHubLoaded: false,
  });
  assert.equal(studentProfile.saved, true);
  assert.equal(studentProfile.feedHead, false);
});

test('REVIEW-11B.1 Item 01: teammate UI LayoutGroup isolation integrated across pages', () => {
  const study = fs.readFileSync(path.join(ROOT, 'src/features/study-hub/StudyHubPage.tsx'), 'utf8');
  const fun = fs.readFileSync(path.join(ROOT, 'src/features/fun-zone/FunZonePage.tsx'), 'utf8');
  const home = fs.readFileSync(path.join(ROOT, 'src/pages/HomePage.tsx'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

  assert.match(study, /<LayoutGroup id="studyhub-tabs">/);
  assert.match(fun, /<LayoutGroup id="funzone-tabs">/);
  assert.match(home, /const HomeFeedTabBar/);
  assert.match(app, /const seededPosts = cachedPosts\.length > 0/);
});

test('REVIEW-11B.1 Item 08: Super Admin lazy-loads Fun Zone queue & student directory', () => {
  const sa = fs.readFileSync(path.join(ROOT, 'src/pages/SuperAdminConsole.tsx'), 'utf8');
  assert.match(sa, /if \(activeModule === 'fun-zone'\)\s*\{\s*void loadFunZoneQueue\(\);/);
  assert.match(sa, /if \(activeModule !== 'staff' && activeModule !== 'communities'\)\s*\{\s*setDirectoryLoading\(false\);\s*return;/);
});

test('REVIEW-11B.1 Item 09: HEIC MIME normalization applied end-to-end across api.ts & pickers', () => {
  const apiSrc = fs.readFileSync(path.join(ROOT, 'src/services/api.ts'), 'utf8');
  assert.match(apiSrc, /const normalizedMime = normalizeUploadMimeType\(file\.name, file\.type\);/);
  assert.match(apiSrc, /const isImageUpload = normalizedMime\.startsWith\('image\/'\);/);
  assert.match(apiSrc, /xhr\.setRequestHeader\('Content-Type', normalizedMime\);/);
  assert.doesNotMatch(apiSrc, /const isImageUpload = file\.type\.startsWith\('image\/'\);/);

  for (const rel of [
    'src/components/chat/ChatComposer.tsx',
    'src/components/media/MediaAttachmentPicker.tsx',
    'src/pages/PostDetailPage.tsx',
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotMatch(src, /previewUrl:\s*file\.type\.startsWith\('image\/'\)\s*\?/);
  }
});
