//! Keeper steps on the rollup: open a round, publish the visible bar, lock, settle (the reveal),
//! close.

use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};
use ephemeral_rollups_sdk::anchor::commit;
use ephemeral_rollups_sdk::consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID};

use crate::constants::*;
use crate::error::ErrorCode;
use crate::state::*;

/// Accounts every keeper step shares.
#[derive(Accounts)]
pub struct KeeperRound<'info> {
    #[account(mut)]
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = keeper.key() == config.keeper @ ErrorCode::NotKeeper)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SLOT_SEED, &slot.slot_id.to_le_bytes()], bump = slot.bump)]
    pub slot: Box<Account<'info, RoundSlot>>,
    #[account(mut, seeds = [POOL_SEED, slot.key().as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, Pool>>,
}

/// Opening also makes the pool private again (the last round's settle made it public).
#[derive(Accounts)]
pub struct OpenRound<'info> {
    pub round: KeeperRound<'info>,
    /// CHECK: the pool's permission PDA, checked by the permission program.
    #[account(mut)]
    pub pool_permission: UncheckedAccount<'info>,
    /// CHECK: fixed program id.
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: fixed account.
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: fixed program id.
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct LockRound<'info> {
    pub round: KeeperRound<'info>,
    /// CHECK: key and owner are checked against the market's pinned feed in the handler.
    pub price_feed: UncheckedAccount<'info>,
}

/// Settling reads the close price, runs the settlement math and flips the pool public (the reveal).
#[derive(Accounts)]
pub struct SettleRound<'info> {
    pub round: KeeperRound<'info>,
    /// CHECK: key and owner are checked against the market's pinned feed in the handler.
    pub price_feed: UncheckedAccount<'info>,
    /// CHECK: the pool's permission PDA, checked by the permission program.
    #[account(mut)]
    pub pool_permission: UncheckedAccount<'info>,
    /// CHECK: fixed program id.
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: fixed account.
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    /// CHECK: fixed program id.
    #[account(address = MAGIC_PROGRAM_ID)]
    pub magic_program: UncheckedAccount<'info>,
}

/// Closing pays the fee and dust to the treasury and commits the round to Solana.
#[commit]
#[derive(Accounts)]
pub struct CloseRound<'info> {
    #[account(mut)]
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = keeper.key() == config.keeper @ ErrorCode::NotKeeper)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SLOT_SEED, &slot.slot_id.to_le_bytes()], bump = slot.bump)]
    pub slot: Box<Account<'info, RoundSlot>>,
    #[account(mut, seeds = [POOL_SEED, slot.key().as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = slot)]
    pub slot_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = config.treasury)]
    pub treasury_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub fn handle_open_round(_ctx: Context<OpenRound>, _lock_ts: i64, _close_ts: i64) -> Result<()> {
    err!(ErrorCode::NotImplemented)
}

pub fn handle_publish_split(_ctx: Context<KeeperRound>) -> Result<()> {
    err!(ErrorCode::NotImplemented)
}

pub fn handle_lock_round(_ctx: Context<LockRound>) -> Result<()> {
    err!(ErrorCode::NotImplemented)
}

pub fn handle_settle_round(_ctx: Context<SettleRound>) -> Result<()> {
    err!(ErrorCode::NotImplemented)
}

pub fn handle_close_round(_ctx: Context<CloseRound>) -> Result<()> {
    err!(ErrorCode::NotImplemented)
}
