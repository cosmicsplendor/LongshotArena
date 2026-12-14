import 'server-only';
import { Redis } from '@upstash/redis';
import { importSPKI, jwtVerify } from 'jose';
import { PrivyClient } from '@privy-io/node';
import type { NextRequest } from 'next/server';

export const redis = Redis.fromEnv();
export const privy = new PrivyClient({ appId: process.env.NEXT_PUBLIC_PRIVY_APP_ID!, appSecret: process.env.PRIVY_APP_SECRET! });

export async function requireUser(req: Request | NextRequest): Promise<string> {
  const token = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) throw new Response('Unauthorized', { status: 401 });
  try {
    const pem = process.env.PRIVY_VERIFICATION_KEY;
    const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
    if (!pem || !appId) throw new Error('Missing Privy verification configuration');
    const key = await importSPKI(pem.replace(/\\n/g, '\n'), 'ES256');
    const { payload } = await jwtVerify(token, key, { audience: appId });
    if (typeof payload.sub !== 'string' || payload.iss !== 'privy.io') throw new Error('Invalid Privy token claims');
    return payload.sub;
  } catch {
    throw new Response('Unauthorized', { status: 401 });
  }
}

export function apiError(error: unknown) {
  if (error instanceof Response) return error;
  console.error(error);
  return Response.json({ error: 'Internal server error' }, { status: 500 });
}

export function validUsername(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9_]{3,20}$/.test(value);
}
