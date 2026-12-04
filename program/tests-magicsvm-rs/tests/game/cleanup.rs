//! PLAN 5, cleanup: tests 45-46. Bets close at pay-out; close_round pays the treasury and frees the
//! slot for the next round, with the pool private again (it does not save the slot to Solana).

use crate::common::*;
use solana_signer::Signer;
use twofaced::state::RoundStatus;

#[test]
fn t45_every_bet_closes_at_pay_out_and_its_rent_returns_to_the_slot() {
    let mut g = Game::new();
    let slot = slot_pda(SLOT_ID);
    let ps = g.players(3, 50 * USD);
    g.open();
    let lamports_before = g.rollup_lamports(&slot);
    g.bet(&ps[0], UP, UP, 10 * USD);
    g.bet(&ps[1], DOWN, UP, 5 * USD);
    g.bet(&ps[2], DOWN, DOWN, 20 * USD);
    assert!(g.rollup_lamports(&slot) < lamports_before, "the slot paid the bets' rent");
    g.challenge(&ps[0], 1, true);
    g.lock_at(PRICE_100);
    g.settle_at(PRICE_100 + 1);
    g.pay_all();
    for p in &ps {
        let bet = bet_pda(&slot, &p.pubkey());
        assert!(!g.exists_on_rollup(&bet), "bet still open");
        assert!(!g.exists_on_rollup(&permission_pda(&bet)), "bet permission still open");
    }
    assert_eq!(g.rollup_lamports(&slot), lamports_before);
    assert_eq!(g.slot().paid_count, 3);
}

#[test]
fn t46_close_waits_for_every_payout_then_frees_the_slot_without_saving_it() {
    let mut g = Game::new();
    expect_code(g.try_close(), code::WRONG_STATE); // nothing to close
    let ps = g.players(2, 50 * USD);
    g.play_round(&ps, &[plan(UP, UP, 10 * USD), plan(DOWN, DOWN, 30 * USD)], &[], PRICE_100, PRICE_100 + 1);
    expect_ok(g.try_pay(0), "pay one");
    expect_code(g.try_close(), code::UNPAID_PLAYERS);
    expect_ok(g.try_pay(1), "pay the other");

    let treasury_before = g.usdc_of(&g.treasury.pubkey());
    let (fee, dust) = (g.slot().fee, g.slot().dust);
    expect_ok(g.try_close(), "close");
    assert_eq!(g.usdc_of(&g.treasury.pubkey()), treasury_before + fee + dust);
    assert_eq!(g.escrow(), 0);
    let slot = g.slot();
    assert_eq!(slot.status, RoundStatus::Free);
    assert_eq!(slot.round_number, 1);

    // NOT saved to Solana each round: MagicBlock allows only 10 saves per delegated account, and a slot
    // runs 24 rounds a day. Solana's copy is still the slot as it was handed to the rollup.
    let base = g.slot_on_base();
    assert_eq!((base.status, base.round_number), (RoundStatus::Free, 0));

    // and the slot runs the next round, with a fresh roster and the pool private again
    g.open();
    let slot = g.slot();
    assert_eq!((slot.round_number, slot.player_count, slot.visible_up, slot.visible_down), (2, 0, 0, 0));
    assert!(!g.can_read(None, &pool_pda(&slot_pda(SLOT_ID))), "pool private again");
    let pool = g.pool();
    assert_eq!(pool.round_number, 2);
    assert_eq!(pool.amount[0], 0);
    let p = g.player(50 * USD);
    g.bet(&p, UP, DOWN, 2 * USD);
    // the same wallets can play the slot again (their old bet accounts were closed)
    g.bet(&ps[0], DOWN, DOWN, 2 * USD);
}
