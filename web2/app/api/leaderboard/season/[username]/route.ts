import { apiError, redis, validUsername } from '@/lib/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface SeasonStats {
  rank: number;
  portfolioValue: number;
}

interface SeasonBoardRow {
  username: string;
  value: number;
}

function isSeasonStats(value: unknown): value is SeasonStats {
  if (!value || typeof value !== 'object') return false;
  const stats = value as Record<string, unknown>;
  return Number.isInteger(stats.rank) &&
    typeof stats.portfolioValue === 'number' &&
    Number.isFinite(stats.portfolioValue);
}

export async function GET(
  _req: Request,
  { params }: { params: { username: string } },
) {
  try {
    const username = params.username.trim().toLowerCase();
    if (!validUsername(username)) {
      return Response.json({ error: 'Invalid username' }, { status: 400 });
    }

    const seasonValue = new URL(_req.url).searchParams.get('season');
    const seasonId = Number(seasonValue);
    if (!seasonValue || !Number.isSafeInteger(seasonId) || seasonId < 1) {
      return Response.json({ error: 'A valid season is required' }, { status: 400 });
    }
    const season = String(seasonId);
    const result = await redis.eval(
      "local stats = redis.call('HGET', KEYS[1], ARGV[1]); return {stats and ('v' .. stats) or ''}",
      [`seasonRank:${season}`],
      [username],
    );
    const raw = Array.isArray(result) ? result[0] : undefined;
    let stats: SeasonStats | null = null;
    let hasLegacyRank = false;

    if (typeof raw === 'string' && raw.startsWith('v') && raw.length > 1) {
      const stored: unknown = JSON.parse(raw.slice(1));
      if (isSeasonStats(stored)) {
        stats = stored;
      } else if (typeof stored === 'number' && Number.isInteger(stored)) {
        hasLegacyRank = true;
      } else {
        throw new Error(`Invalid season stats stored for @${username}`);
      }
    } else if (raw !== '') {
      throw new Error('Could not read season stats from Redis');
    }

    if (!stats || hasLegacyRank) {
      const board = await redis.get<SeasonBoardRow[]>(`seasonLb:${season}`);
      const index = board?.findIndex((row) => row.username === username) ?? -1;
      if (index >= 0 && board) {
        stats = { rank: index + 1, portfolioValue: board[index].value };
      }
    }

    return Response.json({
      username,
      season,
      rank: stats?.rank ?? null,
      portfolioValue: stats?.portfolioValue ?? null,
      unit: 'virtual-usd',
    });
  } catch (error) {
    return apiError(error);
  }
}
