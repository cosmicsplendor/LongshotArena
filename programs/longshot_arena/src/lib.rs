use anchor_lang::prelude::*;
use anchor_spl::associated_token::{
    self, get_associated_token_address_with_program_id, AssociatedToken,
};
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

pub mod errors;
pub mod state;

use errors::LongshotError;
use state::*;

declare_id!("488uxezA24pJ4ziYEzrN5t1WFVDmUg3kvmJywo2B3hbB");

#[program]
pub mod longshot_arena {
    use super::*;

    pub fn initialize(
        ctx: Context<Initialize>,
        operator: Pubkey,
        genesis_timestamp: Option<i64>,
    ) -> Result<()> {
        require!(
            operator != Pubkey::default(),
            LongshotError::InvalidAuthority
        );

        let now = Clock::get()?.unix_timestamp;
        let genesis = genesis_timestamp.unwrap_or(now);
        require!(genesis > 0, LongshotError::InvalidGenesisTimestamp);

        let config = &mut ctx.accounts.config;
        config.admin = ctx.accounts.admin.key();
        config.operator = operator;
        config.payout_mint = ctx.accounts.payout_mint.key();
        config.genesis_timestamp = genesis;
        config.daily_prize = 0;
        config.season_prize = 0;
        config.pending_prize = 0;
        config.last_resolved_day = -1;
        config.last_resolved_season = 0;
        config.bump = ctx.bumps.config;

        emit!(ConfigInitialized {
            admin: config.admin,
            operator: config.operator,
            payout_mint: config.payout_mint,
            genesis_timestamp: config.genesis_timestamp,
        });

        Ok(())
    }

    pub fn update_admin_config(
        ctx: Context<AdminUpdate>,
        new_admin: Option<Pubkey>,
        new_operator: Option<Pubkey>,
        daily_prize: Option<u64>,
        season_prize: Option<u64>,
    ) -> Result<()> {
        let config = &mut ctx.accounts.config;

        if let Some(admin) = new_admin {
            require!(admin != Pubkey::default(), LongshotError::InvalidAuthority);
            config.admin = admin;
        }
        if let Some(operator) = new_operator {
            require!(
                operator != Pubkey::default(),
                LongshotError::InvalidAuthority
            );
            config.operator = operator;
        }
        if let Some(prize) = daily_prize {
            config.daily_prize = prize;
        }
        if let Some(prize) = season_prize {
            config.season_prize = prize;
        }

        emit!(ConfigUpdated {
            admin: config.admin,
            operator: config.operator,
            payout_mint: config.payout_mint,
            daily_prize: config.daily_prize,
            season_prize: config.season_prize,
        });

        Ok(())
    }

    pub fn set_payout_mint(ctx: Context<SetPayoutMint>) -> Result<()> {
        let config = &mut ctx.accounts.config;
        require!(
            config.pending_prize == 0,
            LongshotError::HasPendingPrizes
        );
        config.payout_mint = ctx.accounts.new_mint.key();

        emit!(ConfigUpdated {
            admin: config.admin,
            operator: config.operator,
            payout_mint: config.payout_mint,
            daily_prize: config.daily_prize,
            season_prize: config.season_prize,
        });

        Ok(())
    }

    pub fn update_operator(ctx: Context<OperatorUpdate>, new_operator: Pubkey) -> Result<()> {
        require!(
            new_operator != Pubkey::default(),
            LongshotError::InvalidAuthority
        );
        let config = &mut ctx.accounts.config;
        config.operator = new_operator;

        emit!(ConfigUpdated {
            admin: config.admin,
            operator: config.operator,
            payout_mint: config.payout_mint,
            daily_prize: config.daily_prize,
            season_prize: config.season_prize,
        });

        Ok(())
    }

