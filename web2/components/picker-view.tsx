'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/button';
import { CountdownTimer } from '@/components/countdown-timer';
import { SearchModal } from '@/components/search-modal';
import { SwipeDeck } from '@/components/swipe-deck';
import { PortfolioView } from '@/components/portfolio-view';
import type { CoinSummary, LockedLineup, GameState, ConfigState } from '@/lib/types';

interface Props {
  token: string;
  onSeasonDay?: (label: string) => void;
}

type Status = { kind: 'info' | 'ok' | 'error'; text: string };
type PickableCoin = Pick<CoinSummary, 'id' | 'symbol' | 'name' | 'image'>;
type SaveState = 'idle' | 'saving' | 'saved' | 'error';
type VaultState = {
  formatted: string;
  amount: number;
  address: string;
  explorerUrl: string;
};

const SLOT_COUNT = 6;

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

function coinSymbol(slug: string, coin?: CoinSummary): string {
  return coin?.symbol ? coin.symbol.toUpperCase() : slug.split('-')[0].toUpperCase();
}

function StatusMessage({ status, onDismiss }: { status: Status; onDismiss: () => void }) {
  useEffect(() => {
    if (status.kind !== 'ok') return;
    const timer = window.setTimeout(onDismiss, 5000);
    return () => window.clearTimeout(timer);
  }, [status, onDismiss]);

  return (
    <div
      className={`status ${status.kind === 'error' ? 'status-error' : status.kind === 'ok' ? 'status-ok' : ''}`}
      role="status"
    >
      <span className="status-text">{status.text}</span>
      <button type="button" className="status-dismiss" onClick={onDismiss} aria-label="Dismiss message">
        ×
      </button>
    </div>
  );
}

function CoinCircle({ coin, symbol }: { coin?: CoinSummary; symbol: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [coin?.image]);

  if (coin?.image && !failed) {
    return (
      <img
        src={coin.image}
        alt=""
        width={52}
        height={52}
        className="slot-logo"
        onError={() => setFailed(true)}
      />
    );
  }
  return <span className="slot-logo slot-logo-fallback" aria-hidden="true">{symbol.slice(0, 3)}</span>;
}

