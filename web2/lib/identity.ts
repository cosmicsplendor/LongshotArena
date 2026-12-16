import 'server-only';
import { redis, privy } from '@/lib/server';

export async function getIdentity(username: string): Promise<{ photoUrl?: string }> {
  const cached = await redis.get<{ photoUrl: string | null }>(`identity:${username}`);
  if (cached) return cached.photoUrl ? { photoUrl: cached.photoUrl } : {};

  try {
    const did = await redis.get<string>(`username:${username}`);
    if (!did) return {};
    const user = await privy.users()._get(did);
    const twitter = user.linked_accounts.find((account) => account.type === 'twitter_oauth');
    const photoUrl = twitter && 'profile_picture_url' in twitter ? twitter.profile_picture_url : null;
    await redis.set(`identity:${username}`, { photoUrl });
    return photoUrl ? { photoUrl } : {};
  } catch {
    await redis.set(`identity:${username}`, { photoUrl: null });
    return {};
  }
}
