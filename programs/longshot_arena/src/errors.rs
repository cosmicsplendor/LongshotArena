use anchor_lang::prelude::*;

#[error_code]
pub enum LongshotError {
    #[msg("Day has not fully passed yet")]
    DayNotPassed,
    #[msg("Season has not fully passed yet")]
    SeasonNotPassed,
    #[msg("Period has already been resolved")]
    AlreadyResolved,
    #[msg("Previous period is still being resolved; wait")]
    TableBeingResolved,
    #[msg("Previous day has not been resolved yet")]
    PreviousDayNotResolved,
    #[msg("Previous season has not been resolved yet")]
    PreviousSeasonNotResolved,
    #[msg("Game has not started yet")]
    GameNotStarted,
    #[msg("Season must be >= 1")]
    InvalidSeason,
    #[msg("Genesis timestamp must be positive")]
    InvalidGenesisTimestamp,
    #[msg("Authority pubkey cannot be default")]
    InvalidAuthority,
    #[msg("Signer is not authorized for this action")]
    Unauthorized,
    #[msg("Cannot change payout mint while pending prizes remain unpaid")]
    HasPendingPrizes,
    #[msg("Prize has already been distributed")]
    AlreadyClaimed,
    #[msg("No prize owed for this resolution")]
    NothingToClaim,
    #[msg("Winner token account does not match winner's canonical ATA")]
    InvalidWinnerAta,
    #[msg("Cannot close resolution before prize is distributed")]
    PrizeNotDistributed,
    #[msg("Attestation period has not expired yet")]
    AttestationPeriodNotExpired,
    #[msg("Arithmetic overflow or underflow")]
    MathOverflow,
}
