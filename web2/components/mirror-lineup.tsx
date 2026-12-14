'use client';
import { useEffect, useState } from 'react';
import { Button } from '@/components/button';
import type { CoinSummary, LineupEntry } from '@/lib/types';

const AMOUNTS = [50, 100, 250] as const;
type Amount = (typeof AMOUNTS)[number];

const DISCLAIMER = 'Real swaps via aggregators · Up to 1% swap cost · Referral fee applies'

interface Props {
  lineups: LineupEntry[];
  coins?: Record<string, CoinSummary>;
  fantasyChangeText: string;
}

function MirrorCoinIcon({ coin, slug }: { coin?: CoinSummary; slug: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [coin?.image]);
  const fallback = (coin?.symbol ?? slug.split('-')[0]).slice(0, 3).toUpperCase();
  if (coin?.image && !failed) {
    return <img src={coin.image} alt="" width={28} height={28} referrerPolicy="no-referrer" className="mirror-coin-icon" onError={() => setFailed(true)} />;
  }
  return <span className="mirror-coin-icon mirror-coin-icon-fallback" aria-hidden="true">{fallback}</span>;
}

export function MirrorLineup({ lineups, coins, fantasyChangeText }: Props) {
  const [amount, setAmount] = useState<Amount>(100);
  const [open, setOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open]);

  const share = lineups.length > 0 ? amount / lineups.length : 0;
  const feeLow = amount * 0.005;
  const feeHigh = amount * 0.01;
  const money = (n: number) => `$${n.toFixed(2)}`;

  function chooseAmount(next: Amount) {
    setAmount(next);
    setConfirmed(false);
  }

  function openSheet() {
    setConfirmed(false);
    setOpen(true);
  }

  return (
    <>
      <div className="mirror-wrap">
        <div className="mirror-action">
          <button type="button" className="mirror-main" onClick={openSheet}>
            <svg className="mirror-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="8" y="8" width="12" height="12" rx="2" />
              <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
            </svg>
            <span>Mirror this lineup · ${amount}</span>
          </button>
          <div className="mirror-amounts" role="group" aria-label="Mirror amount">
            {AMOUNTS.map((value) => (
              <button
                key={value}
                type="button"
                className={`mirror-amount-chip${amount === value ? ' active' : ''}`}
                onClick={() => chooseAmount(value)}
                aria-pressed={amount === value}
              >
                ${value}
              </button>
            ))}
          </div>
        </div>
        <p className="mirror-note">{DISCLAIMER}</p>
      </div>

      {open && (
        <div className="mirror-backdrop" onClick={() => setOpen(false)}>
          <div
            className="mirror-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mirror-sheet-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mirror-sheet-handle" aria-hidden="true" />
            <div className="mirror-sheet-head">
              <div>
                <h3 id="mirror-sheet-title">Mirror this lineup</h3>
                <p className="mirror-sheet-sub">${amount} split equally across {lineups.length} coins</p>
              </div>
              <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)} aria-label="Close">✕</button>
            </div>

            <div className="mirror-allocation">
              {lineups.map((entry) => {
                const coin = coins?.[entry.slug];
                return (
                  <div key={entry.slug} className="mirror-alloc-row">
                    <MirrorCoinIcon coin={coin} slug={entry.slug} />
                    <span className="mirror-alloc-name">{coin?.name ?? entry.slug.replace(/-/g, ' ')}</span>
                    <span className="mirror-alloc-amount">{money(share)}</span>
                  </div>
                );
              })}
            </div>

            <div className="mirror-summary">
              <div className="mirror-summary-row">
                <span>Total cost</span>
                <strong>{money(amount)}</strong>
              </div>
              <div className="mirror-summary-row">
                <span>Est. swap cost</span>
                <span>~{money(feeLow)}–{money(feeHigh)}</span>
              </div>
            </div>

            <p className="mirror-fantasy-line">
              Fantasy is {fantasyChangeText} since lock. Your real position starts at current prices.
            </p>

            <div className="mirror-sheet-foot">
              <Button full disabled={confirmed} onClick={() => setConfirmed(true)}>
                {confirmed ? 'Real swaps coming soon' : `Confirm · $${amount}`}
              </Button>
              {confirmed && (
                <p className="mirror-status" role="status">Real swaps coming soon — no transaction was sent.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