    pub fn resolve_daily(
        ctx: Context<ResolveDaily>,
        day_id: u64,
        merkle_root: [u8; 32],
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let config_info = ctx.accounts.config.to_account_info();
        let config = &mut ctx.accounts.config;

        let (current_day_id, _, _) = Config::time_coords(now, config.genesis_timestamp)?;

        if (day_id as i64) <= config.last_resolved_day {
            return err!(LongshotError::AlreadyResolved);
        }
        if day_id >= current_day_id {
            return err!(LongshotError::DayNotPassed);
        }

        let expected_day = (config.last_resolved_day + 1) as u64;
        require!(
            day_id == expected_day,
            LongshotError::PreviousDayNotResolved
        );

        let day_season = (day_id / DAYS_PER_SEASON) + 1;
        require!(
            config.last_resolved_season >= day_season - 1,
            LongshotError::PreviousSeasonNotResolved
        );

        let winner_key = ctx.accounts.winner.key();
        let (amount, prize_distributed) = settle_prize(
            config,
            config_info,
            &ctx.accounts.operator,
            &ctx.accounts.vault,
            &ctx.accounts.payout_mint,
            &ctx.accounts.winner,
            ctx.accounts.winner_ata.as_ref(),
            &ctx.accounts.token_program,
            &ctx.accounts.associated_token_program,
            &ctx.accounts.system_program,
            config.daily_prize,
        )?;

        config.last_resolved_day = day_id as i64;

        let resolution = &mut ctx.accounts.resolution;
        resolution.day_id = day_id;
        resolution.winner = winner_key;
        resolution.amount = amount;
        resolution.prize_distributed = prize_distributed;
        resolution.merkle_root = merkle_root;
        resolution.resolved_at = now;
        resolution.bump = ctx.bumps.resolution;

        emit!(DailyResolved {
            day_id,
            winner: winner_key,
            amount,
            prize_distributed,
            merkle_root,
        });

        Ok(())
    }

    pub fn resolve_monthly(
        ctx: Context<ResolveMonthly>,
        season: u64,
        merkle_root: [u8; 32],
    ) -> Result<()> {
        require!(season >= 1, LongshotError::InvalidSeason);

        let now = Clock::get()?.unix_timestamp;
        let config_info = ctx.accounts.config.to_account_info();
        let config = &mut ctx.accounts.config;

        let (_, _, current_season) = Config::time_coords(now, config.genesis_timestamp)?;

        if season <= config.last_resolved_season {
            return err!(LongshotError::AlreadyResolved);
        }
        if season >= current_season {
            return err!(LongshotError::SeasonNotPassed);
        }

        require!(
            season == config.last_resolved_season + 1,
            LongshotError::PreviousSeasonNotResolved
        );

        let last_day_of_season = season
            .checked_mul(DAYS_PER_SEASON)
            .and_then(|d| d.checked_sub(1))
            .ok_or(LongshotError::MathOverflow)?;
        require!(
            config.last_resolved_day >= last_day_of_season as i64,
            LongshotError::PreviousDayNotResolved
        );

        let winner_key = ctx.accounts.winner.key();
        let (amount, prize_distributed) = settle_prize(
            config,
            config_info,
            &ctx.accounts.operator,
            &ctx.accounts.vault,
            &ctx.accounts.payout_mint,
            &ctx.accounts.winner,
            ctx.accounts.winner_ata.as_ref(),
            &ctx.accounts.token_program,
            &ctx.accounts.associated_token_program,
            &ctx.accounts.system_program,
            config.season_prize,
        )?;

        config.last_resolved_season = season;

        let resolution = &mut ctx.accounts.resolution;
        resolution.season = season;
        resolution.winner = winner_key;
        resolution.amount = amount;
        resolution.prize_distributed = prize_distributed;
        resolution.merkle_root = merkle_root;
        resolution.resolved_at = now;
        resolution.bump = ctx.bumps.resolution;

        emit!(MonthlyResolved {
            season,
            winner: winner_key,
            amount,
            prize_distributed,
            merkle_root,
        });

        Ok(())
    }

    pub fn pay_pending_daily(ctx: Context<PayPendingDaily>, day_id: u64) -> Result<()> {
        let config_info = ctx.accounts.config.to_account_info();
        let config = &mut ctx.accounts.config;
        let resolution = &mut ctx.accounts.resolution;

        let amount = settle_pending_payout(
            config,
            config_info,
            resolution.winner,
            resolution.amount,
            &mut resolution.prize_distributed,
            &ctx.accounts.payer,
            &ctx.accounts.vault,
            &ctx.accounts.payout_mint,
            &ctx.accounts.winner,
            &ctx.accounts.winner_ata,
            &ctx.accounts.token_program,
            &ctx.accounts.associated_token_program,
            &ctx.accounts.system_program,
        )?;

        emit!(PendingPrizePaid {
            is_monthly: false,
            period_id: day_id,
            winner: resolution.winner,
            amount,
        });

        Ok(())
    }

