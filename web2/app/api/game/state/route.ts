import { fetchGameState } from '@/lib/program';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/game/state
 *
 * Public. Returns the computed game state derived from the Config PDA and
 * vault balance — mirrors the on-chain get_game_state / GameStateView.
 *
 *   genesisTimestamp    — Unix timestamp of the game's start (seconds)
 *   currentDayId        — Days elapsed since genesis (0-indexed)
 *   currentDayOfMonth   — Day within the current 30-day season (1-indexed)
 *   currentSeason       — Season index (1-indexed)
 *   todaysPrize         — Today's prize base units
 *   todaysPrizeAmount   — Today's prize normalized (e.g. 3.00)
 *   monthsPrize         — This season's prize base units
 *   monthsPrizeAmount   — This season's prize normalized
 *   pendingPrize        — Unclaimed prize base units
 *   pendingPrizeAmount  — Unclaimed prize normalized
 */
export async function GET() {
  try {
    const state = await fetchGameState();
    return Response.json({
      genesisTimestamp: state.genesisTimestamp,
      currentDayId: state.currentDayId.toString(),
      currentDayOfMonth: state.currentDayOfMonth.toString(),
      currentSeason: state.currentSeason.toString(),
      todaysPrize: state.todaysPrize.toString(),
      todaysPrizeAmount: state.todaysPrizeAmount,
      monthsPrize: state.monthsPrize.toString(),
      monthsPrizeAmount: state.monthsPrizeAmount,
      pendingPrize: state.pendingPrize.toString(),
      pendingPrizeAmount: state.pendingPrizeAmount,
    });
  } catch (error) {
    console.error('[game/state]', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Could not compute game state from Solana.' }, { status: 502 });
  }
}
