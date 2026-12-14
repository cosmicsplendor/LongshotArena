import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { apiError, privy, redis, requireUser } from '@/lib/server';
export const runtime = 'nodejs';
export async function POST(req: Request) {
  try {
    const did = await requireUser(req);
    const username = await redis.get<string>(`did:${did}`);
    if (!username) return Response.json({ error: 'Claim a username first.' }, { status: 404 });
    const { address, signature } = await req.json();
    if (typeof address !== 'string' || typeof signature !== 'string') return Response.json({ error: 'Invalid request.' }, { status: 400 });
    const nonceKey = `demo-nonce:${did}`;
    const nonce = await redis.getdel<string>(nonceKey);
    if (!nonce) return Response.json({ error: 'Nonce expired or already used.' }, { status: 400 });

    // The linked accounts are retrieved from Privy using the authenticated DID. Client-supplied addresses are never treated as proof of linkage.
    const user = await privy.users().get({ id: did });
    const linked = (user as { linked_accounts?: Array<{ type?: string; address?: string; chain_type?: string }> }).linked_accounts ?? [];
    const isLinked = linked.some((account) => account.type === 'wallet' && account.address?.toLowerCase() === address.toLowerCase() && (!account.chain_type || account.chain_type === 'solana'));
    if (!isLinked) return Response.json({ error: 'Wallet is not linked to this account.' }, { status: 403 });
    let publicKey: Uint8Array; let sig: Uint8Array;
    try { publicKey = bs58.decode(address); sig = bs58.decode(signature); } catch { return Response.json({ error: 'Invalid wallet signature.' }, { status: 400 }); }
    const message = new TextEncoder().encode(`demo:${username}:${nonce}`);
    if (!nacl.sign.detached.verify(message, sig, publicKey)) return Response.json({ error: 'Signature verification failed.' }, { status: 401 });
    return Response.json({ ok: true, username, address });
  } catch (error) { return apiError(error); }
}
