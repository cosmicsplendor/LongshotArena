import { apiError, privy, redis, requireUser } from '@/lib/server';
export const runtime = 'nodejs';

// Embedded wallets created client-side can take a moment to appear on the Privy user record.
async function ownsWallet(did: string, address: string): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, attempt * 300));
    const user = await privy.users()._get(did);
    const owned = user.linked_accounts.some((account) => account.type === 'wallet' && account.chain_type === 'solana' && account.wallet_client === 'privy' && account.address === address);
    if (owned) return true;
  }
  return false;
}

export async function POST(req: Request) {
  try {
    const [did, { address }] = await Promise.all([requireUser(req), req.json()]);
    if (typeof address !== 'string' || !address) return Response.json({ error: 'Invalid wallet address.' }, { status: 400 });
    const key = `wallet:${did}`;
    const existing = await redis.get<string>(key);
    if (existing) return existing === address ? Response.json({ address }) : Response.json({ error: 'Wallet already created.' }, { status: 409 });
    // The wallet must be an embedded Solana wallet owned by this Privy user; client input alone is not proof.
    if (!(await ownsWallet(did, address))) return Response.json({ error: 'Wallet does not belong to this account.' }, { status: 403 });
    await redis.set(key, address, { nx: true });
    const stored = await redis.get<string>(key);
    return stored === address ? Response.json({ address }) : Response.json({ error: 'Wallet already created.' }, { status: 409 });
  } catch (error) { return apiError(error); }
}
