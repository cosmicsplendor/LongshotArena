import 'server-only';

const API_KEY = (process.env.COINGECKO_API_KEY ?? '').trim();
const isProKey = API_KEY.startsWith('CG-');
const BASE = isProKey
  ? 'https://pro-api.coingecko.com/api/v3'
  : (process.env.COINGECKO_BASE_URL?.trim() || 'https://api.coingecko.com/api/v3');

function authHeaders(): HeadersInit {
  if (!API_KEY) return {};
  return isProKey
    ? { 'x-cg-pro-api-key': API_KEY }
    : { 'x-cg-demo-api-key': API_KEY };
}
const STABLE = new Set(['usdt','usdc','dai','usde','fdusd','tusd','usdd','pyusd','usds','usd1','busd','frax','lusd','gusd','usdp','eurc','eurt']);
const DERIVATIVE = /^(wrapped|staked|bridged|binance-peg|coinbase wrapped|lido|rocket pool)/i;
export type MarketCoin = {
  id: string; symbol: string; name: string; image: string;
  market_cap: number | null; market_cap_rank: number | null;
  total_volume: number | null; current_price: number | null;
  price_change_percentage_1h_in_currency?: number | null;
  price_change_percentage_24h_in_currency?: number | null;
  price_change_percentage_7d_in_currency?: number | null;
  sparkline_in_7d?: { price: number[] };
};
export async function getTopByVolume(limit = 200) {
  const rows = await cg<MarketCoin[]>('/coins/markets', {
    vs_currency: 'usd', order: 'volume_desc', per_page: 250, page: 1, sparkline: 'false',
  });
  return rows
    .filter(c => !STABLE.has(c.symbol.toLowerCase()) && !DERIVATIVE.test(c.name))
    .slice(0, limit)
    .map(c => ({
      id: c.id, symbol: c.symbol, name: c.name, image: c.image,
      rank: c.market_cap_rank, volume: c.total_volume,
    }));
}

export async function getMarketsByIds(ids: string[]) {
  return cg<MarketCoin[]>('/coins/markets', {
    vs_currency: 'usd', ids: ids.join(','), sparkline: 'true',
    price_change_percentage: '1h,24h,7d', per_page: 250,
  });
}
// In-process cache — one Node process, shared across requests.
interface CacheEntry<T> { data: T; expiresAt: number }
const _cache = new Map<string, CacheEntry<unknown>>();
async function cg<T>(path: string, params: Record<string, string | number>): Promise<T> {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const res = await fetch(url, {
    headers: { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY! },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`CoinGecko ${path} ${res.status}`);
  return res.json() as Promise<T>;
}
async function cgFetch<T>(path: string, params: Record<string, string> = {}, ttlMs = 60_000): Promise<T> {
  const url = new URL(`${BASE}${path}`);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const key = url.toString();
  const hit = _cache.get(key);
  if (hit && Date.now() < hit.expiresAt) return hit.data as T;
  const res = await fetch(key, { headers: authHeaders(), cache: 'no-store' });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`CoinGecko ${res.status}: ${body.slice(0, 160)}`);
  }
  const data = await res.json() as T;
  _cache.set(key, { data, expiresAt: Date.now() + ttlMs });
  return data;
}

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

const MARKETS_TTL = 5 * 60_000; // 5 min

// Top 250 by market cap — no category filter, works on free tier.
// Search and trending both read from this one cached call.
export async function getTopMarkets(): Promise<CoinSummary[]> {
  return cgFetch<CoinSummary[]>(
    '/coins/markets',
    { vs_currency: 'usd', order: 'market_cap_desc', per_page: '250', page: '1', sparkline: 'false', price_change_percentage: '24h' },
    MARKETS_TTL,
  );
}

// Search — filters cached list client-side, zero extra API calls.
export async function searchCoins(query: string): Promise<CoinSummary[]> {
  const q = query.toLowerCase().trim();
  if (!q) return [];
  const all = await getTopMarkets();
  return all
    .filter((c) => c.id.includes(q) || c.symbol.toLowerCase().includes(q) || c.name.toLowerCase().includes(q))
    .slice(0, 20);
}

// Trending — most volatile by absolute 24h %, from same cached list.
export async function getTrendingCoins(limit = 12): Promise<CoinSummary[]> {
  const all = await getTopMarkets();
  return [...all]
    .filter((c) => c.price_change_percentage_24h != null)
    .sort((a, b) => Math.abs(b.price_change_percentage_24h) - Math.abs(a.price_change_percentage_24h))
    .slice(0, limit);
}

// Top gainers and losers over 24h.
// This endpoint returns a compact shape (`usd`, `usd_24h_change`, `usd_24h_vol`),
// so normalize it to `CoinSummary` like the markets endpoint.
export async function getTopGainersLosers(limit = 10): Promise<{ gainers: CoinSummary[]; losers: CoinSummary[] }> {
  type RawCoin = {
    id: string;
    symbol: string;
    name: string;
    image: string;
    usd?: number | null;
    usd_24h_vol?: number | null;
    usd_24h_change?: number | null;
  };
  type Resp = { top_gainers?: RawCoin[]; top_losers?: RawCoin[] };
  const data = await cgFetch<Resp>(
    '/coins/top_gainers_losers',
    { vs_currency: 'usd', duration: '24h', top_coins: '300' },
    MARKETS_TTL,
  );
  const normalize = (coin: RawCoin): CoinSummary => ({
    id: coin.id,
    symbol: coin.symbol,
    name: coin.name,
    image: coin.image,
    current_price: coin.usd ?? 0,
    price_change_percentage_24h: coin.usd_24h_change ?? 0,
    market_cap: 0,
    total_volume: coin.usd_24h_vol ?? 0,
  });
  return {
    gainers: (data.top_gainers ?? []).slice(0, limit).map(normalize),
    losers: (data.top_losers ?? []).slice(0, limit).map(normalize),
  };
}

// Live prices for specific IDs — used at lock time.
export async function getPrices(ids: string[]): Promise<Record<string, number>> {
  if (!ids.length) return {};
  type Resp = Record<string, { usd: number }>;
  const data = await cgFetch<Resp>('/simple/price', { ids: ids.join(','), vs_currencies: 'usd' }, 60_000);
  const result: Record<string, number> = {};
  for (const [id, v] of Object.entries(data)) result[id] = v.usd;
  return result;
}

// OHLC for portfolio chart.
export async function getCoinOhlc(id: string, days: 1 | 7 | 14 | 30 = 1): Promise<OhlcPoint[]> {
  type Raw = [number, number, number, number, number][];
  const raw = await cgFetch<Raw>(`/coins/${encodeURIComponent(id)}/ohlc`, { vs_currency: 'usd', days: String(days) }, MARKETS_TTL);
  return raw.map(([timestamp, open, high, low, close]) => ({ timestamp, open, high, low, close }));
}

// Market data for specific IDs (sponsored coins).
export async function getCoinMarkets(ids: string[]): Promise<CoinSummary[]> {
  if (!ids.length) return [];
  return cgFetch<CoinSummary[]>(
    '/coins/markets',
    { vs_currency: 'usd', ids: ids.join(','), per_page: String(ids.length), page: '1', sparkline: 'false', price_change_percentage: '24h' },
    MARKETS_TTL,
  );
}
