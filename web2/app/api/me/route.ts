import { apiError, redis, requireUser } from '@/lib/server';
export const runtime = 'nodejs';
export async function GET(req: Request) {
  try {
    const did = await requireUser(req);
    const [username, wallet] = await Promise.all([
      redis.get<string>(`did:${did}`),
      redis.get<string>(`wallet:${did}`),
    ]);
    if (!username) return Response.json({ error: 'Username not claimed' }, { status: 404 });
    return Response.json({ username, wallet: wallet ?? null });
  } catch (error) { return apiError(error); }
}
