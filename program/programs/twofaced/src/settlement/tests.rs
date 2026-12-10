//! Tests for the settlement math. Written before the implementation; each one must fail first.
//! Numbers in the comments are worked by hand.

use super::*;

const FEE: u64 = 300; // 3%

fn bet(amount: u64, real: Side, call: Side) -> BetIn {
    BetIn { amount, real, call }
}

fn ch(challenger: usize, target: usize, says_lie: bool) -> ChallengeIn {
    ChallengeIn { challenger, target, says_lie }
}

fn finals(s: &Settlement) -> Vec<u64> {
    s.bets.iter().map(|b| b.final_payout).collect()
}

fn assert_conserved(s: &Settlement) {
    let paid: u64 = s.bets.iter().map(|b| b.final_payout).sum();
    assert_eq!(paid + s.fee + s.dust, s.pot, "money appeared or disappeared: {s:?}");
}

// ---- pari-mutuel payouts -------------------------------------------------------------------

#[test]
fn up_wins_pays_the_up_side_minus_fee() {
    // pot 200, losing side 100, fee 3% of the winnings (100) = 3, net 197, A alone on UP gets it all.
    let bets = [bet(100, Side::Up, Side::Up), bet(50, Side::Down, Side::Down), bet(50, Side::Down, Side::Up)];
    let s = settle(&bets, &[], Outcome::Up, FEE).unwrap();
    assert_eq!(s.winner, Some(Side::Up));
    assert_eq!(s.pot, 200);
    assert_eq!(s.fee, 3);
    assert_eq!(s.dust, 0);
    assert_eq!((s.real_up, s.real_down), (100, 100));
    assert_eq!(finals(&s), vec![197, 0, 0]);
    assert_eq!(s.bets[0].profit, 97);
    assert_eq!(s.bets[1].profit, 0);
    assert_conserved(&s);
}

#[test]
fn down_wins_splits_by_amount() {
    // pot 800, losing side 400, fee 12, net 788 split 1:3 between the DOWN bets → 197 and 591.
    let bets = [bet(100, Side::Down, Side::Down), bet(300, Side::Down, Side::Up), bet(400, Side::Up, Side::Up)];
    let s = settle(&bets, &[], Outcome::Down, FEE).unwrap();
    assert_eq!(s.fee, 12);
    assert_eq!(finals(&s), vec![197, 591, 0]);
    assert_conserved(&s);
}

#[test]
fn everyone_on_the_winning_side_just_gets_their_stake_back() {
    // No losing money: no winnings, so no fee, and nobody profits.
    let bets = [bet(100, Side::Down, Side::Down), bet(300, Side::Down, Side::Up)];
    let s = settle(&bets, &[], Outcome::Down, FEE).unwrap();
    assert_eq!(s.winner, Some(Side::Down));
    assert_eq!(s.fee, 0);
    assert_eq!(finals(&s), vec![100, 300]);
    assert_conserved(&s);
}

#[test]
fn rounding_dust_goes_to_treasury_and_never_shorts_a_winner_by_a_unit() {
    let bets = [
        bet(1_000_001, Side::Up, Side::Up),
        bet(2_000_000, Side::Up, Side::Down),
        bet(3_000_000, Side::Down, Side::Down),
    ];
    let s = settle(&bets, &[], Outcome::Up, FEE).unwrap();
    let net = s.pot - s.fee;
    let winning = 3_000_001u128;
    for (i, b) in bets.iter().enumerate().take(2) {
        let exact = b.amount as u128 * net as u128;
        let floor = (exact / winning) as u64;
        assert_eq!(s.bets[i].round_payout, floor);
    }
    assert!(s.dust < 2, "dust {} should be under one unit per winner", s.dust);
    assert_conserved(&s);
}

#[test]
fn a_lopsided_round_still_pays_the_winners() {
    // His devnet round, 7 Dec (Crown 19): 0.515 SOL won against 0.0135 lost. The old rule (3% of the pot,
    // capped at the losing side) took all 0.0135 and paid the winners nothing. Now the fee is 3% of the
    // winnings: 405,000 lamports, and the winner keeps 13,095,000 of the 13,500,000 won.
    let bets = [bet(515_000_000, Side::Up, Side::Down), bet(13_500_000, Side::Down, Side::Down)];
    let s = settle(&bets, &[], Outcome::Up, FEE).unwrap();
    assert_eq!(s.fee, 405_000);
    assert_eq!(finals(&s), vec![528_095_000, 0]);
    assert_eq!(s.bets[0].profit, 13_095_000);
    assert_conserved(&s);
}

