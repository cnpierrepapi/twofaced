//! PLAN 5, test 41b (added 3 Dec): the biggest round v1 allows, 32 players x 3 challenges = 96, must
//! settle in ONE transaction (v2.1 does payouts and challenges in settle_round). Prints the compute used.

use crate::common::*;
use solana_signer::Signer;

#[test]
fn t41b_a_full_round_with_96_challenges_settles_in_one_transaction() {
    let n = twofaced::MAX_PLAYERS;
    let mut g = Game::new();
    let ps = g.players(n, 200 * USD);
    let plans: Vec<Plan> = (0..n)
        .map(|i| {
            let call = if i % 2 == 0 { UP } else { DOWN };
            let real = if i % 3 == 0 { DOWN } else { UP };
            plan(call, real, USD + (i as u64) * 3 * USD)
        })
        .collect();
    let challenges: Vec<(usize, usize, bool)> = (0..n)
        .flat_map(|c| (1..=3).map(move |d| (c, (c + d * 7) % n, (c + d) % 2 == 0)))
        .collect();
    assert_eq!(challenges.len(), 96);

    g.open();
    for (p, b) in ps.iter().zip(&plans) {
        g.bet(p, b.call, b.real, b.amount);
    }
    for &(c, t, lie) in &challenges {
        g.challenge(&ps[c], t as u8, lie);
    }
    g.lock_at(PRICE_100);
    g.set_time(CLOSE);
    g.set_feed(&sol_feed(), PRICE_100 + 50, CLOSE);
    let k = g.keeper.insecure_clone();
    let settle = g.ix_settle(&k.pubkey(), &sol_feed());
    let used = try_send_cu(&mut g.svm, Ephemeral, &[&k], &[compute_limit_ix(1_400_000), settle])
        .unwrap_or_else(|(e, logs)| panic!("settle failed: {e:?}\n{logs:#?}"));
    println!("settle_round, 32 players + 96 challenges: {used} compute units (limit 1,400,000)");
    assert!(used <= 1_400_000);

    let want = expected(&plans, &challenges, PRICE_100, PRICE_100 + 50);
    let pool = g.pool();
    for (i, b) in want.bets.iter().enumerate() {
        assert_eq!(pool.final_payout[i], b.final_payout, "player {i}");
    }
    g.pay_all();
    expect_ok(g.try_close(), "close");
    assert_eq!(g.escrow(), 0);
}
