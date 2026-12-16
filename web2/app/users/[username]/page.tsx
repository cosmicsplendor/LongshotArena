import type { Metadata } from 'next';
import { getPublicProfile } from '@/lib/users';
import { UserProfileView } from '@/components/user-profile-view';
import type { PublicProfile } from '@/lib/types';

export const dynamic = 'force-dynamic';

export function generateMetadata({ params }: { params: { username: string } }): Metadata {
  return { title: `@${params.username} — Longshot Arena` };
}

export default async function UserPage({ params }: { params: { username: string } }) {
  let profile: PublicProfile | null = null;
  let error: string | null = null;
  try {
    profile = await getPublicProfile(params.username);
  } catch (err) {
    console.error('[users/[username]]', err instanceof Error ? err.message : err);
    error = 'Could not load this profile right now. Try again in a moment.';
  }
  return <UserProfileView username={params.username} profile={profile} error={error} />;
}
