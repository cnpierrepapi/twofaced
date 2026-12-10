//! Round settlement math, kept pure (no accounts, no CPI) so every money rule is unit-tested.
//!
//! A round holds bets. Each bet has a hidden real side, a hidden amount and a public call.
//! Players may challenge other players' calls (LIE or TRUE). At settlement:
//!
//! 1. Pari-mutuel payout: winners split the pot minus the fee, in proportion to their amounts.
//!    The fee is `fee_bps` of the winnings (the losing side's total), rounded down. It can never
//!    exceed what was lost, so a winner never loses stake to it, and a lopsided round still pays
//!    its winners (his call 7 Dec: the old 3%-of-the-pot rule took the whole losing side when it
//!    was small, and winners got nothing).
//! 2. Profit = payout - amount (0 if the bet lost, or the round is void).
//! 3. Challenges move profit only, worked out from the step-2 profits before anything moves:
//!    whoever read a player right, and whoever that player read wrong, share that player's
//!    whole profit in proportion to their bet sizes, even if their own bet lost (his call; the
//!    old cap at the claimant's own profit came off 10 Dec). Rounding dust stays with the owner,
//!    so nobody can lose more than their own profit.
//! 4. Rounding dust from step 1 goes to the treasury.
//!
//! Invariant: sum(final payouts) + fee + dust == pot.

/// Most challenges one player can make in a round.
pub const MAX_CHALLENGES_PER_PLAYER: usize = 3;
/// Basis points denominator.
pub const BPS: u64 = 10_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    Up,
    Down,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Up,
    Down,
    /// Close price equal to lock price.
    Flat,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BetIn {
    pub amount: u64,
    pub real: Side,
    pub call: Side,
}

