/**
 * One-off migration: convert the settled season leaderboards from
 * bankroll-inclusive totals into P&L.
 *
 * Season 1 ran for two days under the old convention, so every stored total
 * still carries two days of per-day bankroll base (2 × 100 = 200) that was
 * never subtracted. Strip that base once from both the monthly board and its
 * rank index so the numbers reflect net P&L.
 *
 * Targets (per season):
 *   seasonLb:{seasonId}    [{ username, value }]                  value          -= 200
 *   seasonRank:{seasonId}  { username: { rank, portfolioValue } }  portfolioValue -= 200
 *
 * Guarded by the `migration:seasonPnl:v1` marker so the subtractive change is
 * applied at most once.
 *
 * Usage:
 *   npm run migrateToNew
 *   npm run migrateToNew -- 1
 */

import { Redis } from '@upstash/redis';

// Two days of bankroll base (2 × 100) that the settled totals still include.
const EXCESS = 200;
const MARKER = 'migration:seasonPnl:v1';

const seasonArg = process.argv[2];
if (process.argv.length > 3 || (seasonArg && !/^[1-9]\d*$/.test(seasonArg))) {
  console.error('Usage: npm run migrateToNew [season-id]');
  process.exit(1);
}

for (const name of ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']) {
  if (!process.env[name]) {
    console.error(`Missing ${name} — run with the prod env vars loaded.`);
    process.exit(1);
  }
}

const redis = Redis.fromEnv();

async function scan(pattern) {
  let cursor = '0';
  const keys = [];
  do {
    const result = await redis.scan(cursor, { match: pattern, count: 500 });
    cursor = result[0];
    keys.push(...result[1]);
  } while (cursor !== '0');
  return keys;
}

if (await redis.get(MARKER)) {
  console.log(`Marker ${MARKER} already set — migration already applied. Nothing to do.`);
  process.exit(0);
}

const seasonIds = seasonArg
  ? [Number(seasonArg)]
  : (await scan('seasonLb:*'))
    .map((key) => Number(key.slice('seasonLb:'.length)))
    .sort((a, b) => a - b);

if (seasonIds.length === 0) {
  throw new Error('No season leaderboards found in Redis.');
}

for (const seasonId of seasonIds) {
  if (!Number.isSafeInteger(seasonId) || seasonId < 1) {
    throw new Error(`Invalid season ID: ${seasonId}`);
  }

  // Monthly leaderboard: shift every value by -EXCESS.
  const board = await redis.get(`seasonLb:${seasonId}`);
  if (!Array.isArray(board)) {
    throw new Error(`Season leaderboard seasonLb:${seasonId} was not found or is invalid.`);
  }
  const migrated = board.map((row, index) => {
    if (
      !row ||
      typeof row.username !== 'string' ||
      typeof row.value !== 'number' ||
      !Number.isFinite(row.value)
    ) {
      throw new Error(`Invalid row in seasonLb:${seasonId} at index ${index}.`);
    }
    return { ...row, value: row.value - EXCESS };
  });
  await redis.set(`seasonLb:${seasonId}`, migrated);

  // Rank index: shift every portfolioValue by -EXCESS, keep rank.
  const rankHash = await redis.hgetall(`seasonRank:${seasonId}`);
  const rankArgs = [];
  for (const [username, raw] of Object.entries(rankHash ?? {})) {
    const entry = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!entry || typeof entry.portfolioValue !== 'number' || !Number.isFinite(entry.portfolioValue)) {
      throw new Error(`Invalid seasonRank:${seasonId} entry for ${username}.`);
    }
    rankArgs.push(username, JSON.stringify({ rank: entry.rank, portfolioValue: entry.portfolioValue - EXCESS }));
  }
  const rankCount = rankArgs.length / 2;
  if (rankCount > 0) {
    const written = await redis.eval(
      `
        redis.call('DEL', KEYS[1])
        for i = 1, #ARGV, 2 do
          redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 1])
        end
        return redis.call('HLEN', KEYS[1])
      `,
      [`seasonRank:${seasonId}`],
      rankArgs,
    );
    if (Number(written) !== rankCount) {
      throw new Error(`Could not verify seasonRank:${seasonId} (${written}/${rankCount}).`);
    }
  }

  console.log(`Migrated season ${seasonId}: ${migrated.length} board row(s), ${rankCount} rank entry(ies).`);
}

await redis.set(MARKER, new Date().toISOString());
console.log(`Done. Marker ${MARKER} set.`);
