//! PLAN 14b (6 Dec): the CoinGecko markets. The keeper reports numbers (+ a fingerprint of the raw CoinGecko
//! snapshot each came from); the program checks each report fits its market and applies the market's rule.
//!   OVER/UNDER (Births 1h, $100 club, Births 15m): OVER (side 1) if count > line, else UNDER (side 2).
//!   Crown: HOLDS (side 1) if the pool named at lock is in the top list at close, else FALLS (side 2).
//!   Category race: A (side 1) if A_close / A_lock > B_close / B_lock, B (side 2) if smaller, equal = void,
//!   any value <= 0 at close = void (bad data).

use crate::common::*;
use anchor_lang::prelude::Pubkey;
use solana_address::Address;
use solana_keypair::Keypair;
use solana_signer::Signer;
use twofaced::state::{
    RoundStatus, RESULT_DOWN, RESULT_UP, RESULT_VOID, VOID_BAD_DATA, VOID_NONE, VOID_NO_WINNER, VOID_TIE,
};

/// Two players, one on each side for real (so a decided round is never one-sided), betting $10 / $30.
fn both_sides(g: &mut Game) -> Vec<Keypair> {
    let ps = g.players(2, 50 * USD);
    g.bet(&ps[0], UP, UP, 10 * USD);
    g.bet(&ps[1], DOWN, DOWN, 30 * USD);
    ps
}

fn pool_key() -> Pubkey {
    Pubkey::new_unique()
}

// ------------------------------------------------------------------ OVER/UNDER

#[test]
fn over_under_records_the_line_the_count_and_every_fingerprint() {
    let mut g = Game::new();
    g.open_line(1_234);
    let slot = g.slot();
    assert_eq!((slot.line, slot.open_hash), (1_234, H_OPEN));
    both_sides(&mut g);
    g.lock_now();
    assert_eq!(g.slot().lock_hash, H_LOCK);
    g.settle_at(1_300);
    let slot = g.slot();
    assert_eq!((slot.close_a, slot.close_hash), (1_300, H_CLOSE));
    assert_eq!((slot.result, slot.void_reason), (RESULT_UP, VOID_NONE));
    // the reveal still works as before: the pool is public and the money adds up
    assert!(g.can_read(None, &pool_pda(&slot_pda(SLOT_ID))));
    let want = expected(&[plan(UP, UP, 10 * USD), plan(DOWN, DOWN, 30 * USD)], &[], 1_234, 1_300);
    assert_eq!(&g.pool().final_payout[..2], &[want.bets[0].final_payout, want.bets[1].final_payout]);
}

#[test]
fn over_under_refuses_reports_that_dont_fit() {
    let mut g = Game::new();
    // a negative line makes no sense for a count
    expect_code(g.try_open_with(LOCK, CLOSE, -1, H_OPEN), code::BAD_MARKET_DATA);
    g.open();
    both_sides(&mut g);
    g.set_time(LOCK);
    // nothing to report at lock for a count market
    expect_code(g.try_lock(5, 0, Pubkey::default()), code::BAD_MARKET_DATA);
    expect_code(g.try_lock(0, 5, Pubkey::default()), code::BAD_MARKET_DATA);
    expect_code(g.try_lock(0, 0, pool_key()), code::BAD_MARKET_DATA);
    g.lock_now();
    g.set_time(CLOSE);
    // a count is never negative, and a count market takes one number and no pools
    expect_code(g.try_settle(-1, 0, vec![]), code::BAD_MARKET_DATA);
    expect_code(g.try_settle(5, 7, vec![]), code::BAD_MARKET_DATA);
    expect_code(g.try_settle(5, 0, vec![pool_key()]), code::BAD_MARKET_DATA);
    assert_eq!(g.slot().status, RoundStatus::Locked);
    expect_ok(g.try_settle(LINE + 1, 0, vec![]), "a good report settles");
    assert_eq!(g.slot().result, RESULT_UP);
}

#[test]
fn every_over_under_market_uses_the_same_rule() {
    for table in [BIRTHS_1H_TABLE, CLUB_TABLE, BIRTHS_15M_TABLE] {
        for (count, want) in [(LINE + 1, RESULT_UP), (LINE, RESULT_DOWN), (LINE - 400, RESULT_DOWN)] {
            let mut g = Game::with_table(table);
            let ps = g.players(2, 50 * USD);
            g.play_round(&ps, &[plan(UP, UP, 10 * USD), plan(DOWN, DOWN, 30 * USD)], &[], LINE, count);
            assert_eq!(g.slot().result, want, "table {table}, count {count}");
        }
    }
}

// ------------------------------------------------------------------ Crown

