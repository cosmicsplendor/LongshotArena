import { apiError, privy, redis, requireUser } from '@/lib/server';
export const runtime = 'nodejs';

// Embedded wallets created client-side can take a few seconds to appear on the Privy user record.
async function findOwnedWallet(did: string, preferred?: string): Promise<string | null> {
  const user = await privy.users()._get(did);
  const addresses: string[] = [];
  for (const account of user.linked_accounts) {
    if (account.type === 'wallet' && account.chain_type === 'solana' && ['privy', 'privy-v2'].includes(account.wallet_client)) {
      addresses.push(account.address);
    }
  }
  if (addresses.length === 0) return null;
  return (preferred && addresses.find((address) => address === preferred)) || addresses[0];
}

export async function POST(req: Request) {
  try {
    const [did, body] = await Promise.all([requireUser(req), req.json().catch(() => null)]);
    const preferred = body && typeof body === 'object' && typeof (body as { address?: unknown }).address === 'string' && (body as { address: string }).address
      ? (body as { address: string }).address
      : undefined;
    const key = `wallet:${did}`;
    const existing = await redis.get<string>(key);
    if (existing) return Response.json({ address: existing });
    // The wallet must be an embedded Solana wallet owned by this Privy user; client input alone is not proof.
    const address = await findOwnedWallet(did, preferred);
    if (!address) return Response.json({ error: 'Your wallet is still being set up. Please try again in a moment.', retry: true }, { status: 503 });
    await redis.set(key, address, { nx: true });
    const stored = await redis.get<string>(key);
    return Response.json({ address: stored ?? address });
  } catch (error) { return apiError(error); }
}
