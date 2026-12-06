use anchor_lang::prelude::*;

#[constant]
pub const CONFIG_SEED: &[u8] = b"config";
/// "table", not "slot" (6 Dec): the CoinGecko tables live at brand-new addresses, so nothing can land on an
/// old devnet account (some are stuck on the rollup).
#[constant]
pub const SLOT_SEED: &[u8] = b"table";
#[constant]
pub const POOL_SEED: &[u8] = b"pool";
#[constant]
pub const BET_SEED: &[u8] = b"bet";
/// "player", not "profile": profiles gained a SOL P&L field on 5 Dec, so they live at new addresses
/// (the old devnet ones are delegated and can't be resized).
#[constant]
pub const PROFILE_SEED: &[u8] = b"player";

/// Wrapped SOL. Tables staked in it count P&L in Profile.net_pnl_sol.
pub const NATIVE_MINT: Pubkey = pubkey!("So11111111111111111111111111111111111111112");

/// Round slots per market, reused round after round (created and delegated once).
pub const SLOTS_PER_MARKET: u8 = 4;
/// Slots per table set (one stake token): 5 markets x 4 slots. slot_id = set * 20 + market * 4 + index.
pub const SLOTS_PER_SET: u16 = MARKET_COUNT as u16 * SLOTS_PER_MARKET as u16;
/// Table sets allowed (slot ids 0-79). Each network runs 2: one wrapped-SOL set and one USDC set.
pub const MAX_TABLE_SETS: u16 = 4;
/// Players per round in v1 (roster and pool arrays are fixed size).
pub const MAX_PLAYERS: usize = 32;
/// Challenges one player may make per round (mirrors settlement::MAX_CHALLENGES_PER_PLAYER).
pub const MAX_CHALLENGES: usize = 3;
/// Marks an empty challenge slot.
pub const NO_TARGET: u8 = u8::MAX;

/// Markets (6 Dec, PLAN 14): every one is settled by CoinGecko data the keeper reports, with a fingerprint
/// (sha256) of the raw snapshot it came from. Side 1 / side 2 per market:
///   0 Births next hour      OVER / UNDER   count of new Solana pools in the hour after lock
///   1 $100 club             OVER / UNDER   pools born in the hour before lock that trade $100+ in the next hour
///   2 Crown                 HOLDS / FALLS  is GeckoTerminal's #1 trending Solana pool at lock still in the top list
///   3 Births next 15 min    OVER / UNDER   count of new Solana pools in the 15 minutes after lock
///   4 Category race         A / B          Solana Meme vs AI Agents: bigger percent market-cap gain, lock to close
pub const MARKET_BIRTHS_1H: u8 = 0;
pub const MARKET_CLUB_100: u8 = 1;
pub const MARKET_CROWN: u8 = 2;
pub const MARKET_BIRTHS_15M: u8 = 3;
pub const MARKET_RACE: u8 = 4;
pub const MARKET_COUNT: u8 = 5;

/// How a market decides its winner.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MarketKind {
    /// OVER if the count > line, else UNDER (the line reads "line.5", so there is never a tie).
    OverUnder,
    /// HOLDS if the pool named at lock is among the pools reported at close.
    Crown,
    /// A if A_close / A_lock > B_close / B_lock, B if smaller, equal = void.
    Race,
}

pub fn kind_of_market(market: u8) -> Option<MarketKind> {
    match market {
        MARKET_BIRTHS_1H | MARKET_CLUB_100 | MARKET_BIRTHS_15M => Some(MarketKind::OverUnder),
        MARKET_CROWN => Some(MarketKind::Crown),
        MARKET_RACE => Some(MarketKind::Race),
        _ => None,
    }
}

/// Crown: the most pools the keeper may report at close (the champion HOLDS if it is any of them).
/// 3 = "still in the top 3" (the 6 Dec sample: 46% held over 5 minutes; "still #1" held 17%).
pub const CROWN_TOP_N: usize = 3;

/// Seconds the keeper has after lock_ts to lock. Later, lock is refused and settle voids the round.
pub const LOCK_WINDOW_SECONDS: i64 = 60;
/// Seconds the keeper has after close_ts to settle (an hourly census is 100-150 CoinGecko pages, ~30-75 s).
/// Later, settle voids the round whatever the report says.
pub const SETTLE_WINDOW_SECONDS: i64 = 300;

/// Bet limits are per table (init_slot). His call 5 Dec: the lowest possible minimum (1 base unit)
/// and no maximum, for both SOL and USDC.
pub const DEFAULT_MIN_BET: u64 = 1;
pub const DEFAULT_MAX_BET: u64 = u64::MAX;
pub const DEFAULT_FEE_BPS: u16 = 300;

/// slot_id -> market. Works for every table set (slot_id 0-19, 20-39, ...).
pub fn market_of_slot(slot_id: u16) -> u8 {
    ((slot_id / SLOTS_PER_MARKET as u16) % MARKET_COUNT as u16) as u8
}

/// Lamports a slot keeps for the rent of the ephemeral accounts it sponsors (bets, permissions).
/// Rollup rent is (bytes + 60) * 32 lamports: a bet plus its permission is ~10k lamports, so a full
/// 32-player round holds ~0.0003 SOL, refunded at pay-out. 0.005 SOL leaves >10x headroom, and
/// close_slot returns whatever is left to the admin.
pub const SLOT_SPONSOR_LAMPORTS: u64 = 5_000_000;