    pub fn pay_pending_monthly(ctx: Context<PayPendingMonthly>, season: u64) -> Result<()> {
        let config_info = ctx.accounts.config.to_account_info();
        let config = &mut ctx.accounts.config;
        let resolution = &mut ctx.accounts.resolution;

        let amount = settle_pending_payout(
            config,
            config_info,
            resolution.winner,
            resolution.amount,
            &mut resolution.prize_distributed,
            &ctx.accounts.payer,
            &ctx.accounts.vault,
            &ctx.accounts.payout_mint,
            &ctx.accounts.winner,
            &ctx.accounts.winner_ata,
            &ctx.accounts.token_program,
            &ctx.accounts.associated_token_program,
            &ctx.accounts.system_program,
        )?;

        emit!(PendingPrizePaid {
            is_monthly: true,
            period_id: season,
            winner: resolution.winner,
            amount,
        });

        Ok(())
    }

    pub fn close_daily_resolution(ctx: Context<CloseDailyResolution>, day_id: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let resolution = &ctx.accounts.resolution;
        require!(
            resolution.prize_distributed,
            LongshotError::PrizeNotDistributed
        );
        require!(
            now >= resolution
                .resolved_at
                .checked_add(ATTESTATION_PERIOD_SECONDS)
                .ok_or(LongshotError::MathOverflow)?,
            LongshotError::AttestationPeriodNotExpired
        );

        emit!(ResolutionClosed {
            is_monthly: false,
            period_id: day_id,
        });

        Ok(())
    }

    pub fn close_monthly_resolution(
        ctx: Context<CloseMonthlyResolution>,
        season: u64,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let resolution = &ctx.accounts.resolution;
        require!(
            resolution.prize_distributed,
            LongshotError::PrizeNotDistributed
        );
        require!(
            now >= resolution
                .resolved_at
                .checked_add(ATTESTATION_PERIOD_SECONDS)
                .ok_or(LongshotError::MathOverflow)?,
            LongshotError::AttestationPeriodNotExpired
        );

        emit!(ResolutionClosed {
            is_monthly: true,
            period_id: season,
        });

        Ok(())
    }

    pub fn get_game_state(ctx: Context<GetGameState>) -> Result<GameStateView> {
        let now = Clock::get()?.unix_timestamp;
        ctx.accounts
            .config
            .compute_game_state(now, ctx.accounts.vault.amount)
    }
}

#[allow(clippy::too_many_arguments)]
fn settle_prize<'info>(
    config: &mut Account<'info, Config>,
    config_info: AccountInfo<'info>,
    payer: &Signer<'info>,
    vault: &InterfaceAccount<'info, TokenAccount>,
    payout_mint: &InterfaceAccount<'info, Mint>,
    winner: &UncheckedAccount<'info>,
    winner_ata: Option<&UncheckedAccount<'info>>,
    token_program: &Interface<'info, TokenInterface>,
    associated_token_program: &Program<'info, AssociatedToken>,
    system_program: &Program<'info, System>,
    configured_prize: u64,
) -> Result<(u64, bool)> {
    if winner.key() == Pubkey::default() {
        return Ok((0, true));
    }

    let available = vault.amount.saturating_sub(config.pending_prize);
    let prize = configured_prize.min(available);
    if prize == 0 {
        return Ok((0, true));
    }

    if let Some(ata_info) = winner_ata {
        distribute_to_winner(
            config.bump,
            config_info,
            payer,
            vault,
            payout_mint,
            winner,
            ata_info,
            token_program,
            associated_token_program,
            system_program,
            prize,
        )?;
        Ok((prize, true))
    } else {
        config.pending_prize = config
            .pending_prize
            .checked_add(prize)
            .ok_or(LongshotError::MathOverflow)?;
        Ok((prize, false))
    }
}

