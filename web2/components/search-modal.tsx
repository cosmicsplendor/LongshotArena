'use client';
import { useEffect, useRef, useState, useCallback } from 'react';
import type { CoinSummary } from '@/lib/types';

interface Props {
  onSelect: (coin: CoinSummary) => void;
  onClose: () => void;
  disabledIds: string[];
}

type Tab = 'trending' | 'results' | 'sponsored';

function formatPrice(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1) return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const decimals = Math.min(8, Math.max(2, Math.ceil(-Math.log10(value)) + 3));
  return value.toFixed(decimals);
}

function formatVolume(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return value.toFixed(0);
}

function CoinRow({ coin, disabled, expanded, onExpand, onPick }: {
  coin: CoinSummary;
  disabled: boolean;
  expanded: boolean;
  onExpand: () => void;
  onPick: () => void;
}) {
  const pct = coin.price_change_percentage_24h ?? 0;
  return (
    <div className={`coin-row${expanded ? ' coin-row-expanded' : ''}${disabled ? ' coin-row-disabled' : ''}`}>
      <button className="coin-row-main" onClick={onExpand} disabled={disabled} aria-expanded={expanded}>
        <img src={coin.image} alt="" width={28} height={28} className="coin-img" />
        <span className="coin-name">
          <strong>{coin.symbol.toUpperCase()}</strong>
          <span className="coin-full">{coin.name}</span>
        </span>
        <span className="coin-metrics">
          <span className="coin-price">${formatPrice(coin.current_price)}</span>
          <span className={`pct ${pct >= 0 ? 'pct-up' : 'pct-down'}`}>
            {pct >= 0 ? '+' : ''}{pct.toFixed(2)}%
          </span>
          <span className="coin-vol">${formatVolume(coin.total_volume)} vol</span>
        </span>
      </button>
      {expanded && (
        <div className="coin-detail">
          <div className="coin-stats">
            {coin.market_cap > 0 && (
              <span className="coin-stat"><span className="coin-stat-label">Market cap</span>${(coin.market_cap / 1e6).toFixed(1)}M</span>
            )}
            <span className="coin-stat"><span className="coin-stat-label">24h vol</span>${(coin.total_volume / 1e6).toFixed(1)}M</span>
            {Number.isFinite(coin.price_change_percentage_24h) && (
              <span className="coin-stat">
                <span className="coin-stat-label">24h</span>
                {coin.price_change_percentage_24h >= 0 ? '+' : ''}{coin.price_change_percentage_24h.toFixed(1)}%
              </span>
            )}
          </div>
          {disabled
            ? <span className="hint">Already in your picks.</span>
            : <button className="btn btn-primary" onClick={onPick}>Pick {coin.symbol.toUpperCase()}</button>
          }
        </div>
      )}
    </div>
  );
}

function CoinList({ coins, disabledIds, expandedId, onExpand, onPick }: {
  coins: CoinSummary[];
  disabledIds: string[];
  expandedId: string | null;
  onExpand: (id: string) => void;
  onPick: (coin: CoinSummary) => void;
}) {
  return (
    <>
      {coins.map((coin) => (
        <CoinRow
          key={coin.id}
          coin={coin}
          disabled={disabledIds.includes(coin.id)}
          expanded={expandedId === coin.id}
          onExpand={() => onExpand(coin.id)}
          onPick={() => onPick(coin)}
        />
      ))}
    </>
  );
}

