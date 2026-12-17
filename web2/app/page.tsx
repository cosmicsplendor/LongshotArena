'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLogin, usePrivy } from '@privy-io/react-auth';
import { useSolanaWallets, useCreateWallet } from '@privy-io/react-auth/solana';
import { Button } from '@/components/button';
import { PickerView } from '@/components/picker-view';

async function api(path: string, token: string, init?: RequestInit) {
  const response = await fetch(path, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init?.headers } });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error((data as { error?: string }).error ?? 'Request failed') as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return data;
}

type Status = { kind: 'info' | 'ok' | 'error'; text: string };

/** Deterministic gradient avatar from a string seed (user ID or username). */
function GradientAvatar({ seed, size = 36, letter }: { seed: string; size?: number; letter?: string }) {
  // Hash the seed into two hue values.
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  const hue1 = h % 360;
  const hue2 = (hue1 + 47) % 360;
  const id = `av-${h.toString(36)}-${seed.length}`;
  const display = letter ?? seed.replace(/[^a-z0-9]/gi, '').charAt(0).toUpperCase();
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" aria-hidden="true" style={{ borderRadius: '50%', flexShrink: 0, display: 'block' }}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={`hsl(${hue1},70%,55%)`} />
          <stop offset="100%" stopColor={`hsl(${hue2},65%,42%)`} />
        </linearGradient>
      </defs>
      <rect width="36" height="36" rx="18" fill={`url(#${id})`} />
      <text x="18" y="23" textAnchor="middle" fontSize="15" fontWeight="700" fill="#fff" fontFamily="system-ui,sans-serif">{display}</text>
    </svg>
  );
}

function AvatarMenu({ username, photoUrl, userId, onLogout }: {
  username: string;
  photoUrl?: string;
  userId: string;
  onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [dropdownPosition, setDropdownPosition] = useState({ top: 52, right: 12 });

  useEffect(() => {
    setPhotoFailed(false);
  }, [photoUrl]);

  useEffect(() => {
    if (!open) return;
    const positionDropdown = () => {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect) return;
      setDropdownPosition({
        top: rect.bottom + 8,
        right: Math.max(12, document.documentElement.clientWidth - rect.right),
      });
    };
    positionDropdown();
    window.addEventListener('resize', positionDropdown);
    window.addEventListener('scroll', positionDropdown, true);
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        ref.current &&
        !ref.current.contains(target) &&
        dropdownRef.current &&
        !dropdownRef.current.contains(target)
      ) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => {
      document.removeEventListener('mousedown', handler);
      window.removeEventListener('resize', positionDropdown);
      window.removeEventListener('scroll', positionDropdown, true);
    };
  }, [open]);

  const showPhoto = Boolean(photoUrl) && !photoFailed;

  return (
    <div className="avatar-menu" ref={ref}>
      <button ref={buttonRef} type="button" className="avatar-btn" onClick={() => setOpen((o) => !o)} aria-label="Account menu" aria-haspopup="menu" aria-expanded={open}>
        {showPhoto
          ? <img src={photoUrl} alt="" width={36} height={36} style={{ borderRadius: '50%', display: 'block' }} onError={() => setPhotoFailed(true)} />
          : <GradientAvatar seed={userId} size={36} letter={username.charAt(0).toUpperCase()} />
        }
      </button>
      {open && typeof document !== 'undefined' && createPortal(
        <div
          ref={dropdownRef}
          className="avatar-dropdown"
          role="menu"
          style={{
            position: 'fixed',
            top: dropdownPosition.top,
            right: dropdownPosition.right,
            zIndex: 1000,
          }}
        >
          <div className="avatar-dropdown-info">
            <span className="avatar-dropdown-name">@{username}</span>
          </div>
          <div className="avatar-dropdown-divider" />
          <button type="button" className="avatar-dropdown-item" role="menuitem" onClick={() => { setOpen(false); onLogout(); }}>
            Sign out
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
}

function LineupLoadingView() {
  return (
    <div className="dashboard stack lineup-loading" aria-busy="true" aria-label="Loading your lineup">
      <div className="row-between">
        <div className="season-head">
          <span className="loading-block loading-season" aria-hidden="true" />
        </div>
        <div className="header-account lineup-loading-account" aria-hidden="true">
          <span className="loading-block loading-leaderboard" />
          <span className="loading-avatar" />
        </div>
      </div>

      <div className="lineup-loading-toolbar">
        <span className="btn btn-secondary picker-search-btn lineup-loading-search" aria-hidden="true">
          <span className="loading-block loading-search-icon" />
          <span className="loading-block loading-search-text" />
        </span>
        <span className="loading-block loading-picks" aria-hidden="true" />
      </div>

      <div className="lineup-grid" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="lineup-slot lineup-slot-empty lineup-loading-slot">
            <span className="loading-slot-logo" />
            <span className="loading-block loading-slot-text" />
          </div>
        ))}
      </div>

      <div className="lineup-foot lineup-loading-foot" aria-hidden="true">
        <span className="loading-block loading-rules" />
      </div>
      <div className="picker-actions" aria-hidden="true">
        <span className="btn btn-primary lineup-loading-action">
        </span>
      </div>
    </div>
  );
}

