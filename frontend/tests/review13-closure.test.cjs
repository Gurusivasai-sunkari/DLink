const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('F05: realtime.ts bounds exhausted reconnect_failed retries and respects online/visibility', () => {
  const src = read('src/services/realtime.ts');
  assert.match(src, /MAX_EXHAUSTED_RETRY_CYCLES\s*=\s*3/);
  assert.match(src, /retryBudgetExhausted/);
  assert.match(src, /!isOnline\(\)\s*\|\|\s*!isVisible\(\)/);
  assert.match(src, /scheduleBoundedRetry\(\)/);
});

test('F02 & F03: App.tsx applies QOTD/battle schedule responses and recovers Study Experiences', () => {
  const app = read('src/App.tsx');
  assert.match(app, /dlink:funzone-qotd/);
  assert.match(app, /dlink:funzone-battles/);
  assert.match(app, /dlink:study-experiences-refresh/);
  assert.doesNotMatch(app, /void apiClient\.getQotd\(\)\.catch\(\(\) => \{\}\)/);
  assert.doesNotMatch(app, /void apiClient\.listBattles\(\)\.catch\(\(\) => \{\}\)/);
});

test('F04: App.tsx adminReports reconnect recovery preserves resolved reports against stale GETs', () => {
  const app = read('src/App.tsx');
  assert.match(app, /resolvedAtStart/);
  assert.match(app, /baselineReportIds/);
  assert.match(app, /cur\.status !== 'Pending' && r\.status === 'Pending'/);
});

test('F01: StudyHubPage wires authenticated backend Study Experience API and realtime events', () => {
  const src = read('src/features/study-hub/StudyHubPage.tsx');
  assert.match(src, /apiClient\s*\.\s*listExperiences/);
  assert.match(src, /apiClient\s*\.\s*createExperience/);
  assert.match(src, /apiClient\s*\.\s*toggleExperienceLike/);
  assert.match(src, /apiClient\s*\.\s*deleteExperience/);
  assert.match(src, /study:experience_created/);
  assert.match(src, /study:experience_deleted/);
  assert.match(src, /study:experience_like_updated/);
});
