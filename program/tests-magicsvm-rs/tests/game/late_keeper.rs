//! PROPOSED (3 Dec, not in PLAN yet; drop this module if he says no): a late keeper voids the round.
//!
//! The feed only holds the latest price. If the keeper locks or settles long after lock_ts/close_ts,
//! "the price now" is not the price at the round's time, and a round could be decided on the wrong
//! number. Rule tested here: lock and settle must happen within 60 s of their time; after that,
//! lock fails (TooLate) and settle_round voids the round (full refunds, no fee) without a price.

use crate::common::*;
use twofaced::state::{RoundStatus, RESULT_VOID};

#[test]
fn late_lock_is_refused_and_settle_voids_the_round() {
    let mut g = Game::new();
    g.open();
    let ps = g.players(2, 50 * USD);
    g.bet(&ps[0], UP, UP, 10 * USD);
    g.bet(&ps[1], DOWN, DOWN, 20 * USD);
    g.set_time(LOCK + 61);
    g.set_feed(&sol_feed(), PRICE_100, LOCK + 61);
    expect_code(g.try_lock(&sol_feed()), code::TOO_LATE);

    expect_ok(g.try_settle(&sol_feed()), "settle a round whose lock was missed");
    let slot = g.slot();
    assert_eq!(slot.status, RoundStatus::Settled);
    assert_eq!(slot.result, RESULT_VOID);
    assert_eq!(slot.fee, 0);
    let pool = g.pool();
    assert_eq!(&pool.final_payout[..2], &[10 * USD, 20 * USD]);
}

#[test]
fn late_settle_voids_the_round_whatever_the_price() {
    let mut g = Game::new();
    g.open();
    let ps = g.players(2, 50 * USD);
    g.bet(&ps[0], UP, UP, 10 * USD);
    g.bet(&ps[1], DOWN, DOWN, 20 * USD);
    g.lock_at(PRICE_100);
    g.set_time(CLOSE + 61);
    g.set_feed(&sol_feed(), PRICE_100 * 2, CLOSE + 61); // UP "won", but too late to know at close
    expect_ok(g.try_settle(&sol_feed()), "late settle");
    let slot = g.slot();
    assert_eq!(slot.result, RESULT_VOID);
    assert_eq!(slot.fee, 0);
    assert_eq!(&g.pool().final_payout[..2], &[10 * USD, 20 * USD]);
}

#[test]
fn within_sixty_seconds_is_on_time() {
    let mut g = Game::new();
    g.open();
    let p = g.player(50 * USD);
    g.bet(&p, UP, UP, 10 * USD);
    g.set_time(LOCK + 60);
    g.set_feed(&sol_feed(), PRICE_100, LOCK + 60);
    expect_ok(g.try_lock(&sol_feed()), "lock 60 s late");
    g.set_time(CLOSE + 60);
    g.set_feed(&sol_feed(), PRICE_100 + 1, CLOSE + 60);
    expect_ok(g.try_settle(&sol_feed()), "settle 60 s late");
    assert_eq!(g.slot().result, twofaced::state::RESULT_UP);
}
