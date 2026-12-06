//! Shared harness: MagicSVM (Solana base layer + the private rollup, in one process) with TWO FACED
//! loaded, a fake USDC, one round table handed to the rollup, funded players, and the keeper's
//! CoinGecko reports (numbers + snapshot fingerprints) under the test's control (6 Dec: CoinGecko
//! markets replace the Pyth price feeds). Helper shapes follow MagicBlock's own test-utils.
#![allow(dead_code)]

use anchor_lang::{prelude::Pubkey, system_program, AccountDeserialize, InstructionData, ToAccountMetas};
use ephemeral_rollups_sdk::{
    access_control::structs::EphemeralPermission,
    consts::{
        ASSOCIATED_TOKEN_PROGRAM_ID, EPHEMERAL_VAULT_ID, ESPL_TOKEN_PROGRAM_ID, MAGIC_CONTEXT_ID,
        MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID, TOKEN_PROGRAM_ID,
    },
    pda::{
        delegate_buffer_pda_from_delegated_account_and_owner_program,
        delegation_metadata_pda_from_delegated_account, delegation_record_pda_from_delegated_account,
    },
    spl::{
        builders::{
            DelegateEphemeralAtaBuilder, DepositSplTokensBuilder, InitializeEphemeralAtaBuilder,
            InitializeGlobalVaultBuilder,
        },
        find_rent_pda, GlobalVault,
    },
};
use magicsvm::{MagicSVM, TransactionTarget};
use solana_account::Account as StockAccount;
use solana_address::Address;
use solana_clock::Clock;
use solana_hash::Hash;
use solana_instruction::{error::InstructionError, AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_message::Message;
use solana_native_token::LAMPORTS_PER_SOL;
use solana_signer::Signer;
use solana_system_interface::instruction as system_instruction;
use solana_transaction::Transaction;
use solana_transaction_error::TransactionError;
use twofaced::{
    accounts, instruction,
    settlement::{self, BetIn, ChallengeIn, Outcome, Side},
    state::{Bet, Config, Pool, Profile, RoundSlot, SIDE_DOWN, SIDE_UP},
};

pub use magicsvm::TransactionTarget::{Base, Ephemeral};

// ---------------------------------------------------------------- constants

pub const USD: u64 = 1_000_000;
pub const START: i64 = 1_800_000_000;
/// Default round: 15 minutes of betting; settling opens 30 minutes after lock (close_ts).
pub const LOCK: i64 = START + 900;
pub const CLOSE: i64 = START + 2_700;
/// Births next hour (an OVER/UNDER market), first table.
pub const SLOT_ID: u16 = 0;
pub const FEE_BPS: u16 = 300;
/// Side 1 / side 2 (OVER/UNDER, HOLDS/FALLS, category A/B).
pub const UP: u8 = SIDE_UP;
pub const DOWN: u8 = SIDE_DOWN;
/// The default OVER/UNDER line: OVER wins on 1,801 or more ("1,800.5").
pub const LINE: i64 = 1_800;
/// Snapshot fingerprints the keeper reports at open / lock / settle (any 32 bytes in tests).
pub const H_OPEN: [u8; 32] = [0x0a; 32];
pub const H_LOCK: [u8; 32] = [0x1b; 32];
pub const H_CLOSE: [u8; 32] = [0x2c; 32];
/// First table of each market in set 0 (slot_id = set * 20 + market * 4 + index).
pub const BIRTHS_1H_TABLE: u16 = 0;
pub const CLUB_TABLE: u16 = 4;
pub const CROWN_TABLE: u16 = 8;
pub const BIRTHS_15M_TABLE: u16 = 12;
pub const RACE_TABLE: u16 = 16;
const MINT_SIZE: usize = 82;

/// The program's ErrorCode (Anchor adds 6000), plus the Anchor and token errors the tests expect.
pub mod code {
    pub const NOT_KEEPER: u32 = 6000;
    pub const NOT_ADMIN: u32 = 6001;
    pub const UNKNOWN_MARKET: u32 = 6002;
    pub const BAD_TIMES: u32 = 6004;
    pub const SLOT_BUSY: u32 = 6005;
    pub const BETTING_CLOSED: u32 = 6006;
    pub const BET_TOO_SMALL: u32 = 6007;
    pub const BET_TOO_LARGE: u32 = 6008;
    pub const ALREADY_BET: u32 = 6009;
    pub const ROUND_FULL: u32 = 6010;
    pub const BAD_SIDE: u32 = 6011;
    pub const NO_BET_IN_ROUND: u32 = 6012;
    pub const BAD_TARGET: u32 = 6013;
    pub const SELF_CHALLENGE: u32 = 6014;
    pub const DUPLICATE_CHALLENGE: u32 = 6015;
    pub const TOO_MANY_CHALLENGES: u32 = 6016;
    // 6 Dec: the Pyth errors (WrongFeed, StalePrice, BadPrice) and NotImplemented are gone; codes renumbered
    // (fresh program, fresh tables).
    pub const TOO_EARLY: u32 = 6017;
    pub const WRONG_STATE: u32 = 6018;
    pub const ALREADY_PAID: u32 = 6019;
    pub const UNPAID_PLAYERS: u32 = 6020;
    /// Lock more than 60 s after lock_ts.
    pub const TOO_LATE: u32 = 6023;
    /// Table limits that make no sense (min 0 or min > max).
    pub const BAD_CONFIG: u32 = 6024;
    /// The keeper's report doesn't fit the market's rule (e.g. Crown without a pool, a race value of 0 at lock).
    pub const BAD_MARKET_DATA: u32 = 6025;
    /// Anchor: the account is owned by a different program (e.g. still delegated).
    pub const ACCOUNT_OWNED_BY_WRONG_PROGRAM: u32 = 3007;
    /// Anchor: a seeds constraint was violated.
    pub const CONSTRAINT_SEEDS: u32 = 2006;
    /// Anchor: token::authority constraint was violated.
    /// Anchor: token::mint constraint was violated (wrong stake token for the table).
    pub const CONSTRAINT_TOKEN_MINT: u32 = 2014;
    pub const CONSTRAINT_TOKEN_OWNER: u32 = 2015;
    /// SPL Token: insufficient funds.
    pub const TOKEN_INSUFFICIENT_FUNDS: u32 = 1;
}

// ---------------------------------------------------------------- key conversions + addresses

pub fn pk(a: &Address) -> Pubkey {
    Pubkey::new_from_array(a.to_bytes())
}

pub fn ad(p: Pubkey) -> Address {
    Address::new_from_array(p.to_bytes())
}

pub fn program_id() -> Address {
    ad(twofaced::ID)
}

fn pda(seeds: &[&[u8]]) -> Address {
    Address::find_program_address(seeds, &program_id()).0
}

pub fn config_pda() -> Address {
    pda(&[twofaced::CONFIG_SEED])
}

pub fn slot_pda(slot_id: u16) -> Address {
    pda(&[twofaced::SLOT_SEED, &slot_id.to_le_bytes()])
}

pub fn pool_pda(slot: &Address) -> Address {
    pda(&[twofaced::POOL_SEED, slot.as_ref()])
}

pub fn bet_pda(slot: &Address, player: &Address) -> Address {
    pda(&[twofaced::BET_SEED, slot.as_ref(), player.as_ref()])
}

pub fn profile_pda(player: &Address) -> Address {
    pda(&[twofaced::PROFILE_SEED, player.as_ref()])
}

pub fn permission_pda(account: &Address) -> Address {
    EphemeralPermission::find_pda(account).0
}

pub fn ata(owner: &Address, mint: &Address) -> Address {
    Address::find_program_address(
        &[owner.as_ref(), TOKEN_PROGRAM_ID.as_ref(), mint.as_ref()],
        &ASSOCIATED_TOKEN_PROGRAM_ID,
    )
    .0
}

pub fn eata(owner: &Address, mint: &Address) -> Address {
    Address::find_program_address(&[owner.as_ref(), mint.as_ref()], &ESPL_TOKEN_PROGRAM_ID).0
}

// ---------------------------------------------------------------- raw instructions

pub fn ix(data: impl InstructionData, accounts: impl ToAccountMetas) -> Instruction {
    Instruction {
        program_id: program_id(),
        accounts: accounts
            .to_account_metas(None)
            .into_iter()
            .map(|m| AccountMeta {
                pubkey: ad(m.pubkey),
                is_signer: m.is_signer,
                is_writable: m.is_writable,
            })
            .collect(),
        data: data.data(),
    }
}

/// init_slot can pass the default 200k compute units: deriving the escrow accounts takes a
/// mint-dependent number of tries, and it creates + delegates the escrow (caught 4 Dec, 1 run in ~10
/// with random test mints). The setup script sends it with this limit too.
pub const INIT_SLOT_COMPUTE_UNITS: u32 = 400_000;

pub fn compute_limit_ix(units: u32) -> Instruction {
    let mut data = vec![2u8];
    data.extend_from_slice(&units.to_le_bytes());
    Instruction { program_id: solana_sdk_ids::compute_budget::id(), accounts: vec![], data }
}

fn create_ata_ix(payer: Address, owner: Address, mint: Address) -> Instruction {
    Instruction {
        program_id: ASSOCIATED_TOKEN_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(payer, true),
            AccountMeta::new(ata(&owner, &mint), false),
            AccountMeta::new_readonly(owner, false),
            AccountMeta::new_readonly(mint, false),
            AccountMeta::new_readonly(solana_sdk_ids::system_program::id(), false),
            AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
        ],
        data: vec![1], // CreateIdempotent
    }
}

