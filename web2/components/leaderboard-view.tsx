'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import type { LeaderboardResponse } from '@/lib/types';

type Scope = 'daily' | 'season';

/** Every player starts a day with $100 virtual, so this is the break-even mark. */
const STARTING_VALUE = 100;

const SCOPES: { id: Scope; label: string }[] = [
  { id: 'daily', label: 'Daily' },
  { id: 'season', label: 'Monthly' },
];

function pctInfo(value: number) {
  const pct = Number((((value - STARTING_VALUE) / STARTING_VALUE) * 100).toFixed(2));
  if (pct === 0) return { text: '0.00%', tone: 'pct-neutral' };
  return { text: `${pct > 0 ? '+' : '-'}${Math.abs(pct).toFixed(2)}%`, tone: pct > 0 ? 'pct-up' : 'pct-down' };
}

function caption(board: LeaderboardResponse): string {
  if (board.notice === 'season-just-started') return 'Season just started — showing today’s live board.';
  if (board.type === 'daily') return 'Live — values move with current prices.';
  return 'Settled when each day resolved.';
}

function LeaderboardAvatar({ username, photoUrl }: { username: string; photoUrl?: string }) {
  const [photoFailed, setPhotoFailed] = useState(false);
  let h = 0;
  for (let i = 0; i < username.length; i++) h = (h * 31 + username.charCodeAt(i)) >>> 0;
  const hue1 = h % 360;
  const hue2 = (hue1 + 47) % 360;
  const letter = username.replace(/[^a-z0-9]/gi, '').charAt(0).toUpperCase();
  const id = `lb-av-${h.toString(36)}-${username.length}`;

  if (photoUrl && !photoFailed) {
    return (
      <img
        className="lb-avatar"
        src={photoUrl}
        alt=""
        width={36}
        height={36}
        onError={() => setPhotoFailed(true)}
      />
    );
  }

  return (
    <svg className="lb-avatar" width={36} height={36} viewBox="0 0 36 36" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={`hsl(${hue1},70%,55%)`} />
          <stop offset="100%" stopColor={`hsl(${hue2},65%,42%)`} />
        </linearGradient>
      </defs>
      <rect width="36" height="36" rx="18" fill={`url(#${id})`} />
      <text x="18" y="23" textAnchor="middle" fontSize="15" fontWeight="700" fill="#fff" fontFamily="system-ui,sans-serif">{letter}</text>
    </svg>
  );
}

function standing(board: LeaderboardResponse): string {
  if (board.me) {
    return board.type === 'daily'
      ? `You’re ranked #${board.me.rank} of ${board.total} today.`
      : `You’re ranked #${board.me.rank} of ${board.total} this season.`;
  }
  return board.type === 'daily'
    ? 'Lock a lineup to appear on today’s board.'
    : 'You’re not on this season’s board yet.';
}

/**
 * Mirrors the loaded card. The header reuses the real markup with transparent
 * text so its height matches exactly; a fixed row count plus `.lb-list`
 * min-height keep the loaded table from shrinking for short boards.
 */
const SKELETON_ROWS = 10;

function LeaderboardSkeleton({ showYouLine }: { showYouLine: boolean }) {
  return (
    <div className="lb-skeleton" role="status" aria-label="Loading standings">
      <div className="lb-head" aria-hidden="true">
        <div>
          <p className="eyebrow"><span className="loading-block lb-sk-text">Longshot Arena</span></p>
          <h2><span className="loading-block lb-sk-text">Leaderboard</span></h2>
          <p className="lb-sub"><span className="loading-block lb-sk-text">Season 1 · Day 1</span></p>
        </div>
        <div className="tab-bar">
          <span className="loading-block sk-lb-tab" />
          <span className="loading-block sk-lb-tab" />
        </div>
      </div>
      <p className="hint lb-caption" aria-hidden="true">
        <span className="loading-block lb-sk-text">Live — values move with current prices.</span>
      </p>
      <div className="lb-list" aria-hidden="true">
        {Array.from({ length: SKELETON_ROWS }, (_, i) => (
          <div key={i} className="lb-row lb-row-sk">
            <span className="lb-rank"><span className="loading-block sk-lb-rank" /></span>
            <span className="loading-avatar" />
            <span className="lb-name"><span className="loading-block sk-lb-name" /></span>
            <span className="lb-score"><span className="loading-block sk-lb-value" /></span>
          </div>
        ))}
      </div>
      {showYouLine && (
        <p className="lb-you-line" aria-hidden="true">
          <span className="loading-block lb-sk-text">You’re ranked #1 of 1 today.</span>
        </p>
      )}
    </div>
  );
}

