import 'server-only';

const BASE = 'https://api.coingecko.com/api/v3';
const API_KEY = process.env.COINGECKO_API_KEY ?? '';

function headers(): HeadersInit {
  if (!API_KEY) return {};
  return API_KEY.startsWith('CG-')
    ? { 'x-cg-pro-api-key': API_KEY }
    : { 'x-cg-demo-api-key': API_KEY };
}

// ---------------------------------------------------------------------------
// In-process cache — avoids burning rate limit on repeated identical calls.
// TTL: 60 s for markets (prices change slowly enough), 5 min for the full
// ecosystem list used for search.
// ---------------------------------------------------------------------------
interface CacheEntry<T> { data: T; expiresAt: number }
const cache = new Map<string, CacheEntry<unknown>>();

async function cgFetch<T>(
  path: string,
  params: Record<string, string> = {},
  ttlMs = 60_000,
): Promise<T> {
  const url = new URL(`${BASE}${path}`);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const key = url.toString();

  const hit = cache.get(key);
  if (hit && Date.now() < hit.expiresAt) return hit.data as T;

  const res = await fetch(key, { headers: headers(), cache: 'no-store' });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`CoinGecko ${res.status}: ${body.slice(0, 120)}`);
  }
  const data = await res.json() as T;
  cache.set(key, { data, expiresAt: Date.now() + ttlMs });
  return data;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CoinSummary {
  id: string;
  symbol: string;
  name: string;
  image: string;
  current_price: number;
  price_change_percentage_24h: number;
  market_cap: number;
  total_volume: number;
}

export interface OhlcPoint {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

// ---------------------------------------------------------------------------
// Solana ecosystem markets — page 1 only (top 250 by market cap).
// Cached for 5 minutes; both search and trending share this result.
// ---------------------------------------------------------------------------
const MARKETS_TTL = 5 * 60_000;

export async function getSolanaMarkets(): Promise<CoinSummary[]> {
  return cgFetch<CoinSummary[]>(
    '/coins/markets',
    {
      vs_currency: 'usd',
      category: 'solana-ecosystem',
      per_page: '250',
      page: '1',
      sparkline: 'false',
      price_change_percentage: '24h',
    },
    MARKETS_TTL,
  );
}

// ---------------------------------------------------------------------------
// Search — filters the cached market list, zero extra API calls.
// ---------------------------------------------------------------------------
export async function searchSolanaCoins(query: string): Promise<CoinSummary[]> {
  const q = query.toLowerCase().trim();
  if (!q) return [];
  const all = await getSolanaMarkets();
  return all
    .filter(
      (c) =>
        c.id.includes(q) ||
        c.symbol.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q),
    )
    .slice(0, 20);
}

// ---------------------------------------------------------------------------
// Trending — most volatile by absolute 24h % change, from same cached list.
// ---------------------------------------------------------------------------
export async function getTrendingSolanaCoins(limit = 12): Promise<CoinSummary[]> {
  const all = await getSolanaMarkets();
  return [...all]
    .filter((c) => c.price_change_percentage_24h != null)
    .sort((a, b) => Math.abs(b.price_change_percentage_24h) - Math.abs(a.price_change_percentage_24h))
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Live prices for a set of IDs (used at lock time). Cached 60 s.
// ---------------------------------------------------------------------------
export async function getPrices(ids: string[]): Promise<Record<string, number>> {
  if (!ids.length) return {};
  type PriceResp = Record<string, { usd: number }>;
  const data = await cgFetch<PriceResp>(
    '/simple/price',
    { ids: ids.join(','), vs_currencies: 'usd' },
    60_000,
  );
  const result: Record<string, number> = {};
  for (const [id, v] of Object.entries(data)) result[id] = v.usd;
  return result;
}

// ---------------------------------------------------------------------------
// OHLC for portfolio chart. Cached 5 min.
// ---------------------------------------------------------------------------
export async function getCoinOhlc(id: string, days: 1 | 7 | 14 | 30 = 1): Promise<OhlcPoint[]> {
  type Raw = [number, number, number, number, number][];
  const raw = await cgFetch<Raw>(
    `/coins/${encodeURIComponent(id)}/ohlc`,
    { vs_currency: 'usd', days: String(days) },
    MARKETS_TTL,
  );
  return raw.map(([timestamp, open, high, low, close]) => ({ timestamp, open, high, low, close }));
}

// ---------------------------------------------------------------------------
// Market data for specific IDs (sponsored coins hydration). Cached 5 min.
// ---------------------------------------------------------------------------
export async function getCoinMarkets(ids: string[]): Promise<CoinSummary[]> {
  if (!ids.length) return [];
  return cgFetch<CoinSummary[]>(
    '/coins/markets',
    {
      vs_currency: 'usd',
      ids: ids.join(','),
      per_page: String(ids.length),
      page: '1',
      sparkline: 'false',
      price_change_percentage: '24h',
    },
    MARKETS_TTL,
  );
}
