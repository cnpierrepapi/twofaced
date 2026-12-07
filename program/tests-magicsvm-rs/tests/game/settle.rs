//! PLAN 5, settlement and payouts: tests 25-30 and 41 (v2.1: settle is one step and is the reveal).

use crate::common::*;
use solana_signer::Signer;
use twofaced::state::{RoundStatus, RESULT_DOWN, RESULT_UP, RESULT_VOID};

fn two_sided(lock: i64, close: i64) -> (Game, Vec<solana_keypair::Keypair>) {
    let mut g = Game::new();
    let ps = g.players(2, 50 * USD);
    g.play_round(&ps, &[plan(UP, UP, 10 * USD), plan(DOWN, DOWN, 30 * USD)], &[], lock, close);
    (g, ps)
}

/// 6 Dec: OVER/UNDER with a half-point line ("1,800.5"): OVER on 1,801+, UNDER on 1,800 or fewer, never a tie.
#[test]
fn t25_over_under_and_the_line_edge() {
    let (g, _) = two_sided(LINE, LINE + 1);
    assert_eq!(g.slot().result, RESULT_UP);
    assert_eq!(g.slot().status, RoundStatus::Settled);
    let (g, _) = two_sided(LINE, LINE - 1);
    assert_eq!(g.slot().result, RESULT_DOWN);
    // exactly on the line is UNDER, not a void
    let (g, _) = two_sided(LINE, LINE);
    assert_eq!(g.slot().result, RESULT_DOWN);
    // a count of 0 is a real answer (UNDER), not missing data
    let (g, _) = two_sided(LINE, 0);
    assert_eq!(g.slot().result, RESULT_DOWN);
}

#[test]
fn t26_winning_side_with_no_real_money_is_void_with_full_refunds() {
    let mut g = Game::new();
    let ps = g.players(2, 50 * USD);
    // both CALL up, but nobody really backs UP; UP wins
    g.play_round(&ps, &[plan(UP, DOWN, 10 * USD), plan(UP, DOWN, 30 * USD)], &[], LINE, LINE + 5);
    let slot = g.slot();
    assert_eq!(slot.result, RESULT_VOID);
    assert_eq!(slot.fee, 0);
    g.pay_all();
    assert_eq!(g.usdc_of(&ps[0].pubkey()), 50 * USD);
    assert_eq!(g.usdc_of(&ps[1].pubkey()), 50 * USD);
}

#[test]
fn t27_winners_split_the_pot_minus_three_percent_of_the_winnings() {
    let mut g = Game::new();
    let ps = g.players(3, 100 * USD);
    let plans = [plan(UP, UP, 30 * USD), plan(DOWN, UP, 10 * USD), plan(DOWN, DOWN, 60 * USD)];
    g.play_round(&ps, &plans, &[], LINE, LINE + 1);
    // pot 100, losing side 60, fee 1.80, net 98.20: A 30/40 = 73.65, B 10/40 = 24.55, C 0
    let slot = g.slot();
    assert_eq!((slot.real_up, slot.real_down, slot.fee, slot.dust), (40 * USD, 60 * USD, 1_800_000, 0));
    let pool = g.pool();
    assert_eq!(&pool.final_payout[..3], &[73_650_000, 24_550_000, 0]);
    assert_eq!(&pool.profit[..3], &[43_650_000, 14_550_000, 0]);
    g.pay_all();
    assert_eq!(g.usdc_of(&ps[0].pubkey()), 70 * USD + 73_650_000);
    assert_eq!(g.usdc_of(&ps[1].pubkey()), 90 * USD + 24_550_000);
    assert_eq!(g.usdc_of(&ps[2].pubkey()), 40 * USD);
}

#[test]
fn t28_rounding_dust_goes_to_the_treasury_and_winners_are_never_short_more_than_one_unit() {
    let mut g = Game::new();
    let ps = g.players(3, 100 * USD);
    let plans = [plan(UP, UP, 1_000_001), plan(UP, UP, 2_000_003), plan(DOWN, DOWN, 3_333_333)];
    let want = expected(&plans, &[], LINE, LINE + 1);
    assert!(want.dust > 0, "pick amounts that leave dust");
    g.play_round(&ps, &plans, &[], LINE, LINE + 1);
    let slot = g.slot();
    assert_eq!((slot.fee, slot.dust), (want.fee, want.dust));
    let net = (want.pot - want.fee) as u128;
    let winning = (plans[0].amount + plans[1].amount) as u128;
    for i in 0..2 {
        // paid = floor(exact share), so a winner is short by less than one base unit
        let floor = plans[i].amount as u128 * net / winning;
        assert_eq!(g.pool().final_payout[i] as u128, floor, "winner {i}");
    }
    let treasury_before = g.usdc_of(&g.treasury.pubkey());
    g.pay_all();
    expect_ok(g.try_close(), "close");
    assert_eq!(g.usdc_of(&g.treasury.pubkey()), treasury_before + want.fee + want.dust);
    assert_eq!(g.escrow(), 0);
}

#[test]
fn t29_t41_settle_once_pay_once_and_never_before_settle() {
    let mut g = Game::new();
    let ps = g.players(2, 50 * USD);
    g.open();
    g.bet(&ps[0], UP, UP, 10 * USD);
    g.bet(&ps[1], DOWN, DOWN, 30 * USD);
    expect_code(g.try_pay(0), code::WRONG_STATE); // before lock
    g.lock_now();
    expect_code(g.try_pay(0), code::WRONG_STATE); // before settle
    g.settle_at(LINE + 1);
    // settling again (which would also resolve the challenges again) is refused
    expect_code(g.try_settle(LINE + 1, 0, vec![]), code::WRONG_STATE);
    expect_ok(g.try_pay(0), "pay");
    expect_code(g.try_pay(0), code::ALREADY_PAID);
    let after_one = g.usdc_of(&ps[0].pubkey());
    // UP $10 beat DOWN $30: fee 0.90 (3% of 30), the winner gets 39.10
    assert_eq!(after_one, 40 * USD + 39_100_000);
}

#[test]
fn t30_void_refunds_everyone_in_full_and_takes_no_fee() {
    let mut g = Game::new();
    let ps = g.players(3, 50 * USD);
    let plans = [plan(UP, DOWN, 10 * USD), plan(DOWN, UP, 7 * USD), plan(UP, UP, 1 * USD)];
    // a void with both sides backed and call-outs made: the keeper settles too late (more than 5 minutes)
    g.open();
    for (p, b) in ps.iter().zip(&plans) {
        g.bet(p, b.call, b.real, b.amount);
    }
    g.challenge(&ps[0], 1, true);
    g.challenge(&ps[1], 2, false);
    g.lock_now();
    g.set_time(CLOSE + twofaced::SETTLE_WINDOW_SECONDS + 1);
    expect_ok(g.try_settle(LINE + 1, 0, vec![]), "late settle");
    let slot = g.slot();
    assert_eq!((slot.result, slot.fee, slot.dust), (RESULT_VOID, 0, 0));
    assert_eq!(&g.pool().final_payout[..3], &[10 * USD, 7 * USD, 1 * USD]);
    let treasury_before = g.usdc_of(&g.treasury.pubkey());
    g.pay_all();
    expect_ok(g.try_close(), "close");
    for p in &ps {
        assert_eq!(g.usdc_of(&p.pubkey()), 50 * USD);
    }
    assert_eq!(g.usdc_of(&g.treasury.pubkey()), treasury_before);
}
