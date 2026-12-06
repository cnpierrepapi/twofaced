use anchor_lang::prelude::*;

use crate::constants::{CROWN_TOP_N, MAX_CHALLENGES, MAX_PLAYERS, NO_TARGET};

/// Sides as stored on-chain. Side 1 / side 2 mean OVER / UNDER, HOLDS / FALLS or category A / B, by market
/// (constants.rs); the names UP / DOWN are kept from the first version.
pub const SIDE_NONE: u8 = 0;
pub const SIDE_UP: u8 = 1;
pub const SIDE_DOWN: u8 = 2;

/// Round results as stored on-chain.
pub const RESULT_NONE: u8 = 0;
pub const RESULT_UP: u8 = 1;
pub const RESULT_DOWN: u8 = 2;
pub const RESULT_VOID: u8 = 3;

/// Why a round was voided (RoundSlot.void_reason), so nobody has to guess from the numbers.
pub const VOID_NONE: u8 = 0;
/// No bets, or nobody had real money on the winning side: everyone gets their stake back.
pub const VOID_NO_WINNER: u8 = 1;
/// The keeper missed the lock window.
pub const VOID_LATE_LOCK: u8 = 2;
/// The keeper missed the settle window.
pub const VOID_LATE_SETTLE: u8 = 3;
/// Category race: both categories moved by exactly the same percent.
pub const VOID_TIE: u8 = 4;
/// Category race: a market cap of 0 or less at close (CoinGecko data broken).
pub const VOID_BAD_DATA: u8 = 5;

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

/// A reusable round table (4 per market), delegated to the TEE rollup once. Public: everything the keeper
/// reported (numbers, pools, snapshot fingerprints) can be read here while the table holds the round.
///
/// The roster is a list that always holds MAX_PLAYERS seats (set at init_slot, never grown or shrunk): as a
/// fixed array, the 1,715-byte table needed a 5,760-byte stack frame to decode, past Solana's 4,096, and the
/// overflow silently corrupted the table during pay-outs (found 6 Dec by the MagicSVM suite). A boxed array
/// still decoded on the stack (5,312 bytes); a list decodes seat by seat on the heap. Space is written out by
/// hand below (4-byte length + 32 seats).
#[account]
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
    /// Keeper reports at lock: the race's two category market caps (whole USD); 0 for the other markets.
    pub lock_a: i64,
    /// Keeper report at close: the count (OVER/UNDER markets) or category A's market cap (race).
    pub close_a: i64,
    /// The visible bar: calls weighted by real stake, published in batches.
    pub visible_up: u64,
    pub visible_down: u64,
    pub player_count: u8,
    /// Always MAX_PLAYERS long; the first player_count seats are taken.
    pub roster: Vec<RosterEntry>,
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
    /// CoinGecko markets (6 Dec). OVER/UNDER line, set at open: OVER wins on a count above it ("line.5").
    pub line: i64,
    /// Crown: the champion pool named at lock (default for the other markets).
    pub subject: Pubkey,
    /// Race: category B's market cap at lock and at close.
    pub lock_b: i64,
    pub close_b: i64,
    /// Crown: the top pools reported at close (first close_top_count are used).
    pub close_top: [Pubkey; CROWN_TOP_N],
    pub close_top_count: u8,
    /// sha256 of the raw CoinGecko snapshot behind each report (zero where a step reports nothing).
    pub open_hash: [u8; 32],
    pub lock_hash: [u8; 32],
    pub close_hash: [u8; 32],
    /// VOID_* above; VOID_NONE unless the result is RESULT_VOID.
    pub void_reason: u8,
}

impl anchor_lang::Space for RoundSlot {
    const INIT_SPACE: usize = 2 + 1 + 1 + 1 + 1 // slot_id, market, slot_index, bump, status
        + 8 * 4 // round_number, open_ts, lock_ts, close_ts
        + 8 * 2 // lock_a, close_a
        + 8 * 2 + 1 // visible_up, visible_down, player_count
        + 4 + MAX_PLAYERS * RosterEntry::INIT_SPACE // roster (list length + 32 seats)
        + 1 + 8 * 4 + 1 // result, real_up, real_down, fee, dust, paid_count
        + 32 + 8 + 8 // mint, min_bet, max_bet
        + 8 + 32 + 8 + 8 // line, subject, lock_b, close_b
        + CROWN_TOP_N * 32 + 1 // close_top, close_top_count
        + 32 * 3 + 1; // open_hash, lock_hash, close_hash, void_reason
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
