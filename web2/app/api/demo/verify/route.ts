import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { apiError, redis, requireUser } from '@/lib/server';
export const runtime = 'nodejs';
export async function POST(req: Request) {
  try {
    const did = await requireUser(req);
    const [username, stored, { address, signature }] = await Promise.all([
      redis.get<string>(`did:${did}`),
      redis.get<string>(`wallet:${did}`),
      req.json(),
    ]);
    if (!username) return Response.json({ error: 'Claim a username first.' }, { status: 404 });
    if (!stored) return Response.json({ error: 'Your wallet is not ready yet.' }, { status: 404 });
    if (typeof address !== 'string' || typeof signature !== 'string') return Response.json({ error: 'Invalid request.' }, { status: 400 });
    // The wallet address was verified and stored during onboarding; client-supplied addresses are never trusted.
    if (address !== stored) return Response.json({ error: 'Wallet is not linked to this account.' }, { status: 403 });
    const nonceKey = `demo-nonce:${did}`;
    const nonce = await redis.getdel<string>(nonceKey);
    if (!nonce) return Response.json({ error: 'Nonce expired or already used.' }, { status: 400 });
    let publicKey: Uint8Array; let sig: Uint8Array;
    try { publicKey = bs58.decode(address); sig = bs58.decode(signature); } catch { return Response.json({ error: 'Invalid wallet signature.' }, { status: 400 }); }
    const message = new TextEncoder().encode(`demo:${username}:${nonce}`);
    if (!nacl.sign.detached.verify(message, sig, publicKey)) return Response.json({ error: 'Signature verification failed.' }, { status: 401 });
    return Response.json({ ok: true, username, address });
  } catch (error) { return apiError(error); }
}
