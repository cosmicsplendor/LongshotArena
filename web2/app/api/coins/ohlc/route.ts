import { getCoinOhlc } from '@/lib/coingecko';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/coins/ohlc?id=<slug>&days=1 */
export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    const id = params.get('id')?.trim() ?? '';
    const days = Number(params.get('days') ?? '1') as 1 | 7 | 14 | 30;
    if (!id) return Response.json({ error: 'Missing id.' }, { status: 400 });
    const ohlc = await getCoinOhlc(id, [1, 7, 14, 30].includes(days) ? days : 1);
    return Response.json({ ohlc });
  } catch (error) {
    console.error('[coins/ohlc]', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Could not fetch OHLC data.' }, { status: 502 });
  }
}
