use anchor_lang::{
    prelude::{AccountDeserialize, AnchorDeserialize, Pubkey},
    InstructionData, ToAccountMetas,
};
use litesvm::LiteSVM;
use solana_address::Address;
use solana_clock::Clock;
use solana_instruction::{AccountMeta as SdkAccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_message::Message;
use solana_program_pack::Pack;
use solana_signer::Signer;
use solana_system_interface::instruction as system_ix;
use solana_transaction::Transaction;
use spl_associated_token_account_interface::{
    address::get_associated_token_address_with_program_id, program::ID as ATA_PROGRAM_ID,
};
use spl_token_interface::state::{Account as TokenAccountState, Mint};

use longshot_arena::{
    accounts as program_accounts, errors::LongshotError, instruction as program_ix,
    state::{
        Config, DailyResolution, GameStateView, MonthlyResolution, ATTESTATION_PERIOD_SECONDS,
        DAYS_PER_SEASON, SECONDS_PER_DAY,
    },
};

fn assert_custom_err<T: std::fmt::Debug>(res: Result<T, String>, err: LongshotError) {
    let code = u32::from(err);
    let expected = format!("Custom({code})");
    let actual = res.expect_err("expected failure");
    assert!(
        actual.contains(&expected),
        "expected {expected}, got {actual}"
    );
}

fn to_pk(addr: Address) -> Pubkey {
    Pubkey::new_from_array(addr.to_bytes())
}

fn to_addr(pk: Pubkey) -> Address {
    Address::new_from_array(pk.to_bytes())
}

fn program_id() -> Address {
    to_addr(longshot_arena::ID)
}

fn convert_metas(metas: Vec<anchor_lang::prelude::AccountMeta>) -> Vec<SdkAccountMeta> {
    metas
        .into_iter()
        .map(|m| SdkAccountMeta {
            pubkey: to_addr(m.pubkey),
            is_signer: m.is_signer,
            is_writable: m.is_writable,
        })
        .collect()
}

fn anchor_ix(accounts: impl ToAccountMetas, data: impl InstructionData) -> Instruction {
    Instruction {
        program_id: program_id(),
        accounts: convert_metas(accounts.to_account_metas(None)),
        data: data.data(),
    }
}

fn pda(seeds: &[&[u8]]) -> Address {
    Address::find_program_address(seeds, &program_id()).0
}

fn config_pda() -> Address {
    pda(&[b"config"])
}

fn daily_pda(day_id: u64) -> Address {
    pda(&[b"daily", &day_id.to_le_bytes()])
}

fn monthly_pda(season: u64) -> Address {
    pda(&[b"monthly", &season.to_le_bytes()])
}

fn ata_of(wallet: Address, mint: Address) -> Address {
    get_associated_token_address_with_program_id(&wallet, &mint, &spl_token_interface::ID)
}

struct TestEnv {
    svm: LiteSVM,
    admin: Keypair,
    operator: Keypair,
    mint: Address,
    mint_authority: Keypair,
}

impl TestEnv {
    fn new(genesis: i64) -> Self {
        let mut svm = LiteSVM::new();
        let so_path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../target/deploy/longshot_arena.so"
        );
        svm.add_program_from_file(program_id(), so_path)
            .expect("load compiled program .so (run `anchor build` first)");

        let mut clock = svm.get_sysvar::<Clock>();
        clock.unix_timestamp = genesis;
        svm.set_sysvar::<Clock>(&clock);

        let admin = Keypair::new();
        let operator = Keypair::new();
        let mint_authority = Keypair::new();
        svm.airdrop(&admin.pubkey(), 10_000_000_000).unwrap();
        svm.airdrop(&operator.pubkey(), 10_000_000_000).unwrap();
        svm.airdrop(&mint_authority.pubkey(), 10_000_000_000)
            .unwrap();

        let mint = create_mint(&mut svm, &mint_authority, 6);

        Self {
            svm,
            admin,
            operator,
            mint,
            mint_authority,
        }
    }

    fn warp_to(&mut self, ts: i64) {
        let mut clock = self.svm.get_sysvar::<Clock>();
        clock.unix_timestamp = ts;
        self.svm.set_sysvar::<Clock>(&clock);
    }

    fn send(&mut self, ixs: &[Instruction], payer: &Keypair, signers: &[&Keypair]) -> Result<(), String> {
        self.svm.expire_blockhash();
        let msg = Message::new(ixs, Some(&payer.pubkey()));
        let tx = Transaction::new(signers, msg, self.svm.latest_blockhash());
        self.svm
            .send_transaction(tx)
            .map(|_| ())
            .map_err(|e| format!("{:?}", e.err))
    }

    fn initialize(&mut self, genesis_override: Option<i64>) -> Result<(), String> {
        let config = config_pda();
        let vault = ata_of(config, self.mint);
        let ix = anchor_ix(
            program_accounts::Initialize {
                admin: to_pk(self.admin.pubkey()),
                config: to_pk(config),
                payout_mint: to_pk(self.mint),
                vault: to_pk(vault),
                token_program: to_pk(spl_token_interface::ID),
                associated_token_program: to_pk(ATA_PROGRAM_ID),
                system_program: to_pk(solana_system_interface::program::ID),
            },
            program_ix::Initialize {
                operator: to_pk(self.operator.pubkey()),
                genesis_timestamp: genesis_override,
            },
        );
        let admin = self.admin.insecure_clone();
        self.send(&[ix], &admin, &[&admin])
    }

    fn update_admin_config(
        &mut self,
        signer: &Keypair,
        new_admin: Option<Pubkey>,
        new_operator: Option<Pubkey>,
        daily_prize: Option<u64>,
        season_prize: Option<u64>,
    ) -> Result<(), String> {
        let ix = anchor_ix(
            program_accounts::AdminUpdate {
                admin: to_pk(signer.pubkey()),
                config: to_pk(config_pda()),
            },
            program_ix::UpdateAdminConfig {
                new_admin,
                new_operator,
                daily_prize,
                season_prize,
            },
        );
        self.send(&[ix], signer, &[signer])
    }

    fn fund_vault(&mut self, amount: u64) {
        let vault = ata_of(config_pda(), self.mint);
        let ix = spl_token_interface::instruction::mint_to(
            &spl_token_interface::ID,
            &self.mint,
            &vault,
            &self.mint_authority.pubkey(),
            &[],
            amount,
        )
        .unwrap();
        let mint_authority = self.mint_authority.insecure_clone();
        self.send(&[ix], &mint_authority, &[&mint_authority])
            .unwrap();
    }

    fn resolve_daily(
        &mut self,
        signer: &Keypair,
        day_id: u64,
        winner: Address,
        with_ata: bool,
        merkle_root: [u8; 32],
    ) -> Result<(), String> {
        let config = config_pda();
        let vault = ata_of(config, self.mint);
        let winner_ata = if with_ata {
            Some(to_pk(ata_of(winner, self.mint)))
        } else {
            None
        };
        let ix = anchor_ix(
            program_accounts::ResolveDaily {
                operator: to_pk(signer.pubkey()),
                config: to_pk(config),
                resolution: to_pk(daily_pda(day_id)),
                payout_mint: to_pk(self.mint),
                vault: to_pk(vault),
                winner: to_pk(winner),
                winner_ata,
                token_program: to_pk(spl_token_interface::ID),
                associated_token_program: to_pk(ATA_PROGRAM_ID),
                system_program: to_pk(solana_system_interface::program::ID),
            },
            program_ix::ResolveDaily {
                day_id,
                merkle_root,
            },
        );
        self.send(&[ix], signer, &[signer])
    }

    fn resolve_monthly(
        &mut self,
        signer: &Keypair,
        season: u64,
        winner: Address,
        with_ata: bool,
        merkle_root: [u8; 32],
    ) -> Result<(), String> {
        let config = config_pda();
        let vault = ata_of(config, self.mint);
        let winner_ata = if with_ata {
            Some(to_pk(ata_of(winner, self.mint)))
        } else {
            None
        };
        let ix = anchor_ix(
            program_accounts::ResolveMonthly {
                operator: to_pk(signer.pubkey()),
                config: to_pk(config),
                resolution: to_pk(monthly_pda(season)),
                payout_mint: to_pk(self.mint),
                vault: to_pk(vault),
                winner: to_pk(winner),
                winner_ata,
                token_program: to_pk(spl_token_interface::ID),
                associated_token_program: to_pk(ATA_PROGRAM_ID),
                system_program: to_pk(solana_system_interface::program::ID),
            },
            program_ix::ResolveMonthly {
                season,
                merkle_root,
            },
        );
        self.send(&[ix], signer, &[signer])
    }

    fn pay_pending_daily(
        &mut self,
        payer: &Keypair,
        day_id: u64,
        winner: Address,
    ) -> Result<(), String> {
        let config = config_pda();
        let vault = ata_of(config, self.mint);
        let ix = anchor_ix(
            program_accounts::PayPendingDaily {
                payer: to_pk(payer.pubkey()),
                config: to_pk(config),
                resolution: to_pk(daily_pda(day_id)),
                payout_mint: to_pk(self.mint),
                vault: to_pk(vault),
                winner: to_pk(winner),
                winner_ata: to_pk(ata_of(winner, self.mint)),
                token_program: to_pk(spl_token_interface::ID),
                associated_token_program: to_pk(ATA_PROGRAM_ID),
                system_program: to_pk(solana_system_interface::program::ID),
            },
            program_ix::PayPendingDaily { day_id },
        );
        self.send(&[ix], payer, &[payer])
    }

    fn pay_pending_monthly(
        &mut self,
        payer: &Keypair,
        season: u64,
        winner: Address,
    ) -> Result<(), String> {
        let config = config_pda();
        let vault = ata_of(config, self.mint);
        let ix = anchor_ix(
            program_accounts::PayPendingMonthly {
                payer: to_pk(payer.pubkey()),
                config: to_pk(config),
                resolution: to_pk(monthly_pda(season)),
                payout_mint: to_pk(self.mint),
                vault: to_pk(vault),
                winner: to_pk(winner),
                winner_ata: to_pk(ata_of(winner, self.mint)),
                token_program: to_pk(spl_token_interface::ID),
                associated_token_program: to_pk(ATA_PROGRAM_ID),
                system_program: to_pk(solana_system_interface::program::ID),
            },
            program_ix::PayPendingMonthly { season },
        );
        self.send(&[ix], payer, &[payer])
    }

    fn get_game_state(&mut self) -> Result<GameStateView, String> {
        let config = config_pda();
        let vault = ata_of(config, self.mint);
        let ix = anchor_ix(
            program_accounts::GetGameState {
                config: to_pk(config),
                payout_mint: to_pk(self.mint),
                vault: to_pk(vault),
                token_program: to_pk(spl_token_interface::ID),
            },
            program_ix::GetGameState {},
        );
        let msg = Message::new(&[ix], Some(&self.admin.pubkey()));
        let tx = Transaction::new(&[&self.admin], msg, self.svm.latest_blockhash());
        let sim = self
            .svm
            .simulate_transaction(tx)
            .map_err(|e| format!("{:?}", e.err))?;
        let data = sim.meta.return_data.data;
        GameStateView::try_from_slice(&data).map_err(|e| e.to_string())
    }

    fn fetch_config(&self) -> Config {
        let acc = self.svm.get_account(&config_pda()).unwrap();
        Config::try_deserialize(&mut acc.data.as_slice()).unwrap()
    }

    fn fetch_daily(&self, day_id: u64) -> DailyResolution {
        let acc = self.svm.get_account(&daily_pda(day_id)).unwrap();
        DailyResolution::try_deserialize(&mut acc.data.as_slice()).unwrap()
    }

    fn fetch_monthly(&self, season: u64) -> MonthlyResolution {
        let acc = self.svm.get_account(&monthly_pda(season)).unwrap();
        MonthlyResolution::try_deserialize(&mut acc.data.as_slice()).unwrap()
    }

    fn token_balance(&self, owner: Address) -> u64 {
        let ata = ata_of(owner, self.mint);
        let acc = self.svm.get_account(&ata).unwrap();
        TokenAccountState::unpack(&acc.data).unwrap().amount
    }
}

