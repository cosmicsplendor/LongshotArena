# Longshot Arena

Longshot Arena is an Anchor/Solana smart contract for daily and monthly prize
resolution.

## Prerequisites

Install the Solana CLI, Anchor CLI, Rust, and Cargo. Use a version of the
toolchain compatible with the files in `Cargo.toml`.

Create or import a Solana deployer keypair:

```bash
solana-keygen new --outfile ~/.config/solana/id.json
```

The default deployer wallet is `~/.config/solana/id.json`. This wallet signs
deployment transactions and pays transaction/rent fees. The wallet private key
is only held in this local keypair JSON file. Never add the file or its contents
to source control.

Fund the deployer for the target cluster:

```bash
solana airdrop 2 "$(solana-keygen pubkey ~/.config/solana/id.json)" --url devnet
```

Use an appropriate faucet or funded wallet on mainnet. Check the balance with:

```bash
solana balance --keypair ~/.config/solana/id.json --url devnet
```

Solana deployments use keypairs rather than EVM private-key environment
variables. Pass the deployer keypair path with `--wallet`; no hex private key or
mnemonic is passed to the contract.

## Understand the deployed addresses

Before deployment, four important public addresses are involved:

- **Program ID:** Public key of `target/deploy/longshot_arena-keypair.json`.
  It is the deployed contract address.
- **Config PDA:** Derived with seed `config` and the Program ID.
- **Vault ATA:** The associated USDC token account owned/controlled by the
  Config PDA.
- **Payout mint:** The USDC or other SPL Token mint paid to winners.

These are different addresses. The contract cannot transfer arbitrary tokens
from an ATA belonging to an unrelated authority.

## Quick dry run

Preview the resolved configuration and derived addresses without deploying or
sending a transaction:

```bash
./scripts/deploy.sh --dry-run --cluster devnet
```

Specify the deployer keypair and important roles explicitly:

```bash
./scripts/deploy.sh \
  --dry-run \
  --cluster devnet \
  --wallet ~/.config/solana/id.json \
  --admin "$(solana-keygen pubkey ~/.config/solana/id.json)" \
  --operator "$(solana-keygen pubkey ~/.config/solana/id.json)"
```

The dry run uses the standard SPL Token program for the vault ATA. The live
deployer checks the actual payout mint account and derives the ATA using the
mint's token-program owner.

## Deploy to devnet

Set the wallet, cluster, payout mint, admin, operator, and prize amounts:

```bash
./scripts/deploy.sh \
  --cluster devnet \
  --rpc-url https://api.devnet.solana.com \
  --wallet ~/.config/solana/id.json \
  --admin <ADMIN_PUBKEY> \
  --operator <OPERATOR_PUBKEY> \
  --mint 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU \
  --daily-prize 1000000 \
  --season-prize 10000000
```

The devnet USDC mint shown above is the script default, so `--mint` may be
omitted on devnet. Prize values are in the mint's base units. For a USDC mint
with 6 decimals, `1000000` means 1 USDC.

The script:

1. Builds the Anchor program unless `--skip-build` is supplied.
2. Deploys `target/deploy/longshot_arena.so` using the program keypair.
3. Builds the Rust deployment helper.
4. Creates/initializes the Config PDA and payout-vault ATA.
5. Optionally updates the admin, operator, and prize configuration.
6. Prints the transaction signature, Program ID, Config PDA, Vault ATA, and
   payout mint.

## Deploy to mainnet

```bash
./scripts/deploy.sh \
  --cluster mainnet-beta \
  --wallet ~/.config/solana/id.json \
  --admin <ADMIN_PUBKEY> \
  --operator <OPERATOR_PUBKEY> \
  --daily-prize <DAILY_PRIZE_BASE_UNITS> \
  --season-prize <SEASON_PRIZE_BASE_UNITS>
```

Mainnet uses the canonical USDC mint
`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` by default.

Before mainnet deployment, verify this value and the program ID. The deployer
wallet must have enough SOL for program deployment, transaction fees, and
account rent.

## Deploy to a custom cluster or local validator

For a custom RPC cluster:

```bash
./scripts/deploy.sh \
  --rpc-url <RPC_URL> \
  --wallet ~/.config/solana/id.json \
  --mint <PAYOUT_MINT_PUBKEY>
```

For localnet, the payout mint is mandatory:

```bash
solana-test-validator

./scripts/deploy.sh \
  --cluster localnet \
  --wallet ~/.config/solana/id.json \
  --mint <LOCAL_PAYOUT_MINT_PUBKEY>
```

The program keypair controls the deployment address. To keep the same Program
ID across clusters, use the existing
`target/deploy/longshot_arena-keypair.json`. Replacing or changing this file
changes the contract address.

## Initialize or re-run initialization only

The normal script deploys and initializes. To skip build and program deployment
and run only the initialization step:

```bash
./scripts/deploy.sh \
  --init-only \
  --cluster devnet \
  --wallet ~/.config/solana/id.json \
  --admin <ADMIN_PUBKEY> \
  --operator <OPERATOR_PUBKEY> \
  --mint 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU
```

If the Config PDA already exists, the deployment helper prints its current
values and exits without modifying it.

## Configuration options

| Option / environment variable | Meaning |
| --- | --- |
| `--wallet` / `WALLET` | Deployer keypair JSON path. Default: `~/.config/solana/id.json` |
| `--cluster` / `CLUSTER` | `devnet`, `mainnet-beta`, or `localnet` |
| `--rpc-url` / `RPC_URL` | RPC endpoint |
| `--admin` / `ADMIN_ADDRESS` | Admin public key; no private key is required |
| `--operator` / `OPERATOR_ADDRESS` | Operator public key; defaults to the admin |
| `--mint` / `PAYOUT_MINT` | Payout SPL Token mint public key |
| `--daily-prize` / `DAILY_PRIZE` | Daily prize in mint base units |
| `--season-prize` / `SEASON_PRIZE` | Monthly prize in mint base units |
| `--genesis` / `GENESIS_TIMESTAMP` | Optional Unix timestamp; defaults to on-chain deployment time |
| `--program-keypair` / `PROGRAM_KEYPAIR` | Program keypair path |
| `--skip-build` | Skip `anchor build` |
| `--init-only` | Skip program deployment |
| `--dry-run` | Print resolved addresses/configuration only |

Environment variables may be used instead of CLI flags. CLI flags take
precedence.

Example:

```bash
CLUSTER=devnet \
WALLET="$HOME/.config/solana/id.json" \
ADMIN_ADDRESS="<ADMIN_PUBKEY>" \
OPERATOR_ADDRESS="<OPERATOR_PUBKEY>" \
DAILY_PRIZE=1000000 \
SEASON_PRIZE=10000000 \
./scripts/deploy.sh
```

## Fund the vault

After initialization, transfer or mint USDC into the printed **Vault ATA**. The
vault account must be funded before prize resolution can pay winners.

The vault authority is the Config PDA, not the deployer. Do not send USDC to
the Config PDA itself or to the winner address; USDC must be held in the
mint-specific Vault ATA.

If a winner does not have a USDC token account, the contract creates its
canonical USDC ATA when a direct payout is made. Resolution can also defer a
payout and leave it pending for a later permissionless `pay_pending_*`
instruction.

## Verify deployment

Check the Program account:

```bash
solana account <PROGRAM_ID> --url devnet
```

Check the Vault ATA:

```bash
spl-token account-info <VAULT_ATA> --url devnet
```

Check the vault balance:

```bash
spl-token balance <PAYOUT_MINT> --owner <CONFIG_PDA> --url devnet
```
