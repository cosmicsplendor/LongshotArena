'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { DumpRecord, DumpsResponse } from '@/lib/types';

const SCOPES: Record<DumpRecord['type'], string> = { daily: 'Daily', season: 'Season' };

function formatDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function DumpsView() {
  const [dumps, setDumps] = useState<DumpRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch('/api/dumps', { cache: 'no-store' });
      const data = await res.json() as DumpsResponse & { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not load result dumps.');
      setDumps(data.dumps);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load result dumps.');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <section className="card stack">
      <div>
        <p className="eyebrow">Longshot Arena</p>
        <h2>Public result dumps</h2>
        <p className="lb-sub">
          Each settled period publishes a canonical JSON dump to a public Gist. Every row links to the
          dated snapshot the on-chain Merkle root commits to.
        </p>
      </div>

      {error && <p className="status status-error" role="status">{error}</p>}
      {!dumps && !error && (
        <div className="loading" role="status" aria-label="Loading result dumps">
          <span className="spinner" aria-hidden="true" />
        </div>
      )}

      {dumps && (dumps.length === 0 ? (
        <p className="lb-empty" role="status">No dumps published yet.</p>
      ) : (
        <div className="dump-table-wrap">
          <table className="dump-table">
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Scope</th>
                <th scope="col">Period</th>
                <th scope="col">Result</th>
                <th scope="col">Digest</th>
              </tr>
            </thead>
            <tbody>
              {dumps.map((dump) => (
                <tr key={`${dump.type}-${dump.periodId}`}>
                  <td className="dump-date">{formatDate(dump.date)}</td>
                  <td>{SCOPES[dump.type]}</td>
                  <td className="dump-period">#{dump.periodId}</td>
                  <td className="dump-links">
                    <a className="icon-link" href={dump.publicUrl} target="_blank" rel="noopener noreferrer">Gist ↗</a>
                    <a className="icon-link" href={dump.rawUrl} target="_blank" rel="noopener noreferrer">JSON ↗</a>
                  </td>
                  <td className="dump-digest" title={dump.digest}>
                    {dump.digest ? <code>{dump.digest.slice(0, 12)}…</code> : <span className="muted">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      <Link className="icon-link" href="/leaderboard">← Leaderboard</Link>
    </section>
  );
}
