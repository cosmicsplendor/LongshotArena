FAIRNESS
How Longshot Arena tries to keep results honest and limits
Version 2 - December 15, 2026

------------------------------------------------------------------------
1. SUMMARY
------------------------------------------------------------------------
We try our best to be honest, and we try to make dishonesty provable
instead of merely unlikely. This document separates three things:

  - what runs today and can be checked now (Section 2)
  - what today's system does not prove yet (Section 3)
  - the design we intend to ship to close those gaps (Sections 4-8)

The game is in devnet beta today. The prize vault, advertised prize
amounts and payouts are enforced by an Anchor program on Solana. Entries
and the prices recorded at lock time currently live in our backend and
are not published as verifiable data yet. Signed entries, receipts,
dumps and Merkle proofs are the target design, not live claims.

------------------------------------------------------------------------
2. WHAT EXISTS TODAY
------------------------------------------------------------------------
Game and entries (web app)

  - Players sign in with Privy (X, Google or email). Each account gets
    one embedded Solana wallet.
  - A player picks exactly 6 coins and locks one lineup per day. Locking
    is irreversible.
  - At lock we snapshot the CoinGecko USD price for each pick
    (/simple/price). Scoring compares lock prices with resolution
    prices.
  - Entries are stored in our backend keyed by day and username with
    the server's lock timestamp. If two lineups tie, the earliest lock
    wins.
  - The live leaderboard is recomputed from current CoinGecko prices.

Prizes and payouts (Anchor program on Solana, devnet)

  - The program (Program ID
    488uxezA24pJ4ziYEzrN5t1WFVDmUg3kvmJywo2B3hbB) holds a Config PDA
    that advertises the daily and season prize amounts, and a USDC vault
    (an ATA owned by that PDA) funded by the protocol.
  - Only the on-chain operator can resolve a day or season. The program
    refuses to resolve a day before it has passed on the Solana clock,
    and days and seasons must be resolved strictly in order.
  - The operator passes the winning wallet and a 32-byte merkle root.
    The program pays the winner from the vault, directly to the
    winner's USDC token account. The amount paid is the prize
    advertised in Config, capped by the vault balance minus pending
    prizes; the operator cannot choose the amount.
  - If the full prize is not available (or no winner token account is
    supplied), the shortfall is recorded as pending_prize and can be
    paid later with pay_pending_daily / pay_pending_monthly. A prize is
    never silently dropped.
  - Each resolution account records the day or season, winner, amount,
    whether it was paid, the merkle root and the resolution time.
  - Resolution accounts can only be closed after the prize is
    distributed and a 30-day attestation period has passed. Closing
    reclaims rent only; it is not a clawback.

What anyone can check today

  - Config, vault balance, every resolution account and every emitted
    event on Solana.
  - The winner wallet and amount recorded against each resolution.
  - Current game state (day, season, advertised prizes) via
    get_game_state.

------------------------------------------------------------------------
3. WHAT THIS DOES NOT PROVE YET
------------------------------------------------------------------------
  - Entry signatures. Player wallets do not sign lineup entries yet.
    Wallet signing exists only in the demo ownership-check flow. For
    now we vouch for what was entered.
  - Entry times. Lock times are our server clock. Until a day's data is
    committed publicly, we could still add or alter an entry.
  - Omission. No dump or receipt is published yet, so a player cannot
    prove an entry was left out, and an outside observer cannot tell.
  - Merkle root contents. The root is recorded on-chain at resolution,
    but the tree it commits to (entries, prices, proofs) is not
    published yet. Today it is a commitment with no public data to
    check it against.
  - Prices. The lock price is fetched from CoinGecko and stored by us.
    No price file or deterministic public check exists yet.
  - The winner. The operator attests who won. The scoring rule is public
    and can be recomputed from entries and prices, but those are not
    published yet.
  - Connections to us. We cannot prove that no entry belongs to someone
    connected to us. That clashes with our own long-term incentives,
    but it is not proven.
  - Sybil. Social accounts limit multiple accounts per person. There is
    no strong anti-sybil proof yet.
  - Prizes. They are discretionary and paid from our own vault, in
    devnet USDC today. This document makes no promise about prize
    amounts.

