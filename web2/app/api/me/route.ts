import { apiError, redis, requireUser } from '@/lib/server';
export const runtime = 'nodejs';
export async function GET(req: Request) {
  try {
    const did = await requireUser(req);
    const username = await redis.get<string>(`did:${did}`);
    return username ? Response.json({ username }) : Response.json({ error: 'Username not claimed' }, { status: 404 });
  } catch (error) { return apiError(error); }
}
