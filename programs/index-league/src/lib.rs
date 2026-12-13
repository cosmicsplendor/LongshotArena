use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

declare_id!("INDEXLEAGUE111111111111111111111111111111111");

const TRUSTEE_FEE_BPS: u64 = 1_000;
const OPERATOR_FEE_BPS: u64 = 500;
const MIN_DAILY_ALLOCATION_BPS: u64 = 1_000;
const MAX_DAILY_ALLOCATION_BPS: u64 = 5_000;
const CLAIM_EXPIRY_SECONDS: i64 = 30 * 24 * 60 * 60;

#[program]
pub mod index_league {
    use super::*;

    pub fn initialize(
        ctx: Context<Initialize>,
        admin: Pubkey,
        trustee: Pubkey,
        operator: Pubkey,
        mint: Pubkey,
        resolution_hour: u16,
    ) -> Result<()> {
        require!(resolution_hour < 24 * 60 * 60, IndexLeagueError::InvalidTime);
        require_keys_eq!(ctx.accounts.admin.key(), admin, IndexLeagueError::Unauthorized);
        require_keys_eq!(ctx.accounts.vault.mint, mint, IndexLeagueError::InvalidMint);

        let vault_authority = ctx.accounts.vault_authority.key();
        require_keys_eq!(
            ctx.accounts.vault.owner,
            vault_authority,
            IndexLeagueError::InvalidVault
        );

        let config = &mut ctx.accounts.config;
        config.admin = admin;
        config.trustee = trustee;
        config.operator = operator;
        config.prize_mint = mint;
        config.vault = ctx.accounts.vault.key();
        config.resolution_hour = resolution_hour;
        config.daily_prize = 0;
        config.monthly_prize = 0;
        config.bump = ctx.bumps.config;

        let vault_state = &mut ctx.accounts.vault_state;
        vault_state.vault = ctx.accounts.vault.key();
        // Treat the first sync as the deposit, so already-funded vaults are fee-split correctly.
        vault_state.known_balance = 0;
        vault_state.available_prize_funds = 0;
        vault_state.total_prize_pool = 0;
        vault_state.trustee_fee_pending = 0;
        vault_state.operator_fee_pending = 0;

        Ok(())
    }

    pub fn update_trustee(ctx: Context<UpdateTrustee>, new_trustee: Pubkey) -> Result<()> {
        let authorized = ctx.accounts.admin.as_ref()
            .is_some_and(|signer| signer.key() == ctx.accounts.config.admin)
            || ctx.accounts.old_trustee.as_ref()
            .is_some_and(|signer| signer.key() == ctx.accounts.config.trustee);
        require!(authorized, IndexLeagueError::Unauthorized);
        ctx.accounts.config.trustee = new_trustee;
        Ok(())
    }

    pub fn update_operator(ctx: Context<UpdateOperator>, new_operator: Pubkey) -> Result<()> {
        ctx.accounts.config.operator = new_operator;
        Ok(())
    }

    pub fn update_resolution_hour(
        ctx: Context<UpdateResolutionHour>,
        resolution_hour: u16,
    ) -> Result<()> {
        require!(resolution_hour < 24 * 60 * 60, IndexLeagueError::InvalidTime);
        ctx.accounts.config.resolution_hour = resolution_hour;
        Ok(())
    }

    pub fn sync_treasury(ctx: Context<SyncTreasury>) -> Result<()> {
        let vault_state = &mut ctx.accounts.vault_state;
        let actual = ctx.accounts.vault.amount;
        if actual > vault_state.known_balance {
            let deposit = actual - vault_state.known_balance;
            let trustee_fee = deposit
                .checked_mul(TRUSTEE_FEE_BPS)
                .ok_or(IndexLeagueError::MathOverflow)?
                / 10_000;
            let operator_fee = deposit
                .checked_mul(OPERATOR_FEE_BPS)
                .ok_or(IndexLeagueError::MathOverflow)?
                / 10_000;
            vault_state.trustee_fee_pending = vault_state
                .trustee_fee_pending
                .checked_add(trustee_fee)
                .ok_or(IndexLeagueError::MathOverflow)?;
            vault_state.operator_fee_pending = vault_state
                .operator_fee_pending
                .checked_add(operator_fee)
                .ok_or(IndexLeagueError::MathOverflow)?;
            let prize_funds = deposit
                .checked_sub(trustee_fee)
                .and_then(|v| v.checked_sub(operator_fee))
                .ok_or(IndexLeagueError::MathOverflow)?;
            vault_state.available_prize_funds = vault_state
                .available_prize_funds
                .checked_add(prize_funds)
                .ok_or(IndexLeagueError::MathOverflow)?;
        }
        vault_state.known_balance = actual;
        Ok(())
    }

