/**
 * Set the sponsored coins list in Redis (config:sponsored_coins).
 *
 * Usage:
 *   npm run addSponsors -- bitcoin ethereum solana
 *
 * Args are CoinGecko IDs (the "slug" in coingecko.com/en/coins/<id>), e.g.
 * bitcoin / ethereum / solana — not ticker symbols like BTC.
 * The existing key is replaced wholesale with the supplied list.
 */

import { Redis } from '@upstash/redis';

const KEY = 'config:sponsored_coins';

const ids = process.argv.slice(2).map((arg) => arg.trim().toLowerCase()).filter(Boolean);

if (ids.length === 0) {
  console.error('Usage: npm run addSponsors -- <coingecko-id> [more-ids...]');
  console.error('Example: npm run addSponsors -- bitcoin ethereum solana');
  process.exit(1);
}

const invalid = ids.filter((id) => !/^[a-z0-9-]+$/.test(id));
if (invalid.length > 0) {
  console.error(`Invalid CoinGecko ID(s): ${invalid.join(', ')}`);
  process.exit(1);
}

const uniqueIds = [...new Set(ids)];

for (const name of ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']) {
  if (!process.env[name]) {
    console.error(`Missing ${name} — run with the prod env vars loaded.`);
    process.exit(1);
  }
}

const redis = Redis.fromEnv();
await redis.set(KEY, uniqueIds);

console.log(`Set ${KEY} to ${uniqueIds.length} coin(s): ${uniqueIds.join(', ')}`);