export function LeaderboardView() {
  const { ready, authenticated, getAccessToken } = usePrivy();
  const [scope, setScope] = useState<Scope>('daily');
  const [boards, setBoards] = useState<Record<Scope, LeaderboardResponse | null>>({ daily: null, season: null });
  const [error, setError] = useState<string | null>(null);
  const attempted = useRef<Set<Scope>>(new Set());

  const load = useCallback(async (next: Scope) => {
    setError(null);
    try {
      let token: string | null = null;
      if (authenticated) {
        try { token = await getAccessToken(); } catch { token = null; }
      }
      const res = await fetch(`/api/leaderboard?type=${next}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        cache: 'no-store',
      });
      const data = await res.json() as LeaderboardResponse & { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not load the leaderboard.');
      setBoards((current) => ({ ...current, [next]: data }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the leaderboard.');
    }
  }, [authenticated, getAccessToken]);

  // Load each board once, then serve toggles from the client cache.
  useEffect(() => {
    if (!ready || attempted.current.has(scope)) return;
    attempted.current.add(scope);
    void load(scope);
  }, [ready, scope, load]);

  const board = boards[scope];
  const meta = boards.daily ?? boards.season;
  // Show the skeleton from the very first paint (before the board for this
  // scope has loaded) so the real header never flashes ahead of it.
  const showSkeleton = !board && !error;
  // Percent only makes sense on a single day's board; the season board sums
  // across days, so a higher rank there isn't a higher percent gain.
  const showPct = board?.kind === 'realtime';

  return (
    <section className="card stack lb-card">
      {showSkeleton ? (
        <LeaderboardSkeleton showYouLine={authenticated} />
      ) : (
        <>
          <div className="lb-head">
            <div>
              <p className="eyebrow">Longshot Arena</p>
              <h2>Leaderboard</h2>
              <p className="lb-sub">
                {meta ? `Season ${meta.season} · Day ${meta.dayOfMonth}` : 'Loading latest standings…'}
                {board && board.total > 0 ? ` · ${board.total} player${board.total === 1 ? '' : 's'}` : ''}
              </p>
            </div>
            <div className="tab-bar" role="group" aria-label="Leaderboard scope">
              {SCOPES.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={`tab-btn${scope === option.id ? ' tab-active' : ''}`}
                  aria-pressed={scope === option.id}
                  onClick={() => setScope(option.id)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {error && <p className="status status-error" role="status">{error}</p>}

          {board && (
            <>
              <p className="hint lb-caption">{caption(board)}</p>

              {board.total === 0 ? (
                <p className="lb-empty" role="status">No entries yet — be the first to lock a lineup.</p>
              ) : (
                <div className="lb-list">
                  {board.entries.map((entry, index) => {
                    if ('gap' in entry) {
                      return <div key={`gap-${index}`} className="lb-gap" aria-hidden="true">⋯ {entry.skipped} more</div>;
                    }
                    const delta = pctInfo(entry.value);
                    return (
                      <div key={entry.username} className={`lb-row${entry.isMe ? ' lb-row-me' : ''}`}>
                        <span className="lb-rank">{entry.rank}</span>
                        <LeaderboardAvatar username={entry.username} photoUrl={entry.photoUrl} />
                        <span className="lb-name">
                          {entry.username}
                          {entry.isMe && <span className="lb-badge">You</span>}
                        </span>
                        <span className="lb-score">
                          <span className="lb-value">${entry.value.toFixed(2)}</span>
                          {showPct && <span className={`pct ${delta.tone}`}>{delta.text}</span>}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}

              {authenticated && (
                <p className="lb-you-line" role="status">{standing(board)}</p>
              )}
            </>
          )}
        </>
      )}

      <p className="lb-foot">
        <Link className="icon-link" href="/dumps">Archived result dumps →</Link>
      </p>
    </section>
  );
}