    pub fn allocate_season(
        ctx: Context<AllocateSeason>,
        season_id: u32,
        daily_allocation_bps: u64,
    ) -> Result<()> {
        require!(
            (MIN_DAILY_ALLOCATION_BPS..=MAX_DAILY_ALLOCATION_BPS).contains(&daily_allocation_bps),
            IndexLeagueError::InvalidAllocation
        );
        validate_season_id(season_id)?;

        ctx.accounts.vault_state.known_balance = ctx.accounts.vault.amount;
        let available = ctx.accounts.vault_state.available_prize_funds;
        require!(available >= 30, IndexLeagueError::InsufficientFunds);

        let daily_total = available
            .checked_mul(daily_allocation_bps)
            .ok_or(IndexLeagueError::MathOverflow)?
            / 10_000;
        let daily_prize = daily_total / 30;
        let month_prize = available
            .checked_sub(daily_prize.checked_mul(30).ok_or(IndexLeagueError::MathOverflow)?)
            .ok_or(IndexLeagueError::MathOverflow)?;

        require!(daily_prize > 0, IndexLeagueError::InsufficientFunds);

        let season = &mut ctx.accounts.season;
        season.season_id = season_id;
        season.daily_prize = daily_prize;
        season.monthly_prize = month_prize;
        season.remaining_daily = daily_prize.checked_mul(30).ok_or(IndexLeagueError::MathOverflow)?;
        season.remaining_monthly = month_prize;
        season.resolved = false;
        season.claimed = false;
        season.rescued = false;
        season.merkle_root = [0; 32];
        season.winner = Pubkey::default();
        season.expires_at = 0;
        season.bump = ctx.bumps.season;

        let reserved = daily_prize
            .checked_mul(30)
            .and_then(|v| v.checked_add(month_prize))
            .ok_or(IndexLeagueError::MathOverflow)?;
        ctx.accounts.vault_state.available_prize_funds = ctx.accounts
            .vault_state
            .available_prize_funds
            .checked_sub(reserved)
            .ok_or(IndexLeagueError::MathOverflow)?;
        ctx.accounts.vault_state.total_prize_pool = ctx.accounts
            .vault_state
            .total_prize_pool
            .checked_add(reserved)
            .ok_or(IndexLeagueError::MathOverflow)?;

        ctx.accounts.config.daily_prize = daily_prize;
        ctx.accounts.config.monthly_prize = month_prize;
        Ok(())
    }

    pub fn resolve_daily(
        ctx: Context<ResolveDaily>,
        season_id: u32,
        day_id: u32,
        merkle_root: [u8; 32],
        winner: Pubkey,
    ) -> Result<()> {
        require_keys_eq!(ctx.accounts.config.operator, ctx.accounts.operator.key(), IndexLeagueError::Unauthorized);
        validate_season_id(season_id)?;
        validate_day_id(day_id)?;
        require!(
            day_belongs_to_season(day_id, season_id),
            IndexLeagueError::InvalidDay
        );
        let now = Clock::get()?.unix_timestamp;
        require!(
            now >= daily_resolution_time(day_id, ctx.accounts.config.resolution_hour),
            IndexLeagueError::TooEarly
        );
        require!(!ctx.accounts.season.rescued, IndexLeagueError::SeasonRescued);

        let claim = &mut ctx.accounts.claim;
        require!(!claim.resolved, IndexLeagueError::AlreadyResolved);
        claim.period_id = day_id;
        claim.kind = 0;
        claim.merkle_root = merkle_root;
        claim.winner = winner;
        claim.prize_amount = ctx.accounts.season.daily_prize;
        claim.claimed = false;
        claim.resolved = true;
        claim.resolved_at = now;
        claim.expires_at = now + CLAIM_EXPIRY_SECONDS;
        Ok(())
    }

