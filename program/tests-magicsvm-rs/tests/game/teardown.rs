//! Costs and teardown (4 Dec): tests 54-60. A slot's SOL reserve is small, and when the game ends the
//! admin can hand every slot back to Solana, close it, and get every lamport of rent back.
//!
//! MagicSVM does not model MagicBlock's delegation deposits or fees; those are measured on devnet.

use crate::common::*;
use ephemeral_rollups_sdk::consts::ESPL_TOKEN_PROGRAM_ID;
use solana_address::Address;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_signer::Signer;
use twofaced::state::RoundStatus;

/// Plays one full round on the slot (two players, a challenge) and closes it.
fn finished_round(g: &mut Game) -> Vec<Keypair> {
    let ps = g.players(2, 50 * USD);
    g.play_round(&ps, &[plan(UP, DOWN, 10 * USD), plan(DOWN, DOWN, 20 * USD)], &[(1, 0, true)], PRICE_100, PRICE_100 - 1);
    g.pay_all();
    expect_ok(g.try_close(), "close_round");
    ps
}

fn spl_transfer(from: Address, to: Address, owner: Address, amount: u64) -> Instruction {
    let mut data = vec![3u8];
    data.extend_from_slice(&amount.to_le_bytes());
    Instruction {
        program_id: ephemeral_rollups_sdk::consts::TOKEN_PROGRAM_ID,
        accounts: vec![AccountMeta::new(from, false), AccountMeta::new(to, false), AccountMeta::new_readonly(owner, true)],
        data,
    }
}

#[test]
fn t54_a_full_round_uses_a_small_part_of_the_slot_reserve() {
    assert_eq!(twofaced::SLOT_SPONSOR_LAMPORTS, 5_000_000, "0.005 SOL per slot");
    let mut g = Game::new();
    let slot = slot_pda(SLOT_ID);
    let ps = g.players(32, 10 * USD);
    g.open();
    let before = g.rollup_lamports(&slot);
    for (i, p) in ps.iter().enumerate() {
        g.bet(p, UP, if i % 2 == 0 { UP } else { DOWN }, USD);
    }
    let used = before - g.rollup_lamports(&slot);
    println!("32 bets + their permissions hold {used} lamports of the slot's reserve");
    assert!(used * 4 <= twofaced::SLOT_SPONSOR_LAMPORTS, "a full round should use at most a quarter of the reserve");
    // and it all comes back at pay-out
    g.lock_at(PRICE_100);
    g.settle_at(PRICE_100 + 1);
    g.pay_all();
    assert_eq!(g.rollup_lamports(&slot), before);
}

#[test]
fn t55_retire_is_refused_while_a_round_is_live() {
    let mut g = Game::new();
    let admin = g.admin.insecure_clone();
    g.open();
    expect_code(g.try_retire(&admin), code::SLOT_BUSY);
    let ps = g.players(2, 50 * USD);
    g.bet(&ps[0], UP, UP, 5 * USD);
    g.bet(&ps[1], DOWN, DOWN, 5 * USD);
    g.lock_at(PRICE_100);
    expect_code(g.try_retire(&admin), code::SLOT_BUSY);
    g.settle_at(PRICE_100 + 1);
    expect_code(g.try_retire(&admin), code::SLOT_BUSY);
    g.pay_all();
    expect_code(g.try_retire(&admin), code::SLOT_BUSY); // settled but not closed yet
    expect_ok(g.try_close(), "close_round");
    expect_ok(g.try_retire(&admin), "retire once the slot is free");
}

#[test]
fn t56_only_the_admin_retires_and_closes() {
    let mut g = Game::new();
    let admin = g.admin.insecure_clone();
    let keeper = g.keeper.insecure_clone();
    let impostor = Keypair::new();
    g.svm.airdrop(&impostor.pubkey(), 1_000_000_000).unwrap();
    expect_code(g.try_retire(&impostor), code::NOT_ADMIN);
    expect_code(g.try_retire(&keeper), code::NOT_ADMIN);
    expect_ok(g.try_retire(&admin), "retire");
    expect_code(g.try_close_slot(&impostor), code::NOT_ADMIN);
    expect_code(g.try_close_config(&impostor), code::NOT_ADMIN);
}

