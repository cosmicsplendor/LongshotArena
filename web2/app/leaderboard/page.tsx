import type { Metadata } from 'next';
import { LeaderboardView } from '@/components/leaderboard-view';

export const metadata: Metadata = {
  title: 'Leaderboard — Longshot Arena',
};

export default function LeaderboardPage() {
  return <LeaderboardView />;
}
