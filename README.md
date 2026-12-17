# Longshot Arena

| Link | Description |
| --- | --- |
| 🟢 **[Recommended: Latest build](https://longshot-arena-nrrl.vercel.app/)** | The current, continuously updated project build |
| ⚠️ [Hackathon submission](https://longshot-arena-4owzqovy9-xtropias-projects.vercel.app/) | The frozen build at hackathon submission time |

> ⚠️ **Caution:** Do not use the frozen/hackathon submission build. Use the latest build instead because the frozen build has a signup bug.

Solana/Anchor program for daily and monthly USDC prizes.

## 1. Prerequisites

Install:

- Rust and Cargo
- Solana CLI
- Anchor CLI
- `cargo-build-sbf` if it is not installed with the Solana tooling

Check the tools:

```bash
rustc --version
cargo --version
solana --version
anchor --version
```

Set the Solana keypair to use for devnet/mainnet:

```bash
solana config set --url devnet
```

## 2. Build and test

From the project root:

```bash
cd ~/projects/LongshotArena

anchor build
anchor test
```

To build only the program:

```bash
cargo build-sbf --manifest-path programs/longshot_arena/Cargo.toml
```

The deploy script normally builds automatically:

```bash
./scripts/deploy.sh --dry-run --cluster devnet
```

The program keypair is:

```text
target/deploy/longshot_arena-keypair.json
```

Keep this file if the Program ID must remain unchanged.

## 3. Devnet deployment

### 3.1 Create a dedicated deployer keypair

Do not use your Phantom private key or seed phrase.

Create a separate Solana CLI keypair:

```bash
mkdir -p ~/.solana
solana-keygen new --outfile ~/.solana/longshot-deployer.json
chmod 600 ~/.solana/longshot-deployer.json
```

The output contains:

- `pubkey`: the deployer public address
- `~/.solana/longshot-deployer.json`: the private keypair file
- A seed phrase: secret recovery data

The keypair file and seed phrase must remain private.

Get the public address:

```bash
solana-keygen pubkey ~/.solana/longshot-deployer.json
```

### 3.2 Fund the deployer

Option A: send SOL to the deployer public address from a funded Phantom wallet.

Option B: on devnet:

```bash
solana airdrop 2 G5ntgCovM1EhEvJE4tc3NtwQFJbXvkfLvi7GqApTjUVv \
  --url devnet
```

Replace the example address with the deployer's public key.

Check the balance:

```bash
solana balance \
  ~/.solana/longshot-deployer.json \
  --url devnet
```

Devnet may rate-limit airdrops. A balance of 1 SOL or more is usually sufficient
for a test deployment.

### 3.3 Choose the admin and operator

Use your regular Phantom wallet public address only as text:

```text
--admin <PHANTOM_PUBLIC_ADDRESS>
--operator <PHANTOM_PUBLIC_ADDRESS>
```

Do not provide the Phantom private key or seed phrase.

### 3.4 Preview deployment

The devnet USDC mint is used by default:

```text
4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU
```

```bash
./scripts/deploy.sh \
  --dry-run \
  --cluster devnet \
  --rpc-url https://api.devnet.solana.com \
  --wallet ~/.solana/longshot-deployer.json \
  --mint 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU \
  --admin <PHANTOM_PUBLIC_ADDRESS> \
  --operator <PHANTOM_PUBLIC_ADDRESS>
```

The dry run:

- Builds the deployer helper
- Checks that keypair files exist
- Validates public keys
- Derives the Config PDA and Vault ATA
- Does not deploy or create on-chain accounts

### 3.5 Deploy and initialize

Remove `--dry-run`:

```bash
./scripts/deploy.sh \
  --cluster devnet \
  --rpc-url https://api.devnet.solana.com \
  --wallet ~/.solana/longshot-deployer.json \
  --mint 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU \
  --admin <PHANTOM_PUBLIC_ADDRESS> \
  --operator <PHANTOM_PUBLIC_ADDRESS> \
  --daily-prize 1000000 \
  --season-prize 10000000
```

USDC base units are used:

```text
1 USDC = 1,000,000
10 USDC = 10,000,000
```

Save the printed:

- Transaction signature
- Program ID
- Config PDA
- Vault ATA
- Payout mint

The Config PDA controls the vault. The vault is an ATA, not the Config PDA
itself.

## 4. Mainnet deployment

Mainnet deployment requires real SOL and the deployer must be properly secured.
Mainnet USDC is:

```text
EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v
```

Use a dedicated deployer keypair and a hardware-wallet or multisig admin where
possible.

### 4.1 Configure mainnet

```bash
solana config set --url mainnet-beta
```

Verify the deployer's address and balance:

```bash
solana-keygen pubkey ~/.solana/longshot-deployer.json
solana balance ~/.solana/longshot-deployer.json --url mainnet-beta
```

### 4.2 Preview mainnet deployment

```bash
./scripts/deploy.sh \
  --dry-run \
  --cluster mainnet-beta \
  --wallet ~/.solana/longshot-deployer.json \
  --mint EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v \
  --admin <ADMIN_PUBLIC_ADDRESS> \
  --operator <OPERATOR_PUBLIC_ADDRESS>
```

### 4.3 Deploy and initialize

```bash
./scripts/deploy.sh \
  --cluster mainnet-beta \
  --rpc-url https://api.mainnet-beta.solana.com \
  --wallet ~/.solana/longshot-deployer.json \
  --mint EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v \
  --admin <ADMIN_PUBLIC_ADDRESS> \
  --operator <OPERATOR_PUBLIC_ADDRESS> \
  --daily-prize 1000000 \
  --season-prize 10000000
```

Before deployment, verify:

- The public USDC mint is correct
- The Program ID is intentional
- The admin public key is correct
- The operator public key is correct
- Enough SOL is in the deployer

## 5. Localnet deployment

Localnet requires an explicit payout mint:

```bash
solana-test-validator

./scripts/deploy.sh \
  --cluster localnet \
  --wallet ~/.solana/longshot-deployer.json \
  --mint <LOCAL_PAYOUT_MINT>
```

## 6. Initialize an already deployed program

To skip build and program deployment and initialize only:

```bash
./scripts/deploy.sh \
  --init-only \
  --cluster devnet \
  --wallet ~/.solana/longshot-deployer.json \
  --mint 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU \
  --admin <PHANTOM_PUBLIC_ADDRESS> \
  --operator <PHANTOM_PUBLIC_ADDRESS>
```

If the Config PDA exists, the deployer reports the existing configuration and
does not overwrite it.

## 7. Fund the vault

Send USDC to the printed Vault ATA. Do not send USDC directly to the Program
ID or Config PDA.

On devnet, mint or transfer test USDC according to the mint owner. Verification:

```bash
spl-token account-info <VAULT_ATA> --url devnet
```

To check the vault balance:

```bash
spl-token balance \
  4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU \
  --owner <CONFIG_PDA> \
  --url devnet
```

USDC normally has 6 decimals. The contract stores prizes in base units.

## 8. Update configuration as admin

The contract supports:

- `update_admin_config`
- `update_operator`
- `set_payout_mint`

Only the on-chain admin can call `update_admin_config`. A browser admin wallet
must sign the update transaction. Do not export its private key merely to use
the terminal.

### Updating a prize in the web UI

The web app currently has no admin update page. For a production UI:

1. Connect a wallet that equals the on-chain admin.
2. Build an Anchor `update_admin_config` transaction.
3. Pass the new daily/monthly prizes in mint base units.
4. Request a signature from the connected wallet.
5. Submit and confirm the transaction.

The Anchor instruction fields are:

```rust
new_admin: Option<Pubkey>
new_operator: Option<Pubkey>
daily_prize: Option<u64>
season_prize: Option<u64>
```

Pass `null` for fields that should not change, and an integer for fields that
should change.

Example desired values:

```text
Daily prize: 2 USDC = 2,000,000 base units
Monthly prize: 20 USDC = 20,000,000 base units
```

The UI must refuse updates unless the connected wallet equals `Config.admin`.

### Updating from a terminal

The current deployment helper does not implement post-deployment updates.
Running `./scripts/deploy.sh` again is not a way to change prize values:

- With no existing Config, it initializes it.
- With an existing Config, it prints the current configuration and exits.

To update from the terminal, add a signed update command to
`scripts/deployer/src/main.rs`, or use an Anchor client or custom UI. The
command must use a keypair matching `Config.admin` and submit
`update_admin_config`.

Do not use the deployment keypair unless it is also the on-chain admin.
The deployment keypair and admin wallet are separate roles.

## 9. Change payout mint

Changing the payout mint is an admin operation. The contract prevents it while
pending prizes are unpaid.

Before changing it:

1. Pay or otherwise clear all pending prizes.
2. Ensure the new mint is initialized.
3. Initialize a vault for the new mint through `set_payout_mint`.
4. Fund the new vault with the new token.

The existing deployer helper does not expose a post-deployment
`set_payout_mint` command.

## 10. Address reference

Keep these values separate:

```text
Program ID:  deployed contract public key
Config PDA:   derived PDA with seed "config"
Vault ATA:    associated token account for Config PDA + payout mint
Payout mint:  USDC mint public key
Admin:        public wallet allowed to update configuration
Operator:     public wallet allowed to resolve rounds
Deployer:     keypair that signs deployment and account creation
```

Example devnet values:

```text
Program ID: 488uxezA24pJ4ziYEzrN5t1WFVDmUg3kvmJywo2B3hbB
USDC mint: 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU
```

Do not publish private keypair JSON or seed phrases. Store mainnet admin,
deployer, and operator credentials separately.

## 11. Web app setup

From the project root:

```bash
cd web2
npm install
cp .env.example .env.local
npm run dev
```

Open <http://localhost:3000>.

Fill in `.env.local` before starting the app:

- `NEXT_PUBLIC_PRIVY_APP_ID`, `PRIVY_APP_SECRET`, and `PRIVY_VERIFICATION_KEY`
  for Privy authentication
- `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` for Redis-backed app
  state
- `COINGECKO_API_KEY` for higher CoinGecko API limits
- Solana RPC, USDC mint, program ID, Config PDA, and Vault ATA values for the
  target network

The example environment is configured for the existing devnet deployment.
In the Privy dashboard, enable Google and X/Twitter login.

Build and run the production bundle:

```bash
npm run build
npm run start
```

## 12. Resolution keeper

The standalone keeper in `keeper/` settles completed periods in order. GitHub
Actions runs it every 15 minutes so it can catch up after a missed day boundary;
`workflow_dispatch` is available for a manual run. The keeper derives the
genesis timestamp, operator, and payout mint from the on-chain Config PDA and
checks them against `keeper/config.example.json`.

Before enabling the workflow, add these repository Actions secrets:

- `KEEPER_RPC_URL`: RPC endpoint for the deployed network
- `KEEPER_OPERATOR_PUBLIC_KEY` and `KEEPER_OPERATOR_SECRET_KEY`: the configured
  operator address and its private key (base58 or Solana JSON array)
- `KEEPER_REDIS_REST_URL` and `KEEPER_REDIS_REST_TOKEN`: read/write credentials
  for the app's Upstash Redis database
- `KEEPER_GITHUB_TOKEN`: GitHub token authorized to create and delete Gists
- `KEEPER_COINGECKO_API_KEY`: CoinGecko key; it may be set to an empty value

The checked-in `keeper/config.example.json` contains public devnet deployment
values and environment-variable placeholders. For a different deployment,
update the network, program, Config PDA, vault, mint, and token-program fields
in a private copy at `keeper/config.json`, then run
`npm install` and `npm test` from `keeper/`. The private config is ignored by
Git. The example can also be edited for a non-devnet workflow, but never put
operator credentials or API tokens into a committed file.

The cron uses Solana finalized block time, not the GitHub runner's clock. Each
run waits cleanly before a boundary and catches up sequentially when one or
more periods are overdue. A resolution is submitted only after the canonical
JSON dump has been published to a public Gist and its SHA-256 digest verified.
The configured daily and season prize base units are checked against the
on-chain Config before the keeper acts. Coin prices are captured from spot
quotes inside the configured post-boundary grace window (`priceCaptureGraceSeconds`).
If a run is later than that, the keeper reconstructs the end-of-day price from
CoinGecko's `market_chart/range` series, taking the sample nearest the boundary
within `historicalPriceWindowSeconds`. Because day boundaries rarely land on a
sample, that mode records the chosen sample timestamp and its drift in the
persisted price source and the published dump. Beyond
`historicalPriceMaxAgeDays` the price can no longer be recovered, so the keeper
waits without resolving.
Merkle leaves hash canonical ranked entries with domain separation; sorted
adjacent hashes form each tree level, duplicating an unmatched final leaf.
Each published dump is recorded in Redis under `keeper:publication:{type}:{id}`
and mirrored under a date-addressed key `keeper:dump:{type}:date:{periodStart}`
so the Gist ID, public/raw URLs, digest, and period metadata can be looked up by
period ID or by start date. Keeper logs include the dump URL, digest,
transaction signature, winner, and amount. No payout polling is performed.