------------------------------------------------------------------------
4. PLANNED DESIGN: SIGNED ENTRIES (not live yet)
------------------------------------------------------------------------
The intended entry flow: when a player locks a lineup, their wallet
signs a human-readable message containing the game name, the date and
the lineup. We store the exact signed bytes and never re-format them,
because re-formatting would break the signature. We then sign an
acknowledgement of the entry and return it as a receipt. If no
acknowledgement comes back, the entry was not accepted.

What this will give once shipped:

  - We cannot invent an entry for a real player or change one, because
    we cannot produce their signature.
  - We cannot deny accepting an entry we acknowledged, because our
    signature is on it.
  - Anyone can check both signatures from the published dump alone.

------------------------------------------------------------------------
5. PLANNED DESIGN: DAILY DUMP AND MERKLE ROOT (not live yet)
------------------------------------------------------------------------
Each day we intend to publish one dump (a single file) containing:

  - every entry: the player's wallet, the lineup, the player's
    signature and our acknowledgement signature
  - the prices used for the day, with their source (CoinGecko)
  - the day's result, computed by the public rules
  - the daily Merkle root and the hash of the dump file

Social accounts are used only to stop multiple accounts and are never
published. Wallets and lineups are public.

Merkle root format (v1):

  leaf = SHA-256( 0x00 || signed_message_bytes || user_signature )
  node = SHA-256( 0x01 || left || right )
         (an odd node is carried up unchanged)

Leaves are ordered by entry sequence number. Order matters because the
earliest entry wins ties. Our acknowledgement signs the leaf hash and is
stored beside the leaf, not inside it, so nothing depends on itself.

The root commits to every entry of the day, in order. Changing, adding,
removing or reordering any entry changes the root.

The root and the hash of the dump file are to be posted publicly at
resolution each day on a publicly accessible location such as IPFS.
Anything we publish later must match them.

------------------------------------------------------------------------
6. PLANNED DESIGN: SEASON ROOT AND MONTHLY RESULT (not live yet)
------------------------------------------------------------------------
The monthly (season) table is computed only from the daily results,
using the scoring rule in the published rules. No other input is
allowed.

The season root is a Merkle root over the daily roots, in date order.
After each day closes we intend to publish the running season root.

Why the month is then consistent:

  1. Each daily dump matches its daily root and its published dump hash.
  2. The monthly table is a pure function of the daily dumps, so anyone
     can recompute it.
  3. The season root commits to every daily root, so changing any past
     day changes the season root.

A monthly result that cannot be reproduced from the published daily
dumps is therefore provably wrong.

------------------------------------------------------------------------
7. HOW ANYONE WILL VERIFY (once Sections 4-6 ship)
------------------------------------------------------------------------
  1. For each entry, check the player's signature on the signed message
     and our acknowledgement on the leaf hash.
  2. Rebuild the daily Merkle root and compare it, and the dump file
     hash, with what was posted publicly.
  3. Recompute the day's leaderboard from the published lineups and
     prices using the public rules, and compare it with the announced
     winner.
  4. Check that the winner's on-chain payout went to the wallet that
     signed the winning entry.
  5. Rebuild the season root from the daily roots, and recompute the
     monthly table from the daily dumps.

Prices can be compared with CoinGecko history. Small differences are
normal. A large unexplained gap is worth reporting.

------------------------------------------------------------------------
8. PLANNED IMPROVEMENTS (ROADMAP)
------------------------------------------------------------------------
  1. Have wallets sign entries and return an acknowledgement receipt
     (Section 4), so entries and acceptance become provable.
  2. Publish the daily dump (entries, prices, result, root and file
     hash) at resolution and anchor the dump hash and root on Solana,
     so the record does not depend on a social post.
  3. Anchor in small batches every few minutes, with the on-chain
     program stamping the time from the Solana clock, so entry times
     are bounded to a short window.
  4. Replace the operator-supplied merkle root with a root verified
     against published leaves, plus downloadable receipts (player
     signature, our acknowledgement and the Merkle proof) so players
     can prove omission, and an optional on-chain self-submit path.
  5. Price ticks included in the published data, with a deterministic
     public check against CoinGecko archive data.
  6. A public verifier script, a "verify this day" button, and an
     independent watcher that reports VALID, STALE (we missed an
     update) or INVALID (a provable rule break).
  7. An automated resolution runner that resolves each day and season
     on-chain and publishes the matching dump in one step, plus
     deployment of the program to mainnet.
  8. Winners can opt in to show their handle. Later, commitments that
     let us prove a wallet-to-account link in a dispute without
     publishing it.
