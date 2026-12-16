'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import type { LeaderboardResponse } from '@/lib/types';
import { ProfileAvatar } from '@/components/profile-avatar';

type Scope = 'daily' | 'season';

/** Virtual bankroll every player starts each day with; board values are the P&L against it. */
const VIRTUAL_TOTAL = 1000;

const SCOPES: { id: Scope; label: string }[] = [
  { id: 'daily', label: 'Daily' },
  { id: 'season', label: 'Monthly' },
];

/** Renders a board value (already P&L in dollars) as signed, coloured output. */
function pnlInfo(value: number) {
  const tone = value > 0 ? 'pct-up' : value < 0 ? 'pct-down' : 'pct-neutral';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  const pct = Number(((value / VIRTUAL_TOTAL) * 100).toFixed(2));
  return {
    text: `${sign}$${Math.abs(value).toFixed(2)}`,
    pctText: `${sign}${Math.abs(pct).toFixed(2)}%`,
    tone,
  };
}

function caption(board: LeaderboardResponse): string {
  if (board.notice === 'season-just-started') return 'Season just started — showing today’s live board.';
  if (board.type === 'daily') return 'Live — values move with current prices.';
  return 'Settled when each day resolved.';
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
 * text so its height matches exactly; the fixed-height `.lb-card` keeps the
 * loaded table from shifting, so short boards just leave space in the list.
 */
const SKELETON_ROWS = 10;

function LeaderboardSkeleton() {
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
        <LeaderboardSkeleton />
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
                    const pnl = pnlInfo(entry.value);
                    return (
                      <div key={entry.username} className={`lb-row${entry.isMe ? ' lb-row-me' : ''}`}>
                        <span className="lb-rank">{entry.rank}</span>
                        <Link
                          href={`/users/${entry.username}`}
                          className="lb-avatar-link"
                          aria-label={`View ${entry.username}'s profile`}
                        >
                          <ProfileAvatar username={entry.username} photoUrl={entry.photoUrl} className="lb-avatar" />
                        </Link>
                        <span className="lb-name">
                          <Link href={`/users/${entry.username}`} className="lb-name-link">
                            {entry.username}
                          </Link>
                          {entry.isMe && <span className="lb-badge">You</span>}
                        </span>
                        <span className="lb-score">
                          <span className={`lb-value ${pnl.tone}`}>{pnl.text}</span>
                          {showPct && <span className={`pct ${pnl.tone}`}>{pnl.pctText}</span>}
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
