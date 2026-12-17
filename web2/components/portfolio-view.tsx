'use client';
import { useEffect, useState, useCallback, useRef } from 'react';
import type { CoinSummary, LineupEntry } from '@/lib/types';
import { MirrorLineup } from '@/components/mirror-lineup';

interface Props {
  lockedAt: number;         // unix ms
  lineups: LineupEntry[];   // 6 entries with slug + initialPrice
  coins?: Record<string, CoinSummary>;
  ranksOnly?: boolean;
  live?: boolean;
}
function timeAgo(t: number | string | Date) {
  const m = Math.floor((Date.now() - new Date(t).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}
function CoinIcon({ coin, slug }: { coin?: CoinSummary; slug: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [coin?.image]);
  const fallback = (coin?.symbol ?? slug.split('-')[0]).slice(0, 3).toUpperCase();
  if (coin?.image && !failed) {
    return <img src={coin.image} alt="" width={24} height={24} referrerPolicy="no-referrer" className="pbar-icon" onError={() => setFailed(true)} />;
  }
  return <span className="pbar-icon pbar-icon-fallback" aria-hidden="true">{fallback}</span>;
}

interface PriceMap { [slug: string]: number }

// Each user gets $1,000 virtual. Each of 6 slots = $1000/6.
const VIRTUAL_TOTAL = 1000;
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

function pctInfo(value: number) {
  const rounded = Number(value.toFixed(2));
  if (rounded === 0) return { text: '0.00%', tone: 'flat' as const };
  const abs = Math.abs(rounded).toFixed(2);
  return {
    text: `${rounded > 0 ? '+' : '-'}${abs}%`,
    tone: rounded > 0 ? ('up' as const) : ('down' as const),
  };
}

type OhlcPoint = { timestamp: number; open: number; high: number; low: number; close: number };

const REFRESH_INTERVAL_MS = 6000;
const FETCH_TIMEOUT_MS = 8000;

async function fetchJsonWithTimeout<T>(url: string, signal: AbortSignal): Promise<T> {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (signal.aborted) ctrl.abort();
  else signal.addEventListener('abort', onAbort, { once: true });
  const timer = window.setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`Server error (${res.status})`);
    return await res.json() as T;
  } catch (error) {
    if (!signal.aborted && ctrl.signal.aborted) throw new Error('Request timed out.');
    throw error;
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

function describeError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : '';
  if (!message) return fallback;
  if (message === 'Failed to fetch' || message.includes('NetworkError')) {
    return 'Network error — check your connection.';
  }
  return message;
}

export function PortfolioView({ lockedAt, lineups, coins, ranksOnly = false, live = true }: Props) {
  const [view, setView] = useState<'bars' | 'chart'>('bars');
  const activeView = ranksOnly ? 'bars' : view;
  const [prices, setPrices] = useState<PriceMap>({});
  const [pricesLoading, setPricesLoading] = useState(lineups.length > 0);
  const [pricesError, setPricesError] = useState<string | null>(null);
  const [chartData, setChartData] = useState<Record<string, OhlcPoint[]> | null>(null);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const trackRef = useRef<HTMLDivElement>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const barsContentRef = useRef<HTMLDivElement>(null);
  const [panelMinHeight, setPanelMinHeight] = useState(0);
  const pricesReqRef = useRef<AbortController | null>(null);
  const chartReqRef = useRef<AbortController | null>(null);
  const hasLivePrices = lineups.some((e) => prices[e.slug] !== undefined);
  const lineupsKey = lineups.map((e) => e.slug).join(',');

  // Fetch current prices for all 6 slugs via the backend (Pro CoinGecko key).
  const loadPrices = useCallback(async () => {
    if (!lineups.length) return;
    pricesReqRef.current?.abort();
    const ctrl = new AbortController();
    pricesReqRef.current = ctrl;
    setPricesLoading(true);
    setPricesError(null);
    try {
      const ids = lineups.map((e) => e.slug).join(',');
      const data = await fetchJsonWithTimeout<{ prices?: PriceMap }>(
        `/api/coins/prices?ids=${encodeURIComponent(ids)}`,
        ctrl.signal,
      );
      if (pricesReqRef.current !== ctrl) return;
      const next = data.prices ?? {};
      if (!lineups.some((e) => typeof next[e.slug] === 'number')) {
        throw new Error('No price data returned.');
      }
      setPrices(next);
    } catch (error) {
      if (pricesReqRef.current !== ctrl) return;
      setPricesError(describeError(error, 'Could not load live prices.'));
    } finally {
      if (pricesReqRef.current === ctrl) setPricesLoading(false);
    }
  }, [lineups]);

  const loadChart = useCallback(async () => {
    if (!lineups.length) return;
    chartReqRef.current?.abort();
    const ctrl = new AbortController();
    chartReqRef.current = ctrl;
    setChartLoading(true);
    setChartError(null);
    try {
      const results = await Promise.all(
        lineups.map(async (e) => {
          const d = await fetchJsonWithTimeout<{ ohlc?: OhlcPoint[] }>(
            `/api/coins/ohlc?id=${encodeURIComponent(e.slug)}`,
            ctrl.signal,
          );
          return [e.slug, d.ohlc ?? []] as [string, OhlcPoint[]];
        }),
      );
      if (chartReqRef.current !== ctrl) return;
      setChartData(Object.fromEntries(results));
    } catch (error) {
      if (chartReqRef.current !== ctrl) return;
      ctrl.abort();
      setChartError(describeError(error, 'Could not load chart data.'));
    } finally {
      if (chartReqRef.current === ctrl) setChartLoading(false);
    }
  }, [lineups]);

  // Load the active tab immediately, then poll it every 6s. Any tab switch,
  // manual refresh, or prop change restarts the cycle and its timer.
  // Polling pauses (and in-flight requests abort) while the page is hidden.
  // `live={false}` skips the timer and only loads on mount/manual refresh.
  useEffect(() => {
    if (!lineupsKey) return;
    const tick = () => {
      if (activeView === 'bars') {
        void loadPrices();
      } else {
        void loadPrices();
        void loadChart();
      }
    };
    let timer: number | null = null;
    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
      const pricesReq = pricesReqRef.current;
      pricesReqRef.current = null;
      pricesReq?.abort();
      const chartReq = chartReqRef.current;
      chartReqRef.current = null;
      chartReq?.abort();
    };
    if (!live) {
      tick();
      return stop;
    }
    const start = () => {
      if (timer !== null || document.visibilityState !== 'visible') return;
      tick();
      timer = window.setInterval(tick, REFRESH_INTERVAL_MS);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') start();
      else stop();
    };
    start();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [activeView, refreshNonce, lineupsKey, loadPrices, loadChart, live]);

  useEffect(() => () => {
    const pricesReq = pricesReqRef.current;
    pricesReqRef.current = null;
    pricesReq?.abort();
    const chartReq = chartReqRef.current;
    chartReqRef.current = null;
    chartReq?.abort();
  }, []);

  const requestRefresh = useCallback(() => setRefreshNonce((n) => n + 1), []);

  useEffect(() => {
    if (view !== 'bars' || !hasLivePrices) return;
    const el = trackRef.current;
    if (!el) return;
    const measure = () => setTrackWidth(el.getBoundingClientRect().width);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [view, hasLivePrices, lineups.length]);

  useEffect(() => {
    if (view !== 'bars') return;
    const el = barsContentRef.current;
    if (!el) return;
    const measure = () => setPanelMinHeight(Math.round(el.getBoundingClientRect().height));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [view, hasLivePrices, lineups.length]);

  const portfolio = calcPortfolio(lineups, prices);
  const totalValue = portfolio.reduce((sum, e) => sum + e.currentValue, 0);
  const totalChangePct = ((totalValue - VIRTUAL_TOTAL) / VIRTUAL_TOTAL) * 100;
  const enteredAt = new Date(lockedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  // Sort by value descending for bars view.
  const sorted = [...portfolio].sort((a, b) => b.currentValue - a.currentValue);
  const maxAbsPct = Math.max(...sorted.map((e) => Math.abs(e.changePct)), 0);
  const scaleMaxPct = maxAbsPct <= 0.05
    ? 0.05
    : maxAbsPct < 0.1
      ? Math.ceil(maxAbsPct * 100) / 100
      : Math.ceil(maxAbsPct * 10) / 10;
  const scaleLabel = scaleMaxPct.toFixed(scaleMaxPct < 0.1 ? 2 : 1);
  const totalPct = pctInfo(totalChangePct);
  const activeLoading = activeView === 'bars' ? pricesLoading : chartLoading;
  const activeError = activeView === 'bars' ? pricesError : chartError;

  return (
    <div className="portfolio">
      {/* Aggregate header */}
      <div className="portfolio-header">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="portfolio-label" style={{ marginTop: 20 }}>Today's portfolio value (Virtual USD)</div>
          <div className="portfolio-total">
            {hasLivePrices ? (
              <>
                <span className="balance-value">${totalValue.toFixed(2)}</span>
                <span className={`pct pct-lg pct-${totalPct.tone}`}>
                  {totalPct.text}
                </span>
              </>
            ) : pricesError ? (
              <span className="balance-value">—</span>
            ) : (
              <>
                <span className="loading-block portfolio-total-skel" aria-hidden="true" />
                <span className="loading-block portfolio-pct-skel" aria-hidden="true" />
              </>
            )}
          </div>
          {/* · Earliest entry wins ties  */}

        </div>
        <div className="portfolio-tools">
          <div className="portfolio-toolbar">
            {!ranksOnly && (
              <div className="tab-bar">
                <button className={`tab-btn${activeView === 'bars' ? ' tab-active' : ''}`} onClick={() => setView('bars')}>Ranks</button>
                <button className={`tab-btn${activeView === 'chart' ? ' tab-active' : ''}`} onClick={() => setView('chart')}>Chart</button>
              </div>
            )}
            <button
              type="button"
              className={`portfolio-refresh${activeLoading ? ' is-loading' : ''}`}
              onClick={requestRefresh}
              disabled={activeLoading}
              aria-label="Refresh now"
              title="Refresh now"
            >
              <svg className="portfolio-refresh-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <path d="M21 3v6h-6" />
              </svg>
            </button>
          </div>
          <div className={`portfolio-sync${activeError ? ' portfolio-sync-error' : ''}`} role="status" aria-live="polite">
            {activeError && (
              <>
                <span className="portfolio-sync-text" title={activeError}>{activeError}</span>
                <button type="button" className="portfolio-sync-retry" onClick={requestRefresh}>Retry</button>
              </>
            )}
          </div>
        </div>
      </div>
      <div className="portfolio-header" style={{ flexWrap: 'wrap', marginTop: -20 }}>
        <div>{/* label + total, without the entered row */}</div>
        <div className="portfolio-tools">{/* unchanged */}</div>

        <div
          className="portfolio-entered"
          title={new Date(lockedAt).toLocaleString()}
          style={{ display: 'flex', justifyContent: 'space-between', flexBasis: '100%' }}
        >
          <span suppressHydrationWarning style={{ fontVariantNumeric: 'tabular-nums' }}>
            Entered <strong>{timeAgo(lockedAt)}</strong>
          </span>
          <a href="https://www.coingecko.com/en/api" target="_blank" rel="noopener noreferrer">
            Powered by <strong>CoinGecko</strong>
          </a>
        </div>
      </div>
      <div className="portfolio-view-panel">
        {activeView === 'bars' && (
          <div className="portfolio-bars-content" ref={barsContentRef}>
            <div className="portfolio-bars">
              {hasLivePrices ? (
                <>
                  {sorted.map((entry, i) => {
                    const coin = coins?.[entry.slug];
                    const info = pctInfo(entry.changePct);
                    const barWidth = (Math.abs(entry.changePct) / scaleMaxPct) * 50;
                    const isNegative = entry.changePct < 0;
                    const pxWidth = trackWidth > 0 ? trackWidth * (barWidth / 100) : Infinity;
                    const showDot = info.tone === 'flat' || pxWidth < 3;
                    const dotLeft = info.tone === 'flat'
                      ? 50
                      : 50 + (isNegative ? -barWidth : barWidth);
                    return (
                      <div key={entry.slug} className="pbar-row">
                        <span className="pbar-rank">#{i + 1}</span>
                        <span className="pbar-coin">
                          <CoinIcon coin={coin} slug={entry.slug} />
                          <span className="pbar-name">{coin?.name ?? entry.slug.replace(/-/g, ' ')}</span>
                        </span>
                        <div className="pbar-track" ref={i === 0 ? trackRef : undefined}>
                          <span className="pbar-zero" aria-hidden="true" />
                          {showDot ? (
                            <span
                              className={`pbar-dot pbar-dot-${info.tone}`}
                              style={{ left: `${dotLeft}%` }}
                              aria-hidden="true"
                            />
                          ) : (
                            <div
                              className={`pbar-fill ${info.tone === 'up' ? 'pbar-up' : 'pbar-down'}`}
                              style={isNegative ? { right: '50%', width: `${barWidth}%` } : { left: '50%', width: `${barWidth}%` }}
                            />
                          )}
                        </div>
                        <span className="pbar-value">${entry.currentValue.toFixed(2)}</span>
                        <span className={`pct pbar-pct pct-${info.tone}`}>{info.text}</span>
                      </div>
                    );
                  })}
                  <div className="pbar-scale-row" aria-hidden="true">
                    <span className="pbar-rank" />
                    <span className="pbar-coin" />
                    <div className="pbar-scale">
                      <span>-{scaleLabel}%</span>
                      <span>Lock price</span>
                      <span>+{scaleLabel}%</span>
                    </div>
                    <span className="pbar-value" />
                    <span className="pbar-pct" />
                  </div>
                </>
              ) : pricesError ? (
                <div className="portfolio-state pbar-error" role="alert">
                  <p className="portfolio-state-title">Couldn&apos;t load live prices</p>
                  <p className="portfolio-state-msg">{pricesError}</p>
                  <button type="button" className="btn btn-secondary portfolio-retry" onClick={requestRefresh}>Try again</button>
                </div>
              ) : (
                <div className="pbar-skeleton" role="status" aria-label="Loading live prices">
                  {lineups.map((entry, i) => (
                    <div key={entry.slug} className="pbar-row" aria-hidden="true">
                      <span className="pbar-rank"><span className="loading-block sk-rank" /></span>
                      <span className="pbar-coin">
                        <span className="loading-block sk-icon" />
                        <span
                          className="loading-block sk-name"
                          style={{ width: `${Math.max(48, Math.min(104, (coins?.[entry.slug]?.name ?? entry.slug).length * 6.5))}px` }}
                        />
                      </span>
                      <div className="pbar-track"><span className="pbar-zero" /></div>
                      <span className="pbar-value"><span className="loading-block sk-value" /></span>
                      <span className="pbar-pct"><span className="loading-block sk-pct" /></span>
                    </div>
                  ))}
                  <div className="pbar-scale-row" aria-hidden="true">
                    <span className="pbar-rank" />
                    <span className="pbar-coin" />
                    <div className="pbar-scale">
                      <span className="loading-block sk-scale" />
                      <span className="loading-block sk-scale sk-scale-mid" />
                      <span className="loading-block sk-scale" />
                    </div>
                    <span className="pbar-value" />
                    <span className="pbar-pct" />
                  </div>
                </div>
              )}
            </div>
            <p className="hint portfolio-caption">Bars show each coin&apos;s change since you locked.</p>
          </div>
        )}

        {activeView === 'chart' && (
          <div
            className="portfolio-chart-area"
            style={panelMinHeight ? { height: panelMinHeight } : undefined}
          >
            {chartData ? (
              <ChartCanvas lockedAt={lockedAt} data={chartData} lineups={lineups} prices={prices} coins={coins} />
            ) : chartError ? (
              <div className="portfolio-state" role="alert">
                <p className="portfolio-state-title">Couldn&apos;t load chart data</p>
                <p className="portfolio-state-msg">{chartError}</p>
                <button type="button" className="btn btn-secondary portfolio-retry" onClick={requestRefresh}>Try again</button>
              </div>
            ) : (
              <div className="chart-skeleton" role="status" aria-label="Loading chart data">
                <div className="loading-block chart-skeleton-plot" aria-hidden="true" />
                <div className="chart-legend" aria-hidden="true">
                  <span className="chart-legend-item">
                    <span className="loading-block sk-legend sk-legend-total" />
                  </span>
                  {lineups.map((entry) => (
                    <span key={`sk-${entry.slug}`} className="chart-legend-item">
                      <span
                        className="loading-block sk-legend"
                        style={{ width: `${Math.max(48, Math.min(110, (coins?.[entry.slug]?.name ?? entry.slug).length * 7))}px` }}
                      />
                    </span>
                  ))}
                </div>
                <div className="chart-skeleton-foot" aria-hidden="true">
                  <span className="loading-block sk-legend sk-legend-hint" />
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <MirrorLineup lineups={lineups} coins={coins} fantasyChangeText={hasLivePrices ? totalPct.text : '—'} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Minimal SVG chart — normalized price lines since lock
// ---------------------------------------------------------------------------

function ChartCanvas({ lockedAt, data, lineups, prices, coins }: {
  lockedAt: number;
  data: Record<string, OhlcPoint[]>;
  lineups: LineupEntry[];
  prices: PriceMap;
  coins?: Record<string, CoinSummary>;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxSize, setBoxSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setBoxSize({ width: Math.round(r.width), height: Math.round(r.height) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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

  const W = boxSize.width || 600;
  const H = boxSize.height || 220;
  const PADL = 48, PADR = 10, PADT = 10, PADB = 24;
  const tMin = lockedAt;
  const tMax = now;

  // Normalize all close prices relative to initial (1.0 = no change).
  const allNorm = series.flatMap((s) => s.points.map((p) => p.close / s.initialPrice));
  const pcts = allNorm.map((n) => (n - 1) * 100);
  const rawLo = Math.min(0, ...pcts);
  const rawHi = Math.max(0, ...pcts);
  const span = Math.max(rawHi - rawLo, 0.1);
  const NICE_STEPS = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100];
  const step = NICE_STEPS.find((s) => s >= span / 4) ?? 100;
  let pLo = Math.floor(rawLo / step) * step;
  let pHi = Math.ceil(rawHi / step) * step;
  if (pLo === pHi) { pLo -= step; pHi += step; }
  const tickCount = Math.round((pHi - pLo) / step);
  const yTickVals = Array.from({ length: tickCount + 1 }, (_, i) => pLo + i * step);
  const labelDecimals = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;

  function xOf(t: number) {
    return PADL + ((t - tMin) / (tMax - tMin)) * (W - PADL - PADR);
  }
  function yOfPct(pct: number) {
    return PADT + (1 - (pct - pLo) / (pHi - pLo)) * (H - PADT - PADB);
  }
  function yOf(norm: number) {
    return yOfPct((norm - 1) * 100);
  }

  const COLORS = ['#14f195', '#8b5cf6', '#f97316', '#06b6d4', '#f43f5e', '#facc15'];

  const ticks = (() => {
    const count = 4;
    return Array.from({ length: count }, (_, i) => tMin + (i / (count - 1)) * (tMax - tMin));
  })();

  // Aggregate portfolio line: equal-weight average of normalized coin lines.
  function valueAt(points: { timestamp: number; close: number }[], t: number) {
    if (t <= points[0].timestamp) return points[0].close;
    for (let i = 1; i < points.length; i++) {
      if (t <= points[i].timestamp) {
        const a = points[i - 1];
        const b = points[i];
        const span = b.timestamp - a.timestamp || 1;
        return a.close + ((t - a.timestamp) / span) * (b.close - a.close);
      }
    }
    return points[points.length - 1].close;
  }
  const aggTimes = [...new Set(series.flatMap((s) => s.points.map((p) => p.timestamp)))].sort((a, b) => a - b);
  const aggregate = aggTimes.map((t) => ({
    timestamp: t,
    norm: series.reduce((sum, s) => sum + valueAt(s.points, t) / s.initialPrice, 0) / series.length,
  }));

  return (
    <div className="chart-wrap">
      <div className="chart-box" ref={boxRef}>
        <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="Portfolio performance chart">
          {/* Horizontal grid + percent labels */}
          {yTickVals.map((v) => {
            const isZero = Math.abs(v) < 1e-9;
            return (
              <g key={`hg-${v}`}>
                {!isZero && (
                  <line
                    x1={PADL} x2={W - PADR} y1={yOfPct(v)} y2={yOfPct(v)}
                    stroke="var(--border)" strokeWidth={1}
                  />
                )}
                <text
                  x={PADL - 8} y={yOfPct(v) + 3} fontSize={9}
                  fill={isZero ? 'var(--text-2)' : 'var(--muted)'}
                  fontWeight={isZero ? 600 : 400}
                  textAnchor="end"
                >
                  {isZero ? '0%' : `${v > 0 ? '+' : '-'}${Math.abs(v).toFixed(labelDecimals)}%`}
                </text>
              </g>
            );
          })}
          {/* Zero reference line */}
          <line x1={PADL} x2={W - PADR} y1={yOfPct(0)} y2={yOfPct(0)}
            stroke="var(--border-2)" strokeWidth={1.2} />
          {/* Time axis ticks */}
          {ticks.map((t, i) => (
            <text
              key={t}
              x={xOf(t)}
              y={H - 2}
              fontSize={9}
              fill="var(--muted)"
              textAnchor={i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle'}
            >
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
            return <path key={s.slug} d={d} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth={1.2} strokeLinejoin="round" strokeLinecap="round" />;
          })}
          {/* Aggregate total line */}
          <path
            d={aggregate.map((p, j) => `${j === 0 ? 'M' : 'L'} ${xOf(p.timestamp).toFixed(1)} ${yOf(p.norm).toFixed(1)}`).join(' ')}
            fill="none"
            stroke="var(--text)"
            strokeWidth={3.4}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </svg>
      </div>
      <div className="chart-legend">
        <span className="chart-legend-item chart-legend-total">
          <span className="chart-legend-line" aria-hidden="true" />
          Total portfolio
        </span>
        {series.map((s, i) => (
          <span key={`leg-${s.slug}`} className="chart-legend-item">
            <span className="chart-legend-dot" style={{ background: COLORS[i % COLORS.length] }} aria-hidden="true" />
            {coins?.[s.slug]?.name ?? s.slug}
          </span>
        ))}
      </div>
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
