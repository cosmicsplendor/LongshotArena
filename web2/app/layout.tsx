import type { Metadata } from 'next';
import Link from 'next/link';
import { Providers } from '@/components/providers';
import { ThemeToggle } from '@/components/theme-toggle';
import './style.css';

export const metadata: Metadata = {
  title: 'Longshot Arena',
  description: 'Daily crypto lineups on Solana. Six picks, one shot, real prizes.',
};

// Runs before paint so the correct theme is applied without a flash.
const themeScript = `(function(){try{var t=localStorage.getItem('theme');if(t!=='light'&&t!=='dark'){t=window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';}document.documentElement.dataset.theme=t;}catch(e){document.documentElement.dataset.theme='dark';}})();`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const configured = Boolean(process.env.NEXT_PUBLIC_PRIVY_APP_ID);
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <div className="shell">
          <header className="topbar">
            <Link href="/" className="brand" aria-label="Longshot Arena home">
              <span className="brand-mark" aria-hidden="true" />
              <span>LONGSHOT</span>
              <span className="brand-thin">ARENA</span>
            </Link>
            <ThemeToggle />
          </header>
          <main className="content">
            {configured ? <Providers>{children}</Providers> : (
              <section className="card panel-narrow stack">
                <p className="eyebrow">Setup required</p>
                <h2>Configure Privy to start</h2>
                <p className="muted">Copy <code>.env.example</code> to <code>.env.local</code> and add the required keys.</p>
              </section>
            )}
          </main>
          <footer className="foot">
            <span>Longshot Arena</span>
            <span className="dot" aria-hidden="true" />
            <span>Built on Solana</span>
            <span className="dot" aria-hidden="true" />
            <span>One wallet per account · your username is your identity</span>
          </footer>
        </div>
      </body>
    </html>
  );
}
