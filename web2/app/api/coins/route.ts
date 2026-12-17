import { getTopByVolume } from '@/lib/coingecko';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const coins = await getTopByVolume(200);
    return Response.json({ coins });
  } catch (error) {
    console.error('[coins]', error instanceof Error ? error.message : error);
    return Response.json({ error: 'Failed to load coins.' }, { status: 502 });
  }
}