import { redis, apiError } from '@/lib/server';
import type { DumpRecord, DumpsResponse } from '@/lib/types';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/dumps
 *
 * Public. Lists every published result dump, newest first.
 *
 * The keeper mirrors each Gist publication under a date-addressed key
 * (`keeper:dump:{type}:date:{date}`), so this route scans those keys and
 * returns the Gist page, raw canonical JSON, digest, and period metadata keyed
 * by the period start date.
 */

interface StoredPublication {
  gistId?: string;
  publicUrl?: string;
  rawUrl?: string;
  digest?: string;
  periodType?: 'daily' | 'season';
  periodId?: number;
  boundary?: number;
  periodStart?: string;
  publishedAt?: string;
}

const TYPES = ['daily', 'season'] as const;

export async function GET() {
  try {
    const keys = (await Promise.all(TYPES.map((type) => redis.keys(`keeper:dump:${type}:date:*`)))).flat();
    const values = keys.length
      ? ((await redis.mget<StoredPublication[]>(...keys)) as (StoredPublication | null)[])
      : [];

    const dumps: DumpRecord[] = [];
    keys.forEach((key, index) => {
      const publication = values[index];
      if (!publication?.publicUrl || !publication.rawUrl) return;
      const type = key.split(':')[2] as 'daily' | 'season';
      dumps.push({
        type: publication.periodType ?? type,
        periodId: publication.periodId ?? 0,
        date: publication.periodStart ?? key.split(':')[4] ?? '',
        boundary: publication.boundary ?? 0,
        gistId: publication.gistId ?? '',
        publicUrl: publication.publicUrl,
        rawUrl: publication.rawUrl,
        digest: publication.digest ?? '',
        publishedAt: publication.publishedAt,
      });
    });

    dumps.sort((a, b) => b.date.localeCompare(a.date) || b.periodId - a.periodId);

    const body: DumpsResponse = { dumps };
    return Response.json(body);
  } catch (error) { return apiError(error); }
}