#[test]
fn crown_names_its_champion_at_lock_and_holds_if_it_is_still_in_the_top_list() {
    let mut g = Game::with_table(CROWN_TABLE);
    assert_eq!(g.market(), twofaced::MARKET_CROWN);
    // Crown has no line
    expect_code(g.try_open_with(LOCK, CLOSE, 5, H_OPEN), code::BAD_MARKET_DATA);
    g.open();
    both_sides(&mut g);
    g.set_time(LOCK);
    let champ = pool_key();
    // the champion must be named, and there are no numbers at lock
    expect_code(g.try_lock(0, 0, Pubkey::default()), code::BAD_MARKET_DATA);
    expect_code(g.try_lock(1, 0, champ), code::BAD_MARKET_DATA);
    expect_ok(g.try_lock(0, 0, champ), "lock with the champion");
    assert_eq!(g.slot().subject, champ);

    g.set_time(CLOSE);
    let (x, y, z) = (pool_key(), pool_key(), pool_key());
    // at close: 1 to CROWN_TOP_N pools, no numbers
    expect_code(g.try_settle(0, 0, vec![]), code::BAD_MARKET_DATA);
    expect_code(g.try_settle(0, 0, vec![x, y, z, champ]), code::BAD_MARKET_DATA);
    expect_code(g.try_settle(5, 0, vec![champ]), code::BAD_MARKET_DATA);
    expect_ok(g.try_settle(0, 0, vec![x, champ, y]), "settle: champion 2nd");
    let slot = g.slot();
    assert_eq!((slot.result, slot.void_reason), (RESULT_UP, VOID_NONE));
    assert_eq!(slot.close_top_count, 3);
    assert_eq!(&slot.close_top[..3], &[x, champ, y]);
    assert_eq!(slot.close_hash, H_CLOSE);
}

#[test]
fn crown_falls_when_the_champion_drops_out_of_the_top_list() {
    let mut g = Game::with_table(CROWN_TABLE);
    g.open();
    both_sides(&mut g);
    g.set_time(LOCK);
    let champ = pool_key();
    expect_ok(g.try_lock(0, 0, champ), "lock");
    g.set_time(CLOSE);
    expect_ok(g.try_settle(0, 0, vec![pool_key(), pool_key(), pool_key()]), "settle");
    assert_eq!(g.slot().result, RESULT_DOWN);
    // a one-pool list works too (if the rule is ever "still #1")
    let mut g = Game::with_table(CROWN_TABLE);
    g.open();
    both_sides(&mut g);
    g.set_time(LOCK);
    expect_ok(g.try_lock(0, 0, champ), "lock");
    g.set_time(CLOSE);
    expect_ok(g.try_settle(0, 0, vec![champ]), "settle");
    assert_eq!(g.slot().result, RESULT_UP);
    assert_eq!(twofaced::CROWN_TOP_N, 3);
}

// ------------------------------------------------------------------ Category race

/// A race round: locks with (a0, b0), settles with (a1, b1). Returns the game.
fn race(a0: i64, b0: i64, a1: i64, b1: i64) -> Game {
    let mut g = Game::with_table(RACE_TABLE);
    g.open();
    both_sides(&mut g);
    g.set_time(LOCK);
    expect_ok(g.try_lock(a0, b0, Pubkey::default()), "race lock");
    g.set_time(CLOSE);
    expect_ok(g.try_settle(a1, b1, vec![]), "race settle");
    g
}

#[test]
fn race_lock_needs_both_category_caps_and_nothing_else() {
    let mut g = Game::with_table(RACE_TABLE);
    assert_eq!(g.market(), twofaced::MARKET_RACE);
    expect_code(g.try_open_with(LOCK, CLOSE, 7, H_OPEN), code::BAD_MARKET_DATA);
    g.open();
    both_sides(&mut g);
    g.set_time(LOCK);
    expect_code(g.try_lock(0, 2_000, Pubkey::default()), code::BAD_MARKET_DATA);
    expect_code(g.try_lock(1_000, 0, Pubkey::default()), code::BAD_MARKET_DATA);
    expect_code(g.try_lock(-1_000, 2_000, Pubkey::default()), code::BAD_MARKET_DATA);
    expect_code(g.try_lock(1_000, 2_000, pool_key()), code::BAD_MARKET_DATA);
    expect_ok(g.try_lock(1_000, 2_000, Pubkey::default()), "lock");
    let slot = g.slot();
    assert_eq!((slot.lock_a, slot.lock_b, slot.lock_hash), (1_000, 2_000, H_LOCK));
    g.set_time(CLOSE);
    expect_code(g.try_settle(1_100, 2_100, vec![pool_key()]), code::BAD_MARKET_DATA);
}

