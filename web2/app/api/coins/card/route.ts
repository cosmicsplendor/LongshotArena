import { getMarketsByIds, type MarketCoin } from '@/lib/coingecko';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[a-z0-9-]+$/;
const MAX_IDS = 10;

const range = (p: number[]) => {
  const lo = Math.min(...p), hi = Math.max(...p);
  return lo > 0 ? (hi - lo) / lo : 0;
};

function buildCard(c: MarketCoin) {
  const p = c.sparkline_in_7d?.price ?? [];
  if (p.length < 48) return null; // not enough history to analyze

  const today = p.slice(-24);
  const prior = p.slice(0, -24);
  const dayRanges: number[] = [];
  for (let i = 0; i + 24 <= prior.length; i += 24) dayRanges.push(range(prior.slice(i, i + 24)));
  const avgDailyRange = dayRanges.length ? dayRanges.reduce((a, b) => a + b, 0) / dayRanges.length : 0;
  const todayRange = range(today);
  const rangeRatio = avgDailyRange > 0 ? todayRange / avgDailyRange : null;

  const hi = Math.max(...p), lo = Math.min(...p), last = p[p.length - 1];
  const positionInRange = hi > lo ? (last - lo) / (hi - lo) : 0.5;

  const tags: { tag: string; why: string }[] = [];
  if (last >= Math.max(...prior)) tags.push({ tag: 'Breakout', why: 'Price is above the prior 6-day high.' });
  if (rangeRatio !== null && rangeRatio < 0.5) tags.push({ tag: 'Squeeze', why: "Today's range is under half its 7-day average." });
  if (positionInRange < 0.15) tags.push({ tag: 'Near low', why: 'Bottom 15% of the 7-day range.' });
  if (avgDailyRange < 0.02) tags.push({ tag: 'Too quiet', why: 'Average daily range is under 2%, likely below trading costs.' });

  return {
    id: c.id, symbol: c.symbol, name: c.name, image: c.image,
    marketCap: c.market_cap, volume: c.total_volume,
    change1h: c.price_change_percentage_1h_in_currency ?? null,
    change24h: c.price_change_percentage_24h_in_currency ?? null,
    change7d: c.price_change_percentage_7d_in_currency ?? null,
    sparkline: p,
    stats: { avgDailyRange, todayRange, rangeRatio, positionInRange },
    tags,
  };
}

export async function GET(req: Request) {
  try {
    const raw = new URL(req.url).searchParams.get('ids') ?? '';
    const ids = [...new Set(raw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean))];
    if (!ids.length) return Response.json({ error: 'Missing query parameter ids.' }, { status: 400 });
    if (ids.length > MAX_IDS || ids.some(id => !ID_RE.test(id)))
      return Response.json({ error: 'Invalid ids.' }, { status: 400 });

    const rows = await getMarketsByIds(ids);
    const cards = rows.map(buildCard).filter((c): c is NonNullable<typeof c> => c !== null);
    return Response.json({ cards });
  } catch (error) {
    console.error('[cards]', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Failed to load cards.' }, { status: 502 });
  }
}