fn create_mint(svm: &mut LiteSVM, authority: &Keypair, decimals: u8) -> Address {
    let mint = Keypair::new();
    let rent = svm.minimum_balance_for_rent_exemption(Mint::LEN);
    let create_ix = system_ix::create_account(
        &authority.pubkey(),
        &mint.pubkey(),
        rent,
        Mint::LEN as u64,
        &spl_token_interface::ID,
    );
    let init_ix = spl_token_interface::instruction::initialize_mint2(
        &spl_token_interface::ID,
        &mint.pubkey(),
        &authority.pubkey(),
        None,
        decimals,
    )
    .unwrap();
    let msg = Message::new(&[create_ix, init_ix], Some(&authority.pubkey()));
    let tx = Transaction::new(&[authority, &mint], msg, svm.latest_blockhash());
    svm.send_transaction(tx).unwrap();
    mint.pubkey()
}

#[test]
fn initialize_roles_and_mint_rotation() {
    let genesis = 1_700_000_000;
    let mut env = TestEnv::new(genesis);

    env.initialize(None).unwrap();
    // Re-init must fail.
    assert!(env.initialize(None).is_err());

    let cfg = env.fetch_config();
    assert_eq!(cfg.admin, to_pk(env.admin.pubkey()));
    assert_eq!(cfg.operator, to_pk(env.operator.pubkey()));
    assert_eq!(cfg.payout_mint, to_pk(env.mint));
    assert_eq!(cfg.genesis_timestamp, genesis);
    assert_eq!(cfg.daily_prize, 0);
    assert_eq!(cfg.season_prize, 0);
    assert_eq!(cfg.pending_prize, 0);
    assert_eq!(cfg.last_resolved_day, -1);
    assert_eq!(cfg.last_resolved_season, 0);

    // Non-admin cannot update admin config.
    let rando = Keypair::new();
    env.svm.airdrop(&rando.pubkey(), 1_000_000_000).unwrap();
    assert_custom_err(
        env.update_admin_config(&rando, None, None, Some(100), None),
        LongshotError::Unauthorized,
    );
    assert_custom_err(
        env.update_admin_config(&env.operator.insecure_clone(), None, None, Some(100), None),
        LongshotError::Unauthorized,
    );

    // Admin sets daily & season prizes.
    env.update_admin_config(
        &env.admin.insecure_clone(),
        None,
        None,
        Some(50_000_000),
        Some(500_000_000),
    )
    .unwrap();
    let cfg = env.fetch_config();
    assert_eq!(cfg.daily_prize, 50_000_000);
    assert_eq!(cfg.season_prize, 500_000_000);

    // Operator updates operator.
    let operator2 = Keypair::new();
    env.svm.airdrop(&operator2.pubkey(), 1_000_000_000).unwrap();
    let ix = anchor_ix(
        program_accounts::OperatorUpdate {
            operator: to_pk(env.operator.pubkey()),
            config: to_pk(config_pda()),
        },
        program_ix::UpdateOperator {
            new_operator: to_pk(operator2.pubkey()),
        },
    );
    let operator = env.operator.insecure_clone();
    env.send(&[ix], &operator, &[&operator]).unwrap();
    assert_eq!(env.fetch_config().operator, to_pk(operator2.pubkey()));

    // Old operator can no longer update operator.
    let ix_fail = anchor_ix(
        program_accounts::OperatorUpdate {
            operator: to_pk(env.operator.pubkey()),
            config: to_pk(config_pda()),
        },
        program_ix::UpdateOperator {
            new_operator: to_pk(rando.pubkey()),
        },
    );
    assert!(env.send(&[ix_fail], &operator, &[&operator]).is_err());

    // Admin changes payout mint when pending_prize == 0.
    let new_mint = create_mint(&mut env.svm, &env.mint_authority, 6);
    let new_vault = ata_of(config_pda(), new_mint);
    let set_mint_ix = anchor_ix(
        program_accounts::SetPayoutMint {
            admin: to_pk(env.admin.pubkey()),
            config: to_pk(config_pda()),
            new_mint: to_pk(new_mint),
            new_vault: to_pk(new_vault),
            token_program: to_pk(spl_token_interface::ID),
            associated_token_program: to_pk(ATA_PROGRAM_ID),
            system_program: to_pk(solana_system_interface::program::ID),
        },
        program_ix::SetPayoutMint {},
    );
    let admin = env.admin.insecure_clone();
    env.send(&[set_mint_ix], &admin, &[&admin]).unwrap();
    assert_eq!(env.fetch_config().payout_mint, to_pk(new_mint));
}

