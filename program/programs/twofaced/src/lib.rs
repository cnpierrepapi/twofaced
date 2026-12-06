pub mod constants;
pub mod error;
pub mod instructions;
pub mod settlement;
pub mod state;

use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::anchor::ephemeral;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("4x7HRa1MZNWkzS7dK1TW9DcJUntCyTHVrXFfWUNvXL2p");

#[ephemeral]
#[program]
pub mod twofaced {
    use super::*;

    // ---- setup (Solana, except init_pool_permission which runs on the rollup) ----

    pub fn init_config(ctx: Context<InitConfig>, fee_bps: u16) -> Result<()> {
        admin::handle_init_config(ctx, fee_bps)
    }

    /// Creates a table: its stake token is the `mint` account passed in, with these bet limits.
    pub fn init_slot(ctx: Context<InitSlot>, slot_id: u16, min_bet: u64, max_bet: u64) -> Result<()> {
        admin::handle_init_slot(ctx, slot_id, min_bet, max_bet)
    }

    pub fn delegate_slot(ctx: Context<DelegateSlot>, slot_id: u16) -> Result<()> {
        admin::handle_delegate_slot(ctx, slot_id)
    }

    pub fn init_pool_permission(ctx: Context<InitPoolPermission>) -> Result<()> {
        admin::handle_init_pool_permission(ctx)
    }

    pub fn create_profile(ctx: Context<CreateProfile>) -> Result<()> {
        admin::handle_create_profile(ctx)
    }

    pub fn delegate_profile(ctx: Context<DelegateProfile>) -> Result<()> {
        admin::handle_delegate_profile(ctx)
    }

    // ---- teardown (admin): every lamport of rent back when the game ends ----

    /// Rollup: hand a free slot, its pool and its escrow back to Solana.
    pub fn retire_slot(ctx: Context<RetireSlot>) -> Result<()> {
        admin::handle_retire_slot(ctx)
    }

    /// Solana: close a retired slot, its pool and its escrow accounts; lamports to the admin.
    pub fn close_slot(ctx: Context<CloseSlot>) -> Result<()> {
        admin::handle_close_slot(ctx)
    }

    /// Solana: close the config; rent to the admin.
    pub fn close_config(ctx: Context<CloseConfig>) -> Result<()> {
        admin::handle_close_config(ctx)
    }

    // ---- keeper steps (rollup) ----

    /// Opens a round: OVER/UNDER markets get their line here; open_hash = sha256 of the snapshot behind it.
    pub fn open_round(ctx: Context<OpenRound>, lock_ts: i64, close_ts: i64, line: i64, open_hash: [u8; 32]) -> Result<()> {
        round::handle_open_round(ctx, lock_ts, close_ts, line, open_hash)
    }

    pub fn publish_split(ctx: Context<KeeperRound>) -> Result<()> {
        round::handle_publish_split(ctx)
    }

    /// Closes betting. Crown names its champion pool (`subject`); the race records both category caps (a, b).
    pub fn lock_round(ctx: Context<KeeperRound>, a: i64, b: i64, subject: Pubkey, lock_hash: [u8; 32]) -> Result<()> {
        round::handle_lock_round(ctx, a, b, subject, lock_hash)
    }

    /// The keeper's CoinGecko report at close (the count, the race's caps, or Crown's top pools); the program
    /// applies the market's rule, settles the money and reveals the pool.
    pub fn settle_round(ctx: Context<SettleRound>, a: i64, b: i64, top: Vec<Pubkey>, close_hash: [u8; 32]) -> Result<()> {
        round::handle_settle_round(ctx, a, b, top, close_hash)
    }

    pub fn close_round(ctx: Context<CloseRound>) -> Result<()> {
        round::handle_close_round(ctx)
    }

    // ---- player steps (rollup) ----

    pub fn place_bet(ctx: Context<PlaceBet>, call: u8, real_side: u8, amount: u64) -> Result<()> {
        play::handle_place_bet(ctx, call, real_side, amount)
    }

    pub fn protect_bet(ctx: Context<ProtectBet>) -> Result<()> {
        play::handle_protect_bet(ctx)
    }

    pub fn challenge(ctx: Context<Challenge>, target_index: u8, says_lie: bool) -> Result<()> {
        play::handle_challenge(ctx, target_index, says_lie)
    }

    pub fn pay_out(ctx: Context<PayOut>, index: u8) -> Result<()> {
        play::handle_pay_out(ctx, index)
    }
}
