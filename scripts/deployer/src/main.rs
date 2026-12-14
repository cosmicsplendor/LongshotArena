use std::{env, process, str::FromStr};

use anchor_lang::{
    prelude::{AccountDeserialize, Pubkey},
    InstructionData, ToAccountMetas,
};
use solana_commitment_config::CommitmentConfig;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::{read_keypair_file, Keypair};
use solana_message::Message;
use solana_pubkey::Pubkey as SdkPubkey;
use solana_rpc_client::rpc_client::RpcClient;
use solana_signer::Signer;
use solana_transaction::Transaction;
use spl_associated_token_account_interface::{
    address::get_associated_token_address_with_program_id, program::ID as ATA_PROGRAM_ID,
};

use longshot_arena::{accounts as program_accounts, instruction as program_ix, state::Config};

const SYSTEM_PROGRAM_ID: SdkPubkey = SdkPubkey::from_str_const("11111111111111111111111111111111");

fn to_anchor_pk(pk: SdkPubkey) -> Pubkey {
    Pubkey::new_from_array(pk.to_bytes())
}

fn to_sdk_pk(pk: Pubkey) -> SdkPubkey {
    SdkPubkey::new_from_array(pk.to_bytes())
}

fn anchor_ix(
    program_id: SdkPubkey,
    accounts: impl ToAccountMetas,
    data: impl InstructionData,
) -> Instruction {
    let metas = accounts
        .to_account_metas(None)
        .into_iter()
        .map(|m| AccountMeta {
            pubkey: to_sdk_pk(m.pubkey),
            is_signer: m.is_signer,
            is_writable: m.is_writable,
        })
        .collect();
    Instruction {
        program_id,
        accounts: metas,
        data: data.data(),
    }
}

struct Args {
    rpc_url: String,
    wallet_path: String,
    program_id: SdkPubkey,
    payout_mint: SdkPubkey,
    admin: SdkPubkey,
    operator: SdkPubkey,
    daily_prize: u64,
    season_prize: u64,
    genesis_timestamp: Option<i64>,
    dry_run: bool,
}

fn parse_args() -> Args {
    let mut rpc_url = None;
    let mut wallet_path = None;
    let mut program_id = None;
    let mut payout_mint = None;
    let mut admin = None;
    let mut operator = None;
    let mut daily_prize = 0u64;
    let mut season_prize = 0u64;
    let mut genesis_timestamp = None;
    let mut dry_run = false;

    let mut it = env::args().skip(1);
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--rpc-url" => rpc_url = it.next(),
            "--wallet" => wallet_path = it.next(),
            "--program-id" => program_id = it.next(),
            "--mint" => payout_mint = it.next(),
            "--admin" => admin = it.next(),
            "--operator" => operator = it.next(),
            "--daily-prize" => {
                daily_prize = it
                    .next()
                    .expect("--daily-prize requires value")
                    .parse()
                    .expect("invalid --daily-prize");
            }
            "--season-prize" => {
                season_prize = it
                    .next()
                    .expect("--season-prize requires value")
                    .parse()
                    .expect("invalid --season-prize");
            }
            "--genesis" => {
                genesis_timestamp = Some(
                    it.next()
                        .expect("--genesis requires value")
                        .parse()
                        .expect("invalid --genesis"),
                );
            }
            "--dry-run" => dry_run = true,
            other => {
                eprintln!("Unknown argument: {other}");
                process::exit(1);
            }
        }
    }

    let parse_pk = |s: &str, name: &str| -> SdkPubkey {
        SdkPubkey::from_str(s).unwrap_or_else(|e| {
            eprintln!("Invalid {name} pubkey '{s}': {e}");
            process::exit(1);
        })
    };

    let admin_pk = parse_pk(
        admin.as_deref().expect("--admin is required"),
        "--admin",
    );
    let operator_pk = operator
        .as_deref()
        .map(|s| parse_pk(s, "--operator"))
        .unwrap_or(admin_pk);

    Args {
        rpc_url: rpc_url.expect("--rpc-url is required"),
        wallet_path: wallet_path.expect("--wallet is required"),
        program_id: parse_pk(
            program_id.as_deref().expect("--program-id is required"),
            "--program-id",
        ),
        payout_mint: parse_pk(
            payout_mint.as_deref().expect("--mint is required"),
            "--mint",
        ),
        admin: admin_pk,
        operator: operator_pk,
        daily_prize,
        season_prize,
        genesis_timestamp,
        dry_run,
    }
}

fn load_keypair(path: &str) -> Keypair {
    read_keypair_file(path).unwrap_or_else(|e| {
        eprintln!("Failed to read keypair '{path}': {e}");
        process::exit(1);
    })
}

