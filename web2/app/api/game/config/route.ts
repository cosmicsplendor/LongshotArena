import { fetchConfig } from '@/lib/program';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const config = await fetchConfig();
    return Response.json({
      address: config.address,
      payoutMint: config.payoutMint,
      genesisTimestamp: config.genesisTimestamp,
      secondsToResolution: config.secondsToResolution,
      pendingPrize: config.pendingPrize.toString(),
      lastResolvedDay: config.lastResolvedDay.toString(),
      lastResolvedSeason: config.lastResolvedSeason.toString(),
    });
  } catch (error) {
    console.error('[game/config]', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Could not read Config PDA from Solana.' }, { status: 502 });
  }
}
