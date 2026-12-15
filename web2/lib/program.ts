import 'server-only';
import { Connection, PublicKey } from '@solana/web3.js';
import { getAccount } from '@solana/spl-token';

// ---------------------------------------------------------------------------
// Config — read from environment
// ---------------------------------------------------------------------------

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

const PROGRAM_ID = new PublicKey(
  process.env.SOLANA_PROGRAM_ID ?? '488uxezA24pJ4ziYEzrN5t1WFVDmUg3kvmJywo2B3hbB',
);

const VAULT_ATA = new PublicKey(
  process.env.SOLANA_VAULT_ATA ?? 'BrRuo7YaWYj5jeF6mztbDSydZNNayv9fVmprkCbkVvSM',
);

const TOKEN_DECIMALS = Number(process.env.SOLANA_USDC_DECIMALS ?? 6);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function getConnection(): Connection {
  return new Connection(RPC_URL, 'confirmed');
}

/** Derives the Config PDA (seeds: ["config"]). */
export function getConfigPda(): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync([Buffer.from('config')], PROGRAM_ID);
  return pda;
}

// ---------------------------------------------------------------------------
// Manual Borsh layout for the Config account
//
// The on-chain layout (after the 8-byte Anchor discriminator) exactly matches
// the struct field order in state.rs:
//
//   admin:                 Pubkey  (32)
//   operator:              Pubkey  (32)
//   payout_mint:           Pubkey  (32)
//   genesis_timestamp:     i64     (8)
//   daily_prize:           u64     (8)
//   season_prize:          u64     (8)
//   pending_prize:         u64     (8)
//   last_resolved_day:     i64     (8)
//   last_resolved_season:  u64     (8)
//   bump:                  u8      (1)
//
// Total: 8 (disc) + 32+32+32+8+8+8+8+8+8+1 = 8 + 145 = 153 bytes
// ---------------------------------------------------------------------------

export interface ConfigAccount {
  admin: string;
  operator: string;
  payoutMint: string;
  genesisTimestamp: number;
  dailyPrize: bigint;
  seasonPrize: bigint;
  pendingPrize: bigint;
  lastResolvedDay: bigint;
  lastResolvedSeason: bigint;
  bump: number;
}

function readPubkey(data: Buffer, offset: number): [string, number] {
  return [new PublicKey(data.subarray(offset, offset + 32)).toBase58(), offset + 32];
}

function readI64(data: Buffer, offset: number): [bigint, number] {
  return [data.readBigInt64LE(offset), offset + 8];
}

function readU64(data: Buffer, offset: number): [bigint, number] {
  return [data.readBigUInt64LE(offset), offset + 8];
}