#[test]
fn the_fee_rounds_down_so_tiny_winnings_pay_none() {
    // 3% of 10 units is 0.3 units: the fee is 0, the winner keeps all 10.
    let bets = [bet(1000, Side::Up, Side::Up), bet(10, Side::Down, Side::Down)];
    let s = settle(&bets, &[], Outcome::Up, FEE).unwrap();
    assert_eq!(s.fee, 0);
    assert_eq!(finals(&s), vec![1010, 0]);
    assert_conserved(&s);
}

#[test]
fn the_fee_is_never_more_than_the_winnings() {
    // even a 100% fee takes only what the losing side put in: winners never lose stake to it
    let bets = [bet(500, Side::Up, Side::Up), bet(40, Side::Down, Side::Down)];
    let s = settle(&bets, &[], Outcome::Up, BPS).unwrap();
    assert_eq!(s.fee, 40);
    assert_eq!(finals(&s), vec![500, 0]);
    assert_conserved(&s);
}

#[test]
fn flat_price_is_void_and_refunds_everyone_without_fee() {
    let bets = [bet(100, Side::Up, Side::Down), bet(40, Side::Down, Side::Down)];
    let s = settle(&bets, &[], Outcome::Flat, FEE).unwrap();
    assert_eq!(s.winner, None);
    assert_eq!(s.fee, 0);
    assert_eq!(finals(&s), vec![100, 40]);
    assert_conserved(&s);
}

#[test]
fn winning_side_with_no_real_money_is_void() {
    let bets = [bet(100, Side::Up, Side::Down), bet(40, Side::Up, Side::Up)];
    let s = settle(&bets, &[], Outcome::Down, FEE).unwrap();
    assert_eq!(s.winner, None);
    assert_eq!(s.fee, 0);
    assert_eq!(finals(&s), vec![100, 40]);
    assert_conserved(&s);
}

#[test]
fn empty_round_settles_to_nothing() {
    let s = settle(&[], &[], Outcome::Up, FEE).unwrap();
    assert_eq!((s.pot, s.fee, s.dust), (0, 0, 0));
    assert!(s.bets.is_empty());
}

#[test]
fn fee_over_100_percent_is_rejected() {
    assert_eq!(settle(&[], &[], Outcome::Up, BPS + 1).unwrap_err(), SettleError::FeeTooHigh);
}

// ---- challenges through the full settle --------------------------------------------------

// A and B both really bet DOWN (100 each), C bet UP (200). DOWN wins.
// pot 400, losing side 200, fee 6, net 394 → A and B get 197 each (profit 97 each), C gets 0.
fn two_winners(b_bluffs: bool) -> [BetIn; 3] {
    [
        bet(100, Side::Down, Side::Down),
        bet(100, Side::Down, if b_bluffs { Side::Up } else { Side::Down }),
        bet(200, Side::Up, Side::Up),
    ]
}

#[test]
fn right_read_takes_the_targets_profit() {
    let s = settle(&two_winners(true), &[ch(0, 1, true)], Outcome::Down, FEE).unwrap();
    assert_eq!(s.challenges, vec![ChallengeResult { right: true, moved: 97 }]);
    assert_eq!(finals(&s), vec![294, 100, 0]);
    assert_conserved(&s);
}

#[test]
fn wrong_read_gives_the_challengers_profit_to_the_target() {
    let s = settle(&two_winners(false), &[ch(0, 1, true)], Outcome::Down, FEE).unwrap();
    assert_eq!(s.challenges, vec![ChallengeResult { right: false, moved: 97 }]);
    assert_eq!(finals(&s), vec![100, 294, 0]);
    assert_conserved(&s);
}

#[test]
fn reading_someone_true_correctly_also_pays() {
    let s = settle(&two_winners(false), &[ch(0, 1, false)], Outcome::Down, FEE).unwrap();
    assert_eq!(s.challenges, vec![ChallengeResult { right: true, moved: 97 }]);
    assert_eq!(finals(&s), vec![294, 100, 0]);
}

#[test]
fn a_loser_who_reads_right_still_takes_the_whole_profit() {
    // C (lost, profit 0) reads B's bluff right: no cap any more, C takes all of B's 97.
    let s = settle(&two_winners(true), &[ch(2, 1, true)], Outcome::Down, FEE).unwrap();
    assert_eq!(s.challenges, vec![ChallengeResult { right: true, moved: 97 }]);
    assert_eq!(finals(&s), vec![197, 100, 97]);
    assert_conserved(&s);
}