#[allow(clippy::too_many_arguments)]
fn settle_pending_payout<'info>(
    config: &mut Account<'info, Config>,
    config_info: AccountInfo<'info>,
    winner_key: Pubkey,
    amount: u64,
    prize_distributed: &mut bool,
    payer: &Signer<'info>,
    vault: &InterfaceAccount<'info, TokenAccount>,
    payout_mint: &InterfaceAccount<'info, Mint>,
    winner: &UncheckedAccount<'info>,
    winner_ata: &UncheckedAccount<'info>,
    token_program: &Interface<'info, TokenInterface>,
    associated_token_program: &Program<'info, AssociatedToken>,
    system_program: &Program<'info, System>,
) -> Result<u64> {
    require!(!*prize_distributed, LongshotError::AlreadyClaimed);
    require!(
        winner_key != Pubkey::default() && amount > 0,
        LongshotError::NothingToClaim
    );

    distribute_to_winner(
        config.bump,
        config_info,
        payer,
        vault,
        payout_mint,
        winner,
        winner_ata,
        token_program,
        associated_token_program,
        system_program,
        amount,
    )?;

    config.pending_prize = config
        .pending_prize
        .checked_sub(amount)
        .ok_or(LongshotError::MathOverflow)?;
    *prize_distributed = true;

    Ok(amount)
}

#[allow(clippy::too_many_arguments)]
fn distribute_to_winner<'info>(
    config_bump: u8,
    config_info: AccountInfo<'info>,
    payer: &Signer<'info>,
    vault: &InterfaceAccount<'info, TokenAccount>,
    payout_mint: &InterfaceAccount<'info, Mint>,
    winner: &UncheckedAccount<'info>,
    winner_ata: &UncheckedAccount<'info>,
    token_program: &Interface<'info, TokenInterface>,
    associated_token_program: &Program<'info, AssociatedToken>,
    system_program: &Program<'info, System>,
    amount: u64,
) -> Result<()> {
    let expected_ata = get_associated_token_address_with_program_id(
        &winner.key(),
        &payout_mint.key(),
        &token_program.key(),
    );
    require_keys_eq!(
        winner_ata.key(),
        expected_ata,
        LongshotError::InvalidWinnerAta
    );
    require!(winner_ata.is_writable, LongshotError::InvalidWinnerAta);

    if winner_ata.data_is_empty() {
        associated_token::create_idempotent(CpiContext::new(
            associated_token_program.key(),
            associated_token::Create {
                payer: payer.to_account_info(),
                associated_token: winner_ata.to_account_info(),
                authority: winner.to_account_info(),
                mint: payout_mint.to_account_info(),
                system_program: system_program.to_account_info(),
                token_program: token_program.to_account_info(),
            },
        ))?;
    }

    let signer_seeds: &[&[&[u8]]] = &[&[b"config", &[config_bump]]];
    token_interface::transfer_checked(
        CpiContext::new_with_signer(
            token_program.key(),
            TransferChecked {
                from: vault.to_account_info(),
                mint: payout_mint.to_account_info(),
                to: winner_ata.to_account_info(),
                authority: config_info,
            },
            signer_seeds,
        ),
        amount,
        payout_mint.decimals,
    )
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        init,
        payer = admin,
        space = 8 + Config::INIT_SPACE,
        seeds = [b"config"],
        bump,
    )]
    pub config: Account<'info, Config>,
    pub payout_mint: InterfaceAccount<'info, Mint>,
    #[account(
        init_if_needed,
        payer = admin,
        associated_token::mint = payout_mint,
        associated_token::authority = config,
        associated_token::token_program = token_program,
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminUpdate<'info> {
    pub admin: Signer<'info>,
    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
        has_one = admin @ LongshotError::Unauthorized,
    )]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
pub struct SetPayoutMint<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
        has_one = admin @ LongshotError::Unauthorized,
    )]
    pub config: Account<'info, Config>,
    pub new_mint: InterfaceAccount<'info, Mint>,
    #[account(
        init_if_needed,
        payer = admin,
        associated_token::mint = new_mint,
        associated_token::authority = config,
        associated_token::token_program = token_program,
    )]
    pub new_vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct OperatorUpdate<'info> {
    pub operator: Signer<'info>,
    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
        has_one = operator @ LongshotError::Unauthorized,
    )]
    pub config: Account<'info, Config>,
}

