import { readFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Redis } from '@upstash/redis';
import bs58 from 'bs58';
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import {
  canonicalJson,
  calculateDailyScore,
  dayIdAt,
  merkleRoot,
  pickNearestSample,
  seasonForDay,
  sortDaily,
  sortSeason,
  type PeriodType,
  type ScoreRow,
} from './core.js';

const SECONDS_PER_DAY = 86_400;
const DAYS_PER_SEASON = 30;
let sensitiveValues: string[] = [];
const CONFIG_ACCOUNT_DISCRIMINATOR = createHash('sha256')
  .update('account:Config')
  .digest()
  .subarray(0, 8);

interface KeeperConfig {
  rpcUrl: string;
  programId: string;
  configPda: string;
  vaultAta: string;
  payoutMint: string;
  tokenProgramId: string;
  associatedTokenProgramId: string;
  operatorPublicKey: string;
  operatorSecretKey: string;
  dailyPrizeBaseUnits: string;
  seasonPrizeBaseUnits: string;
  genesisTimestamp: number | null;
  secondsPerDay: number;
  daysPerSeason: number;
  priceCaptureGraceSeconds: number;
  historicalPriceWindowSeconds: number;
  historicalPriceMaxAgeDays: number;
  redisRestUrl: string;
  redisRestToken: string;
  coingeckoBaseUrl: string;
  coingeckoApiKey: string;
  githubApiUrl: string;
  githubToken: string;
  retryAttempts: number;
  retryDelayMs: number;
  lockTtlSeconds: number;
}

interface OnchainConfig {
  operator: PublicKey;
  payoutMint: PublicKey;
  genesisTimestamp: number;
  dailyPrize: bigint;
  seasonPrize: bigint;
  lastResolvedDay: bigint;
  lastResolvedSeason: bigint;
}

interface LockedLineup {
  lockedAt: number;
  settledPrice: number | null;
  lineups: Array<{ slug: string; initialPrice: number; finalPrice: number | null }>;
}

interface DailyBoardRow {
  username: string;
  value: number;
}

interface PublicEntry {
  rank: number;
  username: string;
  wallet: string;
  score: number;
  lockedAt?: number;
  picks?: Array<{ slug: string; initialPrice: number; finalPrice: number }>;
  dailyScores?: Array<{
    dayId: number;
    value: number;
    lockedAt: number;
    picks: Array<{ slug: string; initialPrice: number; finalPrice: number }>;
  }>;
}

interface Publication {
  gistId: string;
  publicUrl: string;
  rawUrl: string;
  digest: string;
  periodType: PeriodType;
  periodId: number;
  boundary: number;
  periodStart: string;
  publishedAt: string;
  removed?: boolean;
  cleanupAttempted?: boolean;
}

interface ResolutionState {
  amount: bigint;
  prizeDistributed: boolean;
}

function log(
  event: string,
  fields: Record<string, unknown> = {},
): void {
  let line = JSON.stringify({
    timestamp: new Date().toISOString(),
    service: 'indexleague-keeper',
    event,
    ...fields,
  });
  for (const value of sensitiveValues) {
    line = line.replaceAll(value, '[REDACTED]');
  }
  process.stdout.write(`${line}\n`);
}

function expandEnv(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replace(/\$\{([A-Z0-9_]+)\}/g, (_match, name: string) => {
      const resolved = process.env[name];
      if (resolved === undefined) throw new Error(`Required environment variable ${name} is not set`);
      return resolved;
    });
  }
  if (Array.isArray(value)) return value.map(expandEnv);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, expandEnv(entry)]),
    );
  }
  return value;
}

async function loadConfig(): Promise<KeeperConfig> {
  const args = process.argv.slice(2);
  const configFlag = args.indexOf('--config');
  const configPath = configFlag >= 0
    ? path.resolve(args[configFlag + 1] ?? '')
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../config.json');
  const raw = JSON.parse(await readFile(configPath, 'utf8')) as unknown;
  const config = expandEnv(raw) as KeeperConfig;
  sensitiveValues = [
    config.operatorSecretKey,
    config.redisRestToken,
    config.coingeckoApiKey,
    config.githubToken,
    config.rpcUrl,
  ].filter((value): value is string => typeof value === 'string' && value.length > 0);
  const required = [
    'rpcUrl',
    'programId',
    'configPda',
    'vaultAta',
    'payoutMint',
    'tokenProgramId',
    'associatedTokenProgramId',
    'operatorPublicKey',
    'operatorSecretKey',
    'dailyPrizeBaseUnits',
    'seasonPrizeBaseUnits',
    'redisRestUrl',
    'redisRestToken',
    'githubToken',
  ] as const;
  for (const field of required) {
    if (typeof config[field] !== 'string' || !config[field]) {
      throw new Error(`Missing required config field: ${field}`);
    }
  }
  for (const field of ['dailyPrizeBaseUnits', 'seasonPrizeBaseUnits'] as const) {
    if (!/^\d+$/.test(config[field])) throw new Error(`${field} must be a base-unit integer string`);
  }
  if (!Number.isInteger(config.secondsPerDay) || config.secondsPerDay < 1) {
    throw new Error('secondsPerDay must be a positive integer');
  }
  if (!Number.isInteger(config.daysPerSeason) || config.daysPerSeason < 1) {
    throw new Error('daysPerSeason must be a positive integer');
  }
  if (config.daysPerSeason !== DAYS_PER_SEASON) {
    throw new Error(`daysPerSeason must match the deployed program constant (${DAYS_PER_SEASON})`);
  }
  if (config.secondsPerDay !== SECONDS_PER_DAY) {
    throw new Error(`secondsPerDay must match the deployed program constant (${SECONDS_PER_DAY})`);
  }
  if (!Number.isInteger(config.priceCaptureGraceSeconds) || config.priceCaptureGraceSeconds < 0) {
    throw new Error('priceCaptureGraceSeconds must be a non-negative integer');
  }
  if (!Number.isInteger(config.historicalPriceWindowSeconds) || config.historicalPriceWindowSeconds < 60) {
    throw new Error('historicalPriceWindowSeconds must be an integer of at least 60');
  }
  if (!Number.isInteger(config.historicalPriceMaxAgeDays) || config.historicalPriceMaxAgeDays < 1) {
    throw new Error('historicalPriceMaxAgeDays must be an integer of at least 1');
  }
  if (!Number.isInteger(config.retryAttempts) || config.retryAttempts < 1 || config.retryAttempts > 5) {
    throw new Error('retryAttempts must be between 1 and 5');
  }
  if (!Number.isInteger(config.lockTtlSeconds) || config.lockTtlSeconds < 60) {
    throw new Error('lockTtlSeconds must be at least 60');
  }
  if (config.genesisTimestamp !== null && !Number.isInteger(config.genesisTimestamp)) {
    throw new Error('genesisTimestamp must be an integer or null');
  }
  return config;
}

