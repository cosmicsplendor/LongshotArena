'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { Button } from '@/components/button';
import { SparklineSvg } from '@/components/sparkline-svg';

export interface SwipeCoin {
  id: string;
  symbol: string;
  name: string;
  image: string;
  rank?: number | null;
  volume?: number | null;
}

export interface SwipeCard {
  id: string;
  symbol: string;
  name: string;
  image: string;
  marketCap: number | null;
  volume: number | null;
  change1h: number | null;
  change24h: number | null;
  change7d: number | null;
  sparkline: number[];
  stats: {
    avgDailyRange: number;
    todayRange: number;
    rangeRatio: number | null;
    positionInRange: number;
  };
  tags: { tag: string; why: string }[];
}

interface Props {
  picks: string[];
  slotCount: number;
  onPick: (coin: { id: string; symbol: string; name: string; image: string }) => void;
  onClose: () => void;
}

const BATCH_SIZE = 8;
const REFILL_THRESHOLD = 2;
const CLOSE_DELAY_MS = 400;
const NOTICE_MS = 1600;
const SWIPE_EXIT_MS = 280;

let coinsPromise: Promise<SwipeCoin[]> | null = null;

function loadCoins(): Promise<SwipeCoin[]> {
  if (!coinsPromise) {
    coinsPromise = fetch('/api/coins')
      .then(async (res) => {
        if (!res.ok) throw new Error('Failed to load coins.');
        const data = await res.json() as { coins?: SwipeCoin[] };
        return data.coins ?? [];
      })
      .catch((err) => {
        coinsPromise = null;
        throw err;
      });
  }
  return coinsPromise;
}

function preloadImage(src: string): Promise<void> {
  if (!src) return Promise.resolve();
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(resolve, 4000);
    const done = () => { clearTimeout(timer); resolve(); };
    img.onload = done;
    img.onerror = done;
    img.src = src;
    if (img.complete) done();
  });
}

function randomIndex(max: number): number {
  if (max <= 1) return 0;
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % max;
}

