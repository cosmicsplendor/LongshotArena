'use client';
import { PrivyProvider } from '@privy-io/react-auth';
import { toSolanaWalletConnectors } from '@privy-io/react-auth/solana';
import { createSolanaRpc, createSolanaRpcSubscriptions } from '@solana/kit';
import type { ReactNode } from 'react';

// Some Solana wallets mishandle autoConnect (popup on load, stuck pending connects), so require an explicit click.
const solanaConnectors = toSolanaWalletConnectors({ shouldAutoConnect: false });

const solanaRpcs = {
  'solana:devnet': {
    rpc: createSolanaRpc(process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL ?? 'https://api.devnet.solana.com'),
    rpcSubscriptions: createSolanaRpcSubscriptions(process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_WS_URL ?? 'wss://api.devnet.solana.com'),
    blockExplorerUrl: 'https://explorer.solana.com?cluster=devnet',
  },
};

export function Providers({ children }: { children: ReactNode }) {
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
  if (!appId) return <>{children}</>;
  return <PrivyProvider appId={appId} config={{ loginMethods: ['google', 'twitter'], appearance: { walletChainType: 'solana-only' }, embeddedWallets: { solana: { createOnLogin: 'off' } }, externalWallets: { solana: { connectors: solanaConnectors } }, solana: { rpcs: solanaRpcs } }}>{children}</PrivyProvider>;
}
