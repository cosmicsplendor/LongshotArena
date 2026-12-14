import { apiError, privy, redis, requireUser } from '@/lib/server';
export const runtime = 'nodejs';
export async function POST(req: Request) {
  try {
    const did = await requireUser(req);
    const { address } = await req.json();
    if (typeof address !== 'string' || !address) return Response.json({ error: 'Invalid wallet address.' }, { status: 400 });
    const key = `wallet:${did}`;
    const existing = await redis.get<string>(key);
    if (existing) return existing === address ? Response.json({ address }) : Response.json({ error: 'Wallet already created.' }, { status: 409 });
    // The wallet must be an embedded Solana wallet owned by this Privy user; client input alone is not proof.
    const user = await privy.users()._get(did);
    const owned = user.linked_accounts.some((account) => account.type === 'wallet' && account.chain_type === 'solana' && account.wallet_client === 'privy' && account.address === address);
    if (!owned) return Response.json({ error: 'Wallet does not belong to this account.' }, { status: 403 });
    await redis.set(key, address, { nx: true });
    const stored = await redis.get<string>(key);
    return stored === address ? Response.json({ address }) : Response.json({ error: 'Wallet already created.' }, { status: 409 });
  } catch (error) { return apiError(error); }
}