fn mint_to_ix(mint: Address, destination: Address, authority: Address, amount: u64) -> Instruction {
    let mut data = vec![7u8];
    data.extend_from_slice(&amount.to_le_bytes());
    Instruction {
        program_id: TOKEN_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(mint, false),
            AccountMeta::new(destination, false),
            AccountMeta::new_readonly(authority, true),
        ],
        data,
    }
}

// ---------------------------------------------------------------- sending

pub type TxResult = Result<(), (TransactionError, Vec<String>)>;

fn sign(signers: &[&Keypair], ixs: &[Instruction], blockhash: Hash) -> Transaction {
    let mut unique: Vec<&Keypair> = Vec::new();
    for s in signers {
        if !unique.iter().any(|u| u.pubkey() == s.pubkey()) {
            unique.push(s);
        }
    }
    Transaction::new(&unique, Message::new(ixs, Some(&unique[0].pubkey())), blockhash)
}

pub fn try_send(svm: &mut MagicSVM, target: TransactionTarget, signers: &[&Keypair], ixs: &[Instruction]) -> TxResult {
    let tx = sign(signers, ixs, svm.latest_blockhash_for(target));
    let result = svm.send_transaction_to(target, tx);
    svm.expire_blockhash_for(target);
    result.map(|_| ()).map_err(|failed| (failed.err, failed.meta.logs))
}

/// Like try_send, but also returns the compute units the transaction used.
pub fn try_send_cu(
    svm: &mut MagicSVM,
    target: TransactionTarget,
    signers: &[&Keypair],
    ixs: &[Instruction],
) -> Result<u64, (TransactionError, Vec<String>)> {
    let tx = sign(signers, ixs, svm.latest_blockhash_for(target));
    let result = svm.send_transaction_to(target, tx);
    svm.expire_blockhash_for(target);
    result
        .map(|meta| meta.compute_units_consumed)
        .map_err(|failed| (failed.err, failed.meta.logs))
}

pub fn send(svm: &mut MagicSVM, target: TransactionTarget, signers: &[&Keypair], ixs: &[Instruction], label: &str) {
    if let Err((err, logs)) = try_send(svm, target, signers, ixs) {
        panic!("{label} failed on {target:?}: {err:?}\nlogs: {logs:#?}");
    }
}

/// Asserts a transaction failed with this custom error code (in any of its instructions).
#[track_caller]
pub fn expect_code(result: TxResult, code: u32) {
    match result {
        Ok(()) => panic!("expected error {code}, but the transaction succeeded"),
        Err((TransactionError::InstructionError(_, InstructionError::Custom(got)), logs)) => {
            assert_eq!(got, code, "wrong error code; logs: {logs:#?}");
        }
        Err((other, logs)) => panic!("expected error {code}, got {other:?}; logs: {logs:#?}"),
    }
}

