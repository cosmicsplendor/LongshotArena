import { getTrendingSolanaCoins } from '@/lib/coingecko';
export const runtime = 'nodejs';

/** GET /api/coins/trending — most volatile Solana ecosystem coins by 24h change. */
export async function GET() {
  try {
    const coins = await getTrendingSolanaCoins(12);
    return Response.json({ coins });
  } catch (error) {
    console.error('[coins/trending]', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Could not fetch trending coins.' }, { status: 502 });
  }
}
