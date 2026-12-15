import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateDailyScore,
  dayIdAt,
  merkleRoot,
  rankRows,
  seasonForDay,
  sortDaily,
  sortSeason,
} from '../src/core.js';

test('daily valuation matches the six-pick leaderboard formula', () => {
  const score = calculateDailyScore(
    Array.from({ length: 6 }, () => ({ initialPrice: 10, finalPrice: 12 })),
  );
  assert.equal(score, 120);
});

test('daily ties use earliest lock and stable username ordering', () => {
  const sorted = sortDaily([
    { username: 'later', value: 100, lockedAt: 20 },
    { username: 'first', value: 100, lockedAt: 10 },
    { username: 'alpha', value: 100, lockedAt: 10 },
  ]);
  assert.deepEqual(sorted.map((row) => row.username), ['alpha', 'first', 'later']);
});

test('season ties use username and ranks are one-based', () => {
  const sorted = sortSeason([
    { username: 'zeta', value: 200 },
    { username: 'alpha', value: 200 },
  ]);
  assert.deepEqual(rankRows(sorted).map((row) => [row.rank, row.username]), [
    [1, 'alpha'],
    [2, 'zeta'],
  ]);
});

test('Merkle roots are stable and commit to period, order, and content', () => {
  const entries = [{ rank: 1, username: 'player', score: 100 }];
  const root = merkleRoot('daily', 3, 1_700_000_000, entries);
  assert.equal(root.length, 32);
  assert.deepEqual(root, merkleRoot('daily', 3, 1_700_000_000, entries));
  assert.notDeepEqual(root, merkleRoot('daily', 4, 1_700_000_000, entries));
  assert.notDeepEqual(root, merkleRoot('daily', 3, 1_700_000_000, [...entries, { rank: 2 }]));
});

test('period calculations use the configured Solana genesis timestamp', () => {
  assert.equal(dayIdAt(1_700_086_399, 1_700_000_000, 86_400), 0);
  assert.equal(dayIdAt(1_700_086_400, 1_700_000_000, 86_400), 1);
  assert.equal(seasonForDay(29, 30), 1);
  assert.equal(seasonForDay(30, 30), 2);
  assert.throws(() => dayIdAt(1, 2, 86_400), /not started/);
});
