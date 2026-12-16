'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useLogin, usePrivy } from '@privy-io/react-auth';
import { PortfolioView } from '@/components/portfolio-view';
import { ProfileAvatar } from '@/components/profile-avatar';
import type { PublicProfile } from '@/lib/types';

interface Props {
  username: string;
  profile: PublicProfile | null;
  error?: string | null;
}

interface SeasonStats {
  rank: number;
  portfolioValue: number;
}

export function UserProfileView({ username, profile, error }: Props) {
  const { ready, authenticated, user, getAccessToken } = usePrivy();
  const { login } = useLogin();
  const [meUsername, setMeUsername] = useState<string | null>(null);
  const [meLoaded, setMeLoaded] = useState(false);
  const [seasonStats, setSeasonStats] = useState<SeasonStats | null>(null);
  const [seasonStatsError, setSeasonStatsError] = useState(false);

  useEffect(() => {
    if (!authenticated) {
      setMeUsername(null);
      setMeLoaded(false);
      return;
    }
    let cancelled = false;
    setMeLoaded(false);
    void (async () => {
      try {
        const token = await getAccessToken();
        if (token) {
          const res = await fetch('/api/me', { headers: { Authorization: `Bearer ${token}` } });
          if (res.ok) {
            const data = await res.json() as { username?: string };
            if (!cancelled && data.username) setMeUsername(data.username);
          }
        }
      } catch { /* keep nav minimal */ } finally {
        if (!cancelled) setMeLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, [authenticated, getAccessToken]);

  useEffect(() => {
    setSeasonStats(null);
    setSeasonStatsError(false);
    if (!profile) return;

    let cancelled = false;
    void (async () => {
      try {
        const query = new URLSearchParams({ season: profile.season });
        const response = await fetch(
          `/api/leaderboard/season/${encodeURIComponent(profile.username)}?${query}`,
          { cache: 'no-store' },
        );
        const data = await response.json() as {
          rank?: number | null;
          portfolioValue?: number | null;
          error?: string;
        };
        if (!response.ok) throw new Error(data.error ?? 'Could not load season stats.');
        if (
          !cancelled &&
          typeof data.rank === 'number' &&
          Number.isInteger(data.rank) &&
          typeof data.portfolioValue === 'number' &&
          Number.isFinite(data.portfolioValue)
        ) {
          setSeasonStats({ rank: data.rank, portfolioValue: data.portfolioValue });
        }
      } catch (statsError) {
        if (cancelled) return;
        console.error('[user-profile] Failed to load season stats:', statsError);
        setSeasonStatsError(true);
      }
    })();

    return () => { cancelled = true; };
  }, [profile?.season, profile?.username]);

  const currentPhoto = user?.twitter?.profilePictureUrl ?? undefined;
  const isSelf = Boolean(profile && meUsername && profile.username === meUsername);

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="row-between">
        <div className="season-head">
          {profile && (
            <h2 className="user-season-label">S{profile.season} · Day {profile.dayOfMonth}</h2>
          )}
        </div>
        <div className="header-account">
          <Link href="/leaderboard" className="leaderboard-link">Leaderboard →</Link>
        </div>
      </div>

      {!profile ? (
        <section className="card stack">
          <div>
            <p className="eyebrow">Profile</p>
            <h2>{error ? 'Profile unavailable' : 'User not found'}</h2>
            <p className="muted">{error ?? `No player named @${username} exists.`}</p>
          </div>
          <div className="user-missing-links">
            <Link href="/leaderboard" className="icon-link">Leaderboard →</Link>
          </div>
        </section>
      ) : (
        <div className="dashboard stack">
          <section className="card user-profile-card">
            <ProfileAvatar username={profile.username} photoUrl={profile.photoUrl} size={72} className="user-profile-avatar" />
            <div className="user-profile-info">
              <div className="user-profile-names">
                <h1 className="user-profile-name">{profile.username}</h1>
                {isSelf && <span className="lb-badge">You</span>}
              </div>
              <div className="user-profile-stats">
                <div className="user-profile-winnings">
                  <span className="dash-label">Winnings</span>
                  <span className="user-profile-winnings-value">
                    {profile.winnings ? (
                      <>${profile.winnings.formatted} <small>{profile.winnings.symbol}</small></>
                    ) : '—'}
                  </span>
                </div>
                {seasonStats && (
                  <>
                    <div className="user-profile-winnings">
                      <span className="dash-label">SZN RANK</span>
                      <span className="user-profile-winnings-value">#{seasonStats.rank}</span>
                    </div>
                    <div className="user-profile-winnings">
                      <span className="dash-label">SZN P&L</span>
                      <span className="user-profile-winnings-value">{seasonStats.portfolioValue.toFixed(2)} <em>$v</em></span>
                    </div>
                  </>
                )}
                {seasonStatsError && <span className="hint" role="status">Season stats unavailable.</span>}
              </div>
            </div>
          </section>

          {profile.locked ? (
            <PortfolioView
              lockedAt={profile.locked.lockedAt}
              lineups={profile.locked.lineups}
              coins={Object.fromEntries(profile.coins.map((coin) => [coin.id, coin]))}
              ranksOnly
              live={false}
            />
          ) : (
            <section className="card user-no-lineup">
              <p className="eyebrow">Today&apos;s lineup</p>
              <p className="muted">@{profile.username} hasn&apos;t locked a lineup today.</p>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
