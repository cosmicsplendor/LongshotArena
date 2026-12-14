'use client';
import { useEffect, useState, useCallback } from 'react';
import type { LineupEntry } from '@/lib/types';

interface Props {
  lockedAt: number;         // unix ms
  lineups: LineupEntry[];   // 6 entries with slug + initialPrice
}

interface PriceMap { [slug: string]: number }

// Each user gets $100 virtual. Each of 6 slots = $100/6.
const VIRTUAL_TOTAL = 100;
const SLOT_VALUE = VIRTUAL_TOTAL / 6;

function calcPortfolio(lineups: LineupEntry[], currentPrices: PriceMap) {
  return lineups.map((entry) => {
    const current = currentPrices[entry.slug] ?? entry.initialPrice;
    const units = SLOT_VALUE / entry.initialPrice;
    const currentValue = units * current;
    const changePct = ((current - entry.initialPrice) / entry.initialPrice) * 100;
    return { ...entry, currentPrice: current, currentValue, changePct, units };
  });
}

type OhlcPoint = { timestamp: number; open: number; high: number; low: number; close: number };

export function PortfolioView({ lockedAt, lineups }: Props) {
  const [view, setView] = useState<'bars' | 'chart'>('bars');
  const [prices, setPrices] = useState<PriceMap>({});
  const [chartData, setChartData] = useState<Record<string, OhlcPoint[]> | null>(null);
  const [chartLoading, setChartLoading] = useState(false);

  // Fetch current prices for all 6 slugs.
  useEffect(() => {
    if (!lineups.length) return;
    const ids = lineups.map((e) => e.slug).join(',');
    void fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=usd`)
      .then((r) => r.json())
      .then((data: Record<string, { usd: number }>) => {
        const map: PriceMap = {};
        for (const [id, v] of Object.entries(data)) map[id] = v.usd;
        setPrices(map);
      })
      .catch(() => {/* keep initialPrice fallback */});
  }, [lineups]);

  const loadChart = useCallback(async () => {
    if (chartData) return;
    setChartLoading(true);
    try {
      const results = await Promise.all(
        lineups.map((e) =>
          fetch(`/api/coins/ohlc?id=${encodeURIComponent(e.slug)}`)
            .then((r) => r.json())
            .then((d: { ohlc?: OhlcPoint[] }) => [e.slug, d.ohlc ?? []] as [string, OhlcPoint[]])
            .catch(() => [e.slug, []] as [string, OhlcPoint[]]),
        ),
      );
      setChartData(Object.fromEntries(results));
    } finally {
      setChartLoading(false);
    }
  }, [lineups, chartData]);

  useEffect(() => {
    if (view === 'chart') void loadChart();
  }, [view, loadChart]);

  const portfolio = calcPortfolio(lineups, prices);
  const totalValue = portfolio.reduce((sum, e) => sum + e.currentValue, 0);
  const totalChangePct = ((totalValue - VIRTUAL_TOTAL) / VIRTUAL_TOTAL) * 100;
  const enteredAt = new Date(lockedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  // Sort by value descending for bars view.
  const sorted = [...portfolio].sort((a, b) => b.currentValue - a.currentValue);
  const maxValue = Math.max(...sorted.map((e) => e.currentValue));

  return (
    <div className="portfolio">
      {/* Aggregate header */}
      <div className="portfolio-header">
        <div>
          <div className="portfolio-label">Today's portfolio value</div>
          <div className="portfolio-total">
            <span className="balance-value">${totalValue.toFixed(2)}</span>
            <span className={`pct pct-lg ${totalChangePct >= 0 ? 'pct-up' : 'pct-down'}`}>
              {totalChangePct >= 0 ? '+' : ''}{totalChangePct.toFixed(2)}%
            </span>
          </div>
          <div className="portfolio-entered" title={new Date(lockedAt).toLocaleString()}>
            Entered at <strong>{enteredAt}</strong> · Earliest entry wins ties
          </div>
        </div>
        <div className="tab-bar">
          <button className={`tab-btn${view === 'bars' ? ' tab-active' : ''}`} onClick={() => setView('bars')}>Ranks</button>
          <button className={`tab-btn${view === 'chart' ? ' tab-active' : ''}`} onClick={() => setView('chart')}>Chart</button>
        </div>
      </div>

      {view === 'bars' && (
        <div className="portfolio-bars">
          {sorted.map((entry, i) => {
            const pct = (entry.currentValue / maxValue) * 100;
            return (
              <div key={entry.slug} className="pbar-row">
                <span className="pbar-rank">#{i + 1}</span>
                <span className="pbar-name">{entry.slug.replace(/-/g, ' ')}</span>
                <div className="pbar-track">
                  <div
                    className={`pbar-fill ${entry.changePct >= 0 ? 'pbar-up' : 'pbar-down'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <span className="pbar-value">${entry.currentValue.toFixed(2)}</span>
                <span className={`pct ${entry.changePct >= 0 ? 'pct-up' : 'pct-down'}`}>
                  {entry.changePct >= 0 ? '+' : ''}{entry.changePct.toFixed(2)}%
                </span>
              </div>
            );
          })}
        </div>
      )}

      {view === 'chart' && (
        <div className="portfolio-chart-area">
          {chartLoading && <div className="tab-empty"><span className="spinner" aria-hidden="true" /></div>}
          {!chartLoading && chartData && (
            <ChartCanvas lockedAt={lockedAt} data={chartData} lineups={lineups} prices={prices} />
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Minimal SVG chart — normalized price lines since lock
// ---------------------------------------------------------------------------

function ChartCanvas({ lockedAt, data, lineups, prices }: {
  lockedAt: number;
  data: Record<string, OhlcPoint[]>;
  lineups: LineupEntry[];
  prices: PriceMap;
}) {
  const now = Date.now();
  const elapsedMs = now - lockedAt;

  // Filter each series to points after lockedAt, prepend the lock point.
  const series = lineups.map((entry) => {
    const pts = (data[entry.slug] ?? []).filter((p) => p.timestamp >= lockedAt);
    const lockPt = { timestamp: lockedAt, close: entry.initialPrice };
    const nowPt = { timestamp: now, close: prices[entry.slug] ?? entry.initialPrice };
    const all = [lockPt, ...pts, nowPt];
    // Deduplicate by timestamp.
    const seen = new Set<number>();
    const deduped = all.filter((p) => !seen.has(p.timestamp) && seen.add(p.timestamp));
    return { slug: entry.slug, points: deduped, initialPrice: entry.initialPrice };
  });

  if (series.every((s) => s.points.length < 2)) {
    return <p className="hint tab-empty">Not enough data yet — check back later.</p>;
  }

  const W = 600, H = 220, PADL = 40, PADR = 10, PADT = 10, PADB = 24;
  const tMin = lockedAt;
  const tMax = now;

  // Normalize all close prices relative to initial (1.0 = no change).
  const allNorm = series.flatMap((s) => s.points.map((p) => p.close / s.initialPrice));
  const yMin = Math.min(...allNorm) * 0.995;
  const yMax = Math.max(...allNorm) * 1.005;

  function xOf(t: number) {
    return PADL + ((t - tMin) / (tMax - tMin)) * (W - PADL - PADR);
  }
  function yOf(norm: number) {
    return PADT + (1 - (norm - yMin) / (yMax - yMin)) * (H - PADT - PADB);
  }

  const COLORS = ['#14f195', '#8b5cf6', '#f97316', '#06b6d4', '#f43f5e', '#facc15'];

  const ticks = (() => {
    const count = 4;
    return Array.from({ length: count }, (_, i) => tMin + (i / (count - 1)) * (tMax - tMin));
  })();

  return (
    <div className="chart-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="Portfolio performance chart">
        {/* Zero line (y=1.0) */}
        {yMin < 1 && yMax > 1 && (
          <line x1={PADL} x2={W - PADR} y1={yOf(1)} y2={yOf(1)}
            stroke="var(--border-2)" strokeWidth={1} strokeDasharray="4 6" />
        )}
        {/* Time axis ticks */}
        {ticks.map((t) => (
          <text key={t} x={xOf(t)} y={H} fontSize={9} fill="var(--muted)" textAnchor="middle">
            {new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </text>
        ))}
        {/* Lines */}
        {series.map((s, i) => {
          const d = s.points.map((p, j) => {
            const x = xOf(p.timestamp);
            const y = yOf(p.close / s.initialPrice);
            return `${j === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
          }).join(' ');
          return <path key={s.slug} d={d} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />;
        })}
        {/* Legend dots */}
        {series.map((s, i) => (
          <g key={`leg-${s.slug}`} transform={`translate(${PADL + i * 85}, ${H - 6})`}>
            <circle r={4} fill={COLORS[i % COLORS.length]} />
            <text x={8} y={4} fontSize={9} fill="var(--text-2)">{s.slug.slice(0, 10)}</text>
          </g>
        ))}
      </svg>
      <p className="hint" style={{ fontSize: 11, textAlign: 'right', marginTop: 4 }}>
        {elapsedMs < 15 * 60 * 1000
          ? 'Two data points: lock price and current price.'
          : elapsedMs < 60 * 60 * 1000
          ? '15-min granularity'
          : 'Hourly snapshots'}
      </p>
    </div>
  );
}
