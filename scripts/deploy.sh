#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH"

DEVNET_USDC_MINT="4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"
MAINNET_USDC_MINT="EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
DEFAULT_ADMIN="A3MJe1fhyWyJm9qRJqaTbRbEtYKixdybBVtRMQJvftcL"

CLUSTER="${CLUSTER:-devnet}"
RPC_URL="${RPC_URL:-}"
ADMIN_ADDRESS="${ADMIN_ADDRESS:-$DEFAULT_ADMIN}"
OPERATOR_ADDRESS="${OPERATOR_ADDRESS:-}"
PAYOUT_MINT="${PAYOUT_MINT:-}"
DAILY_PRIZE="${DAILY_PRIZE:-0}"
SEASON_PRIZE="${SEASON_PRIZE:-0}"
GENESIS_TIMESTAMP="${GENESIS_TIMESTAMP:-}"
WALLET="${WALLET:-$HOME/.config/solana/id.json}"
PROGRAM_KEYPAIR="${PROGRAM_KEYPAIR:-$ROOT_DIR/target/deploy/longshot_arena-keypair.json}"

SKIP_BUILD=0
INIT_ONLY=0
DRY_RUN=0

usage() {
  cat <<EOF
Usage: $(basename "$0") [OPTIONS]

Deploy and initialize the Longshot Arena Solana program.
All options can also be set via environment variables.

Options:
  --cluster <devnet|mainnet>   Target cluster (default: devnet)
  --rpc-url <url>              Custom RPC URL (defaults to cluster public RPC)
  --admin <pubkey>             Initial admin pubkey (default: $DEFAULT_ADMIN)
  --operator <pubkey>          Initial operator pubkey (default: same as --admin)
  --mint <pubkey>              Payout token mint (default: cluster USDC mint)
  --daily-prize <amount>       Initial daily prize in token base units (default: 0)
  --season-prize <amount>      Initial season prize in token base units (default: 0)
  --genesis <unix_seconds>     Immutable genesis timestamp (default: on-chain Clock)
  --wallet <path>              Deployer/payer keypair path (default: ~/.config/solana/id.json)
  --program-keypair <path>     Program keypair path (default: target/deploy/longshot_arena-keypair.json)
  --skip-build                 Skip 'anchor build'
  --init-only                  Skip build and program deploy; only initialize on-chain config
  --dry-run                    Print resolved parameters and PDAs without deploying/sending
  -h, --help                   Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --cluster) CLUSTER="$2"; shift 2 ;;
    --rpc-url) RPC_URL="$2"; shift 2 ;;
    --admin) ADMIN_ADDRESS="$2"; shift 2 ;;
    --operator) OPERATOR_ADDRESS="$2"; shift 2 ;;
    --mint) PAYOUT_MINT="$2"; shift 2 ;;
    --daily-prize) DAILY_PRIZE="$2"; shift 2 ;;
    --season-prize) SEASON_PRIZE="$2"; shift 2 ;;
    --genesis) GENESIS_TIMESTAMP="$2"; shift 2 ;;
    --wallet) WALLET="$2"; shift 2 ;;
    --program-keypair) PROGRAM_KEYPAIR="$2"; shift 2 ;;
    --skip-build) SKIP_BUILD=1; shift ;;
    --init-only) INIT_ONLY=1; SKIP_BUILD=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage; exit 1 ;;
  esac
done

case "$CLUSTER" in
  devnet)
    RPC_URL="${RPC_URL:-https://api.devnet.solana.com}"
    PAYOUT_MINT="${PAYOUT_MINT:-$DEVNET_USDC_MINT}"
    ;;
  mainnet|mainnet-beta)
    CLUSTER="mainnet-beta"
    RPC_URL="${RPC_URL:-https://api.mainnet-beta.solana.com}"
    PAYOUT_MINT="${PAYOUT_MINT:-$MAINNET_USDC_MINT}"
    ;;
  localnet|localhost)
    RPC_URL="${RPC_URL:-http://127.0.0.1:8899}"
    if [[ -z "$PAYOUT_MINT" ]]; then
      echo "Error: --mint is required for localnet" >&2
      exit 1
    fi
    ;;
  *)
    if [[ -z "$RPC_URL" || -z "$PAYOUT_MINT" ]]; then
      echo "Error: unknown cluster '$CLUSTER'; provide --rpc-url and --mint" >&2
      exit 1
    fi
    ;;