#[test]
fn t57_retire_hands_the_slot_pool_and_escrow_back_to_solana() {
    let mut g = Game::new();
    let admin = g.admin.insecure_clone();
    finished_round(&mut g);
    let slot = slot_pda(SLOT_ID);
    let pool = pool_pda(&slot);
    expect_ok(g.try_retire(&admin), "retire");

    // owned by TWO FACED again on Solana (no longer by the delegation program)
    assert_eq!(g.base_owner(&slot), Some(program_id()));
    assert_eq!(g.base_owner(&pool), Some(program_id()));
    assert_eq!(g.base_owner(&eata(&slot, &g.usdc)), Some(ESPL_TOKEN_PROGRAM_ID));
    // the final state was saved on the way out
    let base = g.slot_on_base();
    assert_eq!((base.status, base.round_number), (RoundStatus::Free, 1));
    // the pool's permission is closed on the rollup (its rent went back to the slot first)
    assert!(!g.exists_on_rollup(&permission_pda(&pool)), "pool permission still open");
}

#[test]
fn t58_stray_usdc_in_the_escrow_goes_to_the_treasury_at_retire() {
    let mut g = Game::new();
    let admin = g.admin.insecure_clone();
    let ps = finished_round(&mut g);
    let slot = slot_pda(SLOT_ID);
    // someone sends 3 USDC straight to the escrow after the round closed
    let p = ps[0].insecure_clone();
    let send_it = spl_transfer(ata(&p.pubkey(), &g.usdc), ata(&slot, &g.usdc), p.pubkey(), 3 * USD);
    send(&mut g.svm, Ephemeral, &[&p], &[send_it], "stray transfer");
    assert_eq!(g.escrow(), 3 * USD);
    let treasury_before = g.usdc_of(&g.treasury.pubkey());
    expect_ok(g.try_retire(&admin), "retire");
    assert_eq!(g.usdc_of(&g.treasury.pubkey()), treasury_before + 3 * USD);
}

#[test]
fn t59_close_slot_returns_every_lamport_to_the_admin() {
    let mut g = Game::new();
    let admin = g.admin.insecure_clone();
    finished_round(&mut g);
    let slot = slot_pda(SLOT_ID);
    let accounts = [slot, pool_pda(&slot), ata(&slot, &g.usdc), eata(&slot, &g.usdc)];

    // still on the rollup: Solana refuses to close it
    expect_code(g.try_close_slot(&admin), code::ACCOUNT_OWNED_BY_WRONG_PROGRAM);

    expect_ok(g.try_retire(&admin), "retire");
    let held: u64 = accounts.iter().map(|a| g.base_lamports(a)).sum();
    // rent of all four accounts plus what is left of the slot's reserve
    assert!(held >= twofaced::SLOT_SPONSOR_LAMPORTS, "reserve missing: {held}");
    let admin_before = g.base_lamports(&admin.pubkey());
    expect_ok(g.try_close_slot(&admin), "close_slot");
    assert_eq!(g.base_lamports(&admin.pubkey()), admin_before + held, "admin got every lamport back");
    for a in &accounts {
        assert_eq!(g.base_lamports(a), 0, "{a} still holds lamports");
    }
    println!("close_slot returned {held} lamports to the admin");
}

#[test]
fn t60_close_config_returns_its_rent_to_the_admin() {
    let mut g = Game::new();
    let admin = g.admin.insecure_clone();
    let config = config_pda();
    let rent = g.base_lamports(&config);
    assert!(rent > 0);
    let admin_before = g.base_lamports(&admin.pubkey());
    expect_ok(g.try_close_config(&admin), "close_config");
    assert_eq!(g.base_lamports(&admin.pubkey()), admin_before + rent);
    assert_eq!(g.base_lamports(&config), 0);
}