function loadOperator(secret: string): Keypair {
  try {
    const bytes = secret.trim().startsWith('[')
      ? Uint8Array.from(JSON.parse(secret) as number[])
      : bs58.decode(secret.trim());
    return Keypair.fromSecretKey(bytes);
  } catch {
    throw new Error('operatorSecretKey must be a valid base58 key or Solana JSON secret-key array');
  }
}

function readU64(data: Buffer, offset: number): bigint {
  return data.readBigUInt64LE(offset);
}

function deserializeConfig(data: Buffer): OnchainConfig {
  if (
    data.length < 153 ||
    !data.subarray(0, 8).equals(CONFIG_ACCOUNT_DISCRIMINATOR)
  ) {
    throw new Error('Config PDA contains an unexpected account layout');
  }
  const operator = new PublicKey(data.subarray(8 + 32, 8 + 64));
  const payoutMint = new PublicKey(data.subarray(8 + 64, 8 + 96));
  const genesisTimestamp = Number(data.readBigInt64LE(8 + 96));
  const dailyPrize = readU64(data, 8 + 104);
  const seasonPrize = readU64(data, 8 + 112);
  const lastResolvedDay = data.readBigInt64LE(8 + 128);
  const lastResolvedSeason = readU64(data, 8 + 136);
  return {
    operator,
    payoutMint,
    genesisTimestamp,
    dailyPrize,
    seasonPrize,
    lastResolvedDay,
    lastResolvedSeason,
  };
}

function decodeSecretKey(config: KeeperConfig): Keypair {
  const keypair = loadOperator(config.operatorSecretKey);
  if (keypair.publicKey.toBase58() !== config.operatorPublicKey) {
    throw new Error('operatorSecretKey does not match operatorPublicKey');
  }
  return keypair;
}

function associatedTokenAddress(
  mint: PublicKey,
  owner: PublicKey,
  tokenProgram: PublicKey,
  associatedProgram: PublicKey,
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [owner.toBuffer(), tokenProgram.toBuffer(), mint.toBuffer()],
    associatedProgram,
  )[0];
}

async function retry<T>(
  config: KeeperConfig,
  label: string,
  action: () => Promise<T>,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= config.retryAttempts; attempt++) {
    try {
      return await action();
    } catch (error) {
      lastError = error;
      log('retry', {
        stage: label,
        outcome: 'failure',
        retryCount: attempt,
        error: error instanceof Error ? error.message : String(error),
      });
      if (attempt < config.retryAttempts) {
        await new Promise((resolve) => setTimeout(resolve, config.retryDelayMs * attempt));
      }
    }
  }
  throw lastError;
}

async function redisScan(redis: Redis, pattern: string): Promise<string[]> {
  let cursor = '0';
  const keys: string[] = [];
  do {
    const result = await redis.scan(cursor, { match: pattern, count: 500 });
    cursor = result[0];
    keys.push(...result[1]);
  } while (cursor !== '0');
  return keys;
}

async function persistSettlementWinnings(
  redis: Redis,
  type: PeriodType,
  periodId: number,
  settlement: Record<string, unknown>,
): Promise<void> {
  const winnerValue = settlement.winner;
  const amountValue = settlement.amount;
  if (typeof winnerValue !== 'string' || typeof amountValue !== 'string' || !/^\d+$/.test(amountValue)) {
    throw new Error(`Settlement ${type} ${periodId} has invalid winner or prize amount`);
  }

  const winner = new PublicKey(winnerValue).toBase58();
  const amount = BigInt(amountValue);
  const hasWinnings = winner !== PublicKey.default.toBase58() && amount > 0n;
  if (winner === PublicKey.default.toBase58() && amount > 0n) {
    throw new Error(`Settlement ${type} ${periodId} has a prize amount but no winner`);
  }

  await redis.eval(
    `
      if not redis.call('GET', KEYS[2]) then
        if ARGV[2] == '1' then
          redis.call('INCRBY', KEYS[1], ARGV[1])
        end
        redis.call('SET', KEYS[2], '1')
      end
      redis.call('SET', KEYS[3], ARGV[3])
      return 1
    `,
    [
      `winnings:total:${winner}`,
      `keeper:winnings:recorded:${type}:${periodId}`,
      `keeper:settlement:${type}:${periodId}`,
    ],
    [amount.toString(), hasWinnings ? '1' : '0', JSON.stringify(settlement)],
  );
}

async function backfillSettlementWinnings(redis: Redis): Promise<void> {
  const migrationKey = 'keeper:winnings:backfill:v1';
  if (await redis.get(migrationKey)) return;

  for (const [type, pattern] of [
    ['daily', 'keeper:settlement:daily:*'],
    ['season', 'keeper:settlement:season:*'],
  ] as const) {
    const prefix = `keeper:settlement:${type}:`;
    for (const key of await redisScan(redis, pattern)) {
      const periodId = Number(key.slice(prefix.length));
      if (!Number.isSafeInteger(periodId) || periodId < 0) {
        throw new Error(`Invalid keeper settlement key: ${key}`);
      }
      const settlement = await redis.get<Record<string, unknown>>(key);
      if (
        !settlement ||
        typeof settlement.winner !== 'string' ||
        typeof settlement.amount !== 'string'
      ) continue;
      await persistSettlementWinnings(redis, type, periodId, settlement);
    }
  }
  await redis.set(migrationKey, 'complete', { nx: true });
}

async function persistSeasonBoard(
  redis: Redis,
  seasonId: number,
  board: DailyBoardRow[],
): Promise<void> {
  const rankArgs = board.flatMap(({ username, value }, index) => [
    username,
    JSON.stringify({ rank: index + 1, portfolioValue: value }),
  ]);
  const rankCount = await redis.eval(
    `
      redis.call('SET', KEYS[1], ARGV[1])
      redis.call('DEL', KEYS[2])
      for i = 2, #ARGV, 2 do
        redis.call('HSET', KEYS[2], ARGV[i], ARGV[i + 1])
      end
      return redis.call('HLEN', KEYS[2])
    `,
    [`seasonLb:${seasonId}`, `seasonRank:${seasonId}`],
    [JSON.stringify(board), ...rankArgs],
  );
  if (Number(rankCount) !== board.length) {
    throw new Error(`Could not verify season rank index for season ${seasonId}`);
  }
  const stored = await redis.get<DailyBoardRow[]>(`seasonLb:${seasonId}`);
  if (canonicalJson(stored) !== canonicalJson(board)) {
    throw new Error(`Could not verify cumulative seasonLb:${seasonId}`);
  }
}