#[track_caller]
pub fn expect_ok(result: TxResult, label: &str) {
    if let Err((err, logs)) = result {
        panic!("{label} failed: {err:?}\nlogs: {logs:#?}");
    }
}

// ---------------------------------------------------------------- the game fixture

/// One player in a planned round: their call, real side and stake.
#[derive(Clone, Copy, Debug)]
pub struct Plan {
    pub call: u8,
    pub real: u8,
    pub amount: u64,
}

pub fn plan(call: u8, real: u8, amount: u64) -> Plan {
    Plan { call, real, amount }
}

pub struct Game {
    pub svm: MagicSVM,
    pub admin: Keypair,
    pub keeper: Keypair,
    pub treasury: Keypair,
    pub usdc: Address,
    /// Wrapped SOL (the native mint), the second table set's stake token.
    pub wsol: Address,
    /// The table the helpers act on, and its stake token.
    pub slot_id: u16,
    pub mint: Address,
}

/// The harness's default table limits ($1 - $100), which the original betting tests check.
pub const TEST_MIN: u64 = USD;
pub const TEST_MAX: u64 = 100 * USD;
/// Wrapped SOL's mint address.
pub fn native_mint() -> Address {
    ad(twofaced::NATIVE_MINT)
}

impl Game {
    /// Config, one Births-next-hour table set up and delegated, its pool made private, and the treasury's
    /// rollup USDC account opened (holds 1 base unit).
    pub fn new() -> Self {
        let mut game = Self::bare();
        game.init_config();
        game.setup_slot(SLOT_ID);
        game
    }

    /// Game::new() plus a USDC table for another market, with every helper pointed at it.
    pub fn with_table(slot_id: u16) -> Self {
        let mut game = Self::new();
        if slot_id != SLOT_ID {
            game.setup_slot(slot_id);
        }
        game.use_table(slot_id);
        game
    }

    /// Only the simulator, the program, the mint, and funded admin/keeper/treasury. No program calls.
    pub fn bare() -> Self {
        let admin = Keypair::new();
        let keeper = Keypair::new();
        let treasury = Keypair::new();
        let usdc = Keypair::new();
        let mut svm = MagicSVM::new();
        let so = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/deploy/twofaced.so");
        svm.add_program_from_file(program_id(), &so)
            .unwrap_or_else(|e| panic!("load {}: {e}", so.display()));
        for k in [&admin, &keeper, &treasury] {
            svm.airdrop(&k.pubkey(), 100 * LAMPORTS_PER_SOL).expect("airdrop");
        }
        let usdc_address = usdc.pubkey();
        let mut game = Self {
            svm,
            admin,
            keeper,
            treasury,
            usdc: usdc_address,
            wsol: native_mint(),
            slot_id: SLOT_ID,
            mint: usdc_address,
        };
        game.set_time(START);

        // USDC: 6 decimals, admin is the mint authority.
        let mut init_mint = vec![0u8, 6];
        init_mint.extend_from_slice(game.admin.pubkey().as_ref());
        init_mint.push(0);
        let admin_pk = game.admin.pubkey();
        let rent = game.svm.minimum_balance_for_rent_exemption(MINT_SIZE);
        let ixs = vec![
            system_instruction::create_account(&admin_pk, &usdc.pubkey(), rent, MINT_SIZE as u64, &TOKEN_PROGRAM_ID),
            Instruction {
                program_id: TOKEN_PROGRAM_ID,
                accounts: vec![
                    AccountMeta::new(usdc.pubkey(), false),
                    AccountMeta::new_readonly(solana_sdk_ids::sysvar::rent::id(), false),
                ],
                data: init_mint,
            },
            // the eSPL rent PDA pays for ephemeral token accounts
            system_instruction::transfer(&admin_pk, &find_rent_pda().0, LAMPORTS_PER_SOL),
        ];
        let admin = game.admin.insecure_clone();
        send(&mut game.svm, Base, &[&admin, &usdc], &ixs, "create USDC");

        // The treasury's USDC on the rollup (also sets up the mint's global vault).
        let treasury = game.treasury.insecure_clone();
        game.deposit(&treasury, 1, true);

        // Wrapped SOL: the native mint as Solana has it (no authority, 9 decimals), and the treasury's
        // wrapped-SOL account on the rollup (sets up that mint's vault too).
        if game.svm.get_account(&game.wsol).filter(|a| a.lamports > 0).is_none() {
            let mut data = vec![0u8; MINT_SIZE];
            data[44] = 9; // decimals
            data[45] = 1; // initialized
            let account = StockAccount { lamports: LAMPORTS_PER_SOL, data, owner: TOKEN_PROGRAM_ID, executable: false, rent_epoch: 0 };
            game.svm.set_account(game.wsol, account).expect("native mint");
        }
        let wsol = game.wsol;
        game.deposit_token(&treasury, &wsol, 1, true);
        game
    }

    pub fn init_config(&mut self) {
        let admin = self.admin.insecure_clone();
        let i = self.ix_init_config(&admin.pubkey(), FEE_BPS);
        send(&mut self.svm, Base, &[&admin], &[i], "init_config");
    }

    /// A USDC table with the harness's default limits.
    pub fn setup_slot(&mut self, slot_id: u16) {
        let usdc = self.usdc;
        self.setup_table(slot_id, &usdc, TEST_MIN, TEST_MAX);
    }

