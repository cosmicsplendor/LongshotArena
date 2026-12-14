import { redis, requireUser, apiError } from '@/lib/server';
import { fetchGameState } from '@/lib/program';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/lineups/pick — fetch the current day's saved picks for the user.
 * POST /api/lineups/pick — save (overwrite) the current day's picks.
 *   body: { picks: string[] }  (CoinGecko slug array, 1–6 items, no duplicates)
 *
 * Stored at: lineups:{dayId}:{username}:picked
 * Schema: string[]
 *
 * Rules enforced:
 *   - 1–6 picks (flexible count — lock enforces exactly 6)
 *   - No duplicate slugs
 *   - Only available if no locked entry exists for today (picks are immutable after lock)
 */
export async function GET(req: Request) {
  try {
    const did = await requireUser(req);
    const username = await redis.get<string>(`did:${did}`);
    if (!username) return Response.json({ error: 'Claim a username first.' }, { status: 404 });

    const { currentDayId } = await fetchGameState();
    const dayId = currentDayId.toString();

    const [locked, picked] = await Promise.all([
      redis.get(`lineups:${dayId}:${username}:locked`),
      redis.get<string[]>(`lineups:${dayId}:${username}:picked`),
    ]);

    // Return the full locked entry (or null) so the client needs only one request.
    return Response.json({ dayId, picked: picked ?? [], locked: locked ?? null });
  } catch (error) { return apiError(error); }
}

export async function POST(req: Request) {
  try {
    const did = await requireUser(req);
    const username = await redis.get<string>(`did:${did}`);
    if (!username) return Response.json({ error: 'Claim a username first.' }, { status: 404 });

    const { currentDayId } = await fetchGameState();
    const dayId = currentDayId.toString();

    // Cannot edit picks after lock.
    const locked = await redis.get(`lineups:${dayId}:${username}:locked`);
    if (locked) return Response.json({ error: 'Lineup is locked for today.' }, { status: 409 });

    const body = await req.json() as { picks?: unknown };
    const picks = body.picks;
    if (!Array.isArray(picks)) return Response.json({ error: 'picks must be an array.' }, { status: 400 });
    if (picks.length < 1 || picks.length > 6) return Response.json({ error: 'picks must have 1–6 items.' }, { status: 400 });
    if (!picks.every((p) => typeof p === 'string' && p.trim().length > 0)) {
      return Response.json({ error: 'Each pick must be a non-empty string.' }, { status: 400 });
    }
    const slugs = picks.map((p: string) => p.trim().toLowerCase());
    if (new Set(slugs).size !== slugs.length) return Response.json({ error: 'Duplicate picks are not allowed.' }, { status: 400 });

    await redis.set(`lineups:${dayId}:${username}:picked`, slugs);
    return Response.json({ dayId, picked: slugs });
  } catch (error) { return apiError(error); }
}
