import 'server-only';
import { Redis } from '@upstash/redis';
import { PrivyClient } from '@privy-io/node';
import type { NextRequest } from 'next/server';

export const redis = Redis.fromEnv();
const verificationKey = process.env.PRIVY_VERIFICATION_KEY;
export const privy = new PrivyClient({
  appId: process.env.NEXT_PUBLIC_PRIVY_APP_ID!,
  appSecret: process.env.PRIVY_APP_SECRET!,
  ...(verificationKey ? { jwtVerificationKey: verificationKey } : {}),
});

export async function requireUser(req: Request | NextRequest): Promise<string> {
  const token = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) throw new Response('Unauthorized', { status: 401 });
  try {
    const { user_id } = await privy.utils().auth().verifyAuthToken(token);
    return user_id;
  } catch (error) {
    // Keep credentials out of logs while retaining the verifier's reason for local debugging.
    console.error('[Privy] Access token verification failed:', error instanceof Error ? `${error.name}: ${error.message}` : 'Unknown verification error');
    throw new Response('Unauthorized', { status: 401 });
  }
}

export function apiError(error: unknown) {
  if (error instanceof Response) return Response.json({ error: error.status === 401 ? 'Unauthorized' : 'Request failed' }, { status: error.status });
  console.error(error);
  return Response.json({ error: 'Internal server error' }, { status: 500 });
}

export function validUsername(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9_]{3,20}$/.test(value);
}
