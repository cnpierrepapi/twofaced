use anchor_lang::prelude::*;

use crate::constants::{MAX_CHALLENGES, MAX_PLAYERS, NO_TARGET};

/// Sides as stored on-chain.
pub const SIDE_NONE: u8 = 0;
pub const SIDE_UP: u8 = 1;
pub const SIDE_DOWN: u8 = 2;

/// Round results as stored on-chain.
pub const RESULT_NONE: u8 = 0;
pub const RESULT_UP: u8 = 1;
pub const RESULT_DOWN: u8 = 2;
pub const RESULT_VOID: u8 = 3;

/// Global settings. Lives on Solana (not delegated).
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub keeper: Pubkey,
    pub treasury: Pubkey,
    pub fee_bps: u16,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum RoundStatus {
    /// Never used, or last round closed: free for the next round.
    Free,
    /// Taking bets until lock_ts.
    Open,
    /// Lock price recorded; waiting for close_ts.
    Locked,
    /// Close price recorded, results computed, Pool revealed; paying players out.
    Settled,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub struct ChallengeEntry {
    /// Roster index of the challenged player, or NO_TARGET.
    pub target: u8,
    /// 1 = "that call is a LIE", 0 = "that call is TRUE".
    pub says_lie: u8,
}

impl Default for ChallengeEntry {
    fn default() -> Self {
        Self { target: NO_TARGET, says_lie: 0 }
    }
}

/// One player's public row in a round: who they are, their call, their challenges.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub struct RosterEntry {
    pub player: Pubkey,
    /// SIDE_UP or SIDE_DOWN: the public call (may be a bluff).
    pub call: u8,
    pub challenges: [ChallengeEntry; MAX_CHALLENGES],
    pub challenge_count: u8,
    pub paid: bool,
}

impl Default for RosterEntry {
    fn default() -> Self {
        Self {
            player: Pubkey::default(),
            call: SIDE_NONE,
            challenges: [ChallengeEntry::default(); MAX_CHALLENGES],
            challenge_count: 0,
            paid: false,
        }
    }
}

/// A reusable round slot (4 per market), delegated to the TEE rollup once. Public.
#[account]
#[derive(InitSpace)]
pub struct RoundSlot {
    /// market * SLOTS_PER_MARKET + slot_index; the PDA seed ([SLOT_SEED, slot_id LE bytes]).
    pub slot_id: u16,
    pub market: u8,
    pub slot_index: u8,
    pub bump: u8,
    pub status: RoundStatus,
    pub round_number: u64,
    pub open_ts: i64,
    pub lock_ts: i64,
    pub close_ts: i64,
    pub lock_price: i64,
    pub close_price: i64,
    /// The visible bar: calls weighted by real stake, published in batches.
    pub visible_up: u64,
    pub visible_down: u64,
    pub player_count: u8,
    pub roster: [RosterEntry; MAX_PLAYERS],
    /// Filled at settle (the reveal).
    pub result: u8,
    pub real_up: u64,
    pub real_down: u64,
    pub fee: u64,
    pub dust: u64,
    pub paid_count: u8,
    /// The table's stake token (wrapped SOL or USDC) and its bet limits, set once at init_slot.
    /// Appended last so every earlier field keeps its offset.
    pub mint: Pubkey,
    pub min_bet: u64,
    pub max_bet: u64,
}

/// The hidden side of a round: every bettor's real side and amount, plus results after
/// settle. Private with no members until settle flips it public.
#[account]
#[derive(InitSpace)]
pub struct Pool {
    pub slot: Pubkey,
    pub bump: u8,
    pub round_number: u64,
    /// Indexed like RoundSlot.roster.
    pub real_side: [u8; MAX_PLAYERS],
    pub amount: [u64; MAX_PLAYERS],
    /// Visible-bar amounts not yet published (by CALL side).
    pub pending_up: u64,
    pub pending_down: u64,
    pub pending_count: u8,
    /// Filled at settle.
    pub profit: [u64; MAX_PLAYERS],
    pub final_payout: [u64; MAX_PLAYERS],
    pub challenge_right: [[u8; MAX_CHALLENGES]; MAX_PLAYERS],
    pub challenge_moved: [[u64; MAX_CHALLENGES]; MAX_PLAYERS],
}

/// A player's own private view of their bet (members = that player only). Ephemeral account
/// sponsored by the slot; closed at pay-out.
#[account]
#[derive(InitSpace)]
pub struct Bet {
    pub slot: Pubkey,
    pub player: Pubkey,
    pub round_number: u64,
    pub index: u8,
    pub call: u8,
    pub real_side: u8,
    pub amount: u64,
    pub bump: u8,
}

/// Public scores per wallet (delegated to the rollup when the player joins).
#[account]
#[derive(InitSpace)]
pub struct Profile {
    pub player: Pubkey,
    pub bump: u8,
    pub rounds: u32,
    /// Calls that matched the real bet.
    pub true_calls: u32,
    /// Calls that didn't (bluffs).
    pub bluffs: u32,
    /// Bluffs where the real side won.
    pub bluffs_won: u32,
    /// Challenges made / challenges read right.
    pub reads: u32,
    pub right_reads: u32,
    /// Net result across rounds at non-SOL tables, in that token's base units (USDC: 6 decimals).
    pub net_pnl: i64,
    /// Net result across rounds at SOL tables, in lamports.
    pub net_pnl_sol: i64,
}
