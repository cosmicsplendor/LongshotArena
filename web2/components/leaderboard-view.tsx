'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';
import type { LeaderboardResponse } from '@/lib/types';

type Scope = 'daily' | 'season';

const SCOPES: { id: Scope; label: string }[] = [
  { id: 'daily', label: 'Daily' },
  { id: 'season', label: 'Monthly' },
];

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

export function LeaderboardView() {
  const { ready, authenticated, getAccessToken } = usePrivy();
  const [scope, setScope] = useState<Scope>('daily');
  const [boards, setBoards] = useState<Record<Scope, LeaderboardResponse | null>>({ daily: null, season: null });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempted = useRef<Set<Scope>>(new Set());

  const load = useCallback(async (next: Scope) => {
    setLoading(true);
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
    } finally {
      setLoading(false);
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
  const showSpinner = loading && !board;

  return (
    <section className="card stack">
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

      {showSpinner && <div className="loading" role="status" aria-label="Loading standings"><span className="spinner" aria-hidden="true" /></div>}

      {board && (
        <>
          <p className="hint lb-caption">{caption(board)}</p>

          {board.total === 0 ? (
            <p className="lb-empty" role="status">No entries yet — be the first to lock a lineup.</p>
          ) : (
            <div className="lb-list">
              {board.entries.map((entry, index) => (
                'gap' in entry ? (
                  <div key={`gap-${index}`} className="lb-gap" aria-hidden="true">⋯ {entry.skipped} more</div>
                ) : (
                  <div key={entry.username} className={`lb-row${entry.isMe ? ' lb-row-me' : ''}`}>
                    <span className="lb-rank">{entry.rank}</span>
                    <span className="lb-name">
                      {entry.username}
                      {entry.isMe && <span className="lb-badge">You</span>}
                    </span>
                    <span className="lb-value">${entry.value.toFixed(2)}</span>
                  </div>
                )
              ))}
            </div>
          )}

          {authenticated && (
            <p className="lb-you-line" role="status">{standing(board)}</p>
          )}
        </>
      )}
    </section>
  );
}