esac

OPERATOR_ADDRESS="${OPERATOR_ADDRESS:-$ADMIN_ADDRESS}"

if [[ "$DRY_RUN" -eq 0 && ! -f "$WALLET" ]]; then
  echo "Error: deployer wallet not found at '$WALLET'." >&2
  echo "Create one with 'solana-keygen new -o $WALLET' or pass --wallet <path>." >&2
  exit 1
fi

if [[ "$DRY_RUN" -eq 0 && "$SKIP_BUILD" -eq 0 ]]; then
  echo "==> Building program..."
  (cd "$ROOT_DIR" && anchor build -- --offline)
fi

if [[ ! -f "$PROGRAM_KEYPAIR" ]]; then
  echo "Error: program keypair not found at '$PROGRAM_KEYPAIR'." >&2
  echo "Run 'anchor build' first or pass --program-keypair <path>." >&2
  exit 1
fi

PROGRAM_ID="$(solana-keygen pubkey "$PROGRAM_KEYPAIR")"
SO_PATH="$ROOT_DIR/target/deploy/longshot_arena.so"

echo "==> Deployment configuration"
echo "  Cluster:    $CLUSTER"
echo "  RPC URL:    $RPC_URL"
echo "  Program ID: $PROGRAM_ID"
echo "  Wallet:     $WALLET"
echo "  Mint:       $PAYOUT_MINT"
echo "  Admin:      $ADMIN_ADDRESS"
echo "  Operator:   $OPERATOR_ADDRESS"
echo "  Daily:      $DAILY_PRIZE"
echo "  Season:     $SEASON_PRIZE"
if [[ -n "$GENESIS_TIMESTAMP" ]]; then
  echo "  Genesis:    $GENESIS_TIMESTAMP"
fi

if [[ "$DRY_RUN" -eq 0 && "$INIT_ONLY" -eq 0 ]]; then
  if [[ ! -f "$SO_PATH" ]]; then
    echo "Error: compiled program not found at '$SO_PATH'. Run without --skip-build." >&2
    exit 1
  fi
  echo "==> Deploying program to $RPC_URL..."
  solana program deploy "$SO_PATH" \
    --program-id "$PROGRAM_KEYPAIR" \
    --url "$RPC_URL" \
    --keypair "$WALLET"
fi

echo "==> Building deployer CLI..."
cargo build --release --offline --manifest-path "$ROOT_DIR/scripts/deployer/Cargo.toml"

DEPLOYER_BIN="$ROOT_DIR/scripts/deployer/target/release/longshot_deployer"
INIT_ARGS=(
  --rpc-url "$RPC_URL"
  --wallet "$WALLET"
  --program-id "$PROGRAM_ID"
  --mint "$PAYOUT_MINT"
  --admin "$ADMIN_ADDRESS"
  --operator "$OPERATOR_ADDRESS"
  --daily-prize "$DAILY_PRIZE"
  --season-prize "$SEASON_PRIZE"
)

if [[ -n "$GENESIS_TIMESTAMP" ]]; then
  INIT_ARGS+=(--genesis "$GENESIS_TIMESTAMP")
fi

if [[ "$DRY_RUN" -eq 1 ]]; then
  INIT_ARGS+=(--dry-run)
fi

echo "==> Initializing on-chain Config & Vault..."
"$DEPLOYER_BIN" "${INIT_ARGS[@]}"
