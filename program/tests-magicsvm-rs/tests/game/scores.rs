//! PLAN 5, scores: tests 42-44. Profiles update at pay-out.

use crate::common::*;
use solana_signer::Signer;

/// A UP/UP $10 (honest, loses), B says UP backs DOWN $10 (bluff, wins), C DOWN/DOWN $10 (honest, wins),
/// D says DOWN backs UP $10 (bluff, loses). DOWN wins: B and C get 19.40.
/// Challenges: C calls B a LIE (right), A calls C a LIE (wrong), D calls B TRUE (wrong).
fn scored_round() -> (Game, Vec<solana_keypair::Keypair>) {
    let mut g = Game::new();
    let ps = g.players(4, 50 * USD);
    let plans = [plan(UP, UP, 10 * USD), plan(UP, DOWN, 10 * USD), plan(DOWN, DOWN, 10 * USD), plan(DOWN, UP, 10 * USD)];
    g.play_round(&ps, &plans, &[(2, 1, true), (0, 2, true), (3, 1, false)], PRICE_100, PRICE_100 - 1);
    g.pay_all();
    (g, ps)
}

#[test]
fn t42_face_value_counts_true_calls_bluffs_and_bluffs_won() {
    let (g, ps) = scored_round();
    let [a, b, c, d] = [0, 1, 2, 3].map(|i| g.profile(&ps[i].pubkey()));
    for p in [&a, &b, &c, &d] {
        assert_eq!(p.rounds, 1);
    }
    assert_eq!((a.true_calls, a.bluffs, a.bluffs_won), (1, 0, 0));
    assert_eq!((b.true_calls, b.bluffs, b.bluffs_won), (0, 1, 1));
    assert_eq!((c.true_calls, c.bluffs, c.bluffs_won), (1, 0, 0));
    assert_eq!((d.true_calls, d.bluffs, d.bluffs_won), (0, 1, 0));
}

#[test]
fn t43_read_counts_challenges_and_right_ones() {
    let (g, ps) = scored_round();
    let [a, b, c, d] = [0, 1, 2, 3].map(|i| g.profile(&ps[i].pubkey()));
    assert_eq!((a.reads, a.right_reads), (1, 0));
    assert_eq!((b.reads, b.right_reads), (0, 0));
    assert_eq!((c.reads, c.right_reads), (1, 1));
    assert_eq!((d.reads, d.right_reads), (1, 0));
}

#[test]
fn net_pnl_is_final_payout_minus_stake() {
    let (g, ps) = scored_round();
    let pool = g.pool();
    for i in 0..4 {
        let pnl = pool.final_payout[i] as i64 - 10 * USD as i64;
        assert_eq!(g.profile(&ps[i].pubkey()).net_pnl, pnl, "player {i}");
    }
}

#[test]
fn t44_the_bluff_gap_is_readable_after_settle() {
    let mut g = Game::new();
    let ps = g.players(4, 50 * USD);
    let plans = [plan(UP, UP, 10 * USD), plan(UP, DOWN, 10 * USD), plan(DOWN, DOWN, 10 * USD), plan(UP, UP, 10 * USD)];
    g.play_round(&ps, &plans, &[], PRICE_100, PRICE_100 - 1);
    let slot = g.slot();
    // the bar said 30 UP / 10 DOWN; the real money was 20 / 20
    assert_eq!((slot.visible_up, slot.visible_down), (30 * USD, 10 * USD));
    assert_eq!((slot.real_up, slot.real_down), (20 * USD, 20 * USD));
}