export function SearchModal({ onSelect, onClose, disabledIds }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CoinSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('trending');
  const [gainers, setGainers] = useState<CoinSummary[]>([]);
  const [losers, setLosers] = useState<CoinSummary[]>([]);
  const [sponsored, setSponsored] = useState<CoinSummary[]>([]);
  const [trendingLoading, setTrendingLoading] = useState(true);
  const [trendingError, setTrendingError] = useState(false);
  const [sponsoredLoading, setSponsoredLoading] = useState(false);
  const [sponsoredLoaded, setSponsoredLoaded] = useState(false);
  const [sponsoredError, setSponsoredError] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
    // Lock scroll on background.
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/coins/top-gainers-losers');
        if (!res.ok) throw new Error('Failed to load trending coins.');
        const data = await res.json() as { gainers?: CoinSummary[]; losers?: CoinSummary[] };
        if (cancelled) return;
        setGainers(data.gainers ?? []);
        setLosers(data.losers ?? []);
      } catch {
        if (!cancelled) setTrendingError(true);
      } finally {
        if (!cancelled) setTrendingLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (tab !== 'sponsored' || sponsoredLoaded) return;
    let cancelled = false;
    setSponsoredLoading(true);
    setSponsoredError(false);
    void (async () => {
      try {
        const res = await fetch('/api/coins/sponsored');
        if (!res.ok) throw new Error('Failed to load sponsored coins.');
        const data = await res.json() as { coins?: CoinSummary[] };
        if (cancelled) return;
        setSponsored(data.coins ?? []);
        setSponsoredLoaded(true);
      } catch {
        if (!cancelled) setSponsoredError(true);
      } finally {
        if (!cancelled) setSponsoredLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [tab, sponsoredLoaded]);

  const search = useCallback(async (q: string) => {
    if (!q.trim()) {
      requestIdRef.current += 1;
      setResults([]);
      setLoading(false);
      setTab('trending');
      return;
    }
    const requestId = ++requestIdRef.current;
    setLoading(true);
    try {
      const res = await fetch(`/api/coins/search?q=${encodeURIComponent(q)}`);
      const data = await res.json() as { results?: CoinSummary[] };
      if (requestId !== requestIdRef.current) return;
      setResults(data.results ?? []);
      setTab('results');
    } catch {
      if (requestId !== requestIdRef.current) return;
      setResults([]);
      setTab('results');
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => void search(query), 300);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [query, search]);

  // Close on Escape.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  const toggleExpand = useCallback((id: string) => {
    setExpandedId((current) => current === id ? null : id);
  }, []);

  const handlePick = useCallback((coin: CoinSummary) => {
    onSelect(coin);
    onClose();
  }, [onSelect, onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal aria-label="Search tokens">
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Find a token</h3>
          <button className="btn btn-ghost" onClick={onClose} aria-label="Close search">✕</button>
        </div>
        <div className="modal-search-row">
          <input
            ref={inputRef}
            className="input"
            placeholder="Search Crypto Assets"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="modal-tabs">
          <div className="tab-bar" role="tablist" aria-label="Token lists">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'trending'}
              className={`tab-btn${tab === 'trending' ? ' tab-active' : ''}`}
              onClick={() => setTab('trending')}
            >
              Trending
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'sponsored'}
              className={`tab-btn${tab === 'sponsored' ? ' tab-active' : ''}`}
              onClick={() => setTab('sponsored')}
            >
              Sponsored
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'results'}
              className={`tab-btn${tab === 'results' ? ' tab-active' : ''}`}
              onClick={() => setTab('results')}
            >
              Results
            </button>
          </div>
        </div>
        <div className="modal-results" role="tabpanel">
          {tab === 'trending' ? (
            trendingLoading ? (
              <div className="modal-empty"><span className="spinner" aria-hidden="true" /></div>
            ) : trendingError ? (
              <div className="modal-empty hint">Couldn&apos;t load top gainers and losers.</div>
            ) : (
              <>
                <div className="trending-section">
                  <div className="trending-heading">Top gainers</div>
                  {gainers.length === 0
                    ? <div className="modal-empty hint">No gainers right now.</div>
                    : <CoinList coins={gainers} disabledIds={disabledIds} expandedId={expandedId} onExpand={toggleExpand} onPick={handlePick} />
                  }
                </div>
                <div className="trending-section">
                  <div className="trending-heading">Top losers</div>
                  {losers.length === 0
                    ? <div className="modal-empty hint">No losers right now.</div>
                    : <CoinList coins={losers} disabledIds={disabledIds} expandedId={expandedId} onExpand={toggleExpand} onPick={handlePick} />
                  }
                </div>
              </>
            )
          ) : tab === 'sponsored' ? (
            sponsoredLoading ? (
              <div className="modal-empty"><span className="spinner" aria-hidden="true" /></div>
            ) : sponsoredError ? (
              <div className="modal-empty hint">Couldn&apos;t load sponsored coins.</div>
            ) : sponsored.length === 0 ? (
              <div className="modal-empty hint">No sponsored coins right now.</div>
            ) : (
              <CoinList
                coins={sponsored}
                disabledIds={disabledIds}
                expandedId={expandedId}
                onExpand={toggleExpand}
                onPick={handlePick}
              />
            )
          ) : (
            <>
              {loading && <div className="modal-empty"><span className="spinner" aria-hidden="true" /></div>}
              {!loading && !query.trim() && (
                <div className="modal-empty hint">Search for a token to see results.</div>
              )}
              {!loading && query.trim() && results.length === 0 && (
                <div className="modal-empty hint">No results for &ldquo;{query}&rdquo;</div>
              )}
              {!loading && results.length > 0 && (
                <CoinList coins={results} disabledIds={disabledIds} expandedId={expandedId} onExpand={toggleExpand} onPick={handlePick} />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
