'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import bs58 from 'bs58';
import { usePrivy, useLinkAccount } from '@privy-io/react-auth';
import { useSolanaWallets, useCreateWallet } from '@privy-io/react-auth/solana';

async function authorized(path: string, token: string, init?: RequestInit) {
  const response = await fetch(path, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init?.headers } });
  const data = await response.json(); if (!response.ok) throw new Error(data.error ?? 'Request failed'); return data;
}
export default function Demo() {
  const { ready, authenticated, getAccessToken } = usePrivy();
  const { wallets } = useSolanaWallets();
  const { createWallet } = useCreateWallet();
  const [username, setUsername] = useState(''); const [status, setStatus] = useState(''); const [busy, setBusy] = useState(false);
  const { linkWallet } = useLinkAccount({
    onError: (errorCode, details) => {
      console.error('Privy linkAccount error:', errorCode, details);
      setStatus(`Wallet link failed: ${errorCode}. See the browser console for details.`);
    },
  });
  useEffect(() => { if (authenticated) void (async () => { try { setUsername((await authorized('/api/me', (await getAccessToken())!)).username); } catch { setUsername(''); } })(); }, [authenticated, getAccessToken]);
  async function sign(wallet: (typeof wallets)[number]) {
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
  function handleLinkPhantom() {
    const installed = Boolean((window as { phantom?: { solana?: unknown } }).phantom?.solana);
    if (!installed) { setStatus('Phantom isn’t installed in this browser. Install the Phantom extension and reload, or use “Create a wallet”.'); return; }
    linkWallet();
  }
  return <main><Link href="/">← Home</Link><p className="eyebrow">SIGNING DEMO</p><h1>Prove wallet control.</h1><p>Signed message: <code>demo:{username}:&lt;single-use nonce&gt;</code></p><section className="card"><div className="row"><button onClick={() => void createWallet()}>Create a wallet</button><button className="secondary" onClick={handleLinkPhantom}>Use Phantom</button></div>
    {wallets.length === 0 ? <p>No linked Solana wallets yet. Connect either wallet when you want to try the demo.</p> : wallets.map((wallet) => <div className="wallet" key={wallet.address}><code>{wallet.address}</code><button disabled={busy} onClick={() => void sign(wallet)}>Sign</button></div>)}{status && <p role="status">{status}</p>}</section></main>;
}
