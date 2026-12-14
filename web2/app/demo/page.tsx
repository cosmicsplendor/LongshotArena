'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import bs58 from 'bs58';
import { usePrivy } from '@privy-io/react-auth';
import { useSolanaWallets } from '@privy-io/react-auth/solana';

async function authorized(path: string, token: string, init?: RequestInit) {
  const response = await fetch(path, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init?.headers } });
  const data = await response.json(); if (!response.ok) throw new Error(data.error ?? 'Request failed'); return data;
}

export default function Demo() {
  const { ready, authenticated, getAccessToken } = usePrivy();
  const { wallets } = useSolanaWallets();
  const [username, setUsername] = useState(''); const [walletAddress, setWalletAddress] = useState(''); const [status, setStatus] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { if (authenticated) void (async () => { try { const me = await authorized('/api/me', (await getAccessToken())!); setUsername(me.username); setWalletAddress(me.wallet ?? ''); } catch { setUsername(''); } })(); }, [authenticated, getAccessToken]);
  const wallet = wallets.find((candidate) => candidate.address === walletAddress);
  async function sign() {
    if (!wallet) return;
    setBusy(true); setStatus('');
    try {
      const token = (await getAccessToken())!;
      const { nonce } = await authorized('/api/demo/nonce', token);
      const result = await wallet.signMessage(new TextEncoder().encode(`demo:${username}:${nonce}`));
      const signature = bs58.encode(result);
      const verified = await authorized('/api/demo/verify', token, { method: 'POST', body: JSON.stringify({ address: wallet.address, signature }) });
      setStatus(`Signature verified for @${verified.username} using ${verified.address}.`);
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Signing failed.'); }
    finally { setBusy(false); }
  }
  if (!ready) return <main><p>Loading…</p></main>;
  if (!authenticated) return <main><Link href="/">← Sign in first</Link></main>;
  if (!username) return <main><Link href="/">← Claim a username first</Link></main>;
  return <main><Link href="/">← Home</Link><p className="eyebrow">SIGNING DEMO</p><h1>Prove wallet control.</h1><p>Signed message: <code>demo:{username}:&lt;single-use nonce&gt;</code></p><section className="card">
    {!walletAddress ? <p>Your wallet is not ready yet. Finish onboarding on the home page first.</p> : !wallet ? <p>Wallet <code>{walletAddress}</code> is stored on your account but not loaded in this session. Reload the page to sign with it.</p> : <div className="wallet"><code>{wallet.address}</code><button disabled={busy} onClick={() => void sign()}>Sign</button></div>}
    {status && <p role="status">{status}</p>}</section></main>;
}