impl BetIn {
    /// True when the public call matches the hidden real side.
    pub fn honest(&self) -> bool {
        self.real == self.call
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ChallengeIn {
    /// Index into the bets slice.
    pub challenger: usize,
    /// Index into the bets slice.
    pub target: usize,
    /// true = "that call is a LIE", false = "that call is TRUE".
    pub says_lie: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BetResult {
    /// What the pari-mutuel round alone pays (0 for a losing bet; the stake back on a void round).
    pub round_payout: u64,
    /// round_payout - amount, floored at 0.
    pub profit: u64,
    /// Profit taken from others through challenges.
    pub challenge_in: u64,
    /// Profit given to others through challenges.
    pub challenge_out: u64,
    /// round_payout + challenge_in - challenge_out: what the player actually receives.
    pub final_payout: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChallengeResult {
    /// The read was right (counts toward the challenger's Read score).
    pub right: bool,
    /// Profit moved by this challenge (to the challenger if right, to the target if wrong).
    pub moved: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Settlement {
    /// `None` = void round (flat price, or no real money on the winning side).
    pub winner: Option<Side>,
    pub pot: u64,
    pub fee: u64,
    pub dust: u64,
    pub real_up: u64,
    pub real_down: u64,
    pub bets: Vec<BetResult>,
    pub challenges: Vec<ChallengeResult>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SettleError {
    NotImplemented,
    FeeTooHigh,
    ChallengeIndexOutOfRange,
    SelfChallenge,
    DuplicateChallenge,
    TooManyChallenges,
    Overflow,
}

/// Challenge money for one round, from pre-challenge profits.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChallengeFlows {
    /// Profit each bet takes from others.
    pub challenge_in: Vec<u64>,
    /// Profit each bet gives to others.
    pub challenge_out: Vec<u64>,
    /// One entry per challenge, in input order.
    pub results: Vec<ChallengeResult>,
}

/// Rejects out-of-range, self, duplicate and over-limit challenges.
pub fn validate_challenges(players: usize, challenges: &[ChallengeIn]) -> Result<(), SettleError> {
    let mut per_player = vec![0usize; players];
    for (i, c) in challenges.iter().enumerate() {
        if c.challenger >= players || c.target >= players {
            return Err(SettleError::ChallengeIndexOutOfRange);
        }
        if c.challenger == c.target {
            return Err(SettleError::SelfChallenge);
        }
        if challenges[..i]
            .iter()
            .any(|p| p.challenger == c.challenger && p.target == c.target)
        {
            return Err(SettleError::DuplicateChallenge);
        }
        per_player[c.challenger] += 1;
        if per_player[c.challenger] > MAX_CHALLENGES_PER_PLAYER {
            return Err(SettleError::TooManyChallenges);
        }
    }
    Ok(())
}

fn to_u64(v: u128) -> Result<u64, SettleError> {
    u64::try_from(v).map_err(|_| SettleError::Overflow)
}

/// Step 3 of the module docs on its own: who takes whose profit.
pub fn resolve_challenges(
    bets: &[BetIn],
    profits: &[u64],
    challenges: &[ChallengeIn],
) -> Result<ChallengeFlows, SettleError> {
    let n = bets.len();
    if profits.len() != n {
        return Err(SettleError::ChallengeIndexOutOfRange);
    }
    validate_challenges(n, challenges)?;

    // Who claims whose profit: (owner, claimant) per challenge.
    let mut right = Vec::with_capacity(challenges.len());
    let mut claims = Vec::with_capacity(challenges.len());
    for c in challenges {
        let target_bluffed = !bets[c.target].honest();
        let is_right = c.says_lie == target_bluffed;
        right.push(is_right);
        claims.push(if is_right {
            (c.target, c.challenger)
        } else {
            (c.challenger, c.target)
        });
    }

    // Total claimant bet size per owner, for the pro-rata split.
    let mut weight_on = vec![0u128; n];
    for &(owner, claimant) in &claims {
        weight_on[owner] += bets[claimant].amount as u128;
    }

    let mut challenge_in = vec![0u64; n];
    let mut challenge_out = vec![0u64; n];
    let mut results = Vec::with_capacity(challenges.len());
    for (i, &(owner, claimant)) in claims.iter().enumerate() {
        let profit = profits[owner] as u128;
        let total = weight_on[owner];
        let share = if profit == 0 || total == 0 {
            0
        } else {
            profit * bets[claimant].amount as u128 / total
        };
        // the whole profit is up for grabs, split by bet size; the claimant's own result doesn't cap it
        let moved = to_u64(share)?;
        challenge_in[claimant] = challenge_in[claimant]
            .checked_add(moved)
            .ok_or(SettleError::Overflow)?;
        challenge_out[owner] = challenge_out[owner]
            .checked_add(moved)
            .ok_or(SettleError::Overflow)?;
        results.push(ChallengeResult { right: right[i], moved });
    }
    Ok(ChallengeFlows {
        challenge_in,
        challenge_out,
        results,
    })
}

/// Settle one round. See the module docs for the rules.
pub fn settle(
    bets: &[BetIn],
    challenges: &[ChallengeIn],
    outcome: Outcome,
    fee_bps: u64,
) -> Result<Settlement, SettleError> {
    if fee_bps > BPS {
        return Err(SettleError::FeeTooHigh);
    }
    let mut real_up: u128 = 0;
    let mut real_down: u128 = 0;
    for b in bets {
        match b.real {
            Side::Up => real_up += b.amount as u128,
            Side::Down => real_down += b.amount as u128,
        }
    }
    let pot = real_up + real_down;

    let winner = match outcome {
        Outcome::Flat => None,
        Outcome::Up if real_up > 0 => Some(Side::Up),
        Outcome::Down if real_down > 0 => Some(Side::Down),
        _ => None,
    };

    let (fee, round_payouts) = match winner {
        None => (0u128, bets.iter().map(|b| b.amount as u128).collect::<Vec<_>>()),
        Some(side) => {
            let (winning, losing) = match side {
                Side::Up => (real_up, real_down),
                Side::Down => (real_down, real_up),
            };
            let fee = losing * fee_bps as u128 / BPS as u128;
            let net = pot - fee;
            let payouts = bets
                .iter()
                .map(|b| {
                    if b.real == side {
                        b.amount as u128 * net / winning
                    } else {
                        0
                    }
                })
                .collect();
            (fee, payouts)
        }
    };
    let paid: u128 = round_payouts.iter().sum();
    let dust = pot - fee - paid;

    let mut profits = Vec::with_capacity(bets.len());
    for (b, &p) in bets.iter().zip(&round_payouts) {
        profits.push(to_u64(p.saturating_sub(b.amount as u128))?);
    }
    let flows = resolve_challenges(bets, &profits, challenges)?;

    let mut results = Vec::with_capacity(bets.len());
    for i in 0..bets.len() {
        let round_payout = to_u64(round_payouts[i])?;
        let final_payout = (round_payout as u128 + flows.challenge_in[i] as u128)
            .checked_sub(flows.challenge_out[i] as u128)
            .ok_or(SettleError::Overflow)?;
        results.push(BetResult {
            round_payout,
            profit: profits[i],
            challenge_in: flows.challenge_in[i],
            challenge_out: flows.challenge_out[i],
            final_payout: to_u64(final_payout)?,
        });
    }

    Ok(Settlement {
        winner,
        pot: to_u64(pot)?,
        fee: to_u64(fee)?,
        dust: to_u64(dust)?,
        real_up: to_u64(real_up)?,
        real_down: to_u64(real_down)?,
        bets: results,
        challenges: flows.results,
    })
}

#[cfg(test)]
mod tests;
