import { getWalletBalance, isValidAddress } from '@/lib/solana';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Public endpoint: pass a wallet address, get its normalized token balance.
export async function GET(req: Request) {
  try {
    const address = new URL(req.url).searchParams.get('address')?.trim() ?? '';
    if (!address) return Response.json({ error: 'Missing wallet address.' }, { status: 400 });
    if (!isValidAddress(address)) return Response.json({ error: 'Invalid wallet address.' }, { status: 400 });
    return Response.json(await getWalletBalance(address));
  } catch (error) {
    console.error('[balance] Failed to read wallet balance:', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Could not read balance from Solana.' }, { status: 502 });
  }
}