#[test]
fn a_loser_who_reads_wrong_pays_nothing_because_they_have_no_profit() {
    // C (lost, profit 0) calls honest A a liar: A is owed C's profit, which is 0.
    let s = settle(&two_winners(false), &[ch(2, 0, true)], Outcome::Down, FEE).unwrap();
    assert_eq!(s.challenges, vec![ChallengeResult { right: false, moved: 0 }]);
    assert_eq!(finals(&s), vec![197, 197, 0]);
    assert_conserved(&s);
}

#[test]
fn void_round_moves_no_challenge_money_but_reads_are_scored() {
    let s = settle(&two_winners(true), &[ch(0, 1, true), ch(2, 0, true)], Outcome::Flat, FEE).unwrap();
    assert_eq!(
        s.challenges,
        vec![ChallengeResult { right: true, moved: 0 }, ChallengeResult { right: false, moved: 0 }]
    );
    assert_eq!(finals(&s), vec![100, 100, 200]);
}

// ---- his split rule, worked through resolve_challenges directly --------------------------

fn profits_round(amounts: &[u64], profits: &[u64], honest: &[bool]) -> (Vec<BetIn>, Vec<u64>) {
    let bets = amounts
        .iter()
        .zip(honest)
        .map(|(&a, &h)| bet(a, Side::Up, if h { Side::Up } else { Side::Down }))
        .collect();
    (bets, profits.to_vec())
}

#[test]
fn plan_example_several_right_readers_split_the_whole_profit_by_bet_size() {
    // PLAN.md section 3: B (index 0) bluffed and profited 40. A (bet 30, profit 25) and
    // C (bet 10, profit 9) both called LIE. By bet size A gets 75% = 30 and C 25% = 10,
    // more than either made themselves (no cap since 10 Dec). B keeps nothing.
    let (bets, profits) = profits_round(&[50, 30, 10], &[40, 25, 9], &[false, true, true]);
    let r = resolve_challenges(&bets, &profits, &[ch(1, 0, true), ch(2, 0, true)]).unwrap();
    assert_eq!(r.challenge_in, vec![0, 30, 10]);
    assert_eq!(r.challenge_out, vec![40, 0, 0]);
    assert_eq!(r.results, vec![ChallengeResult { right: true, moved: 30 }, ChallengeResult { right: true, moved: 10 }]);
}

#[test]
fn several_right_readers_split_by_bet_size_without_caps() {
    let (bets, profits) = profits_round(&[50, 30, 10], &[40, 100, 100], &[false, true, true]);
    let r = resolve_challenges(&bets, &profits, &[ch(1, 0, true), ch(2, 0, true)]).unwrap();
    assert_eq!(r.challenge_in, vec![0, 30, 10]);
    assert_eq!(r.challenge_out, vec![40, 0, 0]);
}

#[test]
fn one_bad_reader_pays_everyone_they_misread_by_bet_size() {
    // X (index 0, bet 50, profit 60) called honest Y (bet 30) and Z (bet 10) liars.
    // Y and Z split X's 60 by bet size 3:1 → 45 and 15.
    let (bets, profits) = profits_round(&[50, 30, 10], &[60, 100, 100], &[true, true, true]);
    let r = resolve_challenges(&bets, &profits, &[ch(0, 1, true), ch(0, 2, true)]).unwrap();
    assert_eq!(r.challenge_in, vec![0, 45, 15]);
    assert_eq!(r.challenge_out, vec![60, 0, 0]);
    assert_eq!(r.results, vec![ChallengeResult { right: false, moved: 45 }, ChallengeResult { right: false, moved: 15 }]);
}

#[test]
fn rounding_in_a_split_stays_with_the_owner() {
    // Owner profit 10 split 1:1:1 → 3 each, 1 unit stays with the owner.
    let (bets, profits) = profits_round(&[5, 7, 7, 7], &[10, 100, 100, 100], &[false, true, true, true]);
    let r = resolve_challenges(&bets, &profits, &[ch(1, 0, true), ch(2, 0, true), ch(3, 0, true)]).unwrap();
    assert_eq!(r.challenge_in, vec![0, 3, 3, 3]);
    assert_eq!(r.challenge_out, vec![9, 0, 0, 0]);
}

