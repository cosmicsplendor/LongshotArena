'use client';
import { useEffect, useState } from 'react';
import type { CoinSummary } from '@/lib/types';

interface Props {
  disabledIds: string[];
  onPick: (coin: CoinSummary) => void;
}

function PriceChange({ pct }: { pct: number }) {
  const sign = pct >= 0 ? '+' : '';
  return <span className={`pct ${pct >= 0 ? 'pct-up' : 'pct-down'}`}>{sign}{pct.toFixed(2)}%</span>;
}

function CoinChip({ coin, disabled, onPick }: { coin: CoinSummary; disabled: boolean; onPick: () => void }) {
  return (
    <button
      className={`coin-chip${disabled ? ' coin-chip-disabled' : ''}`}
      onClick={onPick}
      disabled={disabled}
      title={`${coin.name} — $${coin.current_price.toLocaleString()}`}
    >
      <img src={coin.image} alt="" width={20} height={20} className="coin-img-sm" />
      <span className="coin-chip-sym">{coin.symbol.toUpperCase()}</span>
      <PriceChange pct={coin.price_change_percentage_24h ?? 0} />
    </button>
  );
}

export function CoinTabs({ disabledIds, onPick }: Props) {
  const [tab, setTab] = useState<'trending' | 'sponsored'>('trending');
  const [trending, setTrending] = useState<CoinSummary[]>([]);
  const [sponsored, setSponsored] = useState<CoinSummary[] | null>(null);
  const [trendLoading, setTrendLoading] = useState(true);
  const [sponsorLoading, setSponsorLoading] = useState(false);

  useEffect(() => {
    void fetch('/api/coins/trending')
      .then((r) => r.json())
      .then((d: { coins?: CoinSummary[] }) => setTrending(d.coins ?? []))
      .finally(() => setTrendLoading(false));
  }, []);

  useEffect(() => {
    if (tab !== 'sponsored' || sponsored !== null) return;
    setSponsorLoading(true);
    void fetch('/api/coins/sponsored')
      .then((r) => r.json())
      .then((d: { coins?: CoinSummary[] }) => setSponsored(d.coins ?? []))
      .finally(() => setSponsorLoading(false));
  }, [tab, sponsored]);

  const coins = tab === 'trending' ? trending : (sponsored ?? []);
  const loading = tab === 'trending' ? trendLoading : sponsorLoading;

  return (
    <div className="coin-tabs">
      <div className="tab-bar">
        <button className={`tab-btn${tab === 'trending' ? ' tab-active' : ''}`} onClick={() => setTab('trending')}>🔥 Trending</button>
        <button className={`tab-btn${tab === 'sponsored' ? ' tab-active' : ''}`} onClick={() => setTab('sponsored')}>⭐ Sponsored</button>
      </div>
      <div className="tab-content">
        {loading && <div className="tab-empty"><span className="spinner" aria-hidden="true" /></div>}
        {!loading && tab === 'sponsored' && sponsored?.length === 0 && (
          <p className="hint tab-empty">Nothing to show here.</p>
        )}
        {!loading && (
          <div className="coin-chip-grid">
            {coins.map((c) => (
              <CoinChip key={c.id} coin={c} disabled={disabledIds.includes(c.id)} onPick={() => onPick(c)} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
