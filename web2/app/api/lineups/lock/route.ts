import { redis, requireUser, apiError } from '@/lib/server';
import { fetchGameState } from '@/lib/program';
import { getPrices } from '@/lib/coingecko';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/lineups/lock — lock the current day's picks.
 *
 * Requires exactly 6 saved picks. Fetches current prices from CoinGecko,
 * then atomically writes the locked entry. Idempotent: re-locking returns
 * the existing locked entry.
 *
 * Stored at: lineups:{dayId}:{username}:locked
 * Schema: {
 *   lockedAt: number (unix ms),
 *   settledPrice: null,       // filled during resolution
 *   lineups: { slug, initialPrice, finalPrice }[]
 * }
 */
export async function POST(req: Request) {
  try {
    const did = await requireUser(req);
    const [username, { currentDayId }] = await Promise.all([
      redis.get<string>(`did:${did}`),
      fetchGameState(),
    ]);
    if (!username) return Response.json({ error: 'Claim a username first.' }, { status: 404 });

    const dayId = currentDayId.toString();

    // Idempotent: already locked.
    const [existing, picked] = await Promise.all([
      redis.get(`lineups:${dayId}:${username}:locked`),
      redis.get<string[]>(`lineups:${dayId}:${username}:picked`),
    ]);
    if (existing) return Response.json(existing);

    if (!picked || picked.length !== 6) {
      return Response.json({ error: 'You must have exactly 6 picks saved before locking.' }, { status: 400 });
    }

    // Fetch live prices for all 6 picks.
    const prices = await getPrices(picked);
    const missing = picked.filter((slug) => !(slug in prices) || !prices[slug]);
    if (missing.length > 0) {
      return Response.json(
        { error: `Could not fetch prices for: ${missing.join(', ')}. Ensure all picks are valid CoinGecko IDs.` },
        { status: 422 },
      );
    }

    const lockedEntry = {
      lockedAt: Date.now(),
      settledPrice: null as null | number,
      lineups: picked.map((slug) => ({
        slug,
        initialPrice: prices[slug],
        finalPrice: null as null | number,
      })),
    };

    await redis.set(`lineups:${dayId}:${username}:locked`, lockedEntry);
    return Response.json(lockedEntry, { status: 201 });
  } catch (error) { return apiError(error); }
}