function shuffleInPlace<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = randomIndex(i + 1);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function formatCompactUsd(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return '—';
  if (value >= 1e12) return `$${(value / 1e12).toFixed(2)}T`;
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `$${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `$${(value / 1e3).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}

function formatPct(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
}

function pctTone(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'pct-neutral';
  return value >= 0 ? 'pct-up' : 'pct-down';
}

function formatFractionPct(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${(value * 100).toFixed(1)}%`;
}

function formatRatio(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${value.toFixed(2)}×`;
}

function formatPosition(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  const clamped = Math.min(1, Math.max(0, value));
  return `${Math.round(clamped * 100)}%`;
}

function cardTransform(x: number): string {
  return `translateX(${x}px) rotate(${Math.max(-24, Math.min(24, x * 0.035))}deg)`;
}

function SwipeCardSkeleton() {
  return (
    <div className="swipe-stack" role="status" aria-label="Loading cards">
      <div className="swipe-card swipe-card-skeleton" aria-hidden="true">
        <div className="swipe-card-top">
          <span className="loading-block swipe-skeleton-logo" />
          <div className="swipe-id">
            <span className="loading-block swipe-skeleton-name" />
            <span className="loading-block swipe-skeleton-symbol" />
          </div>
        </div>
        <div className="swipe-sparkline-wrap">
          <span className="loading-block swipe-skeleton-sparkline" />
          <span className="loading-block swipe-skeleton-credit" />
        </div>
        <div className="swipe-changes">
          {Array.from({ length: 3 }, (_, i) => (
            <div className="swipe-change" key={i}>
              <span className="loading-block swipe-skeleton-label" />
              <span className="loading-block swipe-skeleton-change" />
            </div>
          ))}
        </div>
        <div className="swipe-fundamentals">
          {Array.from({ length: 2 }, (_, i) => (
            <div className="swipe-fundamental" key={i}>
              <span className="loading-block swipe-skeleton-label" />
              <span className="loading-block swipe-skeleton-fundamental" />
            </div>
          ))}
        </div>
        <div className="swipe-stats">
          {Array.from({ length: 4 }, (_, i) => (
            <div className="swipe-stat" key={i}>
              <span className="loading-block swipe-skeleton-label" />
              <span className="loading-block swipe-skeleton-stat" />
            </div>
          ))}
        </div>
        <div className="swipe-tags" />
      </div>
    </div>
  );
}

export function SwipeDeck({ picks, slotCount, onPick, onClose }: Props) {
  const [queue, setQueue] = useState<SwipeCard[]>([]);
  const [busy, setBusy] = useState(true);
  const [poolDone, setPoolDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fullNotice, setFullNotice] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [exitDir, setExitDir] = useState<-1 | 0 | 1>(0);

  const dialogRef = useRef<HTMLDivElement>(null);
  const topCardRef = useRef<HTMLDivElement>(null);
  const picksRef = useRef(picks);
  picksRef.current = picks;
  const dragXRef = useRef(dragX);
  dragXRef.current = dragX;

  const poolRef = useRef<string[]>([]);
  const poolReadyRef = useRef(false);
  const fetchingRef = useRef(false);
  const mountedRef = useRef(true);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const animatingRef = useRef(false);
  const preloadedRef = useRef<Set<string>>(new Set());
  const dragRef = useRef<{ pointerId: number; startX: number } | null>(null);

  const requestNext = useCallback(async () => {
    if (fetchingRef.current) return;
    fetchingRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const livePicks = new Set(picksRef.current);
      poolRef.current = poolRef.current.filter((id) => !livePicks.has(id));
      const batchIds = poolRef.current.slice(0, BATCH_SIZE);
      if (batchIds.length === 0) {
        setPoolDone(true);
        return;
      }
      const res = await fetch(`/api/cards?ids=${encodeURIComponent(batchIds.join(','))}`);
      if (!res.ok) throw new Error('Failed to load cards.');
      const data = await res.json() as { cards?: SwipeCard[] };
      if (!mountedRef.current) return;
      const requested = new Set(batchIds);
      const freshPicks = new Set(picksRef.current);
      const cards = (data.cards ?? []).filter(
        (card) => requested.has(card.id) && !freshPicks.has(card.id),
      );
      poolRef.current = poolRef.current.filter((id) => !requested.has(id));
      if (poolRef.current.length === 0) setPoolDone(true);
      if (cards.length > 0) {
        await Promise.all(cards.map((card) => preloadImage(card.image)));
        if (!mountedRef.current) return;
        setQueue((current) => {
          const seen = new Set(current.map((card) => card.id));
          const additions = cards.filter((card) => !seen.has(card.id));
          return additions.length ? [...current, ...additions] : current;
        });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load cards.');
    } finally {
      fetchingRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, []);

  // Focus the dialog on open, lock page scroll, and restore focus on close.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      if (previous && document.contains(previous)) previous.focus();
      else document.querySelector<HTMLElement>('.picker-search-btn')?.focus();
    };
  }, []);

  // Build the shuffled pool once per open, then fetch the first batch.
  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    void (async () => {
      try {
        const coins = await loadCoins();
        if (cancelled) return;
        const livePicks = new Set(picksRef.current);
        const ids = shuffleInPlace(coins.map((coin) => coin.id).filter((id) => !livePicks.has(id)));
        poolRef.current = ids;
        poolReadyRef.current = true;
        if (ids.length === 0) setPoolDone(true);
        await requestNext();
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load coins.');
        setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
      mountedRef.current = false;
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, [requestNext]);

  const retry = useCallback(async () => {
    setError(null);
    if (poolReadyRef.current) {
      await requestNext();
      return;
    }
    setBusy(true);
    try {
      const coins = await loadCoins();
      if (!mountedRef.current) return;
      const livePicks = new Set(picksRef.current);
      poolRef.current = shuffleInPlace(coins.map((coin) => coin.id).filter((id) => !livePicks.has(id)));
      poolReadyRef.current = true;
      if (poolRef.current.length === 0) setPoolDone(true);
      await requestNext();
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load coins.');
      setBusy(false);
    }
  }, [requestNext]);

  const visibleQueue = useMemo(
    () => queue.filter((card) => !picks.includes(card.id)),
    [queue, picks],
  );
  const current = visibleQueue[0] ?? null;
  const stack = visibleQueue.slice(0, 2);
  const upcomingImages = useMemo(
    () => visibleQueue.slice(1).map((card) => card.image).filter(Boolean),
    [visibleQueue],
  );

  // Refill in the background as the queue drains.
  useEffect(() => {
    if (busy || error || poolDone) return;
    if (visibleQueue.length <= REFILL_THRESHOLD) void requestNext();
  }, [busy, error, poolDone, visibleQueue.length, requestNext]);

  // Warm the next few logos ahead of time.
  useEffect(() => {
    for (const src of upcomingImages) {
      if (preloadedRef.current.has(src)) continue;
      preloadedRef.current.add(src);
      const img = new Image();
      img.src = src;
    }
  }, [upcomingImages]);

  const showFullNotice = useCallback(() => {
    setFullNotice(true);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setFullNotice(false);
    }, NOTICE_MS);
  }, []);

  const animateExit = useCallback((card: SwipeCard, action: 'pick' | 'skip', startX?: number) => {
    if (animatingRef.current || closingRef.current) return;
    const livePicks = picksRef.current;
    if (action === 'pick') {
      if (livePicks.length >= slotCount) {
        showFullNotice();
        return;
      }
      if (livePicks.includes(card.id)) {
        setQueue((q) => q.filter((c) => c.id !== card.id));
        return;
      }
    }
    const dir = action === 'pick' ? 1 : -1;
    const finalPick = action === 'pick' && livePicks.length + 1 >= slotCount;
    const reducedMotion = typeof window !== 'undefined'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const el = topCardRef.current;
    const distance = (el?.offsetWidth ?? 360) + 120;
    const duration = reducedMotion ? 140 : SWIPE_EXIT_MS;
    animatingRef.current = true;
    setDragging(false);
    setExitDir(dir);
    if (el) {
      el.animate(
        [{ transform: cardTransform(startX ?? dragXRef.current) }, { transform: cardTransform(dir * distance) }],
        { duration, easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)', fill: 'forwards' },
      );
    }
    if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
    exitTimerRef.current = setTimeout(() => {
      if (!mountedRef.current) return;
      if (action === 'pick') {
        onPick(card);
        if (finalPick) {
          closingRef.current = true;
          closeTimerRef.current = setTimeout(() => {
            if (mountedRef.current) onClose();
          }, CLOSE_DELAY_MS);
        }
      }
      setQueue((q) => q.filter((c) => c.id !== card.id));
      setExitDir(0);
      setDragX(0);
      animatingRef.current = false;
    }, duration + 40);
  }, [onPick, onClose, slotCount, showFullNotice]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (current) animateExit(current, 'pick');
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        if (current) animateExit(current, 'skip');
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [current, animateExit, onClose]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!current || closingRef.current || animatingRef.current) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    setDragX(event.clientX - start.startX);
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const start = dragRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    const dx = event.clientX - start.startX;
    const width = event.currentTarget.clientWidth || 320;
    const threshold = Math.min(110, Math.max(56, width * 0.22));
    if (!cancelled && current) {
      if (dx >= threshold) {
        animateExit(current, 'pick', dx);
        return;
      }
      if (dx <= -threshold) {
        animateExit(current, 'skip', dx);
        return;
      }
    }
    setDragX(0);
  };

  const pickHintOpacity = Math.min(1, Math.max(0, dragX / 70));
  const skipHintOpacity = Math.min(1, Math.max(0, -dragX / 70));

  let body: ReactNode = null;
  if (current) {
    body = (
      <div className="swipe-stack">
        {stack.map((card, index) => {
          const isTop = index === 0;
          return (
            <div
              key={card.id}
              ref={isTop ? topCardRef : undefined}
              className={`swipe-card${isTop ? '' : ' swipe-card-back'}${isTop && dragging ? ' swipe-card-dragging' : ''}${isTop && exitDir !== 0 ? ' swipe-card-exiting' : ''}`}
              style={isTop && dragX !== 0 ? { transform: cardTransform(dragX) } : undefined}
              aria-hidden={isTop ? undefined : true}
              onPointerDown={isTop ? onPointerDown : undefined}
              onPointerMove={isTop ? onPointerMove : undefined}
              onPointerUp={isTop ? (event) => endDrag(event, false) : undefined}
              onPointerCancel={isTop ? (event) => endDrag(event, true) : undefined}
            >
              <span className="swipe-hint swipe-hint-skip" style={{ opacity: isTop ? skipHintOpacity : 0 }} aria-hidden="true">Skip</span>
              <span className="swipe-hint swipe-hint-pick" style={{ opacity: isTop ? pickHintOpacity : 0 }} aria-hidden="true">Pick</span>

              <div className="swipe-card-top">
                <img
                  src={card.image}
                  alt=""
                  width={42}
                  height={42}
                  className="swipe-logo"
                  draggable={false}
                />
                <div className="swipe-id">
                  <span className="swipe-name">{card.name}</span>
                  <span className="swipe-symbol">{card.symbol.toUpperCase()}</span>
                </div>
              </div>

              <div className="swipe-sparkline-wrap">
                <SparklineSvg data={card.sparkline} className="swipe-sparkline" ariaLabel={`${card.name} 7-day price trend`} />
                <a
                  href="https://www.coingecko.com/en/api"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="swipe-sparkline-credit"
                  draggable={false}
                  tabIndex={isTop ? undefined : -1}
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  Powered by CoinGecko
                </a>
              </div>

              <div className="swipe-changes">
                <div className="swipe-change">
                  <span className="swipe-change-label">1h</span>
                  <span className={`swipe-change-value pct ${pctTone(card.change1h)}`}>{formatPct(card.change1h)}</span>
                </div>
                <div className="swipe-change">
                  <span className="swipe-change-label">24h</span>
                  <span className={`swipe-change-value pct ${pctTone(card.change24h)}`}>{formatPct(card.change24h)}</span>
                </div>
                <div className="swipe-change">
                  <span className="swipe-change-label">7d</span>
                  <span className={`swipe-change-value pct ${pctTone(card.change7d)}`}>{formatPct(card.change7d)}</span>
                </div>
              </div>

              <div className="swipe-fundamentals">
                <div className="swipe-fundamental">
                  <span className="swipe-fundamental-label">Market cap</span>
                  <span className="swipe-fundamental-value">{formatCompactUsd(card.marketCap)}</span>
                </div>
                <div className="swipe-fundamental">
                  <span className="swipe-fundamental-label">24h volume</span>
                  <span className="swipe-fundamental-value">{formatCompactUsd(card.volume)}</span>
                </div>
              </div>

              <div className="swipe-stats">
                <div className="swipe-stat">
                  <span className="swipe-stat-label">Avg daily range</span>
                  <span className="swipe-stat-value">{formatFractionPct(card.stats?.avgDailyRange)}</span>
                </div>
                <div className="swipe-stat">
                  <span className="swipe-stat-label">Today vs 7d avg</span>
                  <span className="swipe-stat-value">{formatRatio(card.stats?.rangeRatio)}</span>
                </div>
                <div className="swipe-stat">
                  <span className="swipe-stat-label">Today range</span>
                  <span className="swipe-stat-value">{formatFractionPct(card.stats?.todayRange)}</span>
                </div>
                <div className="swipe-stat">
                  <span className="swipe-stat-label">7d range position</span>
                  <span className="swipe-stat-value">{formatPosition(card.stats?.positionInRange)}</span>
                </div>
              </div>

              <div className="swipe-tags" aria-label={card.tags.length > 0 ? 'Signals' : undefined}>
                {card.tags.map((tag) => (
                  <div className="swipe-tag" key={tag.tag}>
                    <span className="swipe-tag-chip">{tag.tag}</span>
                    <span className="swipe-tag-why">{tag.why}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    );
  } else if (error) {
    body = null;
  } else if (poolDone) {
    body = (
      <div className="swipe-state">
        <p className="hint" style={{ margin: 0 }}>No more coins. Try search.</p>
      </div>
    );
  } else {
    body = <SwipeCardSkeleton />;
  }

  return (
    <div className="swipe-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="swipe-deck"
        role="dialog"
        aria-modal="true"
        aria-labelledby="swipe-deck-title"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="swipe-head">
          <div className="swipe-head-meta">
            <h3 id="swipe-deck-title">Discover coins</h3>
            <span className="swipe-counter" aria-live="polite" aria-atomic="true">
              {picks.length}/{slotCount} picked
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost swipe-close"
            onClick={onClose}
            aria-label="Close coin deck"
          >
            <span aria-hidden="true">✕</span>
          </button>
        </div>

        {body}

        {error && (
          <div className="swipe-error" role="alert">
            <span>{error}</span>
            <button
              type="button"
              className="swipe-retry"
              onClick={() => void retry()}
              aria-label="Retry loading cards"
            >
              Retry
            </button>
          </div>
        )}

        {current ? (
          <div className="swipe-actions">
            <Button
              variant="secondary"
              onClick={() => animateExit(current, 'skip')}
              aria-label={`Skip ${current.name}`}
            >
              Skip
            </Button>
            <Button
              variant="primary"
              onClick={() => animateExit(current, 'pick')}
              aria-label={`Pick ${current.name}`}
            >
              Pick
            </Button>
          </div>
        ) : !error && !poolDone ? (
          <div className="swipe-actions" aria-hidden="true">
            <span className="loading-block swipe-skeleton-btn" />
            <span className="loading-block swipe-skeleton-btn" />
          </div>
        ) : null}

        <p className="swipe-notice" role="status" aria-live="polite">
          {fullNotice ? 'Lineup full' : ''}
        </p>
      </div>
    </div>
  );
}
