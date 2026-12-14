import { fetchVaultBalance } from '@/lib/program';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/game/vault
 *
 * Public. Returns the vault ATA token balance.
 *
 *   address   — Vault ATA address
 *   mint      — Token mint address
 *   baseUnits — Raw balance in base units (string)
 *   amount    — Normalized balance (divided by 10^decimals)
 *   formatted — Human-readable string with 2 decimal places
 */
export async function GET() {
  try {
    const vault = await fetchVaultBalance();
    return Response.json({
      address: vault.address,
      mint: vault.mint,
      baseUnits: vault.baseUnits.toString(),
      amount: vault.amount,
      formatted: vault.formatted,
    });
  } catch (error) {
    console.error('[game/vault]', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Could not read vault balance from Solana.' }, { status: 502 });
  }
}
