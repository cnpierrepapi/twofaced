//! PLAN 5, oracle: tests 21-24. Feeds are written on Solana and read on the rollup (not delegated).

use crate::common::*;

fn locked_round() -> Game {
    let mut g = Game::new();
    g.open();
    let p = g.player(50 * USD);
    g.bet(&p, UP, UP, 10 * USD);
    g.lock_at(PRICE_100);
    g
}

#[test]
fn lock_and_settle_record_the_prices() {
    let mut g = locked_round();
    assert_eq!(g.slot().lock_price, PRICE_100);
    g.settle_at(PRICE_100 + 123);
    assert_eq!(g.slot().close_price, PRICE_100 + 123);
}

#[test]
fn t21_another_markets_feed_is_rejected() {
    let mut g = Game::new();
    g.open();
    g.set_time(LOCK);
    g.set_feed(&sol_feed(), PRICE_100, LOCK);
    g.set_feed(&btc_feed(), PRICE_100, LOCK);
    expect_code(g.try_lock(&btc_feed()), code::WRONG_FEED);

    let mut g = locked_round();
    g.set_time(CLOSE);
    g.set_feed(&btc_feed(), PRICE_100, CLOSE);
    expect_code(g.try_settle(&btc_feed()), code::WRONG_FEED);
}

#[test]
fn t22_right_layout_wrong_owner_is_rejected() {
    let mut g = Game::new();
    g.open();
    g.set_time(LOCK);
    // a look-alike: SOL's address and layout, but owned by the system program
    let fake = feed_account(&sol_feed(), PRICE_100, LOCK, solana_sdk_ids::system_program::id());
    g.svm.set_account(sol_feed(), fake).unwrap();
    expect_code(g.try_lock(&sol_feed()), code::WRONG_FEED);
}

#[test]
fn t23_stale_or_non_positive_prices_are_rejected() {
    let mut g = Game::new();
    g.open();
    g.set_time(LOCK);
    g.set_feed(&sol_feed(), PRICE_100, LOCK - 61);
    expect_code(g.try_lock(&sol_feed()), code::STALE_PRICE);
    g.set_feed(&sol_feed(), 0, LOCK);
    expect_code(g.try_lock(&sol_feed()), code::BAD_PRICE);
    g.set_feed(&sol_feed(), -5, LOCK);
    expect_code(g.try_lock(&sol_feed()), code::BAD_PRICE);
    g.set_feed(&sol_feed(), PRICE_100, LOCK - 60);
    expect_ok(g.try_lock(&sol_feed()), "a price exactly 60 s old is fine");

    g.set_time(CLOSE);
    g.set_feed(&sol_feed(), PRICE_100, CLOSE - 61);
    expect_code(g.try_settle(&sol_feed()), code::STALE_PRICE);
    g.set_feed(&sol_feed(), 0, CLOSE);
    expect_code(g.try_settle(&sol_feed()), code::BAD_PRICE);
}

#[test]
fn t24_lock_and_settle_wait_for_their_times() {
    let mut g = Game::new();
    g.open();
    g.set_time(LOCK - 1);
    g.set_feed(&sol_feed(), PRICE_100, LOCK - 1);
    expect_code(g.try_lock(&sol_feed()), code::TOO_EARLY);

    let mut g = locked_round();
    g.set_time(CLOSE - 1);
    g.set_feed(&sol_feed(), PRICE_100, CLOSE - 1);
    expect_code(g.try_settle(&sol_feed()), code::TOO_EARLY);
}
