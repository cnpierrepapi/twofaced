use anchor_lang::prelude::*;

#[constant]
pub const CONFIG_SEED: &[u8] = b"config";
#[constant]
pub const SLOT_SEED: &[u8] = b"slot";
#[constant]
pub const POOL_SEED: &[u8] = b"pool";
#[constant]
pub const BET_SEED: &[u8] = b"bet";
#[constant]
pub const PROFILE_SEED: &[u8] = b"profile";

/// Round slots per market, reused round after round (created and delegated once).
pub const SLOTS_PER_MARKET: u8 = 4;
/// Players per round in v1 (roster and pool arrays are fixed size).
pub const MAX_PLAYERS: usize = 32;
/// Challenges one player may make per round (mirrors settlement::MAX_CHALLENGES_PER_PLAYER).
pub const MAX_CHALLENGES: usize = 3;
/// Marks an empty challenge slot.
pub const NO_TARGET: u8 = u8::MAX;

/// Oldest oracle price accepted at lock and close.
pub const MAX_PRICE_AGE_SECONDS: u64 = 60;
/// MagicBlock's pricing oracle program: owner of every feed account on the rollup.
pub const PRICE_ORACLE_PROGRAM_ID: Pubkey = pubkey!("PriCems5tHihc6UDXDjzjeawomAwBduWMGAi8ZUjppd");

/// Markets: id → (feed account, exponent). Feeds are PDAs of the oracle program, seeds
/// ["price_feed", "pyth-lazer", <lazer id>], all checked live inside the TEE on 3 Dec 2026.
pub const MARKET_SOL: u8 = 0;
pub const MARKET_BTC: u8 = 1;
pub const MARKET_WIF: u8 = 2;
pub const MARKET_COUNT: u8 = 3;
pub const SOL_USD_FEED: Pubkey = pubkey!("ENYwebBThHzmzwPLAQvCucUTsjyfBSZdD9ViXksS4jPu"); // lazer 6
pub const BTC_USD_FEED: Pubkey = pubkey!("71wtTRDY8Gxgw56bXFt2oc6qeAbTxzStdNiC425Z51sr"); // lazer 1
pub const WIF_USD_FEED: Pubkey = pubkey!("Cy6KSY9DCcJ5HiKL3H4ir6XiSC1PczCCJj7LEe9Y8A7x"); // lazer 10
/// All three feeds use exponent -8 (from MagicBlock's pyth_lazer_list.json; the account's own
/// exponent field is not the price scale).
pub const FEED_EXPONENT: i32 = -8;

pub fn feed_for_market(market: u8) -> Option<Pubkey> {
    match market {
        MARKET_SOL => Some(SOL_USD_FEED),
        MARKET_BTC => Some(BTC_USD_FEED),
        MARKET_WIF => Some(WIF_USD_FEED),
        _ => None,
    }
}

/// USDC has 6 decimals: $1 = 1_000_000.
pub const DEFAULT_MIN_BET: u64 = 1_000_000;
pub const DEFAULT_MAX_BET: u64 = 100_000_000;
pub const DEFAULT_FEE_BPS: u16 = 300;

/// Lamports a slot keeps for the rent of the ephemeral accounts it sponsors (bets, permissions).
/// Rollup rent is (bytes + 60) * 32 lamports: a bet plus its permission is ~10k lamports, so a full
/// 32-player round holds ~0.0003 SOL, refunded at pay-out. 0.005 SOL leaves >10x headroom, and
/// close_slot returns whatever is left to the admin.
pub const SLOT_SPONSOR_LAMPORTS: u64 = 5_000_000;