    pub fn resolve_season(
        ctx: Context<ResolveSeason>,
        season_id: u32,
        merkle_root: [u8; 32],
        winner: Pubkey,
    ) -> Result<()> {
        require_keys_eq!(ctx.accounts.config.operator, ctx.accounts.operator.key(), IndexLeagueError::Unauthorized);
        validate_season_id(season_id)?;
        require!(
            Clock::get()?.unix_timestamp
                >= season_resolution_time(season_id, ctx.accounts.config.resolution_hour),
            IndexLeagueError::TooEarly
        );
        require!(!ctx.accounts.season.rescued, IndexLeagueError::SeasonRescued);
        require!(!ctx.accounts.season.resolved, IndexLeagueError::AlreadyResolved);

        let season = &mut ctx.accounts.season;
        season.resolved = true;
        season.claimed = false;
        season.merkle_root = merkle_root;
        season.winner = winner;
        season.expires_at = Clock::get()?.unix_timestamp + CLAIM_EXPIRY_SECONDS;
        Ok(())
    }

    pub fn distribute_daily(ctx: Context<DistributeDaily>, day_id: u32) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let claim = &mut ctx.accounts.claim;
        require!(claim.resolved, IndexLeagueError::NotResolved);
        require!(!claim.claimed, IndexLeagueError::AlreadyClaimed);
        require!(now <= claim.expires_at, IndexLeagueError::ClaimExpired);
        require_keys_eq!(ctx.accounts.winner_ata.owner, claim.winner, IndexLeagueError::InvalidWinner);
        require_keys_eq!(ctx.accounts.winner_ata.mint, ctx.accounts.config.prize_mint, IndexLeagueError::InvalidMint);
        require_keys_eq!(ctx.accounts.vault.key(), ctx.accounts.config.vault, IndexLeagueError::InvalidVault);

        claim.claimed = true;
        transfer_from_vault(
            ctx.accounts.vault.to_account_info(),
            ctx.accounts.winner_ata.to_account_info(),
            ctx.accounts.vault_authority.to_account_info(),
            ctx.accounts.token_program.to_account_info(),
            ctx.bumps.vault_authority,
            claim.prize_amount,
        )?;

        let season = &mut ctx.accounts.season;
        season.remaining_daily = season
            .remaining_daily
            .checked_sub(claim.prize_amount)
            .ok_or(IndexLeagueError::MathOverflow)?;
        ctx.accounts.vault_state.total_prize_pool = ctx.accounts
            .vault_state
            .total_prize_pool
            .checked_sub(claim.prize_amount)
            .ok_or(IndexLeagueError::MathOverflow)?;
        ctx.accounts.vault_state.known_balance = ctx.accounts.vault.amount;
        msg!("daily prize distributed: day={} amount={}", day_id, claim.prize_amount);
        Ok(())
    }

    pub fn distribute_season(ctx: Context<DistributeSeason>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let season = &mut ctx.accounts.season;
        require!(season.resolved, IndexLeagueError::NotResolved);
        require!(!season.claimed, IndexLeagueError::AlreadyClaimed);
        require!(now <= season.expires_at, IndexLeagueError::ClaimExpired);
        require_keys_eq!(ctx.accounts.winner_ata.owner, season.winner, IndexLeagueError::InvalidWinner);
        require_keys_eq!(ctx.accounts.winner_ata.mint, ctx.accounts.config.prize_mint, IndexLeagueError::InvalidMint);
        require_keys_eq!(ctx.accounts.vault.key(), ctx.accounts.config.vault, IndexLeagueError::InvalidVault);

        season.claimed = true;
        transfer_from_vault(
            ctx.accounts.vault.to_account_info(),
            ctx.accounts.winner_ata.to_account_info(),
            ctx.accounts.vault_authority.to_account_info(),
            ctx.accounts.token_program.to_account_info(),
            ctx.bumps.vault_authority,
            season.monthly_prize,
        )?;

        season.remaining_monthly = 0;
        ctx.accounts.vault_state.total_prize_pool = ctx.accounts
            .vault_state
            .total_prize_pool
            .checked_sub(season.monthly_prize)
            .ok_or(IndexLeagueError::MathOverflow)?;
        ctx.accounts.vault_state.known_balance = ctx.accounts.vault.amount;
        Ok(())
    }

    pub fn claim_trustee_fees(ctx: Context<ClaimFees>) -> Result<()> {
        require_keys_eq!(ctx.accounts.config.trustee, ctx.accounts.signer.key(), IndexLeagueError::Unauthorized);
        claim_fee(ctx, false)
    }

    pub fn claim_operator_fees(ctx: Context<ClaimFees>) -> Result<()> {
        require_keys_eq!(ctx.accounts.config.operator, ctx.accounts.signer.key(), IndexLeagueError::Unauthorized);
        claim_fee(ctx, true)
    }

    pub fn rescue_season(ctx: Context<RescueSeason>, season_id: u32) -> Result<()> {
        validate_season_id(season_id)?;
        require!(
            Clock::get()?.unix_timestamp
                >= season_resolution_time(season_id, ctx.accounts.config.resolution_hour)
                    + CLAIM_EXPIRY_SECONDS,
            IndexLeagueError::TooEarly
        );
        let season = &mut ctx.accounts.season;
        require!(!season.rescued, IndexLeagueError::AlreadyClaimed);
        let remaining = season.remaining_daily
            .checked_add(season.remaining_monthly)
            .ok_or(IndexLeagueError::MathOverflow)?;
        season.rescued = true;
        season.remaining_daily = 0;
        season.remaining_monthly = 0;
        ctx.accounts.vault_state.total_prize_pool = ctx.accounts
            .vault_state
            .total_prize_pool
            .checked_sub(remaining)
            .ok_or(IndexLeagueError::MathOverflow)?;
        ctx.accounts.vault_state.available_prize_funds = ctx.accounts
            .vault_state
            .available_prize_funds
            .checked_add(remaining)
            .ok_or(IndexLeagueError::MathOverflow)?;
        Ok(())
    }
}

