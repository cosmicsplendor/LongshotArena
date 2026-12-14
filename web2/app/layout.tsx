import type { Metadata } from 'next';
import { Providers } from '@/components/providers';
import './style.css';
export const metadata: Metadata = { title: 'LONGSHOT ARENA', description: 'Step 1: account and signing demo' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  if (!process.env.NEXT_PUBLIC_PRIVY_APP_ID) return <html lang="en"><body><main><h1>Configure Privy to start</h1><p>Copy <code>.env.example</code> to <code>.env.local</code> and add the required keys.</p></main></body></html>;
  return <html lang="en"><body><Providers>{children}</Providers></body></html>;
}