#[test]
fn race_goes_to_the_bigger_percent_gain_not_the_bigger_category() {
    // Solana Meme $1.69B vs AI Agents $2.45B (CoinGecko, 6 Dec): A +10%, B +5% -> A
    let g = race(1_693_060_522, 2_447_045_995, 1_862_366_574, 2_569_398_294);
    assert_eq!(g.slot().result, RESULT_UP);
    assert_eq!((g.slot().close_a, g.slot().close_b), (1_862_366_574, 2_569_398_294));
    // A +5% (+150), B +10% (+100) -> B: percent wins, not dollars
    let g = race(3_000, 1_000, 3_150, 1_100);
    assert_eq!(g.slot().result, RESULT_DOWN);
    // both fall: the one that fell less wins
    let g = race(1_000, 1_000, 900, 950);
    assert_eq!(g.slot().result, RESULT_DOWN);
    // no rounding: 1/3 vs 1/3 exactly is a tie, 1 unit apart is not
    let g = race(3, 6, 4, 8);
    assert_eq!((g.slot().result, g.slot().void_reason), (RESULT_VOID, VOID_TIE));
    let g = race(3_000_000_000, 6_000_000_000, 4_000_000_001, 8_000_000_000);
    assert_eq!(g.slot().result, RESULT_UP);
    // the biggest numbers an i64 holds: no overflow
    let g = race(i64::MAX, i64::MAX, i64::MAX, i64::MAX - 1);
    assert_eq!(g.slot().result, RESULT_UP);
}

#[test]
fn race_tie_and_bad_close_data_are_voids_with_full_refunds() {
    let mut g = race(1_000, 2_000, 1_100, 2_200);
    assert_eq!((g.slot().result, g.slot().void_reason, g.slot().fee), (RESULT_VOID, VOID_TIE, 0));
    let ps: Vec<Address> = g.slot().roster[..2].iter().map(|e| ad(e.player)).collect();
    g.pay_all();
    assert_eq!(g.usdc_of(&ps[0]), 50 * USD);
    assert_eq!(g.usdc_of(&ps[1]), 50 * USD);

    for (a1, b1) in [(0, 2_100), (1_100, 0), (-5, 2_100)] {
        let g = race(1_000, 2_000, a1, b1);
        assert_eq!((g.slot().result, g.slot().void_reason), (RESULT_VOID, VOID_BAD_DATA), "close ({a1}, {b1})");
    }
}

// ------------------------------------------------------------------ timing + reasons

#[test]
fn settling_opens_at_close_and_lasts_five_minutes() {
    assert_eq!(twofaced::SETTLE_WINDOW_SECONDS, 300);
    assert_eq!(twofaced::LOCK_WINDOW_SECONDS, 60);
    let mut g = Game::new();
    g.open();
    both_sides(&mut g);
    g.lock_now();
    g.set_time(CLOSE - 1);
    expect_code(g.try_settle(LINE + 1, 0, vec![]), code::TOO_EARLY);
    g.set_time(CLOSE + twofaced::SETTLE_WINDOW_SECONDS);
    expect_ok(g.try_settle(LINE + 1, 0, vec![]), "settle at the last second of the window");
    assert_eq!((g.slot().result, g.slot().void_reason), (RESULT_UP, VOID_NONE));
}

#[test]
fn a_round_with_nobody_on_the_winning_side_says_so() {
    let mut g = Game::new();
    let ps = g.players(2, 50 * USD);
    g.play_round(&ps, &[plan(UP, DOWN, 10 * USD), plan(DOWN, DOWN, 30 * USD)], &[], LINE, LINE + 1);
    assert_eq!((g.slot().result, g.slot().void_reason), (RESULT_VOID, VOID_NO_WINNER));
}

#[test]
fn a_new_round_clears_the_last_rounds_reports() {
    let mut g = Game::with_table(RACE_TABLE);
    g.open();
    both_sides(&mut g);
    g.set_time(LOCK);
    expect_ok(g.try_lock(1_000, 2_000, Pubkey::default()), "lock");
    g.set_time(CLOSE);
    expect_ok(g.try_settle(1_000, 2_200, vec![]), "settle");
    g.pay_all();
    expect_ok(g.try_close(), "close");
    g.open();
    let s = g.slot();
    assert_eq!((s.line, s.lock_a, s.lock_b, s.close_a, s.close_b, s.close_top_count), (0, 0, 0, 0, 0, 0));
    assert_eq!((s.subject, s.lock_hash, s.close_hash, s.void_reason), (Pubkey::default(), [0; 32], [0; 32], VOID_NONE));
    assert_eq!(s.open_hash, H_OPEN);
    // the roster keeps exactly 32 seats round after round
    assert_eq!(s.roster.len(), twofaced::MAX_PLAYERS);
}

#[test]
fn a_table_can_only_live_at_its_table_seed_address() {
    let mut g = Game::bare();
    g.init_config();
    let admin = g.admin.insecure_clone();
    // init_slot with the slot account swapped for the old "slot"-seed address: refused by the seeds check
    let mut i = g.ix_init_slot(&admin.pubkey(), 1);
    let old = Address::find_program_address(&[b"slot", &1u16.to_le_bytes()], &program_id()).0;
    i.accounts[2].pubkey = old;
    let cu = compute_limit_ix(INIT_SLOT_COMPUTE_UNITS);
    expect_code(try_send(&mut g.svm, Base, &[&admin], &[cu, i]), code::CONSTRAINT_SEEDS);
}