    /// Any table: its stake token and bet limits. Does not switch the helpers to it (see use_table).
    pub fn setup_table(&mut self, slot_id: u16, mint: &Address, min_bet: u64, max_bet: u64) {
        let admin = self.admin.insecure_clone();
        let keeper = self.keeper.insecure_clone();
        let init = self.ix_init_table(&admin.pubkey(), slot_id, mint, min_bet, max_bet);
        match try_send_cu(&mut self.svm, Base, &[&admin], &[compute_limit_ix(INIT_SLOT_COMPUTE_UNITS), init]) {
            Ok(units) if units > 150_000 => eprintln!("init_slot used {units} compute units"),
            Ok(_) => {}
            Err((err, logs)) => panic!("init_slot failed: {err:?}\nlogs: {logs:#?}"),
        }
        let delegate = self.ix_delegate_slot(&admin.pubkey(), slot_id);
        send(&mut self.svm, Base, &[&admin], &[delegate], "delegate_slot");
        let permission = self.ix_init_pool_permission(&keeper.pubkey(), slot_id);
        send(&mut self.svm, Ephemeral, &[&keeper], &[permission], "init_pool_permission");
    }

    /// Points every helper (bets, pay-outs, escrow, reads) at this table and its stake token.
    pub fn use_table(&mut self, slot_id: u16) {
        self.slot_id = slot_id;
        self.mint = ad(self.slot().mint);
    }

    // ---- clock

    pub fn set_time(&mut self, ts: i64) {
        let mut clock = self.svm.base().get_sysvar::<Clock>();
        clock.unix_timestamp = ts;
        self.svm.set_sysvar(&clock);
    }

    pub fn now(&self) -> i64 {
        self.svm.base().get_sysvar::<Clock>().unix_timestamp
    }

    // ---- players

    /// Moves `amount` USDC into `owner`'s rollup token account (eATA, delegated).
    pub fn deposit(&mut self, owner: &Keypair, amount: u64, init_vault: bool) {
        let usdc = self.usdc;
        self.deposit_token(owner, &usdc, amount, init_vault);
    }

    /// Moves `amount` of `mint` into `owner`'s rollup token account (eATA, delegated). USDC is minted
    /// by the admin; wrapped SOL is made the way a wallet makes it: send lamports to the wrapped-SOL
    /// account, then SyncNative.
    pub fn deposit_token(&mut self, owner: &Keypair, mint: &Address, amount: u64, init_vault: bool) {
        let o = owner.pubkey();
        let mint = *mint;
        let mut ixs = vec![create_ata_ix(o, o, mint)];
        if mint == self.wsol {
            ixs.push(system_instruction::transfer(&o, &ata(&o, &mint), amount));
            ixs.push(Instruction {
                program_id: TOKEN_PROGRAM_ID,
                accounts: vec![AccountMeta::new(ata(&o, &mint), false)],
                data: vec![17], // SyncNative
            });
        } else {
            ixs.push(mint_to_ix(mint, ata(&o, &mint), self.admin.pubkey(), amount));
        }
        ixs.push(InitializeEphemeralAtaBuilder { payer: o, user: o, mint }.instruction());
        if init_vault {
            let vault = GlobalVault::find_pda(&mint).0;
            ixs.push(InitializeGlobalVaultBuilder { payer: o, mint }.instruction());
            ixs.push(create_ata_ix(o, vault, mint));
            ixs.push(
                DelegateEphemeralAtaBuilder { payer: o, user: vault, mint, validator: Some(self.svm.validator_identity()) }
                    .instruction(),
            );
        }
        ixs.push(DepositSplTokensBuilder { authority: o, user: o, mint, amount }.instruction());
        ixs.push(
            DelegateEphemeralAtaBuilder { payer: o, user: o, mint, validator: Some(self.svm.validator_identity()) }
                .instruction(),
        );
        let admin = self.admin.insecure_clone();
        // the admin signs only as USDC's mint authority
        if mint == self.wsol {
            send(&mut self.svm, Base, &[owner], &ixs, "deposit wrapped SOL");
        } else {
            send(&mut self.svm, Base, &[owner, &admin], &ixs, "deposit tokens");
        }
    }

    /// A new wallet with SOL, `usdc` on the rollup, and a delegated profile.
    pub fn player(&mut self, usdc: u64) -> Keypair {
        let usdc_mint = self.usdc;
        self.player_with(&usdc_mint, usdc)
    }

    /// A new wallet with SOL for fees, `amount` of `mint` on the rollup, and a delegated profile.
    pub fn player_with(&mut self, mint: &Address, amount: u64) -> Keypair {
        let p = Keypair::new();
        self.svm.airdrop(&p.pubkey(), 10 * LAMPORTS_PER_SOL + if *mint == self.wsol { amount } else { 0 }).expect("airdrop");
        self.deposit_token(&p, mint, amount, false);
        let create = self.ix_create_profile(&p.pubkey());
        send(&mut self.svm, Base, &[&p], &[create], "create_profile");
        let delegate = self.ix_delegate_profile(&p.pubkey());
        send(&mut self.svm, Base, &[&p], &[delegate], "delegate_profile");
        p
    }

    pub fn players(&mut self, n: usize, usdc: u64) -> Vec<Keypair> {
        (0..n).map(|_| self.player(usdc)).collect()
    }

    // ---- round steps (keeper unless said otherwise)

    /// The current table's market (0 Births 1h, 1 $100 club, 2 Crown, 3 Births 15m, 4 Category race).
    pub fn market(&self) -> u8 {
        twofaced::market_of_slot(self.slot_id)
    }

    /// OVER/UNDER markets take a line at open; Crown and the race take 0.
    pub fn default_line(&self) -> i64 {
        match self.market() {
            twofaced::MARKET_CROWN | twofaced::MARKET_RACE => 0,
            _ => LINE,
        }
    }

    pub fn try_open_with(&mut self, lock_ts: i64, close_ts: i64, line: i64, open_hash: [u8; 32]) -> TxResult {
        let k = self.keeper.insecure_clone();
        let i = self.ix_open(&k.pubkey(), lock_ts, close_ts, line, open_hash);
        try_send(&mut self.svm, Ephemeral, &[&k], &[i])
    }

    /// open_round with the market's default line.
    pub fn try_open(&mut self, lock_ts: i64, close_ts: i64) -> TxResult {
        let line = self.default_line();
        self.try_open_with(lock_ts, close_ts, line, H_OPEN)
    }

    /// Opens the default round (now = START unless the test moved the clock) with the market's default line.
    pub fn open(&mut self) {
        let line = self.default_line();
        self.open_line(line);
    }

