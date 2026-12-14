'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import bs58 from 'bs58';
import { usePrivy } from '@privy-io/react-auth';
import { useSolanaWallets } from '@privy-io/react-auth/solana';
import { Button } from '@/components/button';

async function authorized(path: string, token: string, init?: RequestInit) {
  const response = await fetch(path, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init?.headers } });
  const data = await response.json(); if (!response.ok) throw new Error(data.error ?? 'Request failed'); return data;
}

export default function Demo() {
  const { ready, authenticated, getAccessToken } = usePrivy();
  const { wallets } = useSolanaWallets();
  const [username, setUsername] = useState('');
  const [walletAddress, setWalletAddress] = useState('');
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!authenticated) { setUsername(''); setWalletAddress(''); return; }
    void (async () => {
      try {
        const me = await authorized('/api/me', (await getAccessToken())!);
        setUsername(me.username); setWalletAddress(me.wallet ?? '');
      } catch { setUsername(''); }
    })();
  }, [authenticated, getAccessToken]);

  const wallet = wallets.find((candidate) => candidate.address === walletAddress);

  async function sign() {
    if (!wallet) return;
    setBusy(true); setStatus(null);
    try {
      const token = (await getAccessToken())!;
      const { nonce } = await authorized('/api/demo/nonce', token);
      const result = await wallet.signMessage(new TextEncoder().encode(`demo:${username}:${nonce}`));
      const signature = bs58.encode(result);
      const verified = await authorized('/api/demo/verify', token, { method: 'POST', body: JSON.stringify({ address: wallet.address, signature }) });
      setStatus({ kind: 'ok', text: `Signature verified for @${verified.username} using ${verified.address}.` });
    } catch (error) {
      setStatus({ kind: 'error', text: error instanceof Error ? error.message : 'Signing failed.' });
    } finally { setBusy(false); }
  }

  if (!ready) return <div className="loading" role="status" aria-label="Loading"><span className="spinner" aria-hidden="true" /></div>;

  if (!authenticated || !username) {
    const text = !authenticated ? 'Sign in with Google or X to try the signing demo.' : 'Claim a username on the home page first.';
    return (
      <section className="card panel-narrow stack">
        <p className="eyebrow">Signing demo</p>
        <h2>Access required</h2>
        <p className="muted">{text}</p>
        <Link className="btn btn-secondary" href="/">← Back to home</Link>
      </section>
    );
  }

  return (
    <section className="stack" style={{ maxWidth: 640 }}>
      <div>
        <p className="eyebrow">Signing demo</p>
        <h2>Prove wallet control.</h2>
        <p className="muted">Signed message: <code>demo:{username}:&lt;single-use nonce&gt;</code></p>
      </div>
      <div className="card stack">
        {!walletAddress ? (
          <p className="muted">Your wallet is not ready yet. Finish onboarding on the home page first.</p>
        ) : !wallet ? (
          <p className="muted">Wallet <code>{walletAddress}</code> is stored on your account but not loaded in this session. Reload the page to sign with it.</p>
        ) : (
          <div className="wallet-row">
            <span className="addr">{wallet.address}</span>
            <Button loading={busy} loadingText="Signing…" onClick={() => void sign()}>Sign message</Button>
          </div>
        )}
        {status && <p className={`status ${status.kind === 'error' ? 'status-error' : 'status-ok'}`} role="status">{status.text}</p>}
      </div>
      <Link className="icon-link" href="/">← Home</Link>
    </section>
  );
}
