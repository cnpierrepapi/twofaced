//! PLAN 5, betting: tests 5-12.

use crate::common::*;
use solana_signer::Signer;
use twofaced::state::SIDE_NONE;

#[test]
fn t05_no_bets_before_open_or_after_lock() {
    let mut g = Game::new();
    let p = g.player(10 * USD);
    expect_code(g.try_bet(&p, UP, UP, USD), code::BETTING_CLOSED);
    g.open();
    g.set_time(LOCK - 1);
    expect_ok(g.try_bet(&p, UP, UP, USD), "bet one second before lock");
    let q = g.player(10 * USD);
    g.set_time(LOCK);
    expect_code(g.try_bet(&q, UP, UP, USD), code::BETTING_CLOSED);
}

#[test]
fn t06_bet_limits_are_one_to_a_hundred_dollars() {
    let mut g = Game::new();
    g.open();
    let p = g.player(200 * USD);
    expect_code(g.try_bet(&p, UP, UP, USD - 1), code::BET_TOO_SMALL);
    expect_code(g.try_bet(&p, UP, UP, 0), code::BET_TOO_SMALL);
    expect_code(g.try_bet(&p, UP, UP, 100 * USD + 1), code::BET_TOO_LARGE);
    expect_ok(g.try_bet(&p, UP, UP, 100 * USD), "exactly $100");
    let q = g.player(10 * USD);
    expect_ok(g.try_bet(&q, DOWN, DOWN, USD), "exactly $1");
}

#[test]
fn t06b_sides_must_be_up_or_down() {
    let mut g = Game::new();
    g.open();
    let p = g.player(10 * USD);
    expect_code(g.try_bet(&p, SIDE_NONE, UP, USD), code::BAD_SIDE);
    expect_code(g.try_bet(&p, UP, SIDE_NONE, USD), code::BAD_SIDE);
    expect_code(g.try_bet(&p, 3, UP, USD), code::BAD_SIDE);
    expect_code(g.try_bet(&p, UP, 3, USD), code::BAD_SIDE);
}

#[test]
fn t07_one_bet_per_wallet_per_round() {
    let mut g = Game::new();
    g.open();
    let p = g.player(50 * USD);
    g.bet(&p, UP, DOWN, 10 * USD);
    expect_code(g.try_bet(&p, DOWN, DOWN, 5 * USD), code::ALREADY_BET);
    assert_eq!(g.slot().player_count, 1);
    assert_eq!(g.usdc_of(&p.pubkey()), 40 * USD);
}

#[test]
fn t08_not_enough_usdc_fails_and_nothing_moves() {
    let mut g = Game::new();
    g.open();
    let p = g.player(5 * USD);
    expect_code(g.try_bet(&p, UP, UP, 10 * USD), code::TOKEN_INSUFFICIENT_FUNDS);
    assert_eq!(g.usdc_of(&p.pubkey()), 5 * USD);
    assert_eq!(g.escrow(), 0);
    assert_eq!(g.slot().player_count, 0);
    assert_eq!(g.pool().pending_count, 0);
    assert!(g.bet_state(&p.pubkey()).is_none());
}

#[test]
fn t09_a_round_holds_32_players() {
    let mut g = Game::new();
    g.open();
    let players = g.players(twofaced::MAX_PLAYERS + 1, 2 * USD);
    for p in &players[..twofaced::MAX_PLAYERS] {
        g.bet(p, UP, DOWN, USD);
    }
    assert_eq!(g.slot().player_count as usize, twofaced::MAX_PLAYERS);
    expect_code(g.try_bet(&players[twofaced::MAX_PLAYERS], UP, UP, USD), code::ROUND_FULL);
}

#[test]
fn t10_a_bet_moves_exactly_its_amount_and_lands_on_its_real_side() {
    let mut g = Game::new();
    g.open();
    let a = g.player(50 * USD);
    let b = g.player(50 * USD);
    g.bet(&a, UP, DOWN, 12_345_678); // bluff: says UP, backs DOWN
    g.bet(&b, DOWN, DOWN, 7 * USD);

    assert_eq!(g.usdc_of(&a.pubkey()), 50 * USD - 12_345_678);
    assert_eq!(g.usdc_of(&b.pubkey()), 43 * USD);
    assert_eq!(g.escrow(), 12_345_678 + 7 * USD);

    let slot = g.slot();
    assert_eq!(slot.player_count, 2);
    assert_eq!(ad(slot.roster[0].player), a.pubkey());
    assert_eq!(slot.roster[0].call, UP);
    assert_eq!(ad(slot.roster[1].player), b.pubkey());
    assert_eq!(slot.roster[1].call, DOWN);

    let pool = g.pool();
    assert_eq!(pool.round_number, 1);
    assert_eq!((pool.real_side[0], pool.amount[0]), (DOWN, 12_345_678));
    assert_eq!((pool.real_side[1], pool.amount[1]), (DOWN, 7 * USD));
    assert_eq!(pool.pending_count, 2);

    let bet = g.bet_state(&a.pubkey()).expect("a's bet");
    assert_eq!(ad(bet.player), a.pubkey());
    assert_eq!(ad(bet.slot), slot_pda(SLOT_ID));
    assert_eq!((bet.round_number, bet.index, bet.call, bet.real_side, bet.amount), (1, 0, UP, DOWN, 12_345_678));
}

#[test]
fn t11_the_visible_bar_does_not_move_until_publish() {
    let mut g = Game::new();
    g.open();
    let a = g.player(50 * USD);
    g.bet(&a, UP, DOWN, 10 * USD);
    let slot = g.slot();
    assert_eq!((slot.visible_up, slot.visible_down), (0, 0));
    assert_eq!(g.pool().pending_up, 10 * USD); // waiting, by CALL side
}

#[test]
fn t12_a_bet_is_bound_to_its_signer() {
    let mut g = Game::new();
    g.open();
    let victim = g.player(50 * USD);
    let thief = g.player(50 * USD);
    let slot = slot_pda(SLOT_ID);

    // spending someone else's USDC
    let i = g.ix_place_bet(&thief.pubkey(), &ata(&victim.pubkey(), &g.usdc), UP, UP, 10 * USD);
    expect_code(try_send(&mut g.svm, Ephemeral, &[&thief], &[i]), code::CONSTRAINT_TOKEN_OWNER);
    // writing into someone else's bet account
    let i = g.ix_place_bet_with(
        &thief.pubkey(),
        &bet_pda(&slot, &victim.pubkey()),
        &ata(&thief.pubkey(), &g.usdc),
        UP,
        UP,
        10 * USD,
    );
    expect_code(try_send(&mut g.svm, Ephemeral, &[&thief], &[i]), code::CONSTRAINT_SEEDS);

    assert_eq!(g.usdc_of(&victim.pubkey()), 50 * USD);
    assert_eq!(g.slot().player_count, 0);
}
