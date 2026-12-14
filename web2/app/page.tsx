'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useLogin, usePrivy } from '@privy-io/react-auth';
import { useSolanaWallets, useCreateWallet } from '@privy-io/react-auth/solana';
import { Button } from '@/components/button';

async function api(path: string, token: string, init?: RequestInit) {
  const response = await fetch(path, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init?.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'Request failed');
  return data;
}

type Status = { kind: 'info' | 'ok' | 'error'; text: string };
type Balance = { symbol: string; formatted: string };

export default function Home() {
  const { ready, authenticated, user, getAccessToken, logout } = usePrivy();
  const { login } = useLogin();
  const { wallets } = useSolanaWallets();
  const { createWallet } = useCreateWallet();
  const [username, setUsername] = useState<string | null>(null);
  const [wallet, setWallet] = useState<string | null>(null);
  const [balance, setBalance] = useState<Balance | null>(null);
  const [name, setName] = useState('');
  const [status, setStatus] = useState<Status | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [signingIn, setSigningIn] = useState<'google' | 'twitter' | null>(null);

  const loadBalance = useCallback(async (address: string) => {
    try {
      const response = await fetch(`/api/balance?address=${encodeURIComponent(address)}`);
      setBalance(response.ok ? await response.json() : null);
    } catch { setBalance(null); }
  }, []);

  useEffect(() => {
    if (!authenticated) { setUsername(null); setWallet(null); setBalance(null); setStatus(null); return; }
    let cancelled = false;
    void (async () => {
      try {
        const me = await api('/api/me', (await getAccessToken())!);
        if (cancelled) return;
        setUsername(me.username);
        setWallet(me.wallet ?? null);
        if (me.wallet) void loadBalance(me.wallet);
      } catch (error) {
        if (cancelled) return;
        if (error instanceof Error && !error.message.includes('Username not claimed')) setStatus({ kind: 'error', text: error.message });
      }
    })();
    return () => { cancelled = true; };
  }, [authenticated, getAccessToken, loadBalance]);

  async function signIn(method: 'google' | 'twitter') {
    setSigningIn(method); setStatus(null);
    try { await login({ loginMethods: [method] }); }
    catch (error) { setStatus({ kind: 'error', text: error instanceof Error ? error.message : 'Sign in failed.' }); }
    finally { setSigningIn(null); }
  }

  async function claim(e: React.FormEvent) {
    e.preventDefault();
    setClaiming(true); setStatus({ kind: 'info', text: 'Creating your wallet…' });
    try {
      const token = (await getAccessToken())!;
      try { await api('/api/username', token, { method: 'POST', body: JSON.stringify({ username: name.toLowerCase() }) }); }
      catch (error) { if (!(error instanceof Error && error.message === 'Username is immutable.')) throw error; }
      const embedded = wallets.find((candidate) => candidate.walletClientType === 'privy');
      const address = embedded?.address ?? (await createWallet()).wallet.address;
      await api('/api/wallet', token, { method: 'POST', body: JSON.stringify({ address }) });
      const me = await api('/api/me', token);
      setUsername(me.username);
      setWallet(me.wallet ?? address);
      void loadBalance(me.wallet ?? address);
      setStatus({ kind: 'ok', text: 'Username claimed and wallet created.' });
    } catch (error) { setStatus({ kind: 'error', text: error instanceof Error ? error.message : 'Could not claim username.' }); }
    finally { setClaiming(false); }
  }

  if (!ready) return <div className="loading" role="status" aria-label="Loading"><span className="spinner" aria-hidden="true" /></div>;

  if (!authenticated) {
    return (
      <>
        <section className="hero">
          <div className="hero-copy">
            <p className="eyebrow">Daily crypto lineups · Solana</p>
            <h1>Six picks. <span className="glow">One shot.</span> Real prizes.</h1>
            <p className="lede">Build a lineup of six crypto assets on solana every day. Highest portfolio value at resolution takes the pot. Verifiable on-chain and settled in USDC. Free to play.</p>
            <div className="cta-row">
              <Button onClick={() => void signIn('google')} loading={signingIn === 'google'} loadingText="Opening Google…">Continue with Google</Button>
              <Button variant="secondary" onClick={() => void signIn('twitter')} loading={signingIn === 'twitter'} loadingText="Opening X…">Continue with X</Button>
            </div>
            {status && <p className={`status ${status.kind === 'error' ? 'status-error' : ''}`} role="status" style={{ marginTop: 20 }}>{status.text}</p>}
            <div className="stats">
              <div className="stat"><div className="stat-value">Free</div><div className="stat-label">Forever</div></div>
              <div className="stat"><div className="stat-value">6</div><div className="stat-label">Picks per day</div></div>
              <div className="stat"><div className="stat-value">USDC</div><div className="stat-label">Prize pool</div></div>
            </div>
          </div>
          <div className="hero-art" aria-hidden="true">
            <svg className="longshot" viewBox="0 0 400 400">
              <defs>
                <linearGradient id="lsTrail" x1="0" y1="1" x2="1" y2="0">
                  <stop offset="0%" className="ls-stop-1" />
                  <stop offset="60%" className="ls-stop-2" />
                  <stop offset="100%" className="ls-stop-3" />
                </linearGradient>
              </defs>

              {/* Ground distance the shot has to cover. */}
              <line className="ls-baseline" x1="44" y1="352" x2="360" y2="352" />
              {/* Faint hint of the trajectory. */}
              <path className="ls-guide" d="M 44 340 C 130 20 275 15 358 92" />
              {/* Live trail, drawn by the shot on each pass. */}
              <path className="ls-arc" pathLength={1} stroke="url(#lsTrail)" d="M 44 340 C 130 20 275 15 358 92" />

              {/* Launch point. */}
              <circle className="ls-base" cx="44" cy="340" r="4" />

              {/* Distant target. */}
              <g transform="translate(358 92)">
                <circle className="ls-pulse" r="30" />
                <circle className="ls-ring ls-ring-1" r="30" />
                <circle className="ls-ring ls-ring-2" r="19" />
                <circle className="ls-ring ls-ring-3" r="9" />
                <circle className="ls-bull" r="3.5" />
              </g>

              {/* The shot itself: fades in at launch, fades out on impact. */}
              <circle className="ls-dot" r="5">
                <animateMotion dur="3.4s" repeatCount="indefinite" calcMode="linear" keyPoints="0;1;1" keyTimes="0;0.82;1" path="M 44 340 C 130 20 275 15 358 92" />
                <animate attributeName="opacity" dur="3.4s" repeatCount="indefinite" calcMode="linear" values="0;1;1;0" keyTimes="0;0.1;0.82;1" />
              </circle>
            </svg>
          </div>
        </section>
      </>
    );
  }

  return (
    <section className="card panel-narrow stack">
      <div className="row-between">
        <div>
          <p className="eyebrow">Step 1 · Onboarding</p>
          <h2>{username ? `Welcome, @${username}` : 'Claim your name'}</h2>
        </div>
        <span className="pill"><span className="dot" aria-hidden="true" />Signed in</span>
      </div>
      <p className="muted">Signed in as <strong>{user?.email?.address ?? user?.twitter?.username ?? user?.id}</strong></p>

      {!username ? (
        <form className="stack" onSubmit={claim}>
          <div className="field">
            <label htmlFor="username">Choose a username</label>
            <input id="username" className="input" required minLength={3} maxLength={20} pattern="[a-zA-Z0-9_]{3,20}" disabled={claiming} value={name} onChange={(e) => setName(e.target.value)} placeholder="your_name" autoComplete="off" />
            <span className="hint">3–20 characters: letters, numbers, underscores. A Solana wallet is created automatically when you continue.</span>
          </div>
          <Button type="submit" loading={claiming} loadingText="Creating wallet…" full>Claim username</Button>
        </form>
      ) : (
        <>
          {wallet && (
            <div className="wallet-row">
              <div className="stat-block">
                <span className="stat-label">Wallet balance</span>
                <span className="balance">
                  <span className="balance-value">{balance ? `$${balance.formatted}` : '—'}</span>
                  <span className="balance-symbol">{balance?.symbol ?? 'USDC'}</span>
                </span>
              </div>
              <div className="stat-block">
                <span className="stat-label">Wallet address</span>
                <span className="addr">{wallet}</span>
              </div>
            </div>
          )}
          <Link className="btn btn-primary btn-full" href="/demo">Open signing demo →</Link>
        </>
      )}

      {status && <p className={`status ${status.kind === 'error' ? 'status-error' : status.kind === 'ok' ? 'status-ok' : ''}`} role="status">{status.text}</p>}
      <div className="divider" />
      <Button variant="ghost" onClick={() => void logout()}>Sign out</Button>
    </section>
  );
}