fn transfer_from_vault<'info>(
    from: AccountInfo<'info>,
    to: AccountInfo<'info>,
    authority: AccountInfo<'info>,
    token_program: AccountInfo<'info>,
    bump: u8,
    amount: u64,
) -> Result<()> {
    let signer_seeds: &[&[u8]] = &[b"vault-authority", &[bump]];
    token::transfer(
        CpiContext::new_with_signer(
            token_program,
            Transfer { from, to, authority },
            &[signer_seeds],
        ),
        amount,
    )
    .map_err(Into::into)
}

fn claim_fee(ctx: Context<ClaimFees>, operator: bool) -> Result<()> {
    let pending = if operator {
        ctx.accounts.vault_state.operator_fee_pending
    } else {
        ctx.accounts.vault_state.trustee_fee_pending
    };
    require!(pending > 0, IndexLeagueError::InsufficientFunds);
    require_keys_eq!(
        ctx.accounts.recipient.mint,
        ctx.accounts.config.prize_mint,
        IndexLeagueError::InvalidMint
    );
    let recipient = ctx.accounts.recipient.to_account_info();

    transfer_from_vault(
        ctx.accounts.vault.to_account_info(),
        recipient,
        ctx.accounts.vault_authority.to_account_info(),
        ctx.accounts.token_program.to_account_info(),
        ctx.bumps.vault_authority,
        pending,
    )?;

    if operator {
        ctx.accounts.vault_state.operator_fee_pending = 0;
    } else {
        ctx.accounts.vault_state.trustee_fee_pending = 0;
    }
    ctx.accounts.vault_state.known_balance = ctx.accounts.vault.amount;
    Ok(())
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = admin, space = 8 + VaultState::INIT_SPACE, seeds = [b"vault-state"], bump)]
    pub vault_state: Account<'info, VaultState>,
    /// CHECK: PDA used as vault authority
    #[account(seeds = [b"vault-authority"], bump)]
    pub vault_authority: UncheckedAccount<'info>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateTrustee<'info> {
    #[account(mut)]
    pub config: Account<'info, Config>,
    pub admin: Option<Signer<'info>>,
    pub old_trustee: Option<Signer<'info>>,
}

