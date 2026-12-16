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

export interface PublicProfile {
  username: string;
  photoUrl?: string;
  winnings: { formatted: string; symbol: string } | null;
  season: string;
  dayOfMonth: string;
  locked: LockedLineup | null;
  coins: CoinSummary[];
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

export interface LeaderboardRow {
  rank: number;
  username: string;
  value: number;
  isMe: boolean;
  photoUrl?: string;
}

/** Marks ranks hidden between the top slice and the viewer's neighbourhood. */
export interface LeaderboardGap {
  gap: true;
  skipped: number;
}

export interface LeaderboardResponse {
  type: 'daily' | 'season';
  /** `realtime` = live from locked entries, `settled` = archived season board. */
  kind: 'realtime' | 'settled';
  dayId?: string;
  season: string;
  dayOfMonth: string;
  entries: (LeaderboardRow | LeaderboardGap)[];
  total: number;
  /** The viewer's own standing, when signed in and on the board. */
  me: { rank: number; username: string; value: number } | null;
  notice?: 'season-just-started';
}

/** One published result dump: the Gist the on-chain Merkle root commits to. */
export interface DumpRecord {
  type: 'daily' | 'season';
  periodId: number;
  /** ISO date (YYYY-MM-DD) of the period start. */
  date: string;
  boundary: number;
  gistId: string;
  /** Public Gist page. */
  publicUrl: string;
  /** Raw canonical JSON. */
  rawUrl: string;
  digest: string;
  publishedAt?: string;
}

export interface DumpsResponse {
  dumps: DumpRecord[];
}