export function PickerView({ token, onSeasonDay }: Props) {
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [config, setConfig] = useState<ConfigState | null>(null);
  const [winnings, setWinnings] = useState<{ formatted: string; symbol: string } | null>(null);
  const [vault, setVault] = useState<VaultState | null>(null);
  const [picks, setPicks] = useState<string[]>([]);
  const [locked, setLocked] = useState<LockedLineup | null>(null);
  const [coinCache, setCoinCache] = useState<Record<string, CoinSummary>>({});
  const [showSearch, setShowSearch] = useState(false);
  const [showDeck, setShowDeck] = useState(false);
  const [confirmingLock, setConfirmingLock] = useState(false);
  const [status, setStatus] = useState<Status | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [locking, setLocking] = useState(false);
  const [loading, setLoading] = useState(true);

  const lastSavedRef = useRef('[]');
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const dismissStatus = useCallback(() => setStatus(null), []);

  // Load everything in parallel on mount.
  useEffect(() => {
    void (async () => {
      try {
        const [gs, cfg, earned, vaultData, lineup] = await Promise.all([
          fetch('/api/game/state').then((r) => r.json()) as Promise<GameState>,
          fetch('/api/game/config').then((r) => r.json()) as Promise<ConfigState>,
          authed('/api/winnings', token) as Promise<{ formatted: string; symbol: string }>,
          fetch('/api/game/vault').then((r) => r.json()) as Promise<VaultState>,
          authed('/api/lineups/pick', token) as Promise<{
            dayId: string;
            picked?: string[];
            locked?: LockedLineup | null;
            coins?: CoinSummary[];
          }>,
        ]);
        setGameState(gs);
        setConfig(cfg);
        setWinnings(earned);
        if (Number.isFinite(vaultData.amount)) setVault(vaultData);
        if (gs?.currentSeason && gs?.currentDayOfMonth) {
          onSeasonDay?.(`S${gs.currentSeason} · Day ${gs.currentDayOfMonth}`);
        }
        const initialPicks = lineup.picked ?? [];
        lastSavedRef.current = JSON.stringify(initialPicks);
        setPicks(initialPicks);
        if (lineup.coins?.length) {
          setCoinCache(Object.fromEntries(lineup.coins.map((coin) => [coin.id, coin])));
        }
        if (lineup.locked) {
          setLocked(lineup.locked);
        }
      } catch (err) {
        setStatus({ kind: 'error', text: err instanceof Error ? err.message : 'Failed to load.' });
      } finally {
        setLoading(false);
      }
    })();
  }, [token, onSeasonDay]);

  const persistPicks = useCallback((next: string[]) => {
    const snapshot = JSON.stringify(next);
    const body = JSON.stringify({ picks: next });
    setSaveState('saving');
    const request = saveQueueRef.current.then(async () => {
      try {
        await authed('/api/lineups/pick', token, { method: 'POST', body });
        lastSavedRef.current = snapshot;
        setSaveState('saved');
        setStatus((s) => (s?.kind === 'error' ? null : s));
      } catch (err) {
        setSaveState('error');
        setStatus({ kind: 'error', text: err instanceof Error ? err.message : 'Save failed.' });
      }
    });
    saveQueueRef.current = request;
    return request;
  }, [token]);

  // Autosave the draft shortly after picks change.
  useEffect(() => {
    if (loading || locked || locking || confirmingLock) return;
    if (JSON.stringify(picks) === lastSavedRef.current) return;
    const timer = setTimeout(() => { void persistPicks(picks); }, 500);
    return () => clearTimeout(timer);
  }, [picks, loading, locked, locking, confirmingLock, persistPicks]);

  // Close the lock confirmation with Escape.
  useEffect(() => {
    if (!confirmingLock) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !locking) setConfirmingLock(false);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [confirmingLock, locking]);

  const addPick = useCallback((coin: PickableCoin) => {
    if (locking || confirmingLock) return;
    if (picks.includes(coin.id)) return;
    if (picks.length >= SLOT_COUNT) { setStatus({ kind: 'error', text: 'You already have 6 picks. Remove one first.' }); return; }
    setCoinCache((c) => ({
      ...c,
      [coin.id]: {
        current_price: 0,
        price_change_percentage_24h: 0,
        market_cap: 0,
        total_volume: 0,
        ...coin,
      },
    }));
    setPicks((p) => [...p, coin.id]);
  }, [picks, locking, confirmingLock]);

  const removePick = useCallback((id: string) => {
    if (locking || confirmingLock) return;
    setPicks((p) => p.filter((s) => s !== id));
  }, [locking, confirmingLock]);

  async function lockPicks() {
    if (picks.length !== SLOT_COUNT) {
      setStatus({ kind: 'error', text: 'You need exactly 6 picks to lock.' });
      setConfirmingLock(false);
      return;
    }
    setLocking(true);
    setStatus({ kind: 'info', text: 'Locking your lineup…' });
    try {
      await saveQueueRef.current;
      const snapshot = JSON.stringify(picks);
      await authed('/api/lineups/pick', token, { method: 'POST', body: JSON.stringify({ picks }) });
      lastSavedRef.current = snapshot;
      setSaveState('saved');
      const lockData = await authed('/api/lineups/lock', token, { method: 'POST' });
      setLocked(lockData as LockedLineup);
      setConfirmingLock(false);
      setStatus({ kind: 'ok', text: 'Lineup locked. Good luck.' });
    } catch (err) {
      setConfirmingLock(false);
      setStatus({ kind: 'error', text: err instanceof Error ? err.message : 'Lock failed.' });
    } finally {
      setLocking(false);
    }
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
          winnings={winnings}
          vault={vault}
          secondsToResolution={secondsToResolution}
        />
        {status && <StatusMessage status={status} onDismiss={dismissStatus} />}
        <PortfolioView lockedAt={locked.lockedAt} lineups={locked.lineups} coins={coinCache} />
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
        winnings={winnings}
        vault={vault}
        secondsToResolution={secondsToResolution}
      />

      {status && <StatusMessage status={status} onDismiss={dismissStatus} />}

      {/* Search trigger */}
      <div className="picker-search-row">
        <button
          className="btn btn-secondary picker-search-btn"
          onClick={() => setShowSearch(true)}
          disabled={locking || confirmingLock}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="6.5" cy="6.5" r="4.5" stroke="currentColor" strokeWidth="1.5" />
            <path d="M10 10L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          Search tokens
        </button>
        <span className="hint">{picks.length}/{SLOT_COUNT} picked</span>
      </div>

      {/* Lineup grid — slots fill in order, empties stay visible */}
      <div className="lineup-grid" aria-label="Your lineup">
        {Array.from({ length: SLOT_COUNT }, (_, i) => {
          const slug = picks[i];
          if (!slug) {
            return (
              <button
                key={`empty-${i}`}
                type="button"
                className="lineup-slot lineup-slot-empty"
                onClick={() => setShowDeck(true)}
                aria-label={`Add pick ${i + 1}`}
                aria-haspopup="dialog"
                disabled={locking || confirmingLock}
              >
                <span className="slot-circle-empty" aria-hidden="true">+</span>
                <span className="slot-symbol-empty">Empty</span>
              </button>
            );
          }
          const coin = coinCache[slug];
          const symbol = coinSymbol(slug, coin);
          return (
            <div key={slug} className="lineup-slot lineup-slot-filled">
              <div className="slot-circle-wrap">
                <CoinCircle coin={coin} symbol={symbol} />
                <button
                  type="button"
                  className="slot-remove"
                  onClick={() => removePick(slug)}
                  aria-label={`Remove ${symbol}`}
                  disabled={locking || confirmingLock}
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              <span className="slot-symbol">{symbol}</span>
              {coin?.name && <span className="slot-name">{coin.name}</span>}
            </div>
          );
        })}
      </div>

      <div className="lineup-foot">
        <p className="lineup-rules">Equal split, $1,000 virtual, highest return at resolution wins.</p>
        {saveState === 'saving' && <span className="save-state" role="status">Saving draft…</span>}
        {saveState === 'saved' && <span className="save-state" role="status">Draft saved</span>}
      </div>

      {/* Action button */}
      <div className="picker-actions">
        <Button onClick={() => setConfirmingLock(true)} disabled={picks.length !== SLOT_COUNT}>
          Lock lineup ({picks.length}/{SLOT_COUNT})
        </Button>
      </div>

      {showSearch && (
        <SearchModal
          onSelect={addPick}
          onClose={() => setShowSearch(false)}
          disabledIds={picks}
        />
      )}

      {showDeck && !locking && !confirmingLock && (
        <SwipeDeck
          picks={picks}
          slotCount={SLOT_COUNT}
          onPick={addPick}
          onClose={() => setShowDeck(false)}
        />
      )}

      {confirmingLock && (
        <div
          className="modal-backdrop"
          onClick={() => { if (!locking) setConfirmingLock(false); }}
          role="dialog"
          aria-modal
          aria-label="Confirm lock lineup"
        >
          <div className="modal-panel confirm-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Lock your lineup?</h3>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setConfirmingLock(false)}
                disabled={locking}
                aria-label="Cancel"
              >
                ✕
              </button>
            </div>
            <div className="confirm-body">
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                Locking is final. You can&apos;t change picks afterward, and your starting prices are taken at this moment.
              </p>
              <div className="confirm-picks">
                {picks.map((slug) => (
                  <span key={slug} className="pill">{coinSymbol(slug, coinCache[slug])}</span>
                ))}
              </div>
              <div className="confirm-actions">
                <Button variant="secondary" onClick={() => setConfirmingLock(false)} disabled={locking}>Cancel</Button>
                <Button loading={locking} loadingText="Locking…" onClick={() => void lockPicks()}>Lock lineup</Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared dashboard header — prize hierarchy + countdown
// ---------------------------------------------------------------------------
function DashboardHeader({ gameState, winnings, vault, secondsToResolution }: {
  gameState: GameState | null;
  winnings: { formatted: string; symbol: string } | null;
  vault: VaultState | null;
  secondsToResolution: number;
}) {
  const showWinnings = winnings !== null;

  return (
    <div className="dash-header card">
      <div className="dash-main">
        {gameState && (
          <div className="dash-prizes">
            <div className="dash-prize-block">
              <span className="dash-label">Today&apos;s prize</span>
              <span className="dash-prize">${gameState.todaysPrizeAmount.toFixed(2)} <small>USDC</small></span>
            </div>
            <div className="dash-prize-block">
              <span className="dash-label">Month&apos;s prize</span>
              <span className="dash-prize">${gameState.monthsPrizeAmount.toFixed(2)} <small>USDC</small></span>
            </div>
          </div>
        )}
      </div>
      {(showWinnings || vault) && (
        <div className="dash-secondary">
          {showWinnings && winnings && (
            <div className="dash-meta">
              <span className="dash-label">Winnings</span>
              <span className="dash-meta-value">${winnings.formatted} <small>{winnings.symbol}</small></span>
            </div>
          )}
          {vault && (
            <div className="dash-meta">
              <span className="dash-label">Prize vault</span>
              <a
                className="dash-meta-value dash-vault-link"
                href={vault.explorerUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`View prize vault USDC account with balance $${vault.formatted}`}
              >
                ${vault.formatted} <small>USDC</small>
                <span className="dash-external-arrow" aria-hidden="true">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                    strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M7 17L17 7M8 7h9v9" />
                  </svg>
                </span>
              </a>
            </div>
          )}
        </div>
      )}
      <div className="dash-countdown">
        <CountdownTimer initialSeconds={secondsToResolution} />
      </div>
    </div>
  );
}
