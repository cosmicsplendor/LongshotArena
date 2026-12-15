import 'server-only';
import { Connection, PublicKey } from '@solana/web3.js';

const configuredCluster =
  process.env.SOLANA_CLUSTER ??
  process.env.NEXT_PUBLIC_SOLANA_CLUSTER ??
  'devnet';
const normalizedCluster = configuredCluster.toLowerCase();
const RPC_URL =
  process.env.SOLANA_RPC_URL ??
  (normalizedCluster === 'mainnet' || normalizedCluster === 'mainnet-beta'
    ? process.env.NEXT_PUBLIC_SOLANA_MAINNET_RPC_URL ?? 'https://api.mainnet-beta.solana.com'
    : process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC_URL ?? 'https://api.devnet.solana.com');

// Devnet USDC mint (see docs/deployments.md). Override per environment.
const TOKEN_MINT = process.env.SOLANA_USDC_MINT ?? '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
const TOKEN_DECIMALS = Number(process.env.SOLANA_USDC_DECIMALS ?? 6);
const TOKEN_SYMBOL = process.env.SOLANA_USDC_SYMBOL ?? 'USDC';

export type WalletBalance = {
  address: string;
  mint: string;
  symbol: string;
  decimals: number;
  baseUnits: string;
  amount: number;
  formatted: string;
};

/** Reads a wallet's balance for the configured token mint from Solana RPC. */
export async function getWalletBalance(address: string): Promise<WalletBalance> {
  const owner = new PublicKey(address); // throws on a malformed address
  const connection = new Connection(RPC_URL, 'confirmed');
  const accounts = await connection.getParsedTokenAccountsByOwner(owner, { mint: new PublicKey(TOKEN_MINT) });
  let baseUnits = 0n;
  for (const { account } of accounts.value) {
    const raw = (account.data as { parsed?: { info?: { tokenAmount?: { amount?: string } } } }).parsed?.info?.tokenAmount?.amount;
    if (typeof raw === 'string') baseUnits += BigInt(raw);
  }
  const amount = Number(baseUnits) / 10 ** TOKEN_DECIMALS;
  return {
    address,
    mint: TOKEN_MINT,
    symbol: TOKEN_SYMBOL,
    decimals: TOKEN_DECIMALS,
    baseUnits: baseUnits.toString(),
    amount,
    formatted: amount.toFixed(2),
  };
}

export function isValidAddress(address: string): boolean {
  try {
    // eslint-disable-next-line no-new
    new PublicKey(address);
    return true;
  } catch {
    return false;
  }
}
