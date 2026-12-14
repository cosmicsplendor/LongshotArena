import { getTrendingCoins } from '@/lib/coingecko';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const coins = await getTrendingCoins(12);
    return Response.json({ coins });
  } catch (error) {
    console.error('[coins/trending]', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Could not fetch trending coins.' }, { status: 502 });
  }
}