#[derive(Accounts)]
pub struct UpdateOperator<'info> {
    #[account(mut, has_one = admin)]
    pub config: Account<'info, Config>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct UpdateResolutionHour<'info> {
    #[account(mut, has_one = admin)]
    pub config: Account<'info, Config>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct SyncTreasury<'info> {
    #[account(mut, has_one = vault)]
    pub vault_state: Account<'info, VaultState>,
    pub vault: Account<'info, TokenAccount>,
}

#[derive(Accounts)]
#[instruction(season_id: u32)]
pub struct AllocateSeason<'info> {
    #[account(mut, has_one = trustee)]
    pub config: Account<'info, Config>,
    pub trustee: Signer<'info>,
    #[account(
        init,
        payer = trustee,
        space = 8 + Season::INIT_SPACE,
        seeds = [b"season", &season_id.to_le_bytes()],
        bump
    )]
    pub season: Account<'info, Season>,
    #[account(mut, has_one = vault)]
    pub vault_state: Account<'info, VaultState>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(season_id: u32, day_id: u32)]
pub struct ResolveDaily<'info> {
    #[account(has_one = operator)]
    pub config: Account<'info, Config>,
    pub operator: Signer<'info>,
    #[account(
        seeds = [b"season", &season_id.to_le_bytes()],
        bump = season.bump
    )]
    pub season: Account<'info, Season>,
    #[account(
        init,
        payer = operator,
        space = 8 + PrizeClaim::INIT_SPACE,
        seeds = [b"daily", &day_id.to_le_bytes()],
        bump
    )]
    pub claim: Account<'info, PrizeClaim>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(season_id: u32)]
pub struct ResolveSeason<'info> {
    #[account(has_one = operator)]
    pub config: Account<'info, Config>,
    pub operator: Signer<'info>,
    #[account(
        mut,
        seeds = [b"season", &season_id.to_le_bytes()],
        bump = season.bump
    )]
    pub season: Account<'info, Season>,
}

#[derive(Accounts)]
#[instruction(day_id: u32)]
pub struct DistributeDaily<'info> {
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        mut,
        seeds = [b"season", &get_season_id(day_id).to_le_bytes()],
        bump = season.bump
    )]
    pub season: Account<'info, Season>,
    #[account(
        mut,
        seeds = [b"daily", &day_id.to_le_bytes()],
        bump
    )]
    pub claim: Account<'info, PrizeClaim>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    /// CHECK: PDA used as vault authority
    #[account(seeds = [b"vault-authority"], bump)]
    pub vault_authority: UncheckedAccount<'info>,
    #[account(mut)]
    pub winner_ata: Account<'info, TokenAccount>,
    #[account(mut)]
    #[account(mut, has_one = vault)]
    pub vault_state: Account<'info, VaultState>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(season_id: u32)]
pub struct DistributeSeason<'info> {
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        mut,
        seeds = [b"season", &season_id.to_le_bytes()],
        bump = season.bump
    )]
    pub season: Account<'info, Season>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    /// CHECK: PDA used as vault authority
    #[account(seeds = [b"vault-authority"], bump)]
    pub vault_authority: UncheckedAccount<'info>,
    #[account(mut)]
    pub winner_ata: Account<'info, TokenAccount>,
    #[account(mut)]
    #[account(mut, has_one = vault)]
    pub vault_state: Account<'info, VaultState>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct ClaimFees<'info> {
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub vault_state: Account<'info, VaultState>,
    #[account(mut)]
    pub vault: Account<'info, TokenAccount>,
    /// CHECK: PDA used as vault authority
    #[account(seeds = [b"vault-authority"], bump)]
    pub vault_authority: UncheckedAccount<'info>,
    #[account(mut)]
    pub recipient: Account<'info, TokenAccount>,
    pub signer: Signer<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(season_id: u32)]
pub struct RescueSeason<'info> {
    #[account(mut, has_one = vault)]
    pub vault_state: Account<'info, VaultState>,
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, seeds = [b"season", &season_id.to_le_bytes()], bump = season.bump)]
    pub season: Account<'info, Season>,
    #[account(has_one = operator)]
    pub config: Account<'info, Config>,
    pub operator: Signer<'info>,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub trustee: Pubkey,
    pub operator: Pubkey,
    pub prize_mint: Pubkey,
    pub vault: Pubkey,
    pub resolution_hour: u16,
    pub daily_prize: u64,
    pub monthly_prize: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct VaultState {
    pub vault: Pubkey,
    pub known_balance: u64,
    pub available_prize_funds: u64,
    pub total_prize_pool: u64,
    pub trustee_fee_pending: u64,
    pub operator_fee_pending: u64,
}