fn main() {
    let args = parse_args();
    let (config_pda, _) = SdkPubkey::find_program_address(&[b"config"], &args.program_id);

    if args.dry_run {
        let vault_ata = to_sdk_pk(get_associated_token_address_with_program_id(
            &to_anchor_pk(config_pda),
            &to_anchor_pk(args.payout_mint),
            &anchor_spl_token_default(),
        ));
        println!("Dry run configuration:");
        println!("  RPC URL:    {}", args.rpc_url);
        println!("  Program ID: {}", args.program_id);
        println!("  Config PDA: {config_pda}");
        println!("  Vault ATA:  {vault_ata} (assuming standard SPL Token)");
        println!("  Mint:       {}", args.payout_mint);
        println!("  Admin:      {}", args.admin);
        println!("  Operator:   {}", args.operator);
        println!("  Daily:      {}", args.daily_prize);
        println!("  Season:     {}", args.season_prize);
        println!("  Genesis:    {:?}", args.genesis_timestamp);
        return;
    }

    let payer = load_keypair(&args.wallet_path);
    let rpc = RpcClient::new_with_commitment(args.rpc_url.clone(), CommitmentConfig::confirmed());

    if let Ok(existing) = rpc.get_account(&config_pda) {
        let cfg = Config::try_deserialize(&mut existing.data.as_slice())
            .expect("failed to deserialize existing Config PDA");
        let token_program = rpc
            .get_account(&to_sdk_pk(cfg.payout_mint))
            .map(|a| to_anchor_pk(a.owner))
            .unwrap_or_else(|_| anchor_spl_token_default());
        let vault = to_sdk_pk(get_associated_token_address_with_program_id(
            &to_anchor_pk(config_pda),
            &cfg.payout_mint,
            &token_program,
        ));
        println!("Config PDA already initialized: {config_pda}");
        println!("  Admin:       {}", cfg.admin);
        println!("  Operator:    {}", cfg.operator);
        println!("  Payout Mint: {}", cfg.payout_mint);
        println!("  Vault ATA:   {vault}");
        println!("  Genesis:     {}", cfg.genesis_timestamp);
        println!("  Daily Prize: {}", cfg.daily_prize);
        println!("  Season Prize:{}", cfg.season_prize);
        return;
    }

    let mint_account = rpc.get_account(&args.payout_mint).unwrap_or_else(|e| {
        eprintln!("Failed to fetch payout mint {} on {}: {e}", args.payout_mint, args.rpc_url);
        process::exit(1);
    });
    let token_program_sdk = mint_account.owner;
    let token_program_anchor = to_anchor_pk(token_program_sdk);

    let vault_anchor = get_associated_token_address_with_program_id(
        &to_anchor_pk(config_pda),
        &to_anchor_pk(args.payout_mint),
        &token_program_anchor,
    );
    let vault_sdk = to_sdk_pk(vault_anchor);

    let mut ixs = Vec::new();
    ixs.push(anchor_ix(
        args.program_id,
        program_accounts::Initialize {
            admin: to_anchor_pk(payer.pubkey()),
            config: to_anchor_pk(config_pda),
            payout_mint: to_anchor_pk(args.payout_mint),
            vault: vault_anchor,
            token_program: token_program_anchor,
            associated_token_program: ATA_PROGRAM_ID,
            system_program: to_anchor_pk(SYSTEM_PROGRAM_ID),
        },
        program_ix::Initialize {
            operator: to_anchor_pk(args.operator),
            genesis_timestamp: args.genesis_timestamp,
        },
    ));

    let transfer_admin = args.admin != payer.pubkey();
    if transfer_admin || args.daily_prize > 0 || args.season_prize > 0 {
        ixs.push(anchor_ix(
            args.program_id,
            program_accounts::AdminUpdate {
                admin: to_anchor_pk(payer.pubkey()),
                config: to_anchor_pk(config_pda),
            },
            program_ix::UpdateAdminConfig {
                new_admin: transfer_admin.then_some(to_anchor_pk(args.admin)),
                new_operator: None,
                daily_prize: (args.daily_prize > 0).then_some(args.daily_prize),
                season_prize: (args.season_prize > 0).then_some(args.season_prize),
            },
        ));
    }

    let blockhash = rpc.get_latest_blockhash().unwrap_or_else(|e| {
        eprintln!("Failed to get latest blockhash: {e}");
        process::exit(1);
    });
    let msg = Message::new(&ixs, Some(&payer.pubkey()));
    let tx = Transaction::new(&[&payer], msg, blockhash);
    let sig = rpc.send_and_confirm_transaction(&tx).unwrap_or_else(|e| {
        eprintln!("Initialize transaction failed: {e}");
        process::exit(1);
    });

    println!("Initialized Longshot Arena!");
    println!("  Tx Sig:       {sig}");
    println!("  Program ID:   {}", args.program_id);
    println!("  Config PDA:   {config_pda}");
    println!("  Vault ATA:    {vault_sdk}");
    println!("  Payout Mint:  {}", args.payout_mint);
    println!("  Token Prog:   {token_program_sdk}");
    println!("  Admin:        {}", args.admin);
    println!("  Operator:     {}", args.operator);
    println!("  Daily Prize:  {}", args.daily_prize);
    println!("  Season Prize: {}", args.season_prize);
}

fn anchor_spl_token_default() -> Pubkey {
    Pubkey::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")
}
