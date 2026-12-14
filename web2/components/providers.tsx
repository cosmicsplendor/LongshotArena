'use client';
import { PrivyProvider } from '@privy-io/react-auth';
import { toSolanaWalletConnectors } from '@privy-io/react-auth/solana';
import type { ReactNode } from 'react';

export function Providers({ children }: { children: ReactNode }) {
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
  if (!appId) return <>{children}</>;
  return <PrivyProvider appId={appId} config={{ loginMethods: ['google', 'twitter'], appearance: { walletChainType: 'solana-only' }, embeddedWallets: { solana: { createOnLogin: 'off' } }, externalWallets: { solana: { connectors: toSolanaWalletConnectors() } } }}>{children}</PrivyProvider>;
}