    /// Opens the default round with this line.
    pub fn open_line(&mut self, line: i64) {
        let now = self.now();
        expect_ok(self.try_open_with(now + 900, now + 2_700, line, H_OPEN), "open_round");
    }

    /// place_bet + protect_bet in one transaction, as the app sends them.
    pub fn try_bet(&mut self, player: &Keypair, call: u8, real: u8, amount: u64) -> TxResult {
        let place = self.ix_place_bet(&player.pubkey(), &ata(&player.pubkey(), &self.mint), call, real, amount);
        let protect = self.ix_protect_bet(&player.pubkey());
        try_send(&mut self.svm, Ephemeral, &[player], &[place, protect])
    }

    pub fn bet(&mut self, player: &Keypair, call: u8, real: u8, amount: u64) {
        expect_ok(self.try_bet(player, call, real, amount), "bet");
    }

    pub fn try_challenge(&mut self, player: &Keypair, target_index: u8, says_lie: bool) -> TxResult {
        let i = self.ix_challenge(&player.pubkey(), target_index, says_lie);
        try_send(&mut self.svm, Ephemeral, &[player], &[i])
    }

    pub fn challenge(&mut self, player: &Keypair, target_index: u8, says_lie: bool) {
        expect_ok(self.try_challenge(player, target_index, says_lie), "challenge");
    }

    pub fn try_publish(&mut self) -> TxResult {
        let k = self.keeper.insecure_clone();
        let i = self.ix_publish(&k.pubkey());
        try_send(&mut self.svm, Ephemeral, &[&k], &[i])
    }

    /// lock_round with the keeper's report at lock: two numbers (the race's category caps), the subject (Crown's
    /// champion pool) and the lock snapshot's fingerprint.
    pub fn try_lock(&mut self, a: i64, b: i64, subject: Pubkey) -> TxResult {
        let k = self.keeper.insecure_clone();
        let i = self.ix_lock(&k.pubkey(), a, b, subject, H_LOCK);
        try_send(&mut self.svm, Ephemeral, &[&k], &[i])
    }

    /// Moves the clock to the round's lock time and locks an OVER/UNDER round (nothing to report at lock).
    pub fn lock_now(&mut self) {
        let lock_ts = self.slot().lock_ts;
        self.set_time(lock_ts);
        expect_ok(self.try_lock(0, 0, Pubkey::default()), "lock_round");
    }

    /// settle_round with the keeper's report at close: two numbers (the count, or the race's caps), the top
    /// pools (Crown) and the close snapshot's fingerprint.
    pub fn try_settle(&mut self, a: i64, b: i64, top: Vec<Pubkey>) -> TxResult {
        let k = self.keeper.insecure_clone();
        let i = self.ix_settle(&k.pubkey(), a, b, top, H_CLOSE);
        try_send(&mut self.svm, Ephemeral, &[&k], &[compute_limit_ix(1_400_000), i])
    }

    /// Moves the clock to the round's close time and settles an OVER/UNDER round on `count`.
    pub fn settle_at(&mut self, count: i64) {
        let close_ts = self.slot().close_ts;
        self.set_time(close_ts);
        expect_ok(self.try_settle(count, 0, vec![]), "settle_round");
    }

    pub fn try_pay(&mut self, index: u8) -> TxResult {
        let player = ad(self.slot().roster[index as usize].player);
        let k = self.keeper.insecure_clone();
        let i = self.ix_pay_out(&k.pubkey(), &player, index);
        try_send(&mut self.svm, Ephemeral, &[&k], &[i])
    }

    pub fn pay_all(&mut self) {
        for index in 0..self.slot().player_count {
            expect_ok(self.try_pay(index), "pay_out");
        }
    }

    pub fn try_close(&mut self) -> TxResult {
        let k = self.keeper.insecure_clone();
        let i = self.ix_close(&k.pubkey());
        try_send(&mut self.svm, Ephemeral, &[&k], &[i])
    }

    /// retire_slot on the rollup, signed by `signer` (the keeper pays the fee so the admin's
    /// lamports only move by what the program sends it).
    pub fn try_retire(&mut self, signer: &Keypair) -> TxResult {
        let k = self.keeper.insecure_clone();
        let i = self.ix_retire_slot(&signer.pubkey());
        try_send(&mut self.svm, Ephemeral, &[&k, signer], &[i])
    }

    /// close_slot on Solana, signed by `signer`; the keeper pays the fee.
    pub fn try_close_slot(&mut self, signer: &Keypair) -> TxResult {
        let k = self.keeper.insecure_clone();
        let i = self.ix_close_slot(&signer.pubkey());
        try_send(&mut self.svm, Base, &[&k, signer], &[i])
    }

    /// close_config on Solana, signed by `signer`; the keeper pays the fee.
    pub fn try_close_config(&mut self, signer: &Keypair) -> TxResult {
        let k = self.keeper.insecure_clone();
        let i = self.ix_close_config(&signer.pubkey());
        try_send(&mut self.svm, Base, &[&k, signer], &[i])
    }

    /// Lamports of an account on Solana (0 if it doesn't exist).
    pub fn base_lamports(&self, address: &Address) -> u64 {
        self.svm.get_account(address).map(|a| a.lamports).unwrap_or(0)
    }

    /// Owner of an account on Solana.
    pub fn base_owner(&self, address: &Address) -> Option<Address> {
        self.svm.get_account(address).filter(|a| a.lamports > 0).map(|a| a.owner)
    }

    /// An OVER/UNDER round: opens with `line`, places every planned bet (player i = roster index i), makes the
    /// challenges (challenger, target, says_lie), locks, and settles on `count` (OVER = side 1 wins if
    /// count > line, else UNDER = side 2).
    pub fn play_round(
        &mut self,
        players: &[Keypair],
        plans: &[Plan],
        challenges: &[(usize, usize, bool)],
        line: i64,
        count: i64,
    ) {
        self.open_line(line);
        for (p, b) in players.iter().zip(plans) {
            self.bet(p, b.call, b.real, b.amount);
        }
        for &(c, t, lie) in challenges {
            self.challenge(&players[c], t as u8, lie);
        }
        self.lock_now();
        self.settle_at(count);
    }

