import { apiError, redis, requireUser } from '@/lib/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function formatTokenAmount(baseUnits: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const cents = (baseUnits * 100n + scale / 2n) / scale;
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
}

export async function GET(req: Request) {
  try {
    const did = await requireUser(req);
    const wallet = await redis.get<string>(`wallet:${did}`);
    if (!wallet) return Response.json({ error: 'Wallet not linked' }, { status: 404 });

    const decimals = Number(process.env.SOLANA_USDC_DECIMALS ?? 6);
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
      throw new Error('SOLANA_USDC_DECIMALS must be an integer from 0 to 18');
    }

    const result = await redis.eval(
      "local amount = redis.call('GET', KEYS[1]); return {'v' .. (amount or '0')}",
      [`winnings:total:${wallet}`],
      [],
    );
    const raw = Array.isArray(result) ? result[0] : undefined;
    if (typeof raw !== 'string' || !/^v\d+$/.test(raw)) {
      throw new Error('Stored winnings total is invalid');
    }
    const baseUnits = BigInt(raw.slice(1));

    return Response.json({
      baseUnits: baseUnits.toString(),
      formatted: formatTokenAmount(baseUnits, decimals),
      symbol: process.env.SOLANA_USDC_SYMBOL ?? 'USDC',
    });
  } catch (error) {
    return apiError(error);
  }
}
