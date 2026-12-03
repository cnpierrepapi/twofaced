//! PLAN 5, visible bar: tests 18-20. The bar is made of CALLS weighted by real stake.

use crate::common::*;

#[test]
fn t18_publish_adds_each_stake_to_its_call_side() {
    let mut g = Game::new();
    g.open();
    let ps = g.players(3, 50 * USD);
    g.bet(&ps[0], UP, DOWN, 10 * USD); // bluff: counts on the UP side of the bar
    g.bet(&ps[1], DOWN, DOWN, 20 * USD);
    g.bet(&ps[2], UP, UP, 5 * USD);
    expect_ok(g.try_publish(), "publish");
    let slot = g.slot();
    assert_eq!((slot.visible_up, slot.visible_down), (15 * USD, 20 * USD));
    let pool = g.pool();
    assert_eq!((pool.pending_up, pool.pending_down, pool.pending_count), (0, 0, 0));

    // later bets are added on top at the next publish
    let late = g.player(50 * USD);
    g.bet(&late, DOWN, UP, 3 * USD);
    assert_eq!(g.slot().visible_down, 20 * USD);
    expect_ok(g.try_publish(), "publish again");
    assert_eq!(g.slot().visible_down, 23 * USD);
}

#[test]
fn t19_publish_with_nothing_pending_changes_nothing() {
    let mut g = Game::new();
    g.open();
    expect_ok(g.try_publish(), "publish on an empty round");
    let p = g.player(50 * USD);
    g.bet(&p, UP, UP, 10 * USD);
    expect_ok(g.try_publish(), "publish");
    let before = g.slot();
    expect_ok(g.try_publish(), "publish with nothing new");
    let after = g.slot();
    assert_eq!((after.visible_up, after.visible_down), (before.visible_up, before.visible_down));
}

#[test]
fn t20_lock_publishes_whatever_is_pending() {
    let mut g = Game::new();
    g.open();
    let ps = g.players(2, 50 * USD);
    g.bet(&ps[0], UP, DOWN, 10 * USD);
    g.bet(&ps[1], DOWN, UP, 4 * USD);
    g.lock_at(PRICE_100);
    let slot = g.slot();
    assert_eq!((slot.visible_up, slot.visible_down), (10 * USD, 4 * USD));
    assert_eq!(g.pool().pending_count, 0);
}