    // ---- reading state ("god view": straight from the ledgers, ignoring permissions)

    fn raw(&self, address: &Address) -> Option<Vec<u8>> {
        if let Some(a) = self.svm.ephemeral().get_account(address) {
            if a.lamports > 0 || !a.data.is_empty() {
                return Some(a.data.clone());
            }
        }
        self.svm.get_account(address).filter(|a| a.lamports > 0).map(|a| a.data)
    }

    /// Rollup-only (ephemeral) accounts hold no lamports (their rent sits in the vault): an account
    /// exists if it has lamports or data.
    pub fn exists_on_rollup(&self, address: &Address) -> bool {
        self.svm.ephemeral().get_account(address).is_some_and(|a| a.lamports > 0 || !a.data.is_empty())
    }

    pub fn rollup_lamports(&self, address: &Address) -> u64 {
        self.svm.ephemeral().get_account(address).map(|a| a.lamports).unwrap_or(0)
    }

    fn decode<T: AccountDeserialize>(&self, address: &Address, what: &str) -> T {
        let data = self.raw(address).unwrap_or_else(|| panic!("missing {what} {address}"));
        T::try_deserialize(&mut &data[..]).unwrap_or_else(|e| panic!("decode {what}: {e:?}"))
    }

    pub fn config(&self) -> Config {
        self.decode(&config_pda(), "config")
    }

    pub fn slot(&self) -> RoundSlot {
        self.decode(&slot_pda(self.slot_id), "slot")
    }

    /// The slot as committed to Solana (base layer copy).
    pub fn slot_on_base(&self) -> RoundSlot {
        let data = self.svm.get_account(&slot_pda(self.slot_id)).expect("slot on base").data;
        RoundSlot::try_deserialize(&mut &data[..]).expect("decode base slot")
    }

    pub fn pool(&self) -> Pool {
        self.decode(&pool_pda(&slot_pda(self.slot_id)), "pool")
    }

    pub fn bet_state(&self, player: &Address) -> Option<Bet> {
        let data = self.raw(&bet_pda(&slot_pda(self.slot_id), player))?;
        Some(Bet::try_deserialize(&mut &data[..]).expect("decode bet"))
    }

    pub fn profile(&self, player: &Address) -> Profile {
        self.decode(&profile_pda(player), "profile")
    }

    /// A wallet's USDC on the rollup.
    pub fn usdc_of(&self, owner: &Address) -> u64 {
        self.tokens_of(owner, &self.usdc)
    }

    /// A wallet's balance of `mint` on the rollup.
    pub fn tokens_of(&self, owner: &Address, mint: &Address) -> u64 {
        let data = self.raw(&ata(owner, mint)).unwrap_or_else(|| panic!("no {mint} account for {owner}"));
        u64::from_le_bytes(data[64..72].try_into().unwrap())
    }

    /// The current table's escrow, in its own token.
    pub fn escrow(&self) -> u64 {
        self.tokens_of(&slot_pda(self.slot_id), &self.mint)
    }

    /// What a viewer can read through the rollup's permission rules (None = logged-out viewer).
    pub fn can_read(&mut self, viewer: Option<Address>, address: &Address) -> bool {
        self.svm.set_authorized_user(viewer);
        let seen = self.svm.get_account_for(Ephemeral, address).is_some_and(|a| a.lamports > 0 || !a.data.is_empty());
        self.svm.set_authorized_user(None);
        seen
    }

    // ---- instruction builders

    pub fn ix_init_config(&self, admin: &Address, fee_bps: u16) -> Instruction {
        ix(
            instruction::InitConfig { fee_bps },
            accounts::InitConfig {
                admin: pk(admin),
                config: pk(&config_pda()),
                keeper: pk(&self.keeper.pubkey()),
                treasury: pk(&self.treasury.pubkey()),
                system_program: system_program::ID,
            },
        )
    }

    /// A USDC table with the harness's default limits.
    pub fn ix_init_slot(&self, admin: &Address, slot_id: u16) -> Instruction {
        self.ix_init_table(admin, slot_id, &self.usdc, TEST_MIN, TEST_MAX)
    }

    pub fn ix_init_table(&self, admin: &Address, slot_id: u16, mint: &Address, min_bet: u64, max_bet: u64) -> Instruction {
        let slot = slot_pda(slot_id);
        let slot_eata = eata(&slot, mint);
        let buffer = Address::find_program_address(&[b"buffer", slot_eata.as_ref()], &ESPL_TOKEN_PROGRAM_ID).0;
        ix(
            instruction::InitSlot { slot_id, min_bet, max_bet },
            accounts::InitSlot {
                admin: pk(admin),
                config: pk(&config_pda()),
                slot: pk(&slot),
                pool: pk(&pool_pda(&slot)),
                mint: pk(mint),
                slot_tokens: pk(&ata(&slot, mint)),
                slot_eata: pk(&slot_eata),
                slot_eata_buffer: pk(&buffer),
                slot_eata_record: pk(&delegation_record_pda_from_delegated_account(&slot_eata)),
                slot_eata_metadata: pk(&delegation_metadata_pda_from_delegated_account(&slot_eata)),
                ephemeral_token_program: pk(&ESPL_TOKEN_PROGRAM_ID),
                delegation_program: twofaced::instructions::admin::DELEGATION_PROGRAM_ID,
                validator: Some(pk(&self.svm.validator_identity())),
                token_program: pk(&TOKEN_PROGRAM_ID),
                associated_token_program: pk(&ASSOCIATED_TOKEN_PROGRAM_ID),
                system_program: system_program::ID,
            },
        )
    }