#[derive(Accounts)]
#[instruction(day_id: u64)]
pub struct ResolveDaily<'info> {
    #[account(mut)]
    pub operator: Signer<'info>,
    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
        has_one = operator @ LongshotError::Unauthorized,
        has_one = payout_mint,
    )]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = operator,
        space = 8 + DailyResolution::INIT_SPACE,
        seeds = [b"daily", day_id.to_le_bytes().as_ref()],
        bump,
    )]
    pub resolution: Account<'info, DailyResolution>,
    pub payout_mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        associated_token::mint = payout_mint,
        associated_token::authority = config,
        associated_token::token_program = token_program,
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: Winner wallet pubkey (may be Pubkey::default() for null winner).
    pub winner: UncheckedAccount<'info>,
    /// CHECK: Verified against winner's canonical ATA inside distribute_to_winner when provided.
    #[account(mut)]
    pub winner_ata: Option<UncheckedAccount<'info>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(season: u64)]
pub struct ResolveMonthly<'info> {
    #[account(mut)]
    pub operator: Signer<'info>,
    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
        has_one = operator @ LongshotError::Unauthorized,
        has_one = payout_mint,
    )]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = operator,
        space = 8 + MonthlyResolution::INIT_SPACE,
        seeds = [b"monthly", season.to_le_bytes().as_ref()],
        bump,
    )]
    pub resolution: Account<'info, MonthlyResolution>,
    pub payout_mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        associated_token::mint = payout_mint,
        associated_token::authority = config,
        associated_token::token_program = token_program,
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: Winner wallet pubkey (may be Pubkey::default() for null winner).
    pub winner: UncheckedAccount<'info>,
    /// CHECK: Verified against winner's canonical ATA inside distribute_to_winner when provided.
    #[account(mut)]
    pub winner_ata: Option<UncheckedAccount<'info>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(day_id: u64)]
pub struct PayPendingDaily<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
        has_one = payout_mint,
    )]
    pub config: Account<'info, Config>,
    #[account(
        mut,
        seeds = [b"daily", day_id.to_le_bytes().as_ref()],
        bump = resolution.bump,
        has_one = winner,
    )]
    pub resolution: Account<'info, DailyResolution>,
    pub payout_mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        associated_token::mint = payout_mint,
        associated_token::authority = config,
        associated_token::token_program = token_program,
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: Matches resolution.winner via has_one.
    pub winner: UncheckedAccount<'info>,
    /// CHECK: Verified against winner's canonical ATA inside distribute_to_winner.
    #[account(mut)]
    pub winner_ata: UncheckedAccount<'info>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(season: u64)]
pub struct PayPendingMonthly<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
        has_one = payout_mint,
    )]
    pub config: Account<'info, Config>,
    #[account(
        mut,
        seeds = [b"monthly", season.to_le_bytes().as_ref()],
        bump = resolution.bump,
        has_one = winner,
    )]
    pub resolution: Account<'info, MonthlyResolution>,
    pub payout_mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        associated_token::mint = payout_mint,
        associated_token::authority = config,
        associated_token::token_program = token_program,
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: Matches resolution.winner via has_one.
    pub winner: UncheckedAccount<'info>,
    /// CHECK: Verified against winner's canonical ATA inside distribute_to_winner.
    #[account(mut)]
    pub winner_ata: UncheckedAccount<'info>,
    pub token_program: Interface<'info, TokenInterface>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(day_id: u64)]
pub struct CloseDailyResolution<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        seeds = [b"config"],
        bump = config.bump,
        has_one = admin @ LongshotError::Unauthorized,
    )]
    pub config: Account<'info, Config>,
    #[account(
        mut,
        close = admin,
        seeds = [b"daily", day_id.to_le_bytes().as_ref()],
        bump = resolution.bump,
    )]
    pub resolution: Account<'info, DailyResolution>,
}

#[derive(Accounts)]
#[instruction(season: u64)]
pub struct CloseMonthlyResolution<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        seeds = [b"config"],
        bump = config.bump,
        has_one = admin @ LongshotError::Unauthorized,
    )]
    pub config: Account<'info, Config>,
    #[account(
        mut,
        close = admin,
        seeds = [b"monthly", season.to_le_bytes().as_ref()],
        bump = resolution.bump,
    )]
    pub resolution: Account<'info, MonthlyResolution>,
}

#[derive(Accounts)]
pub struct GetGameState<'info> {
    #[account(
        seeds = [b"config"],
        bump = config.bump,
        has_one = payout_mint,
    )]
    pub config: Account<'info, Config>,
    pub payout_mint: InterfaceAccount<'info, Mint>,
    #[account(
        associated_token::mint = payout_mint,
        associated_token::authority = config,
        associated_token::token_program = token_program,
    )]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
}