#[account]
#[derive(InitSpace)]
pub struct Season {
    pub season_id: u32,
    pub daily_prize: u64,
    pub monthly_prize: u64,
    pub remaining_daily: u64,
    pub remaining_monthly: u64,
    pub resolved: bool,
    pub claimed: bool,
    pub rescued: bool,
    pub merkle_root: [u8; 32],
    pub winner: Pubkey,
    pub expires_at: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct PrizeClaim {
    pub period_id: u32,
    pub kind: u8,
    pub merkle_root: [u8; 32],
    pub winner: Pubkey,
    pub prize_amount: u64,
    pub claimed: bool,
    pub resolved: bool,
    pub resolved_at: i64,
    pub expires_at: i64,
}

#[error_code]
pub enum IndexLeagueError {
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Invalid mint")]
    InvalidMint,
    #[msg("Invalid vault")]
    InvalidVault,
    #[msg("Invalid winner")]
    InvalidWinner,
    #[msg("Invalid recipient")]
    InvalidRecipient,
    #[msg("Invalid time")]
    InvalidTime,
    #[msg("Invalid allocation")]
    InvalidAllocation,
    #[msg("Invalid season")]
    InvalidSeason,
    #[msg("Invalid day")]
    InvalidDay,
    #[msg("Resolution is too early")]
    TooEarly,
    #[msg("Season has been rescued")]
    SeasonRescued,
    #[msg("Already resolved")]
    AlreadyResolved,
    #[msg("Not resolved")]
    NotResolved,
    #[msg("Already claimed")]
    AlreadyClaimed,
    #[msg("Claim expired")]
    ClaimExpired,
    #[msg("Insufficient funds")]
    InsufficientFunds,
    #[msg("Arithmetic overflow")]
    MathOverflow,
}

fn validate_season_id(season_id: u32) -> Result<()> {
    let year = season_id / 100;
    let month = season_id % 100;
    require!(
        year >= 2020 && year <= 9999 && month >= 1 && month <= 12,
        IndexLeagueError::InvalidSeason
    );
    Ok(())
}

fn validate_day_id(day_id: u32) -> Result<()> {
    let year = day_id / 10000;
    let month = (day_id / 100) % 100;
    let day = day_id % 100;
    require!(
        year >= 2020 && year <= 9999 && month >= 1 && month <= 12 && day >= 1 && day <= 31,
        IndexLeagueError::InvalidDay
    );
    let timestamp = date_to_unix(year as i64, month as i64, day as i64);
    require!(timestamp.is_some(), IndexLeagueError::InvalidDay);
    Ok(())
}

fn day_belongs_to_season(day_id: u32, season_id: u32) -> bool {
    day_id / 100 == season_id
}

fn get_season_id(day_id: u32) -> u32 {
    day_id / 100
}

fn daily_resolution_time(day_id: u32, resolution_hour: u16) -> i64 {
    let year = day_id / 10000;
    let month = (day_id / 100) % 100;
    let day = day_id % 100;
    date_to_unix(year as i64, month as i64, day as i64)
        .map(|timestamp| timestamp + 86400 + resolution_hour as i64)
        .unwrap_or(i64::MAX)
}

fn season_resolution_time(season_id: u32, resolution_hour: u16) -> i64 {
    let year = season_id / 100;
    let month = season_id % 100;
    let (next_year, next_month) = if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    };
    date_to_unix(next_year as i64, next_month as i64, 1)
        .map(|timestamp| timestamp + resolution_hour as i64)
        .unwrap_or(i64::MAX)
}

fn unix_to_date(timestamp: i64) -> (i64, i64, i64) {
    // The civil_from_days algorithm is used to convert the Unix timestamp to a date.
    let z = timestamp.div_euclid(86400) + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let mut year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = mp + if mp < 10 { 3 } else { -9 };
    if month <= 2 {
        year += 1;
    }
    (year, month, day)
}

fn date_to_unix(year: i64, month: i64, day: i64) -> Option<i64> {
    if year < 1970 || year > 9999 || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let mut y = year;
    y -= if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = month + if month > 2 { -3 } else { 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    let timestamp = days * 86400;
    let (actual_year, actual_month, actual_day) = unix_to_date(timestamp);
    if actual_year == year && actual_month == month && actual_day == day {
        Some(timestamp)
    } else {
        None
    }
}
