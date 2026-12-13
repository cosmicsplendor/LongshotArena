# Index League Anchor Program

This is the lean on-chain trust and settlement layer. It intentionally does not implement the entry/hash-chain feature from point 2 of the smart-contract prompt.

## State and instructions

- `initialize`: creates config and vault accounting for the USDC mint.
- `update_trustee` / `update_operator`: changes trust roles.
- `update_resolution_hour`: changes the UTC resolution window start.
- `sync_treasury`: detects direct USDC deposits, splits 10% trustee / 5% operator fees, and credits the remaining 85% to prize funds.
- `allocate_season`: lets the trustee allocate 10%-50% of available prize funds to the 30-day daily pool and the remainder to the season pool.
- `resolve_daily`: operator submits a daily Merkle root and winner.
- `resolve_season`: operator submits the season Merkle root and winner.
- `distribute_daily` / `distribute_season`: permissionless, idempotent USDC payouts.
- `claim_trustee_fees` / `claim_operator_fees`: role-gated fee withdrawals.
- `rescue_season`: operator can return unresolved allocation to the next allocation pool after the claim expiry.

Daily and season prizes are fixed for that period. Claims last 30 days. The program never trusts a prize amount submitted during resolution.

## Prerequisites

Use Linux for development. On Windows, run all commands in WSL2 with Ubuntu.
Native Windows PowerShell is not supported by this setup.

The supported baseline is:

- Ubuntu 22.04 or later
- Rust 1.79.0
- Solana CLI 1.18+
- Anchor CLI 0.30.1
- Node.js 20+

In Ubuntu or WSL2, install Rust:

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"
rustup default 1.79.0
```

Install the Solana CLI:

```bash
sh -c "$(curl -sSfL https://release.anza.xyz/stable/install)"
export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"
echo 'export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"' >> ~/.bashrc
source ~/.bashrc
solana --version
```

Install Anchor CLI:

```bash
cargo install --git https://github.com/coral-xyz/anchor \
  --tag v0.30.1 anchor-cli --locked
anchor --version
```

Create a development wallet and configure devnet:

```bash
solana config set --url devnet
solana-keygen new
solana airdrop 2
solana address
```

## Build

From the repository root:

```bash
npm install
anchor build
anchor keys list
```

Replace `declare_id!("INDEXLEAGUE111111111111111111111111111111111");` in `programs/index-league/src/lib.rs` and the `index_league` ID in `Anchor.toml` with the printed program ID.

Then build and deploy:

```bash
anchor build
anchor deploy --provider.cluster devnet
```

Anchor will create a devnet deployment. Record the program ID and upgrade authority.

## Create and initialize the USDC vault

Use the devnet USDC mint:

```text
4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU
```

Derive these PDAs:

- Config: `["config"]`
- Vault state: `["vault-state"]`
- Vault authority: `["vault-authority"]`

Create the associated USDC account for the vault authority before calling `initialize`. With Solana tooling, set `USDC_MINT` and `VAULT_AUTHORITY`, then:

```bash
spl-token create-account $USDC_MINT --owner $VAULT_AUTHORITY
```

The vault token account must be owned by the vault-authority PDA and contain the configured USDC mint.
