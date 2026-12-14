import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Leaderboard — Longshot Arena',
};

export default function LeaderboardPage() {
  return (
    <section className="card panel-narrow stack">
      <div>
        <p className="eyebrow">Longshot Arena</p>
        <h2>Leaderboard</h2>
        <p className="muted" style={{ marginTop: 6, fontSize: 14 }}>Coming soon.</p>
      </div>
    </section>
  );
}
