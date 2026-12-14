import 'server-only';

const BASE = 'https://api.coingecko.com/api/v3';
const API_KEY = process.env.COINGECKO_API_KEY ?? '';

// CoinGecko Pro uses x-cg-pro-api-key; free demo uses x-cg-demo-api-key.
// If no key is set we still attempt unauthenticated calls (rate-limited).
function headers(): HeadersInit {
  if (!API_KEY) return {};
  // Pro key starts with "CG-" and has no dash prefix on the env var by convention.
  return API_KEY.startsWith('CG-')
    ? { 'x-cg-pro-api-key': API_KEY }
    : { 'x-cg-demo-api-key': API_KEY };
}

async function cgFetch<T>(path: string, params?: Record<string, string>): Promise<T> {
  const url = new URL(`${BASE}${path}`);
  if (params) Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url.toString(), {
    headers: headers(),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`CoinGecko ${res.status}: ${res.statusText}`);
  return res.json() as Promise<T>;
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CoinSummary {
  id: string;        // CoinGecko slug, used as our immutable key
  symbol: string;
  name: string;
  image: string;
  current_price: number;
  price_change_percentage_24h: number;
  market_cap: number;
  total_volume: number;
}

export interface OhlcPoint {
  timestamp: number; // ms
  open: number;
  high: number;
  low: number;
  close: number;
}

// ---------------------------------------------------------------------------
// Solana ecosystem markets — paginated, up to 250 per page
// ---------------------------------------------------------------------------

export async function getSolanaMarkets(page = 1): Promise<CoinSummary[]> {
  return cgFetch<CoinSummary[]>('/coins/markets', {
    vs_currency: 'usd',
    category: 'solana-ecosystem',
    per_page: '250',
    page: String(page),
    sparkline: 'false',
    price_change_percentage: '24h',
  });
}

// ---------------------------------------------------------------------------
// Search within Solana ecosystem (client-side filter over markets)
// We fetch page 1 (top 250 by market cap) and filter by query.
// For deeper results a second page fetch is added.
// ---------------------------------------------------------------------------

export async function searchSolanaCoins(query: string): Promise<CoinSummary[]> {
  const q = query.toLowerCase().trim();
  if (!q) return [];
  const [page1, page2] = await Promise.all([
    getSolanaMarkets(1),
    getSolanaMarkets(2).catch(() => [] as CoinSummary[]),
  ]);
  const all = [...page1, ...page2];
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
// Most volatile (sorted by absolute 24h % change descending)
// ---------------------------------------------------------------------------

export async function getTrendingSolanaCoins(limit = 10): Promise<CoinSummary[]> {
  const coins = await getSolanaMarkets(1);
  return [...coins]
    .filter((c) => c.price_change_percentage_24h != null)
    .sort(
      (a, b) =>
        Math.abs(b.price_change_percentage_24h) -
        Math.abs(a.price_change_percentage_24h),
    )
    .slice(0, limit);
}

// ---------------------------------------------------------------------------
// Fetch current prices for a list of CoinGecko IDs
// ---------------------------------------------------------------------------

export async function getPrices(ids: string[]): Promise<Record<string, number>> {
  if (!ids.length) return {};
  type PriceResp = Record<string, { usd: number }>;
  const data = await cgFetch<PriceResp>('/simple/price', {
    ids: ids.join(','),
    vs_currencies: 'usd',
  });
  const result: Record<string, number> = {};
  for (const [id, v] of Object.entries(data)) result[id] = v.usd;
  return result;
}

// ---------------------------------------------------------------------------
// OHLC / market chart for portfolio visualization
// CoinGecko free tier supports 1, 7, 14, 30, 90, 180, 365 days.
// We always fetch the 1-day chart and downsample in the frontend.
// ---------------------------------------------------------------------------

export async function getCoinOhlc(id: string, days: 1 | 7 | 14 | 30 = 1): Promise<OhlcPoint[]> {
  // /coins/{id}/ohlc returns [[timestamp,o,h,l,c], ...]
  type Raw = [number, number, number, number, number][];
  const raw = await cgFetch<Raw>(`/coins/${encodeURIComponent(id)}/ohlc`, {
    vs_currency: 'usd',
    days: String(days),
  });
  return raw.map(([timestamp, open, high, low, close]) => ({ timestamp, open, high, low, close }));
}

// ---------------------------------------------------------------------------
// Fetch market data for a set of coin IDs (used to hydrate locked lineups)
// ---------------------------------------------------------------------------

export async function getCoinMarkets(ids: string[]): Promise<CoinSummary[]> {
  if (!ids.length) return [];
  return cgFetch<CoinSummary[]>('/coins/markets', {
    vs_currency: 'usd',
    ids: ids.join(','),
    per_page: String(ids.length),
    page: '1',
    sparkline: 'false',
    price_change_percentage: '24h',
  });
}