#[test]
fn claims_use_profits_from_before_any_transfer_and_ignore_order() {
    // A and B read each other; both reads right (both bluffed). Each takes the other's profit,
    // computed from the pre-challenge profits, so there is no chain.
    let (bets, profits) = profits_round(&[10, 10], &[20, 20], &[false, false]);
    let one = resolve_challenges(&bets, &profits, &[ch(0, 1, true), ch(1, 0, true)]).unwrap();
    let two = resolve_challenges(&bets, &profits, &[ch(1, 0, true), ch(0, 1, true)]).unwrap();
    assert_eq!(one.challenge_in, vec![20, 20]);
    assert_eq!(one.challenge_out, vec![20, 20]);
    assert_eq!(one.challenge_in, two.challenge_in);
    assert_eq!(one.challenge_out, two.challenge_out);
}

// ---- challenge validation ------------------------------------------------------------------

#[test]
fn invalid_challenges_are_rejected() {
    let bets = two_winners(true);
    let bad = |c: &[ChallengeIn]| settle(&bets, c, Outcome::Down, FEE).unwrap_err();
    assert_eq!(bad(&[ch(0, 0, true)]), SettleError::SelfChallenge);
    assert_eq!(bad(&[ch(0, 1, true), ch(0, 1, false)]), SettleError::DuplicateChallenge);
    assert_eq!(bad(&[ch(0, 9, true)]), SettleError::ChallengeIndexOutOfRange);
    assert_eq!(bad(&[ch(9, 0, true)]), SettleError::ChallengeIndexOutOfRange);
    let five: Vec<BetIn> = (0..5).map(|_| bet(10, Side::Up, Side::Up)).collect();
    let four = [ch(0, 1, true), ch(0, 2, true), ch(0, 3, true), ch(0, 4, true)];
    assert_eq!(settle(&five, &four, Outcome::Up, FEE).unwrap_err(), SettleError::TooManyChallenges);
}

// ---- properties over random rounds ---------------------------------------------------------

/// Small deterministic generator so the fuzz needs no extra crates.
struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        self.0 >> 33
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

fn random_round(rng: &mut Lcg) -> (Vec<BetIn>, Vec<ChallengeIn>, Outcome) {
    let n = 1 + rng.below(12) as usize;
    let side = |r: &mut Lcg| if r.below(2) == 0 { Side::Up } else { Side::Down };
    let bets: Vec<BetIn> = (0..n)
        .map(|_| {
            // $1 to $100 in USDC base units (6 decimals)
            let amount = 1_000_000 + rng.below(99_000_001);
            bet(amount, side(rng), side(rng))
        })
        .collect();
    let mut challenges = Vec::new();
    for c in 0..n {
        let mut used = Vec::new();
        for _ in 0..rng.below(MAX_CHALLENGES_PER_PLAYER as u64 + 1) {
            let t = rng.below(n as u64) as usize;
            if t != c && !used.contains(&t) {
                used.push(t);
                challenges.push(ch(c, t, rng.below(2) == 0));
            }
        }
    }
    let outcome = match rng.below(9) {
        0 => Outcome::Flat,
        1..=4 => Outcome::Up,
        _ => Outcome::Down,
    };
    (bets, challenges, outcome)
}

#[test]
fn money_is_conserved_and_stakes_are_safe_over_random_rounds() {
    let mut rng = Lcg(0x7f0_face_d);
    for round in 0..5_000 {
        let (bets, challenges, outcome) = random_round(&mut rng);
        let s = settle(&bets, &challenges, outcome, FEE).unwrap();
        assert_conserved(&s);
        assert_eq!(s.pot, bets.iter().map(|b| b.amount).sum::<u64>());
        for (i, (b, r)) in bets.iter().zip(&s.bets).enumerate() {
            // a player never loses more than their profit to challenges
            assert!(r.challenge_out <= r.profit, "round {round} bet {i}: {r:?}");
            // so whoever the round paid at least their stake still gets at least their stake
            if r.round_payout >= b.amount {
                assert!(r.final_payout >= b.amount, "round {round} bet {i}: stake not safe {r:?}");
            }
            // and a losing bet loses only its stake
            assert!(r.final_payout >= r.round_payout - r.profit);
        }
        if s.winner.is_none() {
            assert_eq!(s.fee, 0);
            assert!(s.bets.iter().zip(&bets).all(|(r, b)| r.final_payout == b.amount));
        }
    }
}
