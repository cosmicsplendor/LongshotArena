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
  return (
    <span className={`pct ${pct >= 0 ? 'pct-up' : 'pct-down'}`}>
      {sign}{pct.toFixed(2)}%
    </span>
  );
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
        <span className="coin-price">${coin.current_price.toLocaleString()}</span>
        <PriceChange pct={coin.price_change_percentage_24h ?? 0} />
      </button>
      {expanded && (
        <div className="coin-detail">
          <div className="coin-stats">
            <span className="coin-stat"><span className="coin-stat-label">Market cap</span>${(coin.market_cap / 1e6).toFixed(1)}M</span>
            <span className="coin-stat"><span className="coin-stat-label">24h vol</span>${(coin.total_volume / 1e6).toFixed(1)}M</span>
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

export function SearchModal({ onSelect, onClose, disabledIds }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CoinSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    // Lock scroll on background.
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; };
  }, []);

  const search = useCallback(async (q: string) => {
    if (!q.trim()) { setResults([]); return; }
    setLoading(true);
    try {
      const res = await fetch(`/api/coins/search?q=${encodeURIComponent(q)}`);
      const data = await res.json() as { results?: CoinSummary[] };
      setResults(data.results ?? []);
    } catch { setResults([]); }
    finally { setLoading(false); }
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
            placeholder="Search Solana ecosystem tokens…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="modal-results">
          {loading && <div className="modal-empty"><span className="spinner" aria-hidden="true" /></div>}
          {!loading && query && results.length === 0 && (
            <div className="modal-empty hint">No results for &ldquo;{query}&rdquo;</div>
          )}
          {!loading && results.map((coin) => (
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
    </div>
  );
}
