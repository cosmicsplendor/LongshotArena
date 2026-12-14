import { apiError, redis, requireUser, validUsername } from '@/lib/server';
export const runtime = 'nodejs';
export async function POST(req: Request) {
  try {
    const did = await requireUser(req);
    const body = await req.json();
    const username = typeof body.username === 'string' ? body.username.toLowerCase() : '';
    if (!validUsername(username)) return Response.json({ error: 'Use 3–20 lowercase letters, numbers, or underscores.' }, { status: 400 });
    const claim = await redis.eval<[string, string], number>(
      "if redis.call('GET', KEYS[2]) then return 2 end; if redis.call('SET', KEYS[1], ARGV[1], 'NX') then redis.call('SET', KEYS[2], ARGV[2]); return 1 else return 0 end",
      [`username:${username}`, `did:${did}`], [did, username]
    );
    if (claim === 2) return Response.json({ error: 'Username is immutable.' }, { status: 409 });
    if (claim !== 1) return Response.json({ error: 'Username is taken.' }, { status: 409 });
    return Response.json({ username }, { status: 201 });
  } catch (error) { return apiError(error); }
}
