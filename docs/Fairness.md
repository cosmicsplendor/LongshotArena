FAIRNESS
How Longshot Arena tries to keep results honest, and limits
Version 1 - December 15, 2026
 
------------------------------------------------------------------------
1. SUMMARY
------------------------------------------------------------------------
We try our best to be honest, and we try to make dishonesty provable
instead of merely unlikely. The system below works today and is
deliberately simple. It is not trustless: some things can be checked by
anyone, some are attested by us, and some are not covered yet. Section 7
lists the gaps and Section 8 lists our plans to close them, including
more on-chain verification.
 
------------------------------------------------------------------------
2. WHAT IS PUBLISHED
------------------------------------------------------------------------
Every day we publish one dump (a single file) containing:
 
  - every entry: the player’s wallet, the lineup, the player’s signature
    and our acknowledgement signature
  - the prices used for the day, with their source (CoinGecko)
  - the day’s result, computed by the public rules
  - the daily Merkle root and the hash of the dump file
 
Social accounts are used only to stop multiple accounts and are never
published. Wallets and lineups are public.
 
------------------------------------------------------------------------
3. HOW AN ENTRY IS PROTECTED
------------------------------------------------------------------------
When a player enters, their wallet signs a human-readable message that
contains the game name, the date and the lineup. We store the exact
signed bytes and never re-format them, because re-formatting would break
the signature. We then sign an acknowledgement of the entry and return
it. If no acknowledgement comes back, the entry was not accepted.
 
What this gives:
 
  - We cannot invent an entry for a real player or change one, because
    we cannot produce their signature.
  - We cannot deny accepting an entry we acknowledged, because our
    signature is on it.
  - Anyone can check both signatures from the dump alone.
 
------------------------------------------------------------------------
4. THE DAILY MERKLE ROOT
------------------------------------------------------------------------
Format (v1):
 
  leaf = SHA-256( 0x00 || signed_message_bytes || user_signature )
  node = SHA-256( 0x01 || left || right )
         (an odd node is carried up unchanged)
 
Leaves are ordered by entry sequence number. Order matters because the
earliest entry wins ties. Our acknowledgement signs the leaf hash and is
stored beside the leaf, not inside it, so nothing depends on itself.
 
The root commits to every entry of the day, in order. Changing, adding,
removing or reordering any entry changes the root.
 
The root and the hash of the dump file are posted publicly at the time or resolution
each day on publicly accessible location like ipfs. Anything we publish later must match them.
 
------------------------------------------------------------------------
5. THE SEASON ROOT AND THE MONTHLY RESULT
------------------------------------------------------------------------
The monthly (season) table is computed only from the daily results,
using the scoring rule in the published rules. No other input is
allowed.
 
The season root is a Merkle root over the daily roots, in date order.
After each day closes we publish the running season root.
 
Why the month is consistent:
 
  1. Each daily dump matches its daily root and its published dump hash.
  2. The monthly table is a pure function of the daily dumps, so anyone
     can recompute it.
  3. The season root commits to every daily root, so changing any past
     day changes the season root.
 
A monthly result that cannot be reproduced from the published daily
dumps is therefore provably wrong.
 
------------------------------------------------------------------------
6. HOW TO VERIFY
------------------------------------------------------------------------
  1. For each entry, check the player’s signature on the signed message
     and our acknowledgement on the leaf hash.
  2. Rebuild the daily Merkle root and compare it, and the dump file
     hash, with what was posted publicly.
  3. Recompute the day’s leaderboard from the published lineups and
     prices using the public rules, and compare it with the announced
     winner.
  4. Check that the winner’s payout went to the wallet that signed the
     winning entry.
  5. Rebuild the season root from the daily roots, and recompute the
     monthly table from the daily dumps.
 
Prices can be compared with CoinGecko history. Small differences are
normal. A large unexplained gap is worth reporting.
 
------------------------------------------------------------------------
7. WHAT THIS DOES NOT PROVE YET
------------------------------------------------------------------------
  - Omission. An entry could be left out of the dump and an outside
    observer could not tell. Players do not hold downloadable receipts
    yet, so a player cannot easily prove it either.
  - Entry times. Times are attested by us. Until a day’s root is posted
    we could still add entries to that day. After it is posted, we
    cannot change it without a visible mismatch.
  - Prices. They are checked against CoinGecko only within a tolerance,
    so small deviations cannot be detected, and CoinGecko is a single
    source.
  - The announced winner. The rule is public and the result can be
    recomputed, but we are the ones who publish it.
  - Connections to us. We cannot prove that no entry belongs to someone
    connected to us. But that clashes with our own long term incentives.
  - Prizes. They are discretionary and paid from our own funds. This
    document makes no promise about prize amounts.
 
------------------------------------------------------------------------
8. PLANNED IMPROVEMENTS
------------------------------------------------------------------------
  1. Anchor the daily and season roots and the dump hash on Solana, so
     the timestamp does not depend on a social post.
  2. Anchor in small batches every few minutes, with the on-chain
     program stamping the time from the Solana clock, so entry times
     are bounded to a short window.
  3. Downloadable receipts (player signature, our acknowledgement and
     the Merkle proof) so players can prove omission, plus an optional
     on-chain self-submit path.
  4. Price ticks included in the published data, with a deterministic
     public check against CoinGecko archive data.
  5. A public verifier script, a "verify this day" button, and an
     independent watcher that reports VALID, STALE (we missed an
     update) or INVALID (a provable rule break).
  6. Winners can opt in to show their handle. Later, commitments that
     let us prove a wallet-to-account link in a dispute without
     publishing it.