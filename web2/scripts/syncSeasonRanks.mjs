/**
 * Rebuild the per-season username -> { rank, portfolioValue } Redis hashes
 * from the persisted season leaderboards.
 *
 * Usage:
 *   npm run syncSeasonRanks
 *   npm run syncSeasonRanks -- 3
 */

import { Redis } from '@upstash/redis';

const seasonArg = process.argv[2];
if (process.argv.length > 3 || (seasonArg && !/^[1-9]\d*$/.test(seasonArg))) {
  console.error('Usage: npm run syncSeasonRanks [season-id]');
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

  const board = await redis.get(`seasonLb:${seasonId}`);
  if (!Array.isArray(board)) {
    throw new Error(`Season leaderboard seasonLb:${seasonId} was not found or is invalid.`);
  }

  const usernames = new Set();
  const hashArgs = [];
  for (const [index, row] of board.entries()) {
    if (
      !row ||
      typeof row.username !== 'string' ||
      typeof row.value !== 'number' ||
      !Number.isFinite(row.value) ||
      usernames.has(row.username)
    ) {
      throw new Error(`Invalid or duplicate row in seasonLb:${seasonId} at index ${index}.`);
    }
    usernames.add(row.username);
    hashArgs.push(
      row.username,
      JSON.stringify({ rank: index + 1, portfolioValue: row.value }),
    );
  }

  const rankCount = await redis.eval(
    `
      redis.call('DEL', KEYS[1])
      for i = 1, #ARGV, 2 do
        redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 1])
      end
      return redis.call('HLEN', KEYS[1])
    `,
    [`seasonRank:${seasonId}`],
    hashArgs,
  );
  if (Number(rankCount) !== board.length) {
    throw new Error(`Could not verify seasonRank:${seasonId} (${rankCount}/${board.length}).`);
  }

  console.log(`Synced season ${seasonId}: ${board.length} player(s).`);
}
