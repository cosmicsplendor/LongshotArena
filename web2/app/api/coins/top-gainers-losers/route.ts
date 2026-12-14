import { getTopGainersLosers } from '@/lib/coingecko';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const { gainers, losers } = await getTopGainersLosers(10);
    return Response.json({ gainers, losers });
  } catch (error) {
    console.error('[coins/top-gainers-losers]', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Could not fetch top gainers and losers.' }, { status: 502 });
  }
}
