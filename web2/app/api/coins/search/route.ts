import { searchSolanaCoins } from '@/lib/coingecko';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/coins/search?q=sol — search within the Solana ecosystem. */
export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams.get('q')?.trim() ?? '';
    if (!q) return Response.json({ error: 'Missing query parameter q.' }, { status: 400 });
    const results = await searchSolanaCoins(q);
    return Response.json({ results });
  } catch (error) {
    console.error('[coins/search]', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Search failed.' }, { status: 502 });
  }
}
