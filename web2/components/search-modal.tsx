'use client';
import { useEffect, useRef, useState, useCallback } from 'react';
import type { CoinSummary } from '@/lib/types';

interface Props {
  onSelect: (coin: CoinSummary) => void;
  onClose: () => void;
  disabledIds: string[];
}

function PriceChange({ pct }: { pct: number }) {
  const sign = pct >= 0 ? '+' : '';
  return <span className={`pct ${pct >= 0 ? 'pct-up' : 'pct-down'}`}>{sign}{pct.toFixed(2)}%</span>;
}

function CoinRow({ coin, disabled, expanded, onExpand, onPick }: {
  coin: CoinSummary;
  disabled: boolean;
  expanded: boolean;
  onExpand: () => void;
  onPick: () => void;
}) {
  return (
    <div className={`coin-row${expanded ? ' coin-row-expanded' : ''}${disabled ? ' coin-row-disabled' : ''}`}>
      <button className="coin-row-main" onClick={onExpand} disabled={disabled} aria-expanded={expanded}>
        <img src={coin.image} alt="" width={28} height={28} className="coin-img" />
        <span className="coin-name">
          <strong>{coin.symbol.toUpperCase()}</strong>
          <span className="coin-full">{coin.name}</span>
        </span>
        <span className="coin-price">${coin.current_price?.toLocaleString() ?? '—'}</span>
        <PriceChange pct={coin.price_change_percentage_24h ?? 0} />
      </button>
      {expanded && (
        <div className="coin-detail">
          <div className="coin-stats">
            <span className="coin-stat">
              <span className="coin-stat-label">Market cap</span>
              ${coin.market_cap ? (coin.market_cap / 1e6).toFixed(1) + 'M' : '—'}
            </span>
            <span className="coin-stat">
              <span className="coin-stat-label">24h vol</span>
              ${coin.total_volume ? (coin.total_volume / 1e6).toFixed(1) + 'M' : '—'}
            </span>
          </div>
          {disabled
            ? <span className="hint">Already in your picks.</span>
            : <button className="btn btn-primary" style={{ minHeight: 36, padding: '0 16px', fontSize: 14 }} onClick={onPick}>
                Pick {coin.symbol.toUpperCase()}
              </button>
          }
        </div>
      )}
    </div>
  );
}

function CoinChip({ coin, disabled, onPick }: { coin: CoinSummary; disabled: boolean; onPick: () => void }) {
  return (
    <button
      className={`coin-chip${disabled ? ' coin-chip-disabled' : ''}`}
      onClick={onPick}
      disabled={disabled}
      title={`${coin.name} — $${coin.current_price?.toLocaleString()}`}
    >
      <img src={coin.image} alt="" width={18} height={18} className="coin-img-sm" />
      <span className="coin-chip-sym">{coin.symbol.toUpperCase()}</span>
      <PriceChange pct={coin.price_change_percentage_24h ?? 0} />
    </button>
  );
}

export function SearchModal({ onSelect, onClose, disabledIds }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CoinSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Browse tabs — loaded once when modal opens, shared with search
  const [tab, setTab] = useState<'trending' | 'sponsored'>('trending');
  const [trending, setTrending] = useState<CoinSummary[]>([]);
  const [sponsored, setSponsored] = useState<CoinSummary[] | null>(null);
  const [browseLoading, setBrowseLoading] = useState(true);

  const inputRef = useRef<HTMLInputElement>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didMount = useRef(false);

  // Lock scroll and focus input.
  useEffect(() => {
    inputRef.current?.focus();
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; };
  }, []);

  // Fetch trending once when modal opens.
  useEffect(() => {
    if (didMount.current) return;
    didMount.current = true;
    void fetch('/api/coins/trending')
      .then((r) => r.json())
      .then((d: { coins?: CoinSummary[] }) => setTrending(d.coins ?? []))
      .finally(() => setBrowseLoading(false));
  }, []);

  // Lazy-load sponsored only when that tab is clicked.
  useEffect(() => {
    if (tab !== 'sponsored' || sponsored !== null) return;
    void fetch('/api/coins/sponsored')
      .then((r) => r.json())
      .then((d: { coins?: CoinSummary[] }) => setSponsored(d.coins ?? []));
  }, [tab, sponsored]);

  // Debounced search — only fires after user stops typing for 400ms.
  const runSearch = useCallback(async (q: string) => {
    if (!q.trim()) { setResults([]); return; }
    setSearching(true);
    try {
      const res = await fetch(`/api/coins/search?q=${encodeURIComponent(q)}`);
      const data = await res.json() as { results?: CoinSummary[] };
      setResults(data.results ?? []);
    } catch { setResults([]); }
    finally { setSearching(false); }
  }, []);

  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => void runSearch(query), 400);
    return () => { if (searchTimer.current) clearTimeout(searchTimer.current); };
  }, [query, runSearch]);

  // Close on Escape.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  const browseCoins = tab === 'trending' ? trending : (sponsored ?? []);
  const showSearch = query.trim().length > 0;

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal aria-label="Search tokens">
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>

        {/* Header */}
        <div className="modal-header">
          <h3>Add to lineup</h3>
          <button className="btn btn-ghost" onClick={onClose} aria-label="Close" style={{ minHeight: 32, padding: '0 8px' }}>✕</button>
        </div>

        {/* Search input */}
        <div className="modal-search-row">
          <input
            ref={inputRef}
            className="input"
            placeholder="Search Solana ecosystem tokens…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {/* Search results */}
        {showSearch ? (
          <div className="modal-results">
            {searching && <div className="modal-empty"><span className="spinner" aria-hidden="true" /></div>}
            {!searching && results.length === 0 && (
              <div className="modal-empty hint">No results for &ldquo;{query}&rdquo;</div>
            )}
            {!searching && results.map((coin) => (
              <CoinRow
                key={coin.id}
                coin={coin}
                disabled={disabledIds.includes(coin.id)}
                expanded={expandedId === coin.id}
                onExpand={() => setExpandedId((id) => id === coin.id ? null : coin.id)}
                onPick={() => { onSelect(coin); onClose(); }}
              />
            ))}
          </div>
        ) : (
          /* Browse tabs — trending / sponsored */
          <div className="modal-browse">
            <div className="tab-bar" style={{ margin: '0 16px' }}>
              <button className={`tab-btn${tab === 'trending' ? ' tab-active' : ''}`} onClick={() => setTab('trending')}>🔥 Trending</button>
              <button className={`tab-btn${tab === 'sponsored' ? ' tab-active' : ''}`} onClick={() => setTab('sponsored')}>⭐ Sponsored</button>
            </div>
            <div className="modal-results">
              {browseLoading && tab === 'trending' && (
                <div className="modal-empty"><span className="spinner" aria-hidden="true" /></div>
              )}
              {!browseLoading && tab === 'sponsored' && (sponsored === null) && (
                <div className="modal-empty"><span className="spinner" aria-hidden="true" /></div>
              )}
              {!browseLoading && tab === 'sponsored' && sponsored?.length === 0 && (
                <div className="modal-empty hint">No sponsored coins configured.</div>
              )}
              {browseCoins.map((coin) => (
                <CoinRow
                  key={coin.id}
                  coin={coin}
                  disabled={disabledIds.includes(coin.id)}
                  expanded={expandedId === coin.id}
                  onExpand={() => setExpandedId((id) => id === coin.id ? null : coin.id)}
                  onPick={() => { onSelect(coin); onClose(); }}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
