import { getPrices } from '@/lib/coingecko';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/coins/prices?ids=<slug>,<slug> */
export async function GET(req: Request) {
  const raw = new URL(req.url).searchParams.get('ids') ?? '';
  const ids = raw.split(',').map((s) => s.trim()).filter(Boolean);
  if (!ids.length) return Response.json({ error: 'Missing ids.' }, { status: 400 });
  try {
    const prices = await getPrices(ids);
    return Response.json({ prices });
  } catch (error) {
    console.error('[coins/prices]', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Could not fetch prices.' }, { status: 502 });
  }
}
