//! Player steps on the rollup: place a bet (public call + hidden real side and amount), make
//! the bet private to its owner, challenge other players' calls, and get paid out.

use anchor_lang::prelude::*;
use anchor_spl::token::{Token, TokenAccount};
use ephemeral_rollups_sdk::anchor::ephemeral_accounts;
use ephemeral_rollups_sdk::consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID};

use crate::constants::*;
use crate::error::ErrorCode;
use crate::state::*;

/// The player signs alone (rollup transactions are free); the slot sponsors the bet account.
#[ephemeral_accounts]
#[derive(Accounts)]
pub struct PlaceBet<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, sponsor, seeds = [SLOT_SEED, &slot.slot_id.to_le_bytes()], bump = slot.bump)]
    pub slot: Box<Account<'info, RoundSlot>>,
    #[account(mut, seeds = [POOL_SEED, slot.key().as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, Pool>>,
    /// CHECK: the player's private bet, created here as an ephemeral account.
    #[account(mut, eph, seeds = [BET_SEED, slot.key().as_ref(), player.key().as_ref()], bump)]
    pub bet: UncheckedAccount<'info>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = player)]
    pub player_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = slot)]
    pub slot_usdc: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

/// Makes a bet readable by its owner only. Sent right after place_bet in the same transaction.
#[derive(Accounts)]
pub struct ProtectBet<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(mut, seeds = [SLOT_SEED, &slot.slot_id.to_le_bytes()], bump = slot.bump)]
    pub slot: Box<Account<'info, RoundSlot>>,
    #[account(mut, seeds = [BET_SEED, slot.key().as_ref(), player.key().as_ref()], bump = bet.bump)]
    pub bet: Box<Account<'info, Bet>>,
    /// CHECK: the bet's permission PDA, checked by the permission program.
    #[account(mut)]
    pub bet_permission: UncheckedAccount<'info>,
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
pub struct Challenge<'info> {
    pub player: Signer<'info>,
    #[account(mut, seeds = [SLOT_SEED, &slot.slot_id.to_le_bytes()], bump = slot.bump)]
    pub slot: Box<Account<'info, RoundSlot>>,
}

/// Anyone can crank a pay-out; the money can only go to the roster player's own account.
#[ephemeral_accounts]
#[derive(Accounts)]
#[instruction(index: u8)]
pub struct PayOut<'info> {
    #[account(mut)]
    pub crank: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, sponsor, seeds = [SLOT_SEED, &slot.slot_id.to_le_bytes()], bump = slot.bump)]
    pub slot: Box<Account<'info, RoundSlot>>,
    #[account(seeds = [POOL_SEED, slot.key().as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, Pool>>,
    /// CHECK: the player being paid; must match roster[index] (checked in the handler).
    pub player: UncheckedAccount<'info>,
    /// CHECK: the player's ephemeral bet, closed here (rent back to the slot).
    #[account(mut, eph, seeds = [BET_SEED, slot.key().as_ref(), player.key().as_ref()], bump)]
    pub bet: UncheckedAccount<'info>,
    /// CHECK: the bet's permission PDA, closed here.
    #[account(mut)]
    pub bet_permission: UncheckedAccount<'info>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = player)]
    pub player_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = slot)]
    pub slot_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [PROFILE_SEED, player.key().as_ref()], bump = profile.bump)]
    pub profile: Box<Account<'info, Profile>>,
    /// CHECK: fixed program id.
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

pub fn handle_place_bet(_ctx: Context<PlaceBet>, _call: u8, _real_side: u8, _amount: u64) -> Result<()> {
    err!(ErrorCode::NotImplemented)
}

pub fn handle_protect_bet(_ctx: Context<ProtectBet>) -> Result<()> {
    err!(ErrorCode::NotImplemented)
}

pub fn handle_challenge(_ctx: Context<Challenge>, _target_index: u8, _says_lie: bool) -> Result<()> {
    err!(ErrorCode::NotImplemented)
}

pub fn handle_pay_out(_ctx: Context<PayOut>, _index: u8) -> Result<()> {
    err!(ErrorCode::NotImplemented)
}