    pub fn ix_delegate_slot(&self, admin: &Address, slot_id: u16) -> Instruction {
        let slot = slot_pda(slot_id);
        let pool = pool_pda(&slot);
        ix(
            instruction::DelegateSlot { slot_id },
            accounts::DelegateSlot {
                admin: pk(admin),
                config: pk(&config_pda()),
                buffer_slot: pk(&delegate_buffer_pda_from_delegated_account_and_owner_program(&slot, &program_id())),
                delegation_record_slot: pk(&delegation_record_pda_from_delegated_account(&slot)),
                delegation_metadata_slot: pk(&delegation_metadata_pda_from_delegated_account(&slot)),
                slot: pk(&slot),
                buffer_pool: pk(&delegate_buffer_pda_from_delegated_account_and_owner_program(&pool, &program_id())),
                delegation_record_pool: pk(&delegation_record_pda_from_delegated_account(&pool)),
                delegation_metadata_pool: pk(&delegation_metadata_pda_from_delegated_account(&pool)),
                pool: pk(&pool),
                validator: Some(pk(&self.svm.validator_identity())),
                owner_program: twofaced::ID,
                delegation_program: twofaced::instructions::admin::DELEGATION_PROGRAM_ID,
                system_program: system_program::ID,
            },
        )
    }

    pub fn ix_init_pool_permission(&self, keeper: &Address, slot_id: u16) -> Instruction {
        let slot = slot_pda(slot_id);
        let pool = pool_pda(&slot);
        ix(
            instruction::InitPoolPermission {},
            accounts::InitPoolPermission {
                keeper: pk(keeper),
                config: pk(&config_pda()),
                slot: pk(&slot),
                pool: pk(&pool),
                pool_permission: pk(&permission_pda(&pool)),
                permission_program: pk(&PERMISSION_PROGRAM_ID),
                ephemeral_vault: pk(&EPHEMERAL_VAULT_ID),
                magic_program: pk(&MAGIC_PROGRAM_ID),
            },
        )
    }

    pub fn ix_create_profile(&self, player: &Address) -> Instruction {
        ix(
            instruction::CreateProfile {},
            accounts::CreateProfile {
                player: pk(player),
                profile: pk(&profile_pda(player)),
                system_program: system_program::ID,
            },
        )
    }

    pub fn ix_delegate_profile(&self, player: &Address) -> Instruction {
        let profile = profile_pda(player);
        ix(
            instruction::DelegateProfile {},
            accounts::DelegateProfile {
                player: pk(player),
                buffer_profile: pk(&delegate_buffer_pda_from_delegated_account_and_owner_program(&profile, &program_id())),
                delegation_record_profile: pk(&delegation_record_pda_from_delegated_account(&profile)),
                delegation_metadata_profile: pk(&delegation_metadata_pda_from_delegated_account(&profile)),
                profile: pk(&profile),
                validator: Some(pk(&self.svm.validator_identity())),
                owner_program: twofaced::ID,
                delegation_program: twofaced::instructions::admin::DELEGATION_PROGRAM_ID,
                system_program: system_program::ID,
            },
        )
    }

    fn keeper_round(&self, keeper: &Address) -> accounts::KeeperRound {
        let slot = slot_pda(self.slot_id);
        accounts::KeeperRound {
            keeper: pk(keeper),
            config: pk(&config_pda()),
            slot: pk(&slot),
            pool: pk(&pool_pda(&slot)),
        }
    }

    pub fn ix_open(&self, keeper: &Address, lock_ts: i64, close_ts: i64, line: i64, open_hash: [u8; 32]) -> Instruction {
        let pool = pool_pda(&slot_pda(self.slot_id));
        ix(
            instruction::OpenRound { lock_ts, close_ts, line, open_hash },
            accounts::OpenRound {
                round: self.keeper_round(keeper),
                pool_permission: pk(&permission_pda(&pool)),
                permission_program: pk(&PERMISSION_PROGRAM_ID),
                ephemeral_vault: pk(&EPHEMERAL_VAULT_ID),
                magic_program: pk(&MAGIC_PROGRAM_ID),
            },
        )
    }

    pub fn ix_publish(&self, keeper: &Address) -> Instruction {
        ix(instruction::PublishSplit {}, self.keeper_round(keeper))
    }

    pub fn ix_lock(&self, keeper: &Address, a: i64, b: i64, subject: Pubkey, lock_hash: [u8; 32]) -> Instruction {
        ix(instruction::LockRound { a, b, subject, lock_hash }, self.keeper_round(keeper))
    }

    pub fn ix_settle(&self, keeper: &Address, a: i64, b: i64, top: Vec<Pubkey>, close_hash: [u8; 32]) -> Instruction {
        let pool = pool_pda(&slot_pda(self.slot_id));
        ix(
            instruction::SettleRound { a, b, top, close_hash },
            accounts::SettleRound {
                round: self.keeper_round(keeper),
                pool_permission: pk(&permission_pda(&pool)),
                permission_program: pk(&PERMISSION_PROGRAM_ID),
                ephemeral_vault: pk(&EPHEMERAL_VAULT_ID),
                magic_program: pk(&MAGIC_PROGRAM_ID),
            },
        )
    }

    pub fn ix_close(&self, keeper: &Address) -> Instruction {
        let slot = slot_pda(self.slot_id);
        ix(
            instruction::CloseRound {},
            accounts::CloseRound {
                keeper: pk(keeper),
                config: pk(&config_pda()),
                slot: pk(&slot),
                pool: pk(&pool_pda(&slot)),
                slot_tokens: pk(&ata(&slot, &self.mint)),
                treasury_tokens: pk(&ata(&self.treasury.pubkey(), &self.mint)),
                token_program: pk(&TOKEN_PROGRAM_ID),
            },
        )
    }

    /// Rollup: hand the slot, its pool and its escrow back to Solana (admin only, slot must be Free).
    pub fn ix_retire_slot(&self, admin: &Address) -> Instruction {
        let slot = slot_pda(self.slot_id);
        let pool = pool_pda(&slot);
        ix(
            instruction::RetireSlot {},
            accounts::RetireSlot {
                admin: pk(admin),
                config: pk(&config_pda()),
                slot: pk(&slot),
                pool: pk(&pool),
                slot_tokens: pk(&ata(&slot, &self.mint)),
                treasury_tokens: pk(&ata(&self.treasury.pubkey(), &self.mint)),
                slot_eata: pk(&eata(&slot, &self.mint)),
                pool_permission: pk(&permission_pda(&pool)),
                permission_program: pk(&PERMISSION_PROGRAM_ID),
                ephemeral_vault: pk(&EPHEMERAL_VAULT_ID),
                token_program: pk(&TOKEN_PROGRAM_ID),
                ephemeral_token_program: pk(&ESPL_TOKEN_PROGRAM_ID),
                magic_program: pk(&MAGIC_PROGRAM_ID),
                magic_context: pk(&MAGIC_CONTEXT_ID),
                // MagicSVM 0.3.1's eSPL takes exactly 5 accounts; devnet/mainnet pass the validator's
                // magic fee vault here (see admin.rs RetireSlot).
                magic_fee_vault: None,
            },
        )
    }