async function backfillSeasonRankIndexes(redis: Redis): Promise<void> {
  const migrationKey = 'keeper:season-rank-index:backfill:v2';
  if (await redis.get(migrationKey)) return;

  const prefix = 'seasonLb:';
  for (const key of await redisScan(redis, `${prefix}*`)) {
    const seasonId = Number(key.slice(prefix.length));
    if (!Number.isSafeInteger(seasonId) || seasonId < 1) {
      throw new Error(`Invalid season leaderboard key: ${key}`);
    }
    const board = await redis.get<DailyBoardRow[]>(key);
    if (Array.isArray(board)) await persistSeasonBoard(redis, seasonId, board);
  }
  await redis.set(migrationKey, 'complete', { nx: true });
}

function coinGeckoHeaders(apiKey: string): HeadersInit {
  if (!apiKey) return {};
  return apiKey.startsWith('CG-')
    ? { 'x-cg-pro-api-key': apiKey }
    : { 'x-cg-demo-api-key': apiKey };
}

function coinGeckoBaseUrl(config: KeeperConfig): string {
  if (config.coingeckoApiKey.startsWith('CG-')) {
    return 'https://pro-api.coingecko.com/api/v3';
  }
  return config.coingeckoBaseUrl.replace(/\/$/, '');
}

async function fetchPrices(
  config: KeeperConfig,
  slugs: string[],
): Promise<Record<string, number>> {
  const prices: Record<string, number> = {};
  const uniqueSlugs = [...new Set(slugs)].sort();
  for (let start = 0; start < uniqueSlugs.length; start += 100) {
    const batch = uniqueSlugs.slice(start, start + 100);
    const url = new URL(`${coinGeckoBaseUrl(config)}/simple/price`);
    url.searchParams.set('ids', batch.join(','));
    url.searchParams.set('vs_currencies', 'usd');
    const response = await retry(config, 'coingecko-prices', async () => {
      const result = await fetch(url, { headers: coinGeckoHeaders(config.coingeckoApiKey) });
      if (!result.ok) throw new Error(`CoinGecko returned HTTP ${result.status}`);
      return result.json() as Promise<Record<string, { usd?: number }>>;
    });
    for (const slug of batch) {
      const price = response[slug]?.usd;
      if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
        throw new Error(`CoinGecko did not return a valid USD price for ${slug}`);
      }
      prices[slug] = price;
    }
  }
  return prices;
}

interface PriceSourceMeta {
  mode: 'spot' | 'historical' | 'stored-finals' | 'none';
  boundary: number;
  capturedAt: string;
  samples?: Record<string, { timestamp: number; driftSeconds: number; points: number }>;
}

async function fetchHistoricalPrices(
  config: KeeperConfig,
  slugs: string[],
  boundary: number,
): Promise<{ prices: Record<string, number>; samples: NonNullable<PriceSourceMeta['samples']> }> {
  const window = config.historicalPriceWindowSeconds;
  const from = boundary - window;
  const to = Math.min(boundary + window, Math.floor(Date.now() / 1000));
  if (to <= from) throw new Error(`Historical price window around ${boundary} is empty`);
  const prices: Record<string, number> = {};
  const samples: NonNullable<PriceSourceMeta['samples']> = {};
  for (const slug of [...new Set(slugs)].sort()) {
    const url = new URL(
      `${coinGeckoBaseUrl(config)}/coins/${encodeURIComponent(slug)}/market_chart/range`,
    );
    url.searchParams.set('vs_currency', 'usd');
    url.searchParams.set('from', String(from));
    url.searchParams.set('to', String(to));
    url.searchParams.set('interval', 'hourly');
    const response = await retry(config, 'coingecko-historical', async () => {
      const result = await fetch(url, { headers: coinGeckoHeaders(config.coingeckoApiKey) });
      if (!result.ok) throw new Error(`CoinGecko returned HTTP ${result.status}`);
      return result.json() as Promise<{ prices?: Array<[number, number]> }>;
    });
    const points = Array.isArray(response.prices) ? response.prices : [];
    if (points.length === 0) {
      throw new Error(`CoinGecko has no historical prices for ${slug} around ${boundary}`);
    }
    const sample = pickNearestSample(points, boundary);
    prices[slug] = sample.price;
    samples[slug] = {
      timestamp: sample.timestamp,
      driftSeconds: sample.timestamp - boundary,
      points: points.length,
    };
  }
  return { prices, samples };
}

