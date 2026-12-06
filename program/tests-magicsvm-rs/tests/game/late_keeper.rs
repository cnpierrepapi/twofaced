//! Late keeper (his rule 3 Dec, windows updated 6 Dec for CoinGecko markets): lock must land within 60 s of
//! lock_ts (TooLate after that), and settle within 5 minutes of close_ts (an hourly census is 100-150 CoinGecko
//! pages). A late round is voided at settle: full refunds, no fee, whatever the numbers say, and the slot records why.

use crate::common::*;
use twofaced::state::{RoundStatus, RESULT_UP, RESULT_VOID, VOID_LATE_LOCK, VOID_LATE_SETTLE};

#[test]
fn late_lock_is_refused_and_settle_voids_the_round() {
    let mut g = Game::new();
    g.open();
    let ps = g.players(2, 50 * USD);
    g.bet(&ps[0], UP, UP, 10 * USD);
    g.bet(&ps[1], DOWN, DOWN, 20 * USD);
    g.set_time(LOCK + 61);
    expect_code(g.try_lock(0, 0, anchor_lang::prelude::Pubkey::default()), code::TOO_LATE);

    // settle is refused until the lock window has passed, then voids without looking at the report
    expect_ok(g.try_settle(0, 0, vec![]), "settle a round whose lock was missed");
    let slot = g.slot();
    assert_eq!(slot.status, RoundStatus::Settled);
    assert_eq!((slot.result, slot.void_reason, slot.fee), (RESULT_VOID, VOID_LATE_LOCK, 0));
    assert_eq!(&g.pool().final_payout[..2], &[10 * USD, 20 * USD]);
}

#[test]
fn late_settle_voids_the_round_whatever_the_count() {
    let mut g = Game::new();
    g.open();
    let ps = g.players(2, 50 * USD);
    g.bet(&ps[0], UP, UP, 10 * USD);
    g.bet(&ps[1], DOWN, DOWN, 20 * USD);
    g.lock_now();
    g.set_time(CLOSE + twofaced::SETTLE_WINDOW_SECONDS + 1);
    expect_ok(g.try_settle(LINE * 2, 0, vec![]), "late settle"); // OVER "won", but too late to trust the count
    let slot = g.slot();
    assert_eq!((slot.result, slot.void_reason, slot.fee), (RESULT_VOID, VOID_LATE_SETTLE, 0));
    assert_eq!(&g.pool().final_payout[..2], &[10 * USD, 20 * USD]);
}

#[test]
fn inside_the_windows_is_on_time() {
    let mut g = Game::new();
    g.open();
    let ps = g.players(2, 50 * USD);
    g.bet(&ps[0], UP, UP, 10 * USD);
    g.bet(&ps[1], DOWN, DOWN, 20 * USD);
    g.set_time(LOCK + 60);
    expect_ok(g.try_lock(0, 0, anchor_lang::prelude::Pubkey::default()), "lock 60 s late");
    g.set_time(CLOSE + 299);
    expect_ok(g.try_settle(LINE + 1, 0, vec![]), "settle 299 s late");
    assert_eq!(g.slot().result, RESULT_UP);
}
