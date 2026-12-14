use anchor_lang::prelude::*;

use crate::errors::LongshotError;

pub const SECONDS_PER_DAY: i64 = 86_400;
pub const DAYS_PER_SEASON: u64 = 30;
pub const ATTESTATION_PERIOD_SECONDS: i64 = 30 * SECONDS_PER_DAY;

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub operator: Pubkey,
    pub payout_mint: Pubkey,
    pub genesis_timestamp: i64,
    pub daily_prize: u64,
    pub season_prize: u64,
    pub pending_prize: u64,
    /// -1 when no day has been resolved yet; day IDs start at 0.
    pub last_resolved_day: i64,
    /// 0 when no season has been resolved yet; seasons start at 1.
    pub last_resolved_season: u64,
    pub bump: u8,
}

impl Config {
    pub fn time_coords(now: i64, genesis: i64) -> Result<(u64, u64, u64)> {
        require!(now >= genesis, LongshotError::GameNotStarted);
        let elapsed = now
            .checked_sub(genesis)
            .ok_or(LongshotError::MathOverflow)?;
        let current_day_id = (elapsed / SECONDS_PER_DAY) as u64;
        let current_day_of_month = (current_day_id % DAYS_PER_SEASON) + 1;
        let current_season = (current_day_id / DAYS_PER_SEASON) + 1;
        Ok((current_day_id, current_day_of_month, current_season))
    }

    pub fn compute_game_state(&self, now: i64, vault_balance: u64) -> Result<GameStateView> {
        let (current_day_id, current_day_of_month, current_season) =
            Self::time_coords(now, self.genesis_timestamp)?;

        if current_day_id > 0 && self.last_resolved_day < (current_day_id - 1) as i64 {
            return err!(LongshotError::TableBeingResolved);
        }
        if current_season > 1 && self.last_resolved_season < current_season - 1 {
            return err!(LongshotError::TableBeingResolved);
        }

        let todays_prize = self
            .daily_prize
            .min(vault_balance.saturating_sub(self.pending_prize));

        let days_remaining_including_today = DAYS_PER_SEASON + 1 - current_day_of_month;
        let reserved = (days_remaining_including_today as u128)
            .saturating_mul(self.daily_prize as u128)
            .saturating_add(self.pending_prize as u128);
        let available_for_month = (vault_balance as u128).saturating_sub(reserved);
        let months_prize = (self.season_prize as u128).min(available_for_month) as u64;

        Ok(GameStateView {
            genesis_timestamp: self.genesis_timestamp,
            current_day_id,
            current_day_of_month,
            current_season,
            todays_prize,
            months_prize,
            pending_prize: self.pending_prize,
        })
    }
}

#[account]
#[derive(InitSpace)]
pub struct DailyResolution {
    pub day_id: u64,
    pub winner: Pubkey,
    pub amount: u64,
    pub prize_distributed: bool,
    pub merkle_root: [u8; 32],
    pub resolved_at: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct MonthlyResolution {
    pub season: u64,
    pub winner: Pubkey,
    pub amount: u64,
    pub prize_distributed: bool,
    pub merkle_root: [u8; 32],
    pub resolved_at: i64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct GameStateView {
    pub genesis_timestamp: i64,
    pub current_day_id: u64,
    pub current_day_of_month: u64,
    pub current_season: u64,
    pub todays_prize: u64,
    pub months_prize: u64,
    pub pending_prize: u64,
}

#[event]
pub struct ConfigInitialized {
    pub admin: Pubkey,
    pub operator: Pubkey,
    pub payout_mint: Pubkey,
    pub genesis_timestamp: i64,
}

#[event]
pub struct ConfigUpdated {
    pub admin: Pubkey,
    pub operator: Pubkey,
    pub payout_mint: Pubkey,
    pub daily_prize: u64,
    pub season_prize: u64,
}

#[event]
pub struct DailyResolved {
    pub day_id: u64,
    pub winner: Pubkey,
    pub amount: u64,
    pub prize_distributed: bool,
    pub merkle_root: [u8; 32],
}

#[event]
pub struct MonthlyResolved {
    pub season: u64,
    pub winner: Pubkey,
    pub amount: u64,
    pub prize_distributed: bool,
    pub merkle_root: [u8; 32],
}

#[event]
pub struct PendingPrizePaid {
    pub is_monthly: bool,
    pub period_id: u64,
    pub winner: Pubkey,
    pub amount: u64,
}

#[event]
pub struct ResolutionClosed {
    pub is_monthly: bool,
    pub period_id: u64,
}
