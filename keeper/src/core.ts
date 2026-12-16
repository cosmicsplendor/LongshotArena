import { createHash } from 'node:crypto';

export const VIRTUAL_TOTAL = 1000;
export const SLOT_VALUE = VIRTUAL_TOTAL / 6;

export interface ScoreRow {
  username: string;
  value: number;
  lockedAt?: number;
}

export interface RankedEntry extends ScoreRow {
  rank: number;
}

export type PeriodType = 'daily' | 'season';

export function calculateDailyScore(
  lineup: Array<{ initialPrice: number; finalPrice: number }>,
): number {
  if (lineup.length !== 6) throw new Error('A qualifying lineup must contain exactly six picks');
  const gross = lineup.reduce((sum, pick) => {
    if (
      !Number.isFinite(pick.initialPrice) ||
      !Number.isFinite(pick.finalPrice) ||
      pick.initialPrice <= 0 ||
      pick.finalPrice <= 0
    ) {
      throw new Error('Lineup prices must be finite positive USD values');
    }
    return sum + SLOT_VALUE * (pick.finalPrice / pick.initialPrice);
  }, 0);
  // Score is P&L against the $1,000 bankroll, so it can be negative.
  const score = gross - VIRTUAL_TOTAL;
  if (!Number.isFinite(score)) throw new Error('Daily lineup score is not finite');
  return score;
}

export function sortDaily<T extends ScoreRow>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (b.value !== a.value) return b.value - a.value;
    if (a.lockedAt !== undefined && b.lockedAt !== undefined && a.lockedAt !== b.lockedAt) {
      return a.lockedAt - b.lockedAt;
    }
    return a.username.localeCompare(b.username);
  });
}

export function sortSeason<T extends ScoreRow>(rows: T[]): T[] {
  return [...rows].sort((a, b) => b.value - a.value || a.username.localeCompare(b.username));
}

export function rankRows(rows: ScoreRow[]): RankedEntry[] {
  return rows.map((row, index) => ({ ...row, rank: index + 1 }));
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(value);
}

function sha256(data: Buffer | string): Buffer {
  return createHash('sha256').update(data).digest();
}

export function merkleRoot(
  periodType: PeriodType,
  periodId: number,
  genesisTimestamp: number,
  entries: unknown[],
): Buffer {
  const leaves = entries.length
    ? entries.map((entry) =>
        sha256(
          Buffer.concat([
            Buffer.from([0]),
            Buffer.from(canonicalJson({ periodType, periodId, genesisTimestamp, entry })),
          ]),
        ),
      )
    : [
        sha256(
          Buffer.concat([
            Buffer.from([0]),
            Buffer.from(canonicalJson({ periodType, periodId, genesisTimestamp, entry: null })),
          ]),
        ),
      ];

  let level = leaves;
  while (level.length > 1) {
    const next: Buffer[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = level[i + 1] ?? left;
      next.push(sha256(Buffer.concat([Buffer.from([1]), left, right])));
    }
    level = next;
  }
  return level[0];
}

export function dayIdAt(unixTimestamp: number, genesisTimestamp: number, secondsPerDay: number): number {
  if (unixTimestamp < genesisTimestamp) throw new Error('Game has not started yet');
  return Math.floor((unixTimestamp - genesisTimestamp) / secondsPerDay);
}

export function seasonForDay(dayId: number, daysPerSeason: number): number {
  return Math.floor(dayId / daysPerSeason) + 1;
}

export interface PriceSample {
  timestamp: number;
  price: number;
}

export function pickNearestSample(
  points: Array<[number, number]>,
  target: number,
): PriceSample {
  let best: PriceSample | null = null;
  for (const point of points) {
    const rawTimestamp = point?.[0];
    const price = point?.[1];
    if (
      typeof rawTimestamp !== 'number' ||
      typeof price !== 'number' ||
      !Number.isFinite(rawTimestamp) ||
      !Number.isFinite(price) ||
      price <= 0
    ) {
      continue;
    }
    const timestamp = Math.round(rawTimestamp > 1e11 ? rawTimestamp / 1000 : rawTimestamp);
    if (!best || Math.abs(timestamp - target) < Math.abs(best.timestamp - target)) {
      best = { timestamp, price };
    }
  }
  if (!best) throw new Error('No usable historical price samples were returned');
  return best;
}
