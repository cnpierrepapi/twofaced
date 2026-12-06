//! PLAN 5, opening and slots: tests 1-4, plus the one-time setup they all rest on.

use crate::common::*;
use ephemeral_rollups_sdk::{access_control::structs::EphemeralPermission, consts::PERMISSION_PROGRAM_ID};
use solana_address::Address;
use solana_keypair::Keypair;
use solana_signer::Signer;
use twofaced::state::RoundStatus;

#[test]
fn setup_makes_a_free_private_slot_on_the_rollup() {
    let g = Game::new();

    let config = g.config();
    assert_eq!(ad(config.admin), g.admin.pubkey());
    assert_eq!(ad(config.keeper), g.keeper.pubkey());
    assert_eq!(ad(config.treasury), g.treasury.pubkey());
    assert_eq!(config.fee_bps, FEE_BPS);

    // the table carries its own stake token and limits (5 Dec: one program, SOL and USDC tables)
    let slot = g.slot();
    assert_eq!(ad(slot.mint), g.usdc);
    assert_eq!((slot.min_bet, slot.max_bet), (TEST_MIN, TEST_MAX));
    assert_eq!(slot.slot_id, SLOT_ID);
    assert_eq!((slot.market, slot.slot_index), (twofaced::MARKET_BIRTHS_1H, 0));
    // tables live under the "table" seed (6 Dec), so they can never land on an old "slot" address
    assert_eq!(twofaced::SLOT_SEED, b"table");
    let old = Address::find_program_address(&[b"slot", &SLOT_ID.to_le_bytes()], &program_id()).0;
    assert_ne!(slot_pda(SLOT_ID), old);
    // the hand-written size matches the account; the roster is a list of exactly 32 seats (a list keeps the
    // decoder under Solana's 4 KB stack frame)
    assert_eq!(<twofaced::state::RoundSlot as anchor_lang::Space>::INIT_SPACE, 1_719);
    assert_eq!(g.svm.ephemeral().get_account(&slot_pda(SLOT_ID)).unwrap().data.len(), 8 + 1_719);
    assert_eq!(slot.roster.len(), twofaced::MAX_PLAYERS);
    assert_eq!(slot.status, RoundStatus::Free);
    assert_eq!(slot.round_number, 0);
    assert_eq!(slot.player_count, 0);
    // the slot sponsors bet accounts on the rollup, so it holds lamports for their rent
    assert!(g.rollup_lamports(&slot_pda(SLOT_ID)) >= twofaced::SLOT_SPONSOR_LAMPORTS);

    // slot and pool are handed to the rollup (owned by the delegation program on Solana)
    let delegation = ad(twofaced::instructions::admin::DELEGATION_PROGRAM_ID);
    let pool = pool_pda(&slot_pda(SLOT_ID));
    assert_eq!(g.svm.get_account(&slot_pda(SLOT_ID)).unwrap().owner, delegation);
    assert_eq!(g.svm.get_account(&pool).unwrap().owner, delegation);

    // the pool is private with no members: nobody can read it
    let permission = g.svm.ephemeral().get_account(&permission_pda(&pool)).expect("pool permission");
    assert_eq!(permission.owner, PERMISSION_PROGRAM_ID);
    let permission = EphemeralPermission::from_bytes(&permission.data).unwrap();
    assert!(permission.private);
    // No wallet is a member. The permission program always adds the calling program's own address
    // (flags 0); that address's key is the program keypair, which we hold offline.
    let members: Vec<String> = permission.members.iter().map(|m| format!("{} flags {}", m.pubkey, m.flags)).collect();
    assert_eq!(members, vec![format!("{} flags 0", program_id())], "pool permission members");

    // the escrow exists on the rollup, empty
    assert_eq!(g.escrow(), 0);
}

