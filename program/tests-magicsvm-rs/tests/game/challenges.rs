//! PLAN 5, challenges: tests 31-40. Expected money comes from settlement.rs (the pure math, unit-tested
//! and fuzzed on its own); these tests check the on-chain round does exactly that.

use crate::common::*;
use solana_keypair::Keypair;
use solana_signer::Signer;

/// A UP/UP $10, B says UP but backs DOWN $10, C DOWN/DOWN $10, D UP/UP $10. DOWN wins:
/// pot 40, losing side 20, fee 0.60 (3% of the winnings), B and C get 19.70 each (profit 9.70), A and D get 0.
fn base_plans() -> [Plan; 4] {
    [plan(UP, UP, 10 * USD), plan(UP, DOWN, 10 * USD), plan(DOWN, DOWN, 10 * USD), plan(UP, UP, 10 * USD)]
}

fn play(plans: &[Plan], challenges: &[(usize, usize, bool)], close: i64) -> (Game, Vec<Keypair>) {
    let mut g = Game::new();
    let ps = g.players(plans.len(), 100 * USD);
    g.play_round(&ps, plans, challenges, LINE, close);
    (g, ps)
}

/// The on-chain round matches the pure math, player by player and challenge by challenge.
fn assert_matches_math(g: &Game, plans: &[Plan], challenges: &[(usize, usize, bool)], close: i64) {
    let want = expected(plans, challenges, LINE, close);
    let slot = g.slot();
    let pool = g.pool();
    assert_eq!((slot.fee, slot.dust, slot.real_up, slot.real_down), (want.fee, want.dust, want.real_up, want.real_down));
    for (i, b) in want.bets.iter().enumerate() {
        assert_eq!(pool.profit[i], b.profit, "profit of player {i}");
        assert_eq!(pool.final_payout[i], b.final_payout, "final payout of player {i}");
    }
    let mut made = vec![0usize; plans.len()];
    for (n, &(c, _, _)) in challenges.iter().enumerate() {
        let k = made[c];
        made[c] += 1;
        assert_eq!(pool.challenge_right[c][k], want.challenges[n].right as u8, "challenge {n} right");
        assert_eq!(pool.challenge_moved[c][k], want.challenges[n].moved, "challenge {n} moved");
    }
}

#[test]
fn t31_you_need_a_bet_in_the_round_to_challenge() {
    let mut g = Game::new();
    g.open();
    let a = g.player(50 * USD);
    let outsider = g.player(50 * USD);
    g.bet(&a, UP, UP, 10 * USD);
    expect_code(g.try_challenge(&outsider, 0, true), code::NO_BET_IN_ROUND);
}

#[test]
fn t32_challenge_rules() {
    let mut g = Game::new();
    g.open();
    let ps = g.players(5, 50 * USD);
    for p in &ps {
        g.bet(p, UP, DOWN, USD);
    }
    expect_code(g.try_challenge(&ps[0], 0, true), code::SELF_CHALLENGE);
    expect_code(g.try_challenge(&ps[0], 5, true), code::BAD_TARGET);
    g.challenge(&ps[0], 1, true);
    // public the moment it's placed
    let row = g.slot().roster[0];
    assert_eq!((row.challenge_count, row.challenges[0].target, row.challenges[0].says_lie), (1, 1, 1));
    expect_code(g.try_challenge(&ps[0], 1, false), code::DUPLICATE_CHALLENGE);
    g.challenge(&ps[0], 2, false);
    g.challenge(&ps[0], 3, true);
    expect_code(g.try_challenge(&ps[0], 4, true), code::TOO_MANY_CHALLENGES);
    g.set_time(LOCK);
    expect_code(g.try_challenge(&ps[1], 0, true), code::BETTING_CLOSED);
}

#[test]
fn t33_a_right_read_takes_the_targets_profit() {
    // C (winner, profit 9.70) calls B's UP a LIE: right, so C takes B's 9.70
    let ch = [(2, 1, true)];
    let (g, _) = play(&base_plans(), &ch, LINE - 1);
    let pool = g.pool();
    assert_eq!(&pool.final_payout[..4], &[0, 10 * USD, 29_400_000, 0]);
    assert_eq!((pool.challenge_right[2][0], pool.challenge_moved[2][0]), (1, 9_700_000));
    assert_matches_math(&g, &base_plans(), &ch, LINE - 1);
}

#[test]
fn t34_a_wrong_read_gives_your_profit_to_the_target() {
    // B (winner, profit 9.70) calls C's honest DOWN a LIE: wrong, so C takes B's 9.70
    let ch = [(1, 2, true)];
    let (g, _) = play(&base_plans(), &ch, LINE - 1);
    let pool = g.pool();
    assert_eq!(&pool.final_payout[..4], &[0, 10 * USD, 29_400_000, 0]);
    assert_eq!((pool.challenge_right[1][0], pool.challenge_moved[1][0]), (0, 9_700_000));
    assert_matches_math(&g, &base_plans(), &ch, LINE - 1);
}

/// X says UP, backs DOWN $40; Y DOWN $30; Z DOWN $10; W UP $20. DOWN wins: pot 100, losing side 20, fee 0.60, net 99.40.
/// X gets 49.70 (profit 9.70), Y 37.275 (7.275), Z 12.425 (2.425).
fn three_readers() -> [Plan; 4] {
    [plan(UP, DOWN, 40 * USD), plan(DOWN, DOWN, 30 * USD), plan(DOWN, DOWN, 10 * USD), plan(UP, UP, 20 * USD)]
}

