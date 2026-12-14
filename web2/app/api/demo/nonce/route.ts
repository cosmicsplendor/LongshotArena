import { randomBytes } from 'node:crypto';
import { apiError, redis, requireUser } from '@/lib/server';
export const runtime = 'nodejs';
export async function GET(req: Request) {
  try {
    const did = await requireUser(req);
    const username = await redis.get<string>(`did:${did}`);
    if (!username) return Response.json({ error: 'Claim a username first.' }, { status: 404 });
    const nonce = randomBytes(24).toString('base64url');
    await redis.set(`demo-nonce:${did}`, nonce, { ex: 300 });
    return Response.json({ nonce, username });
  } catch (error) { return apiError(error); }
}
