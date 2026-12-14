import { redis } from '@/lib/server';
import { getCoinMarkets } from '@/lib/coingecko';
export const runtime = 'nodejs';

/**
 * GET /api/coins/sponsored
 * Reads config:sponsored_coins (string[] of CoinGecko IDs) from Redis.
 * Returns market data for each. If the key doesn't exist, returns empty array.
 */
export async function GET() {
  try {
    const ids = await redis.get<string[]>('config:sponsored_coins');
    if (!ids || ids.length === 0) return Response.json({ coins: [] });
    const coins = await getCoinMarkets(ids);
    return Response.json({ coins });
  } catch (error) {
    console.error('[coins/sponsored]', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Could not fetch sponsored coins.' }, { status: 502 });
  }
}