#[test]
fn t01_open_rejects_bad_times() {
    let mut g = Game::new();
    // lock must be after now
    expect_code(g.try_open(START, START + 2_700), code::BAD_TIMES);
    expect_code(g.try_open(START - 1, START + 2_700), code::BAD_TIMES);
    // close must be after lock
    expect_code(g.try_open(START + 900, START + 900), code::BAD_TIMES);
    expect_code(g.try_open(START + 900, START + 899), code::BAD_TIMES);
    assert_eq!(g.slot().status, RoundStatus::Free);

    expect_ok(g.try_open(LOCK, CLOSE), "open");
    let slot = g.slot();
    assert_eq!(slot.status, RoundStatus::Open);
    assert_eq!(slot.round_number, 1);
    assert_eq!((slot.open_ts, slot.lock_ts, slot.close_ts), (START, LOCK, CLOSE));
}

#[test]
fn t02_slot_for_an_unknown_market_is_rejected() {
    let mut g = Game::bare();
    g.init_config();
    let admin = g.admin.insecure_clone();
    // 4 table sets of 20 (5 markets x 4 slots): slot ids 0..80; 80 would be past the last set
    let cu = compute_limit_ix(INIT_SLOT_COMPUTE_UNITS);
    let i = g.ix_init_slot(&admin.pubkey(), 80);
    expect_code(try_send(&mut g.svm, Base, &[&admin], &[cu.clone(), i]), code::UNKNOWN_MARKET);
    // the last real slot (set 3, Category race, index 3) is fine
    let i = g.ix_init_slot(&admin.pubkey(), 79);
    expect_ok(try_send(&mut g.svm, Base, &[&admin], &[cu, i]), "init slot 79");
    assert_eq!(twofaced::market_of_slot(79), twofaced::MARKET_RACE);
    assert_eq!(twofaced::MARKET_COUNT, 5);
}

#[test]
fn t03_only_the_keeper_runs_rounds_and_only_the_admin_makes_slots() {
    let mut g = Game::new();
    let impostor = Keypair::new();
    g.svm.airdrop(&impostor.pubkey(), 1_000_000_000).unwrap();
    let me = impostor.pubkey();

    let i = g.ix_open(&me, LOCK, CLOSE, LINE, H_OPEN);
    expect_code(try_send(&mut g.svm, Ephemeral, &[&impostor], &[i]), code::NOT_KEEPER);
    g.open();
    let i = g.ix_publish(&me);
    expect_code(try_send(&mut g.svm, Ephemeral, &[&impostor], &[i]), code::NOT_KEEPER);
    // only the keeper reports CoinGecko numbers, at lock and at settle
    g.set_time(LOCK);
    let i = g.ix_lock(&me, 0, 0, anchor_lang::prelude::Pubkey::default(), H_LOCK);
    expect_code(try_send(&mut g.svm, Ephemeral, &[&impostor], &[i]), code::NOT_KEEPER);
    g.lock_now();
    g.set_time(CLOSE);
    let i = g.ix_settle(&me, LINE + 1, 0, vec![], H_CLOSE);
    expect_code(try_send(&mut g.svm, Ephemeral, &[&impostor], &[i]), code::NOT_KEEPER);
    let i = g.ix_close(&me);
    expect_code(try_send(&mut g.svm, Ephemeral, &[&impostor], &[i]), code::NOT_KEEPER);
    let i = g.ix_init_pool_permission(&me, SLOT_ID);
    expect_code(try_send(&mut g.svm, Ephemeral, &[&impostor], &[i]), code::NOT_KEEPER);

    // slots: admin only
    let i = g.ix_init_slot(&me, 1);
    expect_code(try_send(&mut g.svm, Base, &[&impostor], &[i]), code::NOT_ADMIN);
}

#[test]
fn t04_cannot_open_a_slot_whose_last_round_is_not_closed() {
    let mut g = Game::new();
    g.open();
    expect_code(g.try_open(LOCK + 900, CLOSE + 900), code::SLOT_BUSY);

    // still busy once locked and once settled (only close_round frees it)
    let p = g.player(10 * USD);
    g.bet(&p, UP, UP, USD);
    g.lock_now();
    expect_code(g.try_open(CLOSE + 900, CLOSE + 2_700), code::SLOT_BUSY);
    g.settle_at(LINE + 1);
    expect_code(g.try_open(CLOSE + 900, CLOSE + 2_700), code::SLOT_BUSY);
}
