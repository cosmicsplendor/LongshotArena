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

export function UserProfileView({ username, profile, error }: Props) {
  const { ready, authenticated, user, getAccessToken } = usePrivy();
  const { login } = useLogin();
  const [meUsername, setMeUsername] = useState<string | null>(null);
  const [meLoaded, setMeLoaded] = useState(false);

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

  const currentPhoto = user?.twitter?.profilePictureUrl ?? undefined;
  const isSelf = Boolean(profile && meUsername && profile.username === meUsername);

  return (
    <div className="stack" style={{ gap: 24 }}>
      <div className="row-between">
        <div className="season-head">
          <Link href="/leaderboard" className="user-season-link">
            {profile ? `S${profile.season} · Day ${profile.dayOfMonth} Leaderboard` : 'Leaderboard'} →
          </Link>
        </div>
        <div className="header-account">
          <Link href="/" className="leaderboard-link">Home</Link>
          {authenticated ? (
            !meLoaded ? (
              <span className="loading-block user-nav-skel" aria-hidden="true" />
            ) : meUsername ? (
              <Link href={`/users/${meUsername}`} className="user-nav-profile" aria-label="Your profile">
                <ProfileAvatar username={meUsername} photoUrl={currentPhoto} size={32} className="user-nav-avatar" />
                <span className="user-nav-name">@{meUsername}</span>
              </Link>
            ) : ready ? (
              <Link href="/" className="leaderboard-link">Finish setup</Link>
            ) : null
          ) : ready ? (
            <>
              <button type="button" className="leaderboard-link user-nav-action" onClick={() => login()}>Sign in</button>
              <button type="button" className="leaderboard-link user-nav-action" onClick={() => login()}>Sign up</button>
            </>
          ) : null}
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
            <Link href="/" className="icon-link">← Home</Link>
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
              <div className="user-profile-winnings">
                <span className="dash-label">Winnings</span>
                <span className="user-profile-winnings-value">
                  {profile.winnings ? (
                    <>${profile.winnings.formatted} <small>{profile.winnings.symbol}</small></>
                  ) : '—'}
                </span>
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
