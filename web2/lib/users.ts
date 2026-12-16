import 'server-only';
import { redis, validUsername } from '@/lib/server';
import { fetchGameState } from '@/lib/program';
import { getWalletBalance, isValidAddress } from '@/lib/solana';
import { getCoinMarkets, getTopMarkets } from '@/lib/coingecko';
import { getIdentity } from '@/lib/identity';
import type { CoinSummary, LockedLineup, PublicProfile } from '@/lib/types';

async function coinsForSlugs(slugs: string[]): Promise<CoinSummary[]> {
  const ids = [...new Set(slugs)];
  if (ids.length === 0) return [];
  try {
    const top = await getTopMarkets();
    const byId = new Map(top.map((coin) => [coin.id, coin]));
    const found: CoinSummary[] = [];
    const missing: string[] = [];
    for (const id of ids) {
      const coin = byId.get(id);
      if (coin) found.push(coin);
      else missing.push(id);
    }
    if (missing.length > 0) {
      try { found.push(...(await getCoinMarkets(missing))); } catch { /* keep found */ }
    }
    return found;
  } catch {
    try { return await getCoinMarkets(ids); } catch { return []; }
  }
}

export async function getPublicProfile(rawUsername: string): Promise<PublicProfile | null> {
  const username = rawUsername.trim().toLowerCase();
  if (!validUsername(username)) return null;
  const did = await redis.get<string>(`username:${username}`);
  if (!did) return null;

  const [identity, state, winnings] = await Promise.all([
    getIdentity(username),
    fetchGameState(),
    (async () => {
      const wallet = await redis.get<string>(`wallet:${did}`);
      if (!wallet || !isValidAddress(wallet)) return null;
      try {
        const balance = await getWalletBalance(wallet);
        return { formatted: balance.formatted, symbol: balance.symbol };
      } catch {
        return null;
      }
    })(),
  ]);

  const dayId = state.currentDayId.toString();
  const locked = await redis.get<LockedLineup>(`lineups:${dayId}:${username}:locked`);
  const coins = locked?.lineups?.length
    ? await coinsForSlugs(locked.lineups.map((line) => line.slug))
    : [];

  return {
    username,
    ...identity,
    winnings,
    season: state.currentSeason.toString(),
    dayOfMonth: state.currentDayOfMonth.toString(),
    locked: locked ?? null,
    coins,
  };
}