    /// Solana: close the retired slot, its pool and both escrow accounts; every lamport to the admin.
    pub fn ix_close_slot(&self, admin: &Address) -> Instruction {
        let slot = slot_pda(self.slot_id);
        ix(
            instruction::CloseSlot {},
            accounts::CloseSlot {
                admin: pk(admin),
                config: pk(&config_pda()),
                slot: pk(&slot),
                pool: pk(&pool_pda(&slot)),
                mint: pk(&self.mint),
                slot_tokens: pk(&ata(&slot, &self.mint)),
                slot_eata: pk(&eata(&slot, &self.mint)),
                ephemeral_token_program: pk(&ESPL_TOKEN_PROGRAM_ID),
                token_program: pk(&TOKEN_PROGRAM_ID),
            },
        )
    }

    /// Solana: close the config; its rent to the admin.
    pub fn ix_close_config(&self, admin: &Address) -> Instruction {
        ix(instruction::CloseConfig {}, accounts::CloseConfig { admin: pk(admin), config: pk(&config_pda()) })
    }

    pub fn ix_place_bet(&self, player: &Address, player_tokens: &Address, call: u8, real_side: u8, amount: u64) -> Instruction {
        self.ix_place_bet_with(player, &bet_pda(&slot_pda(self.slot_id), player), player_tokens, call, real_side, amount)
    }

    /// place_bet with every account spelled out, for the "bet is bound to the signer" tests.
    pub fn ix_place_bet_with(
        &self,
        player: &Address,
        bet: &Address,
        player_tokens: &Address,
        call: u8,
        real_side: u8,
        amount: u64,
    ) -> Instruction {
        let slot = slot_pda(self.slot_id);
        ix(
            instruction::PlaceBet { call, real_side, amount },
            accounts::PlaceBet {
                player: pk(player),
                config: pk(&config_pda()),
                slot: pk(&slot),
                pool: pk(&pool_pda(&slot)),
                bet: pk(bet),
                player_tokens: pk(player_tokens),
                slot_tokens: pk(&ata(&slot, &self.mint)),
                token_program: pk(&TOKEN_PROGRAM_ID),
                vault: pk(&EPHEMERAL_VAULT_ID),
                magic_program: pk(&MAGIC_PROGRAM_ID),
            },
        )
    }

    pub fn ix_protect_bet(&self, player: &Address) -> Instruction {
        let slot = slot_pda(self.slot_id);
        let bet = bet_pda(&slot, player);
        ix(
            instruction::ProtectBet {},
            accounts::ProtectBet {
                player: pk(player),
                slot: pk(&slot),
                bet: pk(&bet),
                bet_permission: pk(&permission_pda(&bet)),
                permission_program: pk(&PERMISSION_PROGRAM_ID),
                ephemeral_vault: pk(&EPHEMERAL_VAULT_ID),
                magic_program: pk(&MAGIC_PROGRAM_ID),
            },
        )
    }

    pub fn ix_challenge(&self, player: &Address, target_index: u8, says_lie: bool) -> Instruction {
        ix(
            instruction::Challenge { target_index, says_lie },
            accounts::Challenge { player: pk(player), slot: pk(&slot_pda(self.slot_id)) },
        )
    }

    pub fn ix_pay_out(&self, crank: &Address, player: &Address, index: u8) -> Instruction {
        let slot = slot_pda(self.slot_id);
        let bet = bet_pda(&slot, player);
        ix(
            instruction::PayOut { index },
            accounts::PayOut {
                crank: pk(crank),
                config: pk(&config_pda()),
                slot: pk(&slot),
                pool: pk(&pool_pda(&slot)),
                player: pk(player),
                bet: pk(&bet),
                bet_permission: pk(&permission_pda(&bet)),
                player_tokens: pk(&ata(player, &self.mint)),
                slot_tokens: pk(&ata(&slot, &self.mint)),
                profile: pk(&profile_pda(player)),
                permission_program: pk(&PERMISSION_PROGRAM_ID),
                token_program: pk(&TOKEN_PROGRAM_ID),
                vault: pk(&EPHEMERAL_VAULT_ID),
                magic_program: pk(&MAGIC_PROGRAM_ID),
            },
        )
    }
}

// ---------------------------------------------------------------- expected results from the pure math

fn side(s: u8) -> Side {
    if s == SIDE_UP {
        Side::Up
    } else {
        Side::Down
    }
}

/// What settlement.rs (21 unit tests + fuzz) says an OVER/UNDER round with this line and count must pay.
/// The on-chain round must match it. OVER (side 1) wins on count > line, else UNDER (side 2): no ties.
pub fn expected(plans: &[Plan], challenges: &[(usize, usize, bool)], line: i64, count: i64) -> settlement::Settlement {
    let bets: Vec<BetIn> = plans
        .iter()
        .map(|p| BetIn { amount: p.amount, real: side(p.real), call: side(p.call) })
        .collect();
    let chs: Vec<ChallengeIn> = challenges
        .iter()
        .map(|&(c, t, lie)| ChallengeIn { challenger: c, target: t, says_lie: lie })
        .collect();
    let outcome = if count > line { Outcome::Up } else { Outcome::Down };
    settlement::settle(&bets, &chs, outcome, FEE_BPS as u64).expect("pure settlement")
}

/// A tiny deterministic generator for the on-chain fuzz rounds (no extra crates).
pub struct Rng(pub u64);

impl Rng {
    pub fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }

    pub fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}
