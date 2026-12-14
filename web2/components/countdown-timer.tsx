'use client';
import { useEffect, useState } from 'react';

interface Props {
  /** Initial seconds until resolution (from /api/game/config). May be negative if overdue. */
  initialSeconds: number;
}

function format(totalSecs: number): string {
  if (totalSecs <= 0) return '00:00:00';
  const h = Math.floor(totalSecs / 3600);
  const m = Math.floor((totalSecs % 3600) / 60);
  const s = totalSecs % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}

export function CountdownTimer({ initialSeconds }: Props) {
  const [secs, setSecs] = useState(Math.max(0, initialSeconds));

  useEffect(() => {
    setSecs(Math.max(0, initialSeconds));
    if (initialSeconds <= 0) return;
    const id = setInterval(() => {
      setSecs((prev) => {
        if (prev <= 1) { clearInterval(id); return 0; }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [initialSeconds]);

  const urgent = secs < 3600; // under 1 hour → red

  return (
    <span className={`countdown${urgent ? ' countdown-urgent' : ''}`} aria-label={`Time until resolution: ${format(secs)}`}>
      <span className="countdown-label">Resolves in</span>
      <span className="countdown-clock">{secs === 0 ? 'Resolving…' : format(secs)}</span>
    </span>
  );
}
