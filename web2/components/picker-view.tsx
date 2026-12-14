'use client';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/button';
import { CountdownTimer } from '@/components/countdown-timer';
import { SearchModal } from '@/components/search-modal';
import { CoinTabs } from '@/components/coin-tabs';
import { PortfolioView } from '@/components/portfolio-view';
import type { CoinSummary, LockedLineup, GameState, ConfigState } from '@/lib/types';

interface Props {
  token: string;
  wallet: string;
}

type Status = { kind: 'info' | 'ok' | 'error'; text: string };

async function authed(path: string, token: string, init?: RequestInit) {
  const res = await fetch(path, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  });
  const data = await res.json();
  if (!res.ok) throw new Error((data as { error?: string }).error ?? 'Request failed');
  return data;
}

export function PickerView({ token, wallet }: Props) {
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [config, setConfig] = useState<ConfigState | null>(null);
  const [balance, setBalance] = useState<{ formatted: string; symbol: string } | null>(null);
  const [picks, setPicks] = useState<string[]>([]);
  const [locked, setLocked] = useState<LockedLineup | null>(null);
  const [dayId, setDayId] = useState<string | null>(null);
  const [coinCache, setCoinCache] = useState<Record<string, CoinSummary>>({});
  const [showSearch, setShowSearch] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [saving, setSaving] = useState(false);
  const [locking, setLocking] = useState(false);
  const [loading, setLoading] = useState(true);

  // Load everything in parallel on mount.
  useEffect(() => {
    void (async () => {
      try {
        const [gs, cfg, bal, lineup] = await Promise.all([
          fetch('/api/game/state').then((r) => r.json()) as Promise<GameState>,
          fetch('/api/game/config').then((r) => r.json()) as Promise<ConfigState>,
          fetch(`/api/balance?address=${encodeURIComponent(wallet)}`).then((r) => r.json()),
          authed('/api/lineups/pick', token),
        ]);
        setGameState(gs);
        setConfig(cfg);
        setBalance(bal);
        setDayId(lineup.dayId);
        setPicks(lineup.picked ?? []);
        if (lineup.locked) {
          setLocked(lineup.locked as LockedLineup);
        }
      } catch (err) {
        setStatus({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to load.' });
      } finally {
        setLoading(false);
      }
    })();
  }, [token, wallet]);

  const addPick = useCallback((coin: CoinSummary) => {
    if (picks.includes(coin.id)) return;
    if (picks.length >= 6) { setStatus({ kind: 'error', text: 'You already have 6 picks. Remove one first.' }); return; }
    setCoinCache((c) => ({ ...c, [coin.id]: coin }));
    setPicks((p) => [...p, coin.id]);
  }, [picks]);

  const removePick = useCallback((id: string) => {
    setPicks((p) => p.filter((s) => s !== id));
  }, []);

  async function savePicks() {
    setSaving(true); setStatus(null);
    try {
      await authed('/api/lineups/pick', token, { method: 'POST', body: JSON.stringify({ picks }) });
      setStatus({ kind: 'ok', text: 'Picks saved.' });
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : 'Save failed.' });
    } finally { setSaving(false); }
  }

  async function lockPicks() {
    if (picks.length !== 6) { setStatus({ kind: 'error', text: 'You need exactly 6 picks to lock.' }); return; }
    setLocking(true); setStatus({ kind: 'info', text: 'Fetching prices and locking…' });
    try {
      // Save first to ensure Redis is up to date, then lock.
      await authed('/api/lineups/pick', token, { method: 'POST', body: JSON.stringify({ picks }) });
      const lockData = await authed('/api/lineups/lock', token, { method: 'POST' });
      setLocked(lockData as LockedLineup);
      setStatus({ kind: 'ok', text: 'Lineup locked! Good luck.' });
    } catch (err) {
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : 'Lock failed.' });
    } finally { setLocking(false); }
  }

  if (loading) return <div className="loading"><span className="spinner" aria-hidden="true" /></div>;

  const secondsToResolution = config?.secondsToResolution ?? 0;

  // ---------------------------------------------------------------------------
  // Locked view — portfolio
  // ---------------------------------------------------------------------------
  if (locked) {
    return (
      <div className="dashboard stack">
        <DashboardHeader
          gameState={gameState}
          balance={balance}
          secondsToResolution={secondsToResolution}
          dayId={dayId}
        />
        {status && <p className={`status ${status.kind === 'error' ? 'status-error' : 'status-ok'}`} role="status">{status.text}</p>}
        <PortfolioView lockedAt={locked.lockedAt} lineups={locked.lineups} />
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Picker view
  // ---------------------------------------------------------------------------
  return (
    <div className="dashboard stack">
      <DashboardHeader
        gameState={gameState}
        balance={balance}
        secondsToResolution={secondsToResolution}
        dayId={dayId}
      />

      {status && <p className={`status ${status.kind === 'error' ? 'status-error' : status.kind === 'ok' ? 'status-ok' : ''}`} role="status">{status.text}</p>}

      {/* Search trigger */}
      <div className="picker-search-row">
        <button className="btn btn-secondary picker-search-btn" onClick={() => setShowSearch(true)}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="6.5" cy="6.5" r="4.5" stroke="currentColor" strokeWidth="1.5" />
            <path d="M10 10L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          Search tokens
        </button>
        <span className="hint">{picks.length}/6 picked</span>
      </div>

      {/* Current picks */}
      {picks.length > 0 && (
        <div className="picks-list">
          {picks.map((slug, i) => {
            const coin = coinCache[slug];
            return (
              <div key={slug} className="pick-item">
                <span className="pick-rank">#{i + 1}</span>
                {coin?.image && <img src={coin.image} alt="" width={22} height={22} className="coin-img-sm" />}
                <span className="pick-slug">{coin ? `${coin.symbol.toUpperCase()} · ${coin.name}` : slug}</span>
                {coin && <span className="pick-price">${coin.current_price.toLocaleString()}</span>}
                <button className="btn btn-ghost pick-remove" onClick={() => removePick(slug)} aria-label={`Remove ${slug}`}>✕</button>
              </div>
            );
          })}
        </div>
      )}

      {picks.length === 0 && (
        <p className="hint" style={{ textAlign: 'center', padding: '16px 0' }}>
          Search for tokens above, or pick from trending below.
        </p>
      )}

      {/* Trending / sponsored tabs */}
      <CoinTabs
        disabledIds={picks}
        onPick={(coin) => addPick(coin)}
      />

      {/* Action buttons */}
      <div className="picker-actions">
        <Button variant="secondary" loading={saving} loadingText="Saving…" onClick={() => void savePicks()} disabled={picks.length === 0}>
          Save picks
        </Button>
        <Button loading={locking} loadingText="Locking…" onClick={() => void lockPicks()} disabled={picks.length !== 6}>
          Lock lineup ({picks.length}/6)
        </Button>
      </div>

      {showSearch && (
        <SearchModal
          onSelect={addPick}
          onClose={() => setShowSearch(false)}
          disabledIds={picks}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared dashboard header — prize info + countdown + balance
// ---------------------------------------------------------------------------
function DashboardHeader({ gameState, balance, secondsToResolution, dayId }: {
  gameState: GameState | null;
  balance: { formatted: string; symbol: string } | null;
  secondsToResolution: number;
  dayId: string | null;
}) {
  return (
    <div className="dash-header card">
      <div className="dash-prizes">
        {gameState && (
          <>
            <div className="stat-block">
              <span className="stat-label">Today's prize</span>
              <span className="stat-value">${gameState.todaysPrizeAmount.toFixed(2)} <small>USDC</small></span>
            </div>
            <div className="stat-block">
              <span className="stat-label">Month's prize</span>
              <span className="stat-value">${gameState.monthsPrizeAmount.toFixed(2)} <small>USDC</small></span>
            </div>
            <div className="stat-block">
              <span className="stat-label">Season</span>
              <span className="stat-value">S{gameState.currentSeason} · Day {gameState.currentDayOfMonth}</span>
            </div>
          </>
        )}
        {balance && (
          <div className="stat-block">
            <span className="stat-label">Your balance</span>
            <span className="stat-value">${balance.formatted} <small>{balance.symbol}</small></span>
          </div>
        )}
      </div>
      <div className="dash-countdown">
        <CountdownTimer initialSeconds={secondsToResolution} />
        {dayId && <span className="hint" style={{ fontSize: 11 }}>Day #{dayId}</span>}
      </div>
    </div>
  );
}
