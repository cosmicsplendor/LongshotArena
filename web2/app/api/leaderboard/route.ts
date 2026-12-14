import { redis, privy, apiError } from '@/lib/server';
import { fetchGameState } from '@/lib/program';
import { getPrices } from '@/lib/coingecko';
import type { LeaderboardGap, LeaderboardResponse, LeaderboardRow, LockedLineup } from '@/lib/types';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/leaderboard?type=daily|season
 *
 * Public. Returns the current daily board or the current season board.
 *
 *   daily  — realtime: scans `lineups:{dayId}:{username}:locked`, values each
 *            lineup at current CoinGecko prices and ranks by total $v.
 *   season — reads `seasonLb:{seasonId}` (written at daily resolution). On the
 *            season's first day that key is empty, so we serve today's live
 *            board instead.
 *
 * Each player holds $100 virtual, split evenly across 6 picks, so a pick is
 * worth (100 / 6) * currentPrice / initialPrice.
 *
 * A Bearer token is optional: when present the viewer's own rank is included
 * and the returned window keeps their neighbourhood in view.
 */

const VIRTUAL_TOTAL = 100;
const SLOT_COUNT = 6;
const SLOT_VALUE = VIRTUAL_TOTAL / SLOT_COUNT;

const TOP_N = 10;       // always returned once a board outgrows FULL_LIMIT
const FULL_LIMIT = 30;  // boards this small are returned in full
const NEIGHBOURS = 2;   // rows kept either side of the viewer

interface Scored {
  username: string;
  value: number;
  /** Earliest lock wins ties; absent on settled boards. */
  lockedAt?: number;
}

/** Resolves the caller's username, or null when anonymous/invalid. */
async function viewerUsername(req: Request): Promise<string | null> {
  const token = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return null;
  try {
    const { user_id } = await privy.utils().auth().verifyAuthToken(token);
    return (await redis.get<string>(`did:${user_id}`)) ?? null;
  } catch {
    return null;
  }
}

/** Live board built from today's locked entries. */
async function realtimeBoard(dayId: string): Promise<Scored[]> {
  const keys = await redis.keys(`lineups:${dayId}:*:locked`);
  if (keys.length === 0) return [];

  const locked = (await redis.mget<LockedLineup[]>(...keys)) as (LockedLineup | null)[];
  const players: { username: string; entry: LockedLineup }[] = [];
  keys.forEach((key, i) => {
    const entry = locked[i];
    if (!entry?.lineups?.length) return;
    const username = key.split(':')[2];
    if (username) players.push({ username, entry });
  });
  if (players.length === 0) return [];

  const slugs = [...new Set(players.flatMap((p) => p.entry.lineups.map((l) => l.slug)))];
  const prices = await getPrices(slugs);

  return players.map(({ username, entry }) => ({
    username,
    lockedAt: entry.lockedAt,
    value: entry.lineups.reduce((sum, line) => {
      const current = prices[line.slug] ?? line.initialPrice;
      return sum + SLOT_VALUE * (current / line.initialPrice);
    }, 0),
  }));
}

/** Settled season board written during daily resolution. */
async function seasonBoard(seasonId: string): Promise<Scored[]> {
  const rows = await redis.get<{ username: string; value: number }[]>(`seasonLb:${seasonId}`);
  return (rows ?? []).map((row) => ({ username: row.username, value: row.value }));
}

async function identityForUsername(username: string): Promise<{ photoUrl?: string }> {
  const cached = await redis.get<{ photoUrl: string | null }>(`identity:${username}`);
  if (cached) return cached.photoUrl ? { photoUrl: cached.photoUrl } : {};

  try {
    const did = await redis.get<string>(`username:${username}`);
    if (!did) return {};
    const user = await privy.users()._get(did);
    const twitter = user.linked_accounts.find((account) => account.type === 'twitter_oauth');
    const photoUrl = twitter && 'profile_picture_url' in twitter ? twitter.profile_picture_url : null;
    await redis.set(`identity:${username}`, { photoUrl });
    return photoUrl ? { photoUrl } : {};
  } catch {
    await redis.set(`identity:${username}`, { photoUrl: null });
    return {};
  }
}

/** Highest value first; earliest lock breaks ties (settled boards fall back to username). */
function sortBoard(rows: Scored[]): Scored[] {
  return [...rows].sort((a, b) => {
    if (b.value !== a.value) return b.value - a.value;
    if (a.lockedAt !== undefined && b.lockedAt !== undefined) return a.lockedAt - b.lockedAt;
    return a.username.localeCompare(b.username);
  });
}

/** Trims a sorted board to the top slice plus the viewer's neighbourhood. */
function buildEntries(sorted: Scored[], viewer: string | null): {
  entries: (LeaderboardRow | LeaderboardGap)[];
  total: number;
  me: LeaderboardResponse['me'];
} {
  const total = sorted.length;
  const meIndex = viewer ? sorted.findIndex((row) => row.username === viewer) : -1;

  const indices: number[] = [];
  if (total <= FULL_LIMIT) {
    for (let i = 0; i < total; i++) indices.push(i);
  } else {
    const keep = new Set<number>();
    for (let i = 0; i < Math.min(TOP_N, total); i++) keep.add(i);
    if (meIndex >= TOP_N) {
      const from = Math.max(TOP_N, meIndex - NEIGHBOURS);
      const to = Math.min(total - 1, meIndex + NEIGHBOURS);
      for (let i = from; i <= to; i++) keep.add(i);
    }
    indices.push(...[...keep].sort((a, b) => a - b));
  }

  const entries: (LeaderboardRow | LeaderboardGap)[] = [];
  let previous = -1;
  for (const index of indices) {
    if (previous >= 0 && index > previous + 1) {
      entries.push({ gap: true, skipped: index - previous - 1 });
    }
    const row = sorted[index];
    entries.push({ rank: index + 1, username: row.username, value: row.value, isMe: row.username === viewer });
    previous = index;
  }

  const me = meIndex >= 0
    ? { rank: meIndex + 1, username: sorted[meIndex].username, value: sorted[meIndex].value }
    : null;

  return { entries, total, me };
}

export async function GET(req: Request) {
  try {
    const type = new URL(req.url).searchParams.get('type') === 'season' ? 'season' : 'daily';

    const [viewer, state] = await Promise.all([viewerUsername(req), fetchGameState()]);
    const dayId = state.currentDayId.toString();
    const season = state.currentSeason.toString();
    const dayOfMonth = Number(state.currentDayOfMonth);

    // Season board only exists once a day has resolved; on day 1 it's empty.
    const useSeasonBoard = type === 'season' && dayOfMonth > 1;
    const rows = useSeasonBoard ? await seasonBoard(season) : await realtimeBoard(dayId);
    const { entries, total, me } = buildEntries(sortBoard(rows), viewer);
    await Promise.all(entries.map(async (entry) => {
      if (!('gap' in entry)) Object.assign(entry, await identityForUsername(entry.username));
    }));

    const body: LeaderboardResponse = {
      type,
      kind: useSeasonBoard ? 'settled' : 'realtime',
      season,
      dayOfMonth: String(dayOfMonth),
      entries,
      total,
      me,
    };
    if (!useSeasonBoard) body.dayId = dayId;
    if (type === 'season' && !useSeasonBoard) body.notice = 'season-just-started';

    return Response.json(body);
  } catch (error) { return apiError(error); }
}
