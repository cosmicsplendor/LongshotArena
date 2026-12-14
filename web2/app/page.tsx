'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useLogin, usePrivy } from '@privy-io/react-auth';

async function api(path: string, token: string, init?: RequestInit) {
  const response = await fetch(path, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...init?.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'Request failed');
  return data;
}

export default function Home() {
  const { ready, authenticated, user, getAccessToken, logout } = usePrivy();
  const { login } = useLogin();
  const [username, setUsername] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => { if (!authenticated) { setUsername(null); return; } void (async () => { try { setUsername((await api('/api/me', (await getAccessToken())!)).username); } catch (e) { if (e instanceof Error && !e.message.includes('Username not claimed')) setMessage(e.message); } })(); }, [authenticated, getAccessToken]);
  async function claim(e: React.FormEvent) { e.preventDefault(); try { const result = await api('/api/username', (await getAccessToken())!, { method: 'POST', body: JSON.stringify({ username: name.toLowerCase() }) }); setUsername(result.username); setMessage('Username claimed.'); } catch (e) { setMessage(e instanceof Error ? e.message : 'Could not claim username.'); } }
  if (!ready) return <main><p>Loading…</p></main>;
  return <main><header><p className="eyebrow">LONGSHOT ARENA · STEP 1</p><h1>Sign in and claim your name.</h1><p>Google or X login, with optional Solana wallets.</p></header>
    {!authenticated ? <section className="card"><button onClick={() => login({ loginMethods: ['google'] })}>Continue with Google</button><button className="secondary" onClick={() => login({ loginMethods: ['twitter'] })}>Continue with X</button></section> : <section className="card"><p>Signed in as <strong>{user?.email?.address ?? user?.twitter?.username ?? user?.id}</strong></p>
      {!username ? <form onSubmit={claim}><label htmlFor="username">Choose a username</label><div className="row"><input id="username" required minLength={3} maxLength={20} pattern="[a-zA-Z0-9_]{3,20}" value={name} onChange={(e) => setName(e.target.value)} placeholder="your_name"/><button type="submit">Claim</button></div><small>3–20 characters: letters, numbers, underscores.</small></form> : <><p>Your username: <strong>@{username}</strong></p><Link className="button" href="/demo">Open signing demo →</Link></>}
      {message && <p role="status">{message}</p>}<button className="textButton" onClick={() => void logout()}>Sign out</button></section>}
    <footer>Wallets are optional. Your username is your app identity.</footer></main>;
}
