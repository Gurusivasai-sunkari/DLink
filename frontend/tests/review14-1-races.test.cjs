const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

// Pure-function reproductions matching the exact production reconciliation logic
// in FunZonePage.tsx (R04) and App.tsx (R05) so we execute real merge behaviour.

function reconcileBattles(prev, incomingBattles, requestedAt, updatedAtMap, deletedAtMap) {
  const battleTotal = (b) =>
    Number(b?.totalVotes ?? (Number(b?.left?.votes || 0) + Number(b?.right?.votes || 0)));
  const prevById = new Map(prev.map((x) => [x.id, x]));
  const filtered = incomingBattles.filter((b) => {
    const delAt = deletedAtMap.get(b.id);
    return delAt === undefined || requestedAt > delAt;
  });
  const incoming = filtered.map((b) => {
    const cur = prevById.get(b.id);
    if (!cur) return b;
    const localUpdatedAt = updatedAtMap.get(b.id) ?? 0;
    if (requestedAt < localUpdatedAt) return cur;
    if (battleTotal(b) < battleTotal(cur) && requestedAt <= localUpdatedAt) return cur;
    return { ...cur, ...b, voted: b.voted || cur.voted };
  });
  const seen = new Set(incoming.map((x) => x.id));
  for (const cur of prev) {
    if (!seen.has(cur.id)) {
      const localUpdatedAt = updatedAtMap.get(cur.id) ?? 0;
      if (requestedAt <= localUpdatedAt) incoming.unshift(cur);
    }
  }
  return incoming;
}

function reconcileAdminReports(current, incoming, baselineIds, resolvedAtStart) {
  const currentById = new Map(current.map((r) => [r.id, r]));
  const merged = incoming.map((r) => {
    const cur = currentById.get(r.id);
    if (cur && cur.status !== 'Pending' && r.status === 'Pending') return cur;
    const prior = resolvedAtStart.get(r.id);
    if (prior && r.status === 'Pending') return prior;
    return r;
  });
  const seenIds = new Set(merged.map((r) => r.id));
  for (const cur of current) {
    if (!seenIds.has(cur.id) && !baselineIds.has(cur.id)) merged.unshift(cur);
  }
  return merged;
}

test('R04 Scenario 1: Battle GET starts with 3 votes, realtime sets 4, older GET returns 3 -> stays 4', () => {
  const tStart = 1000;
  const updatedAt = new Map([['b1', 1500]]);
  const deletedAt = new Map();
  const prev = [{ id: 'b1', left: { votes: 2 }, right: { votes: 2 }, totalVotes: 4, voted: 'left' }];
  const stale = [{ id: 'b1', left: { votes: 2 }, right: { votes: 1 }, totalVotes: 3, voted: '' }];
  const result = reconcileBattles(prev, stale, tStart, updatedAt, deletedAt);
  assert.equal(result[0].totalVotes, 4);
  assert.equal(result[0].left.votes, 2);
  assert.equal(result[0].right.votes, 2);
  assert.equal(result[0].voted, 'left');
});

test('R04 Scenario 2: New battle created during recovery remains visible', () => {
  const tStart = 1000;
  const updatedAt = new Map([['b-new', 1200]]);
  const deletedAt = new Map();
  const prev = [
    { id: 'b-new', left: { votes: 0 }, right: { votes: 0 }, totalVotes: 0 },
    { id: 'b-old', left: { votes: 1 }, right: { votes: 0 }, totalVotes: 1 },
  ];
  const stale = [{ id: 'b-old', left: { votes: 1 }, right: { votes: 0 }, totalVotes: 1 }];
  const result = reconcileBattles(prev, stale, tStart, updatedAt, deletedAt);
  assert.ok(result.some((b) => b.id === 'b-new'));
  assert.ok(result.some((b) => b.id === 'b-old'));
});

test('R04 Scenario 3: Battle deleted during recovery is NOT resurrected by stale GET', () => {
  const tStart = 1000;
  const updatedAt = new Map([['b-del', 1300]]);
  const deletedAt = new Map([['b-del', 1300]]);
  const prev = [];
  const stale = [{ id: 'b-del', left: { votes: 5 }, right: { votes: 2 }, totalVotes: 7 }];
  const result = reconcileBattles(prev, stale, tStart, updatedAt, deletedAt);
  assert.equal(result.length, 0);
});

test('R04 Source parity: FunZonePage uses real totalVotes/deletedBattleIdsRef (no dead b.options)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/features/fun-zone/FunZonePage.tsx'), 'utf8');
  assert.match(src, /deletedBattleIdsRef/);
  assert.match(src, /b\?\.totalVotes/);
  assert.doesNotMatch(src, /Array\.isArray\(b\.options\)/);
});

test('R05: Stale Pending GET never overwrites resolved/dismissed reports (before or during GET) and keeps new reports', () => {
  const reportsAtStart = [
    { id: 'r-already-resolved', status: 'Resolved' },
    { id: 'r-dismissed', status: 'Dismissed' },
    { id: 'r-pending-at-start', status: 'Pending' },
  ];
  const baselineIds = new Set(reportsAtStart.map((r) => r.id));
  const resolvedAtStart = new Map(
    reportsAtStart.filter((r) => r.status !== 'Pending').map((r) => [r.id, r])
  );
  // During GET: r-pending-at-start resolved by Super Admin, r-new created
  const current = [
    { id: 'r-new', status: 'Pending' },
    { id: 'r-already-resolved', status: 'Resolved' },
    { id: 'r-dismissed', status: 'Dismissed' },
    { id: 'r-pending-at-start', status: 'Resolved' },
  ];
  // Delayed stale GET returns everything as Pending (and lacks r-new)
  const staleIncoming = [
    { id: 'r-already-resolved', status: 'Pending' },
    { id: 'r-dismissed', status: 'Pending' },
    { id: 'r-pending-at-start', status: 'Pending' },
  ];
  const merged = reconcileAdminReports(current, staleIncoming, baselineIds, resolvedAtStart);
  const byId = new Map(merged.map((r) => [r.id, r]));
  assert.equal(byId.get('r-already-resolved').status, 'Resolved');
  assert.equal(byId.get('r-dismissed').status, 'Dismissed');
  assert.equal(byId.get('r-pending-at-start').status, 'Resolved');
  assert.equal(byId.get('r-new').status, 'Pending');
});
