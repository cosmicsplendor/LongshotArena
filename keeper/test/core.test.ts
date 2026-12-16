import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateDailyScore,
  dayIdAt,
  merkleRoot,
  pickNearestSample,
  rankRows,
  seasonForDay,
  sortDaily,
  sortSeason,
} from '../src/core.js';

test('daily score is the P&L of the six-pick lineup against the virtual bankroll', () => {
  const score = calculateDailyScore(
    Array.from({ length: 6 }, () => ({ initialPrice: 10, finalPrice: 12 })),
  );
  // 6 * (1000 / 6) * (12 / 10) = 1200 total, minus the 1000 bankroll = 200 P&L.
  assert.ok(Math.abs(score - 200) < 1e-9, `expected ~200 P&L, got ${score}`);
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

test('historical price selection picks the nearest hourly sample', () => {
  const boundary = 1_700_086_400;
  const nearest = pickNearestSample([
    [(boundary - 3_600) * 1_000, 10],
    [(boundary - 1_800) * 1_000, 11],
  ], boundary);
  assert.equal(nearest.price, 11);
  assert.equal(nearest.timestamp, boundary - 1_800);
});

test('historical sampling picks the point nearest the day boundary', () => {
  const boundary = 1_700_000_000;
  const points: Array<[number, number]> = [
    [(boundary - 600) * 1000, 10],
    [(boundary - 300) * 1000, 11],
    [(boundary + 300) * 1000, 12],
    [(boundary + 600) * 1000, 13],
  ];
  assert.deepEqual(pickNearestSample(points, boundary), { timestamp: boundary - 300, price: 11 });
  assert.deepEqual(pickNearestSample([...points].reverse(), boundary), {
    timestamp: boundary + 300,
    price: 12,
  });
});

test('historical sampling normalizes millisecond and second timestamps', () => {
  const target = 1_700_000_000;
  assert.deepEqual(pickNearestSample([[target * 1000, 5]], target), { timestamp: target, price: 5 });
  assert.deepEqual(pickNearestSample([[target, 5]], target), { timestamp: target, price: 5 });
});

test('historical sampling ignores unusable points and fails when none remain', () => {
  assert.deepEqual(pickNearestSample([[1_700_000_000_000, 0], [1_700_000_060_000, 7]], 1_700_000_000), {
    timestamp: 1_700_000_060,
    price: 7,
  });
  assert.throws(() => pickNearestSample([], 1_700_000_000), /No usable/);
  assert.throws(() => pickNearestSample([[1_700_000_000_000, -1]], 1_700_000_000), /No usable/);
});