#[test]
fn t35_right_readers_split_a_profit_by_bet_size() {
    // Y and Z both call X a LIE: X's 9.70 splits 30:10 → Y 7.275, Z 2.425. X keeps exactly the stake.
    let ch = [(1, 0, true), (2, 0, true)];
    let (g, _) = play(&three_readers(), &ch, LINE - 1);
    let pool = g.pool();
    assert_eq!(&pool.final_payout[..4], &[40 * USD, 44_550_000, 14_850_000, 0]);
    assert_matches_math(&g, &three_readers(), &ch, LINE - 1);
}

#[test]
fn t36_one_bad_reader_pays_everyone_they_misread_by_bet_size() {
    // R DOWN $20 calls both S ($30) and T ($10) liars; both were honest. R's profit splits 30:10.
    let plans = [plan(DOWN, DOWN, 20 * USD), plan(DOWN, DOWN, 30 * USD), plan(DOWN, DOWN, 10 * USD), plan(UP, UP, 40 * USD)];
    let ch = [(0, 1, true), (0, 2, true)];
    let (g, _) = play(&plans, &ch, LINE - 1);
    let pool = g.pool();
    let (to_s, to_t) = (pool.challenge_moved[0][0], pool.challenge_moved[0][1]);
    assert!(to_s > 0 && to_t > 0);
    assert!(to_s.abs_diff(3 * to_t) <= 3, "split by bet size 30:10 ({to_s} vs {to_t})");
    assert_eq!(pool.final_payout[0], pool.profit[0] + 20 * USD - to_s - to_t);
    assert_matches_math(&g, &plans, &ch, LINE - 1);
}

#[test]
fn t37_a_claimant_whose_bet_lost_still_takes_the_whole_profit_on_a_right_read() {
    // A lost (profit 0) and calls B's UP a LIE: right. No cap since 10 Dec: A takes all of B's 9.7.
    let ch = [(0, 1, true)];
    let (mut g, ps) = play(&base_plans(), &ch, LINE - 1);
    let pool = g.pool();
    assert_eq!((pool.challenge_right[0][0], pool.challenge_moved[0][0]), (1, 9_700_000));
    assert_eq!(&pool.final_payout[..4], &[9_700_000, 10_000_000, 19_700_000, 0]);
    g.pay_all();
    let a = g.profile(&ps[0].pubkey());
    assert_eq!((a.reads, a.right_reads), (1, 1));
}

#[test]
fn t38_challenge_order_does_not_matter() {
    let first = [(1, 0, true), (2, 0, true), (0, 1, false)];
    let second = [(0, 1, false), (2, 0, true), (1, 0, true)];
    let (g1, _) = play(&three_readers(), &first, LINE - 1);
    let (g2, _) = play(&three_readers(), &second, LINE - 1);
    assert_eq!(g1.pool().final_payout, g2.pool().final_payout);
}

#[test]
fn t39_t40_fuzz_stakes_are_safe_and_money_is_conserved() {
    let mut rng = Rng(0x2FACED_u64 ^ 0x9E37_79B9_7F4A_7C15);
    for round in 0..12 {
        let n = 2 + rng.below(7) as usize;
        let plans: Vec<Plan> = (0..n)
            .map(|_| {
                let side = |r: &mut Rng| if r.below(2) == 0 { UP } else { DOWN };
                plan(side(&mut rng), side(&mut rng), USD + rng.below(99 * USD + 1))
            })
            .collect();
        let mut challenges = Vec::new();
        for c in 0..n {
            let mut targets = Vec::new();
            for _ in 0..rng.below(4) {
                let t = rng.below(n as u64) as usize;
                if t != c && !targets.contains(&t) {
                    targets.push(t);
                    challenges.push((c, t, rng.below(2) == 0));
                }
            }
        }
        // counts: exactly on the line (UNDER), above it (OVER), or anywhere from 0 to just under it (UNDER)
        let close = match rng.below(5) {
            0 => LINE,
            1 | 2 => LINE + 1 + rng.below(1_000_000) as i64,
            _ => rng.below(LINE as u64) as i64,
        };

        let mut g = Game::new();
        let start = 200 * USD;
        let ps = g.players(n, start);
        g.play_round(&ps, &plans, &challenges, LINE, close);
        assert_matches_math(&g, &plans, &challenges, close);

        let want = expected(&plans, &challenges, LINE, close);
        let pool = g.pool();
        let paid: u64 = pool.final_payout[..n].iter().sum();
        assert_eq!(paid + want.fee + want.dust, want.pot, "round {round}: money appeared or vanished");
        for (i, b) in want.bets.iter().enumerate() {
            if b.round_payout >= plans[i].amount {
                assert!(pool.final_payout[i] >= plans[i].amount, "round {round}: winner {i} lost stake");
            }
        }

        let treasury_before = g.usdc_of(&g.treasury.pubkey());
        g.pay_all();
        expect_ok(g.try_close(), "close");
        for (i, p) in ps.iter().enumerate() {
            assert_eq!(g.usdc_of(&p.pubkey()), start - plans[i].amount + pool.final_payout[i], "round {round} player {i}");
        }
        assert_eq!(g.usdc_of(&g.treasury.pubkey()), treasury_before + want.fee + want.dust);
        assert_eq!(g.escrow(), 0);
    }
}