export default function Home() {
  const { ready, authenticated, user, getAccessToken, logout } = usePrivy();
  const { wallets } = useSolanaWallets();
  const { createWallet } = useCreateWallet();
  const heroRef = useRef<SVGSVGElement>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [wallet, setWallet] = useState<string | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [name, setName] = useState('');
  const [status, setStatus] = useState<Status | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [signingIn, setSigningIn] = useState<'google' | 'twitter' | null>(null);
  const [seasonDay, setSeasonDay] = useState<string | null>(null);
  const { login } = useLogin({
    onComplete: () => setSigningIn(null),
    onError: (error) => {
      setSigningIn(null);
      setStatus({
        kind: 'error',
        text: String(error) === 'disallowed_login_method'
          ? 'X login is not enabled for this Privy app. Enable Twitter/X in the Privy Dashboard Login methods and allowed origins.'
          : 'Sign in failed. Please try again.',
      });
    },
  });

  const handleSeasonDay = useCallback((label: string) => setSeasonDay(label), []);

  useEffect(() => {
    const svg = heroRef.current;
    if (!svg) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const trail = svg.querySelector<SVGPathElement>('.ls-arc');
    const path = svg.querySelector<SVGPathElement>('.ls-guide');
    const dot = svg.querySelector<SVGCircleElement>('.ls-dot');
    const pulse = svg.querySelector<SVGCircleElement>('.ls-pulse');
    if (!trail || !path || !dot || !pulse) return;

    if (reducedMotion.matches) {
      trail.style.strokeDasharray = '1';
      trail.style.strokeDashoffset = '0';
      trail.style.opacity = '1';
      dot.style.display = 'none';
      pulse.style.display = 'none';
      return;
    }

    let frame = 0;
    const duration = 3400;
    const impact = 0.82;
    const length = path.getTotalLength();
    const startTime = performance.now();

    trail.style.strokeDasharray = '0 1';
    trail.style.strokeDashoffset = '0';
    trail.style.opacity = '1';
    dot.style.transform = 'translate(44px, 340px)';
    dot.style.opacity = '1';
    pulse.style.opacity = '0';
    pulse.setAttribute('r', '30');

    const animate = (time: number) => {
      const elapsed = Math.max(0, time - startTime);
      const cycle = elapsed % duration;
      const progress = cycle / duration;
      const shotProgress = progress < impact ? progress / impact : 1;
      const point = path.getPointAtLength(length * shotProgress);

      trail.style.strokeDasharray = `${shotProgress} 1`;
      trail.style.strokeDashoffset = '0';
      trail.style.opacity = progress > impact
        ? String(Math.max(0, 1 - (progress - impact) / (1 - impact)))
        : '1';

      dot.style.transform = `translate(${point.x}px, ${point.y}px)`;
      dot.style.opacity = progress > impact
        ? String(Math.max(0, 1 - (progress - impact) / (1 - impact)))
        : '1';

      if (progress < impact) {
        pulse.style.opacity = '0';
        pulse.setAttribute('r', '30');
      } else {
        const rippleProgress = (progress - impact) / (1 - impact);
        pulse.style.opacity = String(Math.max(0, 0.85 * (1 - rippleProgress)));
        pulse.setAttribute('r', String(30 + rippleProgress * 18));
      }

      frame = window.requestAnimationFrame(animate);
    };

    frame = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(frame);
  }, [authenticated]);

  useEffect(() => {
    if (!ready) return;
    document.documentElement.dataset.privyReady = '1';
    if (!authenticated) delete document.documentElement.dataset.privy;
  }, [ready, authenticated]);

  useEffect(() => {
    if (!authenticated) { setUsername(null); setWallet(null); setStatus(null); setSeasonDay(null); setProfileLoading(false); return; }
    let cancelled = false;
    setProfileLoading(true);
    void (async () => {
      try {
        const token = (await getAccessToken())!;
        if (cancelled) return;
        setAccessToken(token);
        const me = await api('/api/me', token);
        if (cancelled) return;
        setUsername(me.username ?? null);
        setWallet(me.wallet ?? null);
      } catch (error) {
        if (cancelled) return;
        // 404 means no username claimed yet; the claim form handles onboarding.
        if (!(error instanceof Error && (error as Error & { status?: number }).status === 404)) {
          setStatus({ kind: 'error', text: error instanceof Error ? error.message : 'Could not load profile.' });
        }
      } finally {
        if (!cancelled) setProfileLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [authenticated, getAccessToken]);

  async function signIn(method: 'google' | 'twitter') {
    setSigningIn(method); setStatus(null);
    login({ loginMethods: [method] });
  }

  async function registerWallet(token: string, address?: string) {
    // A freshly created embedded wallet can take a few seconds to show up on the Privy user record;
    // keep retrying while the server reports that it is still syncing.
    for (let attempt = 0; ; attempt++) {
      try {
        return await api('/api/wallet', token, { method: 'POST', body: JSON.stringify(address ? { address } : {}) });
      } catch (error) {
        const status = (error as Error & { status?: number }).status;
        if (status !== 503 || attempt >= 15) throw error;
        await new Promise((resolve) => setTimeout(resolve, 900));
      }
    }
  }

  async function claim(e: React.FormEvent) {
    e.preventDefault();
    setClaiming(true); setStatus({ kind: 'info', text: 'Creating your wallet…' });
    try {
      const token = (await getAccessToken())!;
      let claimed = username;
      if (!claimed) {
        claimed = name.toLowerCase();
        try { await api('/api/username', token, { method: 'POST', body: JSON.stringify({ username: claimed }) }); }
        catch (error) { if (!(error instanceof Error && error.message === 'Username is immutable.')) throw error; }
      }
      try {
        const embedded = wallets.find((w) => w.walletClientType === 'privy' || w.walletClientType === 'privy-v2');
        let address = embedded?.address;
        if (!address) {
          try { address = (await createWallet()).wallet.address; }
          catch (error) {
            // A previous attempt may have created the wallet before the hook caught up; the server resolves it from the Privy user record.
            if (!(error instanceof Error && /already has an embedded wallet/i.test(error.message))) throw error;
          }
        }
        await registerWallet(token, address);
        const me = await api('/api/me', token);
        setUsername(me.username);
        setWallet(me.wallet ?? address ?? null);
        setAccessToken(token);
        setStatus(null);
      } catch (error) {
        // The username is already claimed; show its wallet-retry state only if setup actually fails.
        setUsername(claimed);
        throw error;
      }
    } catch (error) {
      setStatus({ kind: 'error', text: error instanceof Error ? error.message : 'Could not claim username.' });
    } finally { setClaiming(false); }
  }

  // The logged-out hero is the server HTML. For a returning session, layout's
  // boot script sets data-privy before paint so CSS shows .home-boot instead,
  // until Privy is ready and .home-live takes over.
  let live: React.ReactNode;

  if (!authenticated) {
    live = (
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Daily crypto lineups · Solana</p>
          <h1>Six picks. <span className="glow">One shot.</span> Real prizes.</h1>
          <p className="lede">Build a lineup of six crypto assets every day. Highest portfolio return at resolution takes the USDC pot. Free forever.</p>
          <div className="cta-row">
            <Button onClick={() => void signIn('google')} loading={signingIn === 'google'} loadingText="Opening Google…" disabled={!ready}>Continue with Google</Button>
            <Button variant="secondary" onClick={() => void signIn('twitter')} loading={signingIn === 'twitter'} loadingText="Opening X…" disabled={!ready}>Continue with X</Button>
            <Link href="/leaderboard" className="leaderboard-link cta-leaderboard-link">Leaderboard →</Link>
          </div>
          {status && <p className="status status-error" role="status" style={{ marginTop: 20 }}>{status.text}</p>}
          <div className="stats">
            <div className="stat"><div className="stat-value">Free</div><div className="stat-label">Forever</div></div>
            <div className="stat"><div className="stat-value">6</div><div className="stat-label">Picks per day</div></div>
            <div className="stat"><div className="stat-value">USDC</div><div className="stat-label">Prize pool</div></div>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <svg ref={heroRef} className="longshot" viewBox="0 0 400 400">
            <defs>
              <linearGradient id="lsTrail" x1="0" y1="1" x2="1" y2="0">
                <stop offset="0%" className="ls-stop-1" />
                <stop offset="60%" className="ls-stop-2" />
                <stop offset="100%" className="ls-stop-3" />
              </linearGradient>
            </defs>
            <line className="ls-baseline" x1="44" y1="352" x2="360" y2="352" />
            <path className="ls-guide" d="M 44 340 C 130 20 275 15 358 92" />
            <path className="ls-arc" pathLength={1} stroke="url(#lsTrail)" d="M 44 340 C 130 20 275 15 358 92" />
            <circle className="ls-base" cx="44" cy="340" r="4" />
            <g transform="translate(358 92)">
              <circle className="ls-pulse" r="30" />
              <circle className="ls-ring ls-ring-1" r="30" />
              <circle className="ls-ring ls-ring-2" r="19" />
              <circle className="ls-ring ls-ring-3" r="9" />
              <circle className="ls-bull" r="3.5" />
            </g>
            <circle className="ls-dot" r="5" />
          </svg>
        </div>
      </section>
    );
  } else if (profileLoading || !accessToken) {
    live = <LineupLoadingView />;
  } else if (username && wallet && accessToken) {

    const photoUrl = user?.twitter?.profilePictureUrl ?? undefined;
    const userId = user?.id ?? username;
    live = (
      <div className="stack" style={{ gap: 24 }}>
        <div className="row-between">
          <div className="season-head">
            <h2 style={{ margin: 0, fontSize: 'clamp(18px,2.5vw,24px)', textTransform: "uppercase", color: "#08a86b" }}>{seasonDay ?? ''}</h2>
          </div>
          <div className="header-account">
            <Link href="/leaderboard" className="leaderboard-link">Leaderboard →</Link>
            <AvatarMenu username={username} photoUrl={photoUrl} userId={userId} onLogout={() => void logout()} />
          </div>
        </div>
        <PickerView token={accessToken} onSeasonDay={handleSeasonDay} />
      </div>
    );
  } else {
    live = (
    <section className="card panel-narrow stack">
      <div>
        <p className="eyebrow">Get started</p>
        <h2>Claim your name</h2>
        <p className="muted" style={{ marginTop: 6, fontSize: 14 }}>Signed in as <strong>{user?.email?.address ?? user?.twitter?.username ?? user?.id}</strong></p>
      </div>
      {!username ? (
        <form className="stack" onSubmit={(e) => void claim(e)}>
          <div className="field">
            <label htmlFor="username">Choose a username</label>
            <input id="username" className="input" required minLength={3} maxLength={20} pattern="[a-zA-Z0-9_]{3,20}" disabled={claiming} value={name} onChange={(e) => setName(e.target.value)} placeholder="your_name" autoComplete="off" />
            <span className="hint">3–20 characters: letters, numbers, underscores. A Solana wallet is created automatically.</span>
          </div>
          <Button type="submit" loading={claiming} loadingText="Creating wallet…" full>Claim username</Button>
        </form>
      ) : (
        <form className="stack" onSubmit={(e) => void claim(e)}>
          <p className="muted hint">@{username} is claimed, but your wallet setup did not finish. Create it to start playing.</p>
          <Button type="submit" loading={claiming} loadingText="Creating wallet…" full>Create wallet</Button>
        </form>
      )}
      {status && <p className={`status ${status.kind === 'error' ? 'status-error' : status.kind === 'ok' ? 'status-ok' : ''}`} role="status">{status.text}</p>}
      <div className="divider" />
      <Button variant="ghost" onClick={() => void logout()}>Sign out</Button>
    </section>
  );
  }

  return (
    <>
      <div className="home-boot">
        <LineupLoadingView />
      </div>
      <div className="home-live" style={{marginTop: -24}}>{live}</div>
    </>
  );
}