#[test]
fn daily_resolution_sequential_null_winner_and_pending_payout() {
    let genesis = 1_700_000_000;
    let mut env = TestEnv::new(genesis);
    env.initialize(Some(genesis)).unwrap();
    env.update_admin_config(
        &env.admin.insecure_clone(),
        None,
        None,
        Some(100),
        Some(1_000),
    )
    .unwrap();
    env.fund_vault(2_500);

    // Day 0 active: get_game_state succeeds without prior resolved day.
    let state = env.get_game_state().unwrap();
    assert_eq!(state.current_day_id, 0);
    assert_eq!(state.current_day_of_month, 1);
    assert_eq!(state.current_season, 1);
    assert_eq!(state.todays_prize, 100);
    // 2500 - 30 * 100 = 0 (saturating)
    assert_eq!(state.months_prize, 0);

    // Fund more so monthly prize is non-zero: 4000 - 30 * 100 = 1000.
    env.fund_vault(1_500);
    let state = env.get_game_state().unwrap();
    assert_eq!(state.months_prize, 1_000);

    // Day 0 has not passed yet.
    let winner0 = Keypair::new().pubkey();
    assert_custom_err(
        env.resolve_daily(&env.operator.insecure_clone(), 0, winner0, true, [1u8; 32]),
        LongshotError::DayNotPassed,
    );

    // Advance to Day 1.
    env.warp_to(genesis + SECONDS_PER_DAY);

    // get_game_state rejects while day 0 is unresolved.
    assert_custom_err(env.get_game_state(), LongshotError::TableBeingResolved);

    // Non-operator cannot resolve.
    assert_custom_err(
        env.resolve_daily(&env.admin.insecure_clone(), 0, winner0, true, [1u8; 32]),
        LongshotError::Unauthorized,
    );

    // Cannot skip day 0 and resolve day 1.
    env.warp_to(genesis + 2 * SECONDS_PER_DAY);
    assert_custom_err(
        env.resolve_daily(&env.operator.insecure_clone(), 1, winner0, true, [2u8; 32]),
        LongshotError::PreviousDayNotResolved,
    );

    // Spoofed winner_ata rejected.
    let attacker = Keypair::new().pubkey();
    let bad_ix = anchor_ix(
        program_accounts::ResolveDaily {
            operator: to_pk(env.operator.pubkey()),
            config: to_pk(config_pda()),
            resolution: to_pk(daily_pda(0)),
            payout_mint: to_pk(env.mint),
            vault: to_pk(ata_of(config_pda(), env.mint)),
            winner: to_pk(winner0),
            winner_ata: Some(to_pk(ata_of(attacker, env.mint))),
            token_program: to_pk(spl_token_interface::ID),
            associated_token_program: to_pk(ATA_PROGRAM_ID),
            system_program: to_pk(solana_system_interface::program::ID),
        },
        program_ix::ResolveDaily {
            day_id: 0,
            merkle_root: [1u8; 32],
        },
    );
    let operator = env.operator.insecure_clone();
    assert_custom_err(
        env.send(&[bad_ix], &operator, &[&operator]),
        LongshotError::InvalidWinnerAta,
    );

    // Resolve Day 0 with immediate ATA creation + payout.
    env.resolve_daily(&env.operator.insecure_clone(), 0, winner0, true, [1u8; 32])
        .unwrap();
    assert_eq!(env.token_balance(winner0), 100);
    assert_eq!(env.token_balance(config_pda()), 3_900);
    let r0 = env.fetch_daily(0);
    assert_eq!(r0.winner, to_pk(winner0));
    assert_eq!(r0.amount, 100);
    assert!(r0.prize_distributed);
    assert_eq!(r0.merkle_root, [1u8; 32]);

    // Resolving Day 0 again fails.
    assert!(env
        .resolve_daily(&env.operator.insecure_clone(), 0, winner0, true, [1u8; 32])
        .is_err());

    // Resolve Day 1 with null winner (default pubkey, zero root): no payout, prize stays in vault.
    env.resolve_daily(
        &env.operator.insecure_clone(),
        1,
        to_addr(Pubkey::default()),
        false,
        [0u8; 32],
    )
    .unwrap();
    assert_eq!(env.token_balance(config_pda()), 3_900);
    let r1 = env.fetch_daily(1);
    assert_eq!(r1.winner, Pubkey::default());
    assert_eq!(r1.amount, 0);
    assert!(r1.prize_distributed);

    // Day 2 passes: resolve with deferred payout (winner_ata = None).
    env.warp_to(genesis + 3 * SECONDS_PER_DAY);
    let winner2 = Keypair::new().pubkey();
    env.resolve_daily(&env.operator.insecure_clone(), 2, winner2, false, [3u8; 32])
        .unwrap();

    let cfg = env.fetch_config();
    assert_eq!(cfg.pending_prize, 100);
    assert_eq!(cfg.last_resolved_day, 2);
    let r2 = env.fetch_daily(2);
    assert!(!r2.prize_distributed);
    assert_eq!(r2.amount, 100);

    // Changing payout mint while pending_prize > 0 must fail.
    let other_mint = create_mint(&mut env.svm, &env.mint_authority, 6);
    let set_mint_ix = anchor_ix(
        program_accounts::SetPayoutMint {
            admin: to_pk(env.admin.pubkey()),
            config: to_pk(config_pda()),
            new_mint: to_pk(other_mint),
            new_vault: to_pk(ata_of(config_pda(), other_mint)),
            token_program: to_pk(spl_token_interface::ID),
            associated_token_program: to_pk(ATA_PROGRAM_ID),
            system_program: to_pk(solana_system_interface::program::ID),
        },
        program_ix::SetPayoutMint {},
    );
    let admin = env.admin.insecure_clone();
    assert_custom_err(
        env.send(&[set_mint_ix], &admin, &[&admin]),
        LongshotError::HasPendingPrizes,
    );

    // Permissionless pay_pending_daily called by an unrelated 3rd party.
    let caller = Keypair::new();
    env.svm.airdrop(&caller.pubkey(), 1_000_000_000).unwrap();
    env.pay_pending_daily(&caller, 2, winner2).unwrap();

    assert_eq!(env.token_balance(winner2), 100);
    assert_eq!(env.fetch_config().pending_prize, 0);
    assert!(env.fetch_daily(2).prize_distributed);

    // Idempotency: second pay_pending_daily fails.
    assert_custom_err(
        env.pay_pending_daily(&caller, 2, winner2),
        LongshotError::AlreadyClaimed,
    );
}

