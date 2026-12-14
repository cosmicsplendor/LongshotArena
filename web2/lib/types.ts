// Shared types used across components and API routes.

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

export interface LineupEntry {
  slug: string;
  initialPrice: number;
  finalPrice: number | null;
}

export interface LockedLineup {
  lockedAt: number;         // unix ms
  settledPrice: number | null;
  lineups: LineupEntry[];
}

export interface GameState {
  genesisTimestamp: number;
  currentDayId: string;
  currentDayOfMonth: string;
  currentSeason: string;
  todaysPrize: string;
  todaysPrizeAmount: number;
  monthsPrize: string;
  monthsPrizeAmount: number;
  pendingPrize: string;
  pendingPrizeAmount: number;
}

export interface ConfigState {
  address: string;
  payoutMint: string;
  genesisTimestamp: number;
  secondsToResolution: number;
  pendingPrize: string;
  lastResolvedDay: string;
  lastResolvedSeason: string;
}
