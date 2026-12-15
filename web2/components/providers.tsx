'use client';
import { PrivyProvider } from '@privy-io/react-auth';
import { createSolanaRpc, createSolanaRpcSubscriptions } from '@solana/kit';
import type { ReactNode } from 'react';

const configuredCluster =
  process.env.NEXT_PUBLIC_SOLANA_CLUSTER?.toLowerCase() === 'mainnet' ||
  process.env.NEXT_PUBLIC_SOLANA_CLUSTER?.toLowerCase() === 'mainnet-beta';
const solanaChain = configuredCluster ? 'solana:mainnet-beta' : 'solana:devnet';
const solanaRpcUrl = configuredCluster
  ? process.env.NEXT_PUBLIC_SOLANA_MAINNET_RPC_URL ?? 'https://api.mainnet-beta.solana.com'
  : process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL ?? 'https://api.devnet.solana.com';
const solanaRpcWsUrl = configuredCluster
  ? process.env.NEXT_PUBLIC_SOLANA_MAINNET_RPC_WS_URL ?? 'wss://api.mainnet-beta.solana.com'
  : process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_WS_URL ?? 'wss://api.devnet.solana.com';

const solanaRpcs = {
  [solanaChain]: {
    rpc: createSolanaRpc(solanaRpcUrl),
    rpcSubscriptions: createSolanaRpcSubscriptions(solanaRpcWsUrl),
    blockExplorerUrl: configuredCluster
      ? 'https://explorer.solana.com'
      : 'https://explorer.solana.com?cluster=devnet',
  },
};

export function Providers({ children }: { children: ReactNode }) {
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
  if (!appId) return <>{children}</>;
  return (
    <PrivyProvider
      appId={appId}
      config={{
        loginMethods: ['google', 'twitter'],
        appearance: { walletChainType: 'solana-only' },
        embeddedWallets: { solana: { createOnLogin: 'off' } },
        solana: { rpcs: solanaRpcs },
      }}
    >
      {children}
    </PrivyProvider>
  );
}