function deserializeConfig(data: Buffer): ConfigAccount {
  let off = 8; // skip 8-byte Anchor discriminator

  let admin: string, operator: string, payoutMint: string;
  [admin, off] = readPubkey(data, off);
  [operator, off] = readPubkey(data, off);
  [payoutMint, off] = readPubkey(data, off);

  let genesisTs: bigint;
  [genesisTs, off] = readI64(data, off);

  let dailyPrize: bigint, seasonPrize: bigint, pendingPrize: bigint;
  [dailyPrize, off] = readU64(data, off);
  [seasonPrize, off] = readU64(data, off);
  [pendingPrize, off] = readU64(data, off);

  let lastResolvedDay: bigint, lastResolvedSeason: bigint;
  [lastResolvedDay, off] = readI64(data, off);
  [lastResolvedSeason, off] = readU64(data, off);

  const bump = data[off];

  return {
    admin,
    operator,
    payoutMint,
    genesisTimestamp: Number(genesisTs),
    dailyPrize,
    seasonPrize,
    pendingPrize,
    lastResolvedDay,
    lastResolvedSeason,
    bump,
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface ConfigView {
  address: string;
  payoutMint: string;
  genesisTimestamp: number;
  /** Seconds until the next daily resolution window opens (negative = overdue). */
  secondsToResolution: number;
  pendingPrize: bigint;
  lastResolvedDay: bigint;
  lastResolvedSeason: bigint;
}

/** Fetches and deserializes the on-chain Config PDA. */
export async function fetchConfig(connection?: Connection): Promise<ConfigView> {
  const conn = connection ?? getConnection();
  const pda = getConfigPda();
  const info = await conn.getAccountInfo(pda);
  if (!info) throw new Error('Config PDA not found on-chain');

  const cfg = deserializeConfig(Buffer.from(info.data));

  // secondsToResolution: seconds remaining until end of the current day
  // (genesis_timestamp + (last_resolved_day + 2) * 86400 − now).
  // If no day has been resolved yet (last_resolved_day = -1) the next
  // resolution is at genesis + 1 day.
  const SECONDS_PER_DAY = 86_400;
  const nowSec = Math.floor(Date.now() / 1000);
  const nextResolutionAt =
    cfg.genesisTimestamp + (Number(cfg.lastResolvedDay) + 2) * SECONDS_PER_DAY;
  const secondsToResolution = nextResolutionAt - nowSec;

  return {
    address: pda.toBase58(),
    payoutMint: cfg.payoutMint,
    genesisTimestamp: cfg.genesisTimestamp,
    secondsToResolution,
    pendingPrize: cfg.pendingPrize,
    lastResolvedDay: cfg.lastResolvedDay,
    lastResolvedSeason: cfg.lastResolvedSeason,
  };
}

// ---------------------------------------------------------------------------
// GameStateView — manual Borsh layout
//
// The program's get_game_state instruction returns a GameStateView value.
// Anchor encodes return values as an 8-byte discriminator (SHA256 of
// "global:get_game_state") followed by the struct fields in order:
//
//   genesis_timestamp:    i64  (8)
//   current_day_id:       u64  (8)
//   current_day_of_month: u64  (8)
//   current_season:       u64  (8)
//   todays_prize:         u64  (8)
//   months_prize:         u64  (8)
//   pending_prize:        u64  (8)
//
// Since we can't simulate an instruction through a plain RPC call without an
// Anchor client, we recompute the same logic off-chain using the live Config
// and vault balance — matching compute_game_state in state.rs exactly.
// ---------------------------------------------------------------------------

export interface GameStateView {
  genesisTimestamp: number;
  currentDayId: bigint;
  currentDayOfMonth: bigint;
  currentSeason: bigint;
  todaysPrize: bigint;
  /** Normalized to human units (divided by 10^decimals). */
  todaysPrizeAmount: number;
  monthsPrize: bigint;
  monthsPrizeAmount: number;
  pendingPrize: bigint;
  pendingPrizeAmount: number;
}

/** Recomputes the on-chain GameStateView off-chain, matching state.rs logic exactly. */
export async function fetchGameState(connection?: Connection): Promise<GameStateView> {
  const conn = connection ?? getConnection();

  // Fetch Config and vault balance in parallel.
  const [configView, vaultAccount] = await Promise.all([
    fetchConfig(conn),
    fetchVaultBalance(conn),
  ]);

  const nowSec = BigInt(Math.floor(Date.now() / 1000));
  const genesis = BigInt(configView.genesisTimestamp);

  if (nowSec < genesis) throw new Error('Game has not started yet');

  const SECONDS_PER_DAY = 86_400n;
  const DAYS_PER_SEASON = 30n;

  const elapsed = nowSec - genesis;
  const currentDayId = elapsed / SECONDS_PER_DAY;
  const currentDayOfMonth = (currentDayId % DAYS_PER_SEASON) + 1n;
  const currentSeason = currentDayId / DAYS_PER_SEASON + 1n;

  // Fetch the raw config for prize fields.
  const pda = getConfigPda();
  const info = await conn.getAccountInfo(pda);
  if (!info) throw new Error('Config PDA not found on-chain');
  const cfg = deserializeConfig(Buffer.from(info.data));

  const vaultBalance = vaultAccount.baseUnits;
  const pendingPrize = cfg.pendingPrize;

  // todays_prize = min(daily_prize, vault_balance - pending_prize)
  const available = vaultBalance > pendingPrize ? vaultBalance - pendingPrize : 0n;
  const todaysPrize = cfg.dailyPrize < available ? cfg.dailyPrize : available;

  // months_prize = min(season_prize, vault_balance - reserved)
  // reserved = days_remaining_including_today * daily_prize + pending_prize
  const daysRemainingIncludingToday = DAYS_PER_SEASON + 1n - currentDayOfMonth;
  const reserved =
    daysRemainingIncludingToday * cfg.dailyPrize + pendingPrize;
  const availableForMonth = vaultBalance > reserved ? vaultBalance - reserved : 0n;
  const monthsPrize = cfg.seasonPrize < availableForMonth ? cfg.seasonPrize : availableForMonth;

  const dec = 10 ** TOKEN_DECIMALS;

  return {
    genesisTimestamp: configView.genesisTimestamp,
    currentDayId,
    currentDayOfMonth,
    currentSeason,
    todaysPrize,
    todaysPrizeAmount: Number(todaysPrize) / dec,
    monthsPrize,
    monthsPrizeAmount: Number(monthsPrize) / dec,
    pendingPrize,
    pendingPrizeAmount: Number(pendingPrize) / dec,
  };
}

// ---------------------------------------------------------------------------
// Vault ATA balance
// ---------------------------------------------------------------------------

export interface VaultBalance {
  address: string;
  mint: string;
  baseUnits: bigint;
  amount: number;
  formatted: string;
}

/** Fetches the vault ATA token balance via SPL Token. */
export async function fetchVaultBalance(connection?: Connection): Promise<VaultBalance> {
  const conn = connection ?? getConnection();
  const account = await getAccount(conn, VAULT_ATA);
  const dec = 10 ** TOKEN_DECIMALS;
  const amount = Number(account.amount) / dec;
  return {
    address: VAULT_ATA.toBase58(),
    mint: account.mint.toBase58(),
    baseUnits: account.amount,
    amount,
    formatted: amount.toFixed(2),
  };
}