function digest(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

function isoDay(seconds: number): string {
  return new Date(seconds * 1000).toISOString().slice(0, 10);
}

async function githubRequest(
  config: KeeperConfig,
  route: string,
  init: RequestInit = {},
): Promise<Response> {
  return retry(config, 'github-api', async () => {
    const response = await fetch(new URL(route, config.githubApiUrl), {
      ...init,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${config.githubToken}`,
        'x-github-api-version': '2022-11-28',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
    });
    if (!response.ok) {
      const message = (await response.text()).slice(0, 200);
      throw new Error(`GitHub API returned HTTP ${response.status}: ${message}`);
    }
    return response;
  });
}

async function verifyRawGist(
  config: KeeperConfig,
  rawUrl: string,
  expectedDigest: string,
): Promise<void> {
  const response = await retry(config, 'gist-verification', async () => {
    const result = await fetch(rawUrl, { cache: 'no-store' });
    if (!result.ok) throw new Error(`Public gist returned HTTP ${result.status}`);
    return result;
  });
  const actual = digest(await response.text());
  if (actual !== expectedDigest) throw new Error('Published gist content digest does not match canonical data');
}

async function publish(
  config: KeeperConfig,
  redis: Redis,
  type: PeriodType,
  periodId: number,
  canonicalDump: string,
  boundary: number,
): Promise<Publication> {
  if (Buffer.byteLength(canonicalDump, 'utf8') >= 1_000_000) {
    throw new Error(`Canonical ${type} ${periodId} dump exceeds the GitHub Gist content limit`);
  }
  const spanDays = type === 'daily' ? 1 : config.daysPerSeason;
  const periodStart = isoDay(boundary - spanDays * config.secondsPerDay);
  const publicationKey = `keeper:publication:${type}:${periodId}`;
  const dateKey = `keeper:dump:${type}:date:${periodStart}`;
  const existing = await redis.get<Publication>(publicationKey);
  const expectedDigest = digest(canonicalDump);
  if (existing) {
    if (existing.digest !== expectedDigest) throw new Error(`Canonical ${type} ${periodId} data changed after publication`);
    await verifyRawGist(config, existing.rawUrl, expectedDigest);
    await redis.set(dateKey, existing);
    return existing;
  }

  const filename = `${type}-${periodId}.json`;
  const description = `IndexLeague keeper v1 ${type} ${periodId}`;
  const priorGists = await githubRequest(config, '/gists?per_page=100');
  const gists = (await priorGists.json()) as Array<{
    id: string;
    description: string;
    html_url: string;
    files: Record<string, { raw_url: string }>;
  }>;
  let gist = gists.find((item) => item.description === description);
  if (!gist) {
    const response = await githubRequest(config, '/gists', {
      method: 'POST',
      body: JSON.stringify({
        description,
        public: true,
        files: { [filename]: { content: canonicalDump } },
      }),
    });
    gist = (await response.json()) as typeof gist & {
      id: string;
      description: string;
      html_url: string;
      files: Record<string, { raw_url: string }>;
    };
  }
  if (!gist?.files?.[filename]?.raw_url) throw new Error('GitHub gist is missing its canonical result file');
  const rawUrl = gist.files[filename].raw_url;
  await verifyRawGist(config, rawUrl, expectedDigest);
  const publication: Publication = {
    gistId: gist.id,
    publicUrl: gist.html_url,
    rawUrl,
    digest: expectedDigest,
    periodType: type,
    periodId,
    boundary,
    periodStart,
    publishedAt: new Date().toISOString(),
  };
  await redis.set(publicationKey, publication);
  await redis.set(dateKey, publication);
  log('dump-published', {
    type,
    periodId,
    outcome: 'success',
    gistId: gist.id,
    publicUrl: gist.html_url,
    digest: expectedDigest,
    periodStart,
    dateKey,
  });
  return publication;
}

function periodPda(programId: PublicKey, type: PeriodType, periodId: number): PublicKey {
  const seed = type === 'daily' ? 'daily' : 'monthly';
  const number = Buffer.alloc(8);
  number.writeBigUInt64LE(BigInt(periodId));
  return PublicKey.findProgramAddressSync([Buffer.from(seed), number], programId)[0];
}

function accountDiscriminator(type: PeriodType): Buffer {
  return createHash('sha256')
    .update(type === 'daily' ? 'account:DailyResolution' : 'account:MonthlyResolution')
    .digest()
    .subarray(0, 8);
}

function assertResolution(
  data: Buffer,
  type: PeriodType,
  periodId: number,
  expectedWinner: PublicKey,
  expectedRoot: Buffer,
): ResolutionState {
  const discriminator = accountDiscriminator(type);
  if (data.length < 98 || !data.subarray(0, 8).equals(discriminator)) {
    throw new Error(`On-chain ${type} resolution has an unexpected account layout`);
  }
  const onchainId = readU64(data, 8);
  const winner = new PublicKey(data.subarray(16, 48));
  const amount = readU64(data, 48);
  const prizeDistributed = data[56] === 1;
  const root = data.subarray(57, 89);
  if (onchainId !== BigInt(periodId) || !winner.equals(expectedWinner) || !root.equals(expectedRoot)) {
    throw new Error(`On-chain ${type} resolution ${periodId} does not match its published result`);
  }
  return { amount, prizeDistributed };
}

function makeResolveInstruction(
  config: KeeperConfig,
  type: PeriodType,
  periodId: number,
  winner: PublicKey,
  root: Buffer,
): TransactionInstruction {
  const programId = new PublicKey(config.programId);
  const configPda = new PublicKey(config.configPda);
  const payoutMint = new PublicKey(config.payoutMint);
  const tokenProgram = new PublicKey(config.tokenProgramId);
  const associatedProgram = new PublicKey(config.associatedTokenProgramId);
  const vault = new PublicKey(config.vaultAta);
  const resolution = periodPda(programId, type, periodId);
  const winnerAta = associatedTokenAddress(
    payoutMint,
    winner,
    tokenProgram,
    associatedProgram,
  );
  const instructionName = type === 'daily' ? 'resolve_daily' : 'resolve_monthly';
  const discriminator = createHash('sha256')
    .update(`global:${instructionName}`)
    .digest()
    .subarray(0, 8);
  const periodBytes = Buffer.alloc(8);
  periodBytes.writeBigUInt64LE(BigInt(periodId));
  const keys = [
    { pubkey: new PublicKey(config.operatorPublicKey), isSigner: true, isWritable: true },
    { pubkey: configPda, isSigner: false, isWritable: true },
    { pubkey: resolution, isSigner: false, isWritable: true },
    { pubkey: payoutMint, isSigner: false, isWritable: false },
    { pubkey: vault, isSigner: false, isWritable: true },
    { pubkey: winner, isSigner: false, isWritable: false },
    { pubkey: winnerAta, isSigner: false, isWritable: true },
    { pubkey: tokenProgram, isSigner: false, isWritable: false },
    { pubkey: associatedProgram, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ];
  return new TransactionInstruction({
    programId,
    keys,
    data: Buffer.concat([discriminator, periodBytes, root]),
  });
}

async function resolveOnchain(
  config: KeeperConfig,
  connection: Connection,
  operator: Keypair,
  type: PeriodType,
  periodId: number,
  winner: PublicKey,
  root: Buffer,
): Promise<{ signature: string | null; amount: bigint; prizeDistributed: boolean; retryCount: number }> {
  const resolution = periodPda(new PublicKey(config.programId), type, periodId);
  const existing = await retry(config, 'read-resolution-account', () =>
    connection.getAccountInfo(resolution, 'confirmed'),
  );
  if (existing) {
    const state = assertResolution(existing.data, type, periodId, winner, root);
    return {
      signature: null,
      ...state,
      retryCount: 0,
    };
  }

  let lastError: unknown;
  for (let attempt = 1; attempt <= config.retryAttempts; attempt++) {
    try {
      const latest = await connection.getLatestBlockhash('confirmed');
      const transaction = new Transaction({
        feePayer: operator.publicKey,
        recentBlockhash: latest.blockhash,
      }).add(makeResolveInstruction(config, type, periodId, winner, root));
      transaction.sign(operator);
      const signature = await connection.sendRawTransaction(transaction.serialize(), {
        skipPreflight: false,
        maxRetries: 2,
      });
      log('resolution-submitted', { type, periodId, stage: 'onchain', outcome: 'submitted', signature, retryCount: attempt - 1 });
      const confirmation = await connection.confirmTransaction(
        { signature, ...latest },
        'confirmed',
      );
      if (confirmation.value.err) throw new Error(`Transaction failed: ${JSON.stringify(confirmation.value.err)}`);
      const account = await connection.getAccountInfo(resolution, 'confirmed');
      if (!account) throw new Error('Confirmed transaction did not create its resolution account');
      const state = assertResolution(account.data, type, periodId, winner, root);
      return { signature, ...state, retryCount: attempt - 1 };
    } catch (error) {
      lastError = error;
      const account = await retry(config, 'confirm-resolution-account', () =>
        connection.getAccountInfo(resolution, 'confirmed'),
      ).catch(() => null);
      if (account) {
        const state = assertResolution(account.data, type, periodId, winner, root);
        return {
          signature: null,
          ...state,
          retryCount: attempt,
        };
      }
      log('resolution-retry', {
        type,
        periodId,
        stage: 'onchain',
        outcome: 'failure',
        retryCount: attempt,
        error: error instanceof Error ? error.message : String(error),
      });
      if (attempt < config.retryAttempts) {
        await new Promise((resolve) => setTimeout(resolve, config.retryDelayMs * attempt));
      }
    }
  }
  throw lastError;
}

async function usernameWallet(redis: Redis, username: string): Promise<string> {
  const did = await redis.get<string>(`username:${username}`);
  if (!did) throw new Error(`No account mapping exists for leaderboard username ${username}`);
  const wallet = await redis.get<string>(`wallet:${did}`);
  if (!wallet) throw new Error(`No payout wallet exists for leaderboard username ${username}`);
  return new PublicKey(wallet).toBase58();
}

async function settleDaily(
  config: KeeperConfig,
  redis: Redis,
  dayId: number,
  chainTimestamp: number,
  genesisTimestamp: number,
): Promise<
  | { waiting: string }
  | {
      waiting: null;
      entries: PublicEntry[];
      winner: PublicKey;
      prices: Record<string, number>;
      priceSource: PriceSourceMeta | null;
    }
> {
  const existingBoard = await redis.get<DailyBoardRow[]>(`dailyLb:${dayId}`);
  const lockedKeys = await redisScan(redis, `lineups:${dayId}:*:locked`);
  const lockedEntries = await Promise.all(
    lockedKeys.map(async (key) => ({
      key,
      entry: await redis.get<LockedLineup>(key),
      username: key.split(':')[2] ?? '',
    })),
  );
  const validEntries = lockedEntries.filter(({ entry, username }) =>
    Boolean(username) &&
    entry &&
    Number.isFinite(entry.lockedAt) &&
    Array.isArray(entry.lineups) &&
    entry.lineups.length === 6 &&
    entry.lineups.every((pick) =>
      typeof pick.slug === 'string' &&
      Number.isFinite(pick.initialPrice) &&
      pick.initialPrice > 0,
    ),
  ) as Array<{ key: string; entry: LockedLineup; username: string }>;

  const slugs = validEntries.flatMap(({ entry }) => entry.lineups.map((pick) => pick.slug));
  const snapshotKey = `keeper:daily:${dayId}:prices`;
  const sourceKey = `keeper:daily:${dayId}:price-source`;
  const boundary = genesisTimestamp + (dayId + 1) * config.secondsPerDay;
  let prices = await redis.get<Record<string, number>>(snapshotKey);
  let priceSource = await redis.get<PriceSourceMeta>(sourceKey);
  if (!prices) {
    const hasHistoricalFinals = validEntries.length > 0 && validEntries.every(({ entry }) =>
      entry.lineups.every((pick) =>
        typeof pick.finalPrice === 'number' &&
        Number.isFinite(pick.finalPrice) &&
        pick.finalPrice > 0,
      ),
    );
    if (existingBoard && !hasHistoricalFinals && validEntries.length > 0) {
      log('resolution-waiting', {
        type: 'daily',
        periodId: dayId,
        stage: 'historical-prices',
        outcome: 'waiting',
        reason: 'settled board exists but finalized lineup prices are incomplete',
      });
      return { waiting: 'settled board has no complete historical price data' };
    }
    if (hasHistoricalFinals) {
      const historical: Record<string, number> = {};
      for (const { entry } of validEntries) {
        for (const pick of entry.lineups) {
          const finalPrice = pick.finalPrice as number;
          if (historical[pick.slug] !== undefined && historical[pick.slug] !== finalPrice) {
            throw new Error(`Conflicting historical final prices were stored for ${pick.slug}`);
          }
          historical[pick.slug] = finalPrice;
        }
      }
      prices = historical;
    } else if (validEntries.length === 0) {
      prices = {};
    } else {
      const captureDelaySeconds = Math.max(0, chainTimestamp - boundary);
      const maxAgeSeconds = config.historicalPriceMaxAgeDays * config.secondsPerDay;
      if (captureDelaySeconds > maxAgeSeconds) {
        log('resolution-waiting', {
          type: 'daily',
          periodId: dayId,
          stage: 'historical-prices',
          outcome: 'waiting',
          reason: 'the day boundary is older than any available price source',
          boundary,
          chainTimestamp,
          captureDelaySeconds,
        });
        return { waiting: 'the day boundary is too old for a safe price capture' };
      }
      const useHistorical = captureDelaySeconds > config.priceCaptureGraceSeconds;
      let samples: PriceSourceMeta['samples'];
      if (useHistorical) {
        try {
          const historical = await fetchHistoricalPrices(config, slugs, boundary);
          prices = historical.prices;
          samples = historical.samples;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          log('resolution-waiting', {
            type: 'daily',
            periodId: dayId,
            stage: 'historical-prices',
            outcome: 'waiting',
            reason: 'historical price lookup failed after the capture grace period elapsed',
            boundary,
            captureDelaySeconds,
            error: message,
          });
          return { waiting: `historical price lookup failed: ${message}` };
        }
      } else {
        prices = await fetchPrices(config, slugs);
      }
      priceSource = {
        mode: useHistorical ? 'historical' : 'spot',
        boundary,
        capturedAt: new Date().toISOString(),
        ...(samples && Object.keys(samples).length > 0 ? { samples } : {}),
      };
      log('price-capture', {
        type: 'daily',
        periodId: dayId,
        stage: 'historical-prices',
        outcome: 'success',
        mode: priceSource.mode,
        captureDelaySeconds,
        maxDriftSeconds: samples && Object.keys(samples).length > 0
          ? Math.max(...Object.values(samples).map((sample) => Math.abs(sample.driftSeconds)))
          : undefined,
      });
    }
    if (!await redis.get<Record<string, number>>(snapshotKey)) {
      await redis.set(snapshotKey, prices, { nx: true });
    }
    if (priceSource && !await redis.get<PriceSourceMeta>(sourceKey)) {
      await redis.set(sourceKey, priceSource, { nx: true });
    }
    prices = await redis.get<Record<string, number>>(snapshotKey);
    priceSource = await redis.get<PriceSourceMeta>(sourceKey) ?? priceSource;
  }
  prices ??= {};
  for (const slug of new Set(slugs)) {
    if (typeof prices[slug] !== 'number' || !Number.isFinite(prices[slug]) || prices[slug] <= 0) {
      throw new Error(`The saved final-price snapshot is missing ${slug}`);
    }
  }

  const scored: Array<ScoreRow & { wallet: string; picks: PublicEntry['picks'] }> = [];
  for (const { key, entry, username } of validEntries) {
    const picks = entry.lineups.map((pick) => ({
      slug: pick.slug,
      initialPrice: pick.initialPrice,
      finalPrice: prices[pick.slug],
    }));
    const value = calculateDailyScore(picks);
    const wallet = await usernameWallet(redis, username);
    const updated: LockedLineup = {
      ...entry,
      settledPrice: value,
      lineups: entry.lineups.map((pick) => ({ ...pick, finalPrice: prices[pick.slug] })),
    };
    await redis.set(key, updated);
    scored.push({ username, value, lockedAt: entry.lockedAt, wallet, picks });
  }

  const sorted = sortDaily(scored);
  const board: DailyBoardRow[] = sorted.map(({ username, value }) => ({ username, value }));
  if (existingBoard) {
    if (canonicalJson(existingBoard) !== canonicalJson(board)) {
      throw new Error(`Existing dailyLb:${dayId} differs from the deterministic locked-lineup result`);
    }
  } else {
    await redis.set(`dailyLb:${dayId}`, board, { nx: true });
    const stored = await redis.get<DailyBoardRow[]>(`dailyLb:${dayId}`);
    if (canonicalJson(stored) !== canonicalJson(board)) {
      throw new Error(`Concurrent settlement changed dailyLb:${dayId}`);
    }
  }

  const entries: PublicEntry[] = sorted.map((row, index) => ({
    rank: index + 1,
    username: row.username,
    wallet: row.wallet,
    score: row.value,
    lockedAt: row.lockedAt,
    picks: row.picks,
  }));
  const priceSnapshot = Object.fromEntries(
    Object.entries(prices).sort(([a], [b]) => a.localeCompare(b)),
  );
  await redis.set(`keeper:settlement:daily:${dayId}`, {
    stage: 'redis-settled',
    settledAt: new Date().toISOString(),
    entries: entries.length,
  });
  log('redis-settlement', { type: 'daily', periodId: dayId, stage: 'redis', outcome: 'success', entries: entries.length });
  const winner = entries[0] ? new PublicKey(entries[0].wallet) : PublicKey.default;
  return { waiting: null, entries, winner, prices: priceSnapshot, priceSource };
}

async function updateSeasonBoard(
  config: KeeperConfig,
  redis: Redis,
  seasonId: number,
  lastDayId: number,
): Promise<{
  entries: PublicEntry[];
  winner: PublicKey;
  priceSnapshots: Array<{ dayId: number; prices: Record<string, number> }>;
}> {
  const firstDayId = (seasonId - 1) * config.daysPerSeason;
  const dailyBoards = await Promise.all(
    Array.from({ length: lastDayId - firstDayId + 1 }, (_, index) =>
      redis.get<DailyBoardRow[]>(`dailyLb:${firstDayId + index}`),
    ),
  );
  const totals = new Map<string, number>();
  const parts = new Map<string, NonNullable<PublicEntry['dailyScores']>>();
  for (const [index, board] of dailyBoards.entries()) {
    const dayId = firstDayId + index;
    for (const row of board ?? []) {
      totals.set(row.username, (totals.get(row.username) ?? 0) + row.value);
      const playerParts = parts.get(row.username) ?? [];
      const locked = await redis.get<LockedLineup>(`lineups:${dayId}:${row.username}:locked`);
      if (!locked || locked.lineups.length !== 6 || locked.lineups.some((pick) => pick.finalPrice === null)) {
        throw new Error(`Missing settled lineup source for ${row.username} on day ${dayId}`);
      }
      playerParts.push({
        dayId,
        value: row.value,
        lockedAt: locked.lockedAt,
        picks: locked.lineups.map((pick) => ({
          slug: pick.slug,
          initialPrice: pick.initialPrice,
          finalPrice: pick.finalPrice as number,
        })),
      });
      parts.set(row.username, playerParts);
    }
  }

  const rows = sortSeason([...totals].map(([username, value]) => ({ username, value })));
  const entries: PublicEntry[] = [];
  for (const [index, row] of rows.entries()) {
    entries.push({
      rank: index + 1,
      username: row.username,
      wallet: await usernameWallet(redis, row.username),
      score: row.value,
      dailyScores: parts.get(row.username) ?? [],
    });
  }

  const board: DailyBoardRow[] = entries.map(({ username, score }) => ({ username, value: score }));
  await persistSeasonBoard(redis, seasonId, board);
  const priceSnapshots = await Promise.all(
    Array.from({ length: lastDayId - firstDayId + 1 }, async (_, index) => {
      const dayId = firstDayId + index;
      const prices = (await redis.get<Record<string, number>>(`keeper:daily:${dayId}:prices`)) ?? {};
      return {
        dayId,
        prices: Object.fromEntries(Object.entries(prices).sort(([a], [b]) => a.localeCompare(b))),
      };
    }),
  );
  log('redis-settlement', {
    type: 'season',
    periodId: seasonId,
    stage: 'redis',
    outcome: 'success',
    entries: entries.length,
  });
  return {
    entries,
    winner: entries[0] ? new PublicKey(entries[0].wallet) : PublicKey.default,
    priceSnapshots,
  };
}

async function readOnchainConfig(
  config: KeeperConfig,
  connection: Connection,
): Promise<OnchainConfig> {
  const programId = new PublicKey(config.programId);
  const derivedConfig = PublicKey.findProgramAddressSync([Buffer.from('config')], programId)[0];
  if (!derivedConfig.equals(new PublicKey(config.configPda))) {
    throw new Error('Configured configPda does not match the program-derived Config PDA');
  }
  const tokenProgram = new PublicKey(config.tokenProgramId);
  const associatedProgram = new PublicKey(config.associatedTokenProgramId);
  const mint = new PublicKey(config.payoutMint);
  const expectedVault = associatedTokenAddress(
    mint,
    derivedConfig,
    tokenProgram,
    associatedProgram,
  );
  if (!expectedVault.equals(new PublicKey(config.vaultAta))) {
    throw new Error('Configured vaultAta does not match the Config PDA and payout mint');
  }
  const account = await retry(config, 'read-onchain-config', async () => {
    const value = await connection.getAccountInfo(derivedConfig, 'confirmed');
    if (!value) throw new Error('Configured Config PDA does not exist on this RPC network');
    return value;
  });
  if (!account.owner.equals(programId)) {
    throw new Error('Configured Config PDA is not owned by the configured program');
  }
  const onchain = deserializeConfig(account.data);
  if (!onchain.operator.equals(new PublicKey(config.operatorPublicKey))) {
    throw new Error('Configured operatorPublicKey does not match Config.operator');
  }
  if (!onchain.payoutMint.equals(mint)) {
    throw new Error('Configured payoutMint does not match Config.payout_mint');
  }
  if (onchain.dailyPrize !== BigInt(config.dailyPrizeBaseUnits)) {
    throw new Error('Configured dailyPrizeBaseUnits does not match Config.daily_prize');
  }
  if (onchain.seasonPrize !== BigInt(config.seasonPrizeBaseUnits)) {
    throw new Error('Configured seasonPrizeBaseUnits does not match Config.season_prize');
  }
  if (config.genesisTimestamp !== null && config.genesisTimestamp !== onchain.genesisTimestamp) {
    throw new Error('Configured genesisTimestamp does not match the on-chain value');
  }
  return onchain;
}

async function cleanupGists(
  config: KeeperConfig,
  redis: Redis,
  completedDayId: number,
  completedSeasonId: number,
): Promise<void> {
  const policies: Array<{ type: PeriodType; threshold: number }> = [
    { type: 'daily', threshold: completedDayId - 29 },
    { type: 'season', threshold: completedSeasonId - 11 },
  ];
  for (const { type, threshold } of policies) {
    const keys = await redisScan(redis, `keeper:publication:${type}:*`);
    for (const key of keys) {
      const publication = await redis.get<Publication>(key);
      const id = Number(key.split(':').at(-1));
      if (
        !publication ||
        publication.removed ||
        publication.cleanupAttempted ||
        !Number.isInteger(id) ||
        id >= threshold
      ) continue;
      try {
        const response = await fetch(new URL(`/gists/${publication.gistId}`, config.githubApiUrl), {
          method: 'DELETE',
          headers: {
            authorization: `Bearer ${config.githubToken}`,
            accept: 'application/vnd.github+json',
            'x-github-api-version': '2022-11-28',
          },
        });
        if (!response.ok && response.status !== 404) {
          throw new Error(`GitHub gist deletion returned HTTP ${response.status}`);
        }
        await redis.set(key, { ...publication, removed: true, cleanupAttempted: true });
        if (publication.periodStart) {
          await redis.del(`keeper:dump:${type}:date:${publication.periodStart}`).catch(() => undefined);
        }
        log('retention-cleanup', {
          type,
          periodId: id,
          stage: 'gist',
          outcome: 'success',
          gistId: publication.gistId,
          digest: publication.digest,
        });
      } catch (error) {
        await redis.set(key, { ...publication, cleanupAttempted: true }).catch(() => undefined);
        log('retention-cleanup', {
          type,
          periodId: id,
          stage: 'gist',
          outcome: 'failure',
          gistId: publication.gistId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  for (let id = 0; id < completedDayId - 29; id++) {
    const attemptedKey = `keeper:retention:redis:daily:${id}`;
    if (await redis.get(attemptedKey)) continue;
    try {
      await redis.del(`dailyLb:${id}`);
      await redis.set(attemptedKey, { attemptedAt: new Date().toISOString() });
    } catch (error) {
      await redis.set(attemptedKey, { attemptedAt: new Date().toISOString(), failed: true }).catch(() => undefined);
      log('retention-cleanup', { type: 'daily', periodId: id, stage: 'redis', outcome: 'failure', error: String(error) });
    }
  }
  for (let id = 1; id < completedSeasonId - 11; id++) {
    const attemptedKey = `keeper:retention:redis:season:${id}`;
    if (await redis.get(attemptedKey)) continue;
    try {
      await redis.del(`seasonLb:${id}`);
      await redis.set(attemptedKey, { attemptedAt: new Date().toISOString() });
    } catch (error) {
      await redis.set(attemptedKey, { attemptedAt: new Date().toISOString(), failed: true }).catch(() => undefined);
      log('retention-cleanup', { type: 'season', periodId: id, stage: 'redis', outcome: 'failure', error: String(error) });
    }
  }
}

async function resolveSeasonPeriod(
  config: KeeperConfig,
  redis: Redis,
  connection: Connection,
  operator: Keypair,
  genesisTimestamp: number,
  seasonId: number,
  lastDayId: number,
): Promise<void> {
  const season = await updateSeasonBoard(config, redis, seasonId, lastDayId);
  const seasonDump = {
    schemaVersion: 1,
    period: { type: 'season', id: seasonId },
    genesisTimestamp,
    priceSource: {
      provider: 'CoinGecko',
      vsCurrency: 'usd',
      dailySnapshots: season.priceSnapshots,
    },
    entries: season.entries,
  };
  const canonicalDump = canonicalJson(seasonDump);
  const seasonBoundary = genesisTimestamp + seasonId * config.daysPerSeason * config.secondsPerDay;
  const publication = await publish(config, redis, 'season', seasonId, canonicalDump, seasonBoundary);
  const root = season.entries.length
    ? merkleRoot('season', seasonId, genesisTimestamp, season.entries)
    : Buffer.alloc(32);
  const resolution = await resolveOnchain(
    config,
    connection,
    operator,
    'season',
    seasonId,
    season.winner,
    root,
  );
  const payoutState = season.winner.equals(PublicKey.default)
    ? 'not-applicable'
    : resolution.prizeDistributed
      ? 'distributed'
      : 'pending';
  await persistSettlementWinnings(redis, 'season', seasonId, {
    stage: 'onchain-confirmed',
    transactionSignature: resolution.signature,
    winner: season.winner.toBase58(),
    amount: resolution.amount.toString(),
    payoutState,
    retryCount: resolution.retryCount,
    merkleRoot: root.toString('hex'),
    gistId: publication.gistId,
    publicUrl: publication.publicUrl,
    digest: publication.digest,
    confirmedAt: new Date().toISOString(),
  });
  log('resolution-confirmed', {
    type: 'season',
    periodId: seasonId,
    stage: 'onchain',
    outcome: 'success',
    winner: season.winner.toBase58(),
    amount: resolution.amount.toString(),
    payoutState,
    transactionSignature: resolution.signature,
    retryCount: resolution.retryCount,
    gistId: publication.gistId,
    publicUrl: publication.publicUrl,
    digest: publication.digest,
  });
  log('payout-state', {
    type: 'season',
    periodId: seasonId,
    stage: 'payout',
    outcome: payoutState,
    winner: season.winner.toBase58(),
    amount: resolution.amount.toString(),
  });
}

async function run(): Promise<void> {
  const config = await loadConfig();
  const operator = decodeSecretKey(config);
  const redis = new Redis({ url: config.redisRestUrl, token: config.redisRestToken });
  const connection = new Connection(config.rpcUrl, 'confirmed');
  const lockKey = 'keeper:run-lock';
  const lockValue = randomUUID();
  const lockAcquired = await redis.set(lockKey, lockValue, {
    nx: true,
    ex: config.lockTtlSeconds,
  });
  if (lockAcquired !== 'OK') {
    log('keeper-run', { stage: 'lock', outcome: 'waiting', reason: 'another keeper run holds the lock' });
    return;
  }

  try {
    await backfillSettlementWinnings(redis);
    await backfillSeasonRankIndexes(redis);
    const onchain = await readOnchainConfig(config, connection);
    const slot = await retry(config, 'solana-clock', () => connection.getSlot('finalized'));
    const chainTimestamp = await retry(config, 'solana-clock', async () => {
      const blockTime = await connection.getBlockTime(slot);
      if (blockTime === null) throw new Error('Finalized Solana block time is not available yet');
      return blockTime;
    });
    const currentDayId = dayIdAt(chainTimestamp, onchain.genesisTimestamp, config.secondsPerDay);
    let lastResolvedDay = onchain.lastResolvedDay;
    let lastResolvedSeason = onchain.lastResolvedSeason;
    let resolvedCount = 0;

    while (true) {
      if (lastResolvedDay >= 0n && (Number(lastResolvedDay) + 1) % config.daysPerSeason === 0) {
        const completedSeason = seasonForDay(Number(lastResolvedDay), config.daysPerSeason);
        if (lastResolvedSeason < BigInt(completedSeason)) {
          await resolveSeasonPeriod(
            config,
            redis,
            connection,
            operator,
            onchain.genesisTimestamp,
            completedSeason,
            Number(lastResolvedDay),
          );
          lastResolvedSeason = BigInt(completedSeason);
        }
      }
      if (BigInt(currentDayId) <= lastResolvedDay + 1n) break;

      const dayId = Number(lastResolvedDay + 1n);
      const seasonId = seasonForDay(dayId, config.daysPerSeason);
      if (BigInt(seasonId - 1) > lastResolvedSeason) {
        log('resolution-waiting', {
          type: 'daily',
          periodId: dayId,
          stage: 'onchain-order',
          outcome: 'waiting',
          reason: `season ${seasonId - 1} is unresolved`,
        });
        break;
      }

      const settlement = await settleDaily(
        config,
        redis,
        dayId,
        chainTimestamp,
        onchain.genesisTimestamp,
      );
      if (settlement.waiting !== null) {
        log('keeper-run', {
          stage: 'historical-prices',
          outcome: 'waiting',
          periodId: dayId,
          reason: settlement.waiting,
        });
        break;
      }
      await updateSeasonBoard(config, redis, seasonId, dayId);
      const dump = {
        schemaVersion: 1,
        period: { type: 'daily', id: dayId },
        genesisTimestamp: onchain.genesisTimestamp,
        priceSource: {
          provider: 'CoinGecko',
          vsCurrency: 'usd',
          prices: settlement.prices,
          ...(settlement.priceSource ?? {}),
        },
        entries: settlement.entries,
      };
      const canonicalDump = canonicalJson(dump);
      const dailyBoundary = onchain.genesisTimestamp + (dayId + 1) * config.secondsPerDay;
      const publication = await publish(config, redis, 'daily', dayId, canonicalDump, dailyBoundary);
      const dailyRoot = settlement.entries.length
        ? merkleRoot('daily', dayId, onchain.genesisTimestamp, settlement.entries)
        : Buffer.alloc(32);
      const dailyResolution = await resolveOnchain(
        config,
        connection,
        operator,
        'daily',
        dayId,
        settlement.winner,
        dailyRoot,
      );
      const payoutState = settlement.winner.equals(PublicKey.default)
        ? 'not-applicable'
        : dailyResolution.prizeDistributed
          ? 'distributed'
          : 'pending';
      lastResolvedDay = BigInt(dayId);
      await persistSettlementWinnings(redis, 'daily', dayId, {
        stage: 'onchain-confirmed',
        transactionSignature: dailyResolution.signature,
        winner: settlement.winner.toBase58(),
        amount: dailyResolution.amount.toString(),
        payoutState,
        retryCount: dailyResolution.retryCount,
        merkleRoot: dailyRoot.toString('hex'),
        gistId: publication.gistId,
        publicUrl: publication.publicUrl,
        digest: publication.digest,
        confirmedAt: new Date().toISOString(),
      });
      log('resolution-confirmed', {
        type: 'daily',
        periodId: dayId,
        stage: 'onchain',
        outcome: 'success',
        winner: settlement.winner.toBase58(),
        amount: dailyResolution.amount.toString(),
        payoutState,
        transactionSignature: dailyResolution.signature,
        retryCount: dailyResolution.retryCount,
        gistId: publication.gistId,
        publicUrl: publication.publicUrl,
        digest: publication.digest,
      });
      log('payout-state', {
        type: 'daily',
        periodId: dayId,
        stage: 'payout',
        outcome: payoutState,
        winner: settlement.winner.toBase58(),
        amount: dailyResolution.amount.toString(),
      });
      resolvedCount++;
    }

    const completedDayId = Number(lastResolvedDay);
    const completedSeasonId = Number(lastResolvedSeason);
    if (resolvedCount > 0) {
      try {
        await cleanupGists(config, redis, completedDayId, completedSeasonId);
      } catch (error) {
        log('retention-cleanup', {
          stage: 'cleanup',
          outcome: 'failure',
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (resolvedCount === 0) {
      log('keeper-run', {
        stage: 'schedule',
        outcome: 'waiting',
        currentDayId,
        lastResolvedDay: lastResolvedDay.toString(),
      });
    } else {
      log('keeper-run', { stage: 'complete', outcome: 'success', resolvedCount });
    }
  } finally {
    await redis.eval(
      "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end",
      [lockKey],
      [lockValue],
    );
  }
}

run().catch((error: unknown) => {
  log('keeper-run', {
    stage: 'failure',
    outcome: 'failure',
    error: error instanceof Error ? error.message : String(error),
  });
  process.exitCode = 1;
});