#[test]
fn season_boundary_monthly_resolution_and_close_after_attestation() {
    let genesis = 1_700_000_000;
    let mut env = TestEnv::new(genesis);
    env.initialize(Some(genesis)).unwrap();
    env.update_admin_config(
        &env.admin.insecure_clone(),
        None,
        None,
        Some(10),
        Some(500),
    )
    .unwrap();
    env.fund_vault(1_000);

    // Warp to end of Day 28 (still Season 1).
    env.warp_to(genesis + 29 * SECONDS_PER_DAY);
    let daily_winner = Keypair::new().pubkey();
    for d in 0..29 {
        env.resolve_daily(&env.operator.insecure_clone(), d, daily_winner, true, [9u8; 32])
            .unwrap();
    }

    // Season 1 has not ended yet (day 29 still running).
    let season_winner = Keypair::new().pubkey();
    assert_custom_err(
        env.resolve_monthly(&env.operator.insecure_clone(), 1, season_winner, true, [7u8; 32]),
        LongshotError::SeasonNotPassed,
    );

    // Warp to Day 30 (Season 2 begins).
    env.warp_to(genesis + (DAYS_PER_SEASON as i64) * SECONDS_PER_DAY);

    // Cannot resolve Season 1 while Day 29 is unresolved.
    assert_custom_err(
        env.resolve_monthly(&env.operator.insecure_clone(), 1, season_winner, true, [7u8; 32]),
        LongshotError::PreviousDayNotResolved,
    );

    // Resolve Day 29.
    env.resolve_daily(&env.operator.insecure_clone(), 29, daily_winner, true, [9u8; 32])
        .unwrap();

    // get_game_state still rejects on Day 30 until Season 1 resolves.
    assert_custom_err(env.get_game_state(), LongshotError::TableBeingResolved);

    // Warp to Day 31: cannot resolve Day 30 before Season 1 resolves.
    env.warp_to(genesis + 31 * SECONDS_PER_DAY);
    assert_custom_err(
        env.resolve_daily(&env.operator.insecure_clone(), 30, daily_winner, true, [9u8; 32]),
        LongshotError::PreviousSeasonNotResolved,
    );

    // Resolve Season 1 with deferred payout, then pay permissionlessly.
    env.resolve_monthly(
        &env.operator.insecure_clone(),
        1,
        season_winner,
        false,
        [7u8; 32],
    )
    .unwrap();
    let cfg = env.fetch_config();
    assert_eq!(cfg.last_resolved_season, 1);
    assert_eq!(cfg.pending_prize, 500);
    assert!(!env.fetch_monthly(1).prize_distributed);

    let caller = Keypair::new();
    env.svm.airdrop(&caller.pubkey(), 1_000_000_000).unwrap();
    env.pay_pending_monthly(&caller, 1, season_winner).unwrap();
    assert_eq!(env.token_balance(season_winner), 500);
    assert_eq!(env.fetch_config().pending_prize, 0);
    assert!(env.fetch_monthly(1).prize_distributed);

    // Cannot resolve Season 1 twice.
    assert!(env
        .resolve_monthly(&env.operator.insecure_clone(), 1, season_winner, true, [7u8; 32])
        .is_err());

    // Now Day 30 can resolve and game state succeeds.
    env.resolve_daily(&env.operator.insecure_clone(), 30, daily_winner, true, [9u8; 32])
        .unwrap();
    let state = env.get_game_state().unwrap();
    assert_eq!(state.current_day_id, 31);
    assert_eq!(state.current_day_of_month, 2);
    assert_eq!(state.current_season, 2);

    let admin = env.admin.insecure_clone();
    let operator = env.operator.insecure_clone();
    // Closing Day 0 before attestation period expires fails.
    let close_day0_ix = anchor_ix(
        program_accounts::CloseDailyResolution {
            admin: to_pk(admin.pubkey()),
            config: to_pk(config_pda()),
            resolution: to_pk(daily_pda(0)),
        },
        program_ix::CloseDailyResolution { day_id: 0 },
    );
    assert_custom_err(
        env.send(std::slice::from_ref(&close_day0_ix), &admin, &[&admin]),
        LongshotError::AttestationPeriodNotExpired,
    );

    // Warp past 30-day attestation period from Day 0's resolved_at (and Season 1's resolved_at).
    let r1_monthly = env.fetch_monthly(1);
    env.warp_to(r1_monthly.resolved_at + ATTESTATION_PERIOD_SECONDS);

    // Non-admin cannot close.
    let bad_close_ix = anchor_ix(
        program_accounts::CloseDailyResolution {
            admin: to_pk(operator.pubkey()),
            config: to_pk(config_pda()),
            resolution: to_pk(daily_pda(0)),
        },
        program_ix::CloseDailyResolution { day_id: 0 },
    );
    assert_custom_err(
        env.send(&[bad_close_ix], &operator, &[&operator]),
        LongshotError::Unauthorized,
    );

    // Admin closes Day 0 and Season 1 PDAs to reclaim rent.
    env.send(&[close_day0_ix], &admin, &[&admin]).unwrap();
    assert!(env.svm.get_account(&daily_pda(0)).is_none());

    let close_s1_ix = anchor_ix(
        program_accounts::CloseMonthlyResolution {
            admin: to_pk(admin.pubkey()),
            config: to_pk(config_pda()),
            resolution: to_pk(monthly_pda(1)),
        },
        program_ix::CloseMonthlyResolution { season: 1 },
    );
    env.send(&[close_s1_ix], &admin, &[&admin]).unwrap();
    assert!(env.svm.get_account(&monthly_pda(1)).is_none());

    // Even after closing PDAs, re-resolving Day 0 or Season 1 still fails (AlreadyResolved).
    assert_custom_err(
        env.resolve_daily(&env.operator.insecure_clone(), 0, daily_winner, true, [0u8; 32]),
        LongshotError::AlreadyResolved,
    );
    assert_custom_err(
        env.resolve_monthly(&env.operator.insecure_clone(), 1, season_winner, true, [0u8; 32]),
        LongshotError::AlreadyResolved,
    );
}

#[test]
fn partial_vault_payout_and_unclaimed_close_rejected() {
    let genesis = 1_700_000_000;
    let mut env = TestEnv::new(genesis);
    env.initialize(Some(genesis)).unwrap();
    env.update_admin_config(
        &env.admin.insecure_clone(),
        None,
        None,
        Some(100),
        Some(500),
    )
    .unwrap();
    // Fund only 60 (< daily_prize 100).
    env.fund_vault(60);

    env.warp_to(genesis + 2 * SECONDS_PER_DAY);
    let w0 = Keypair::new().pubkey();
    let w1 = Keypair::new().pubkey();

    // Day 0 defers payout of 60 (capped by vault balance).
    env.resolve_daily(&env.operator.insecure_clone(), 0, w0, false, [1u8; 32])
        .unwrap();
    assert_eq!(env.fetch_daily(0).amount, 60);
    assert_eq!(env.fetch_config().pending_prize, 60);

    // Day 1 sees 0 available (60 - 60 pending_prize) and resolves cleanly with amount = 0.
    env.resolve_daily(&env.operator.insecure_clone(), 1, w1, true, [2u8; 32])
        .unwrap();
    let r1 = env.fetch_daily(1);
    assert_eq!(r1.amount, 0);
    assert!(r1.prize_distributed);

    // Even past attestation period, Day 0 cannot be closed while prize_distributed == false.
    env.warp_to(genesis + 2 * SECONDS_PER_DAY + ATTESTATION_PERIOD_SECONDS);
    let admin = env.admin.insecure_clone();
    let close_ix = anchor_ix(
        program_accounts::CloseDailyResolution {
            admin: to_pk(admin.pubkey()),
            config: to_pk(config_pda()),
            resolution: to_pk(daily_pda(0)),
        },
        program_ix::CloseDailyResolution { day_id: 0 },
    );
    assert_custom_err(
        env.send(std::slice::from_ref(&close_ix), &admin, &[&admin]),
        LongshotError::PrizeNotDistributed,
    );

    // Pay pending, then closing succeeds.
    env.pay_pending_daily(&admin, 0, w0).unwrap();
    assert_eq!(env.token_balance(w0), 60);
    env.send(&[close_ix], &admin, &[&admin]).unwrap();
    assert!(env.svm.get_account(&daily_pda(0)).is_none());
}
