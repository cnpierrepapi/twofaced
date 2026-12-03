//! Setup: config, round slots (created + delegated once), the pool's private permission,
//! and player profiles.

use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{Mint, Token, TokenAccount};
use ephemeral_rollups_sdk::anchor::delegate;
use ephemeral_rollups_sdk::consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID};

use crate::constants::*;
use crate::error::ErrorCode;
use crate::state::*;

pub const DELEGATION_PROGRAM_ID: Pubkey = pubkey!("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");
pub const EPHEMERAL_SPL_TOKEN_PROGRAM_ID: Pubkey = pubkey!("SPLxh1LVZzEkX99H6rqYizhytLWPZVV296zyYDPagv2");

pub fn make_slot_id(market: u8, slot_index: u8) -> u16 {
    market as u16 * SLOTS_PER_MARKET as u16 + slot_index as u16
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(
        init,
        payer = admin,
        space = 8 + Config::INIT_SPACE,
        seeds = [CONFIG_SEED],
        bump
    )]
    pub config: Account<'info, Config>,
    pub usdc_mint: Account<'info, Mint>,
    /// CHECK: any key; stored as the keeper that runs rounds.
    pub keeper: UncheckedAccount<'info>,
    /// CHECK: any key; stored as the fee recipient.
    pub treasury: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(slot_id: u16)]
pub struct InitSlot<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ ErrorCode::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(
        init,
        payer = admin,
        space = 8 + RoundSlot::INIT_SPACE,
        seeds = [SLOT_SEED, &slot_id.to_le_bytes()],
        bump
    )]
    pub slot: Box<Account<'info, RoundSlot>>,
    #[account(
        init,
        payer = admin,
        space = 8 + Pool::INIT_SPACE,
        seeds = [POOL_SEED, slot.key().as_ref()],
        bump
    )]
    pub pool: Box<Account<'info, Pool>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// The round's escrow: the slot's USDC account (delegated to the rollup as an eATA).
    #[account(
        init,
        payer = admin,
        associated_token::mint = usdc_mint,
        associated_token::authority = slot
    )]
    pub slot_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: the slot's ephemeral USDC account, checked by the eSPL program.
    #[account(mut)]
    pub slot_eata: UncheckedAccount<'info>,
    /// CHECK: delegation buffer for slot_eata, checked by the eSPL program.
    #[account(mut)]
    pub slot_eata_buffer: UncheckedAccount<'info>,
    /// CHECK: delegation record for slot_eata, checked by the delegation program.
    #[account(mut)]
    pub slot_eata_record: UncheckedAccount<'info>,
    /// CHECK: delegation metadata for slot_eata, checked by the delegation program.
    #[account(mut)]
    pub slot_eata_metadata: UncheckedAccount<'info>,
    /// CHECK: fixed program id.
    #[account(address = EPHEMERAL_SPL_TOKEN_PROGRAM_ID)]
    pub ephemeral_token_program: UncheckedAccount<'info>,
    /// CHECK: fixed program id.
    #[account(address = DELEGATION_PROGRAM_ID)]
    pub delegation_program: UncheckedAccount<'info>,
    /// CHECK: optional rollup validator to pin the escrow to.
    pub validator: Option<UncheckedAccount<'info>>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
#[instruction(slot_id: u16)]
pub struct DelegateSlot<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ ErrorCode::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    /// CHECK: the slot PDA, delegated here.
    #[account(mut, del, seeds = [SLOT_SEED, &slot_id.to_le_bytes()], bump)]
    pub slot: UncheckedAccount<'info>,
    /// CHECK: the slot's pool PDA, delegated here.
    #[account(mut, del, seeds = [POOL_SEED, slot.key().as_ref()], bump)]
    pub pool: UncheckedAccount<'info>,
    /// CHECK: optional rollup validator to pin to.
    pub validator: Option<UncheckedAccount<'info>>,
}

/// Runs on the rollup: makes the pool private with no members (nobody can read it).
#[derive(Accounts)]
pub struct InitPoolPermission<'info> {
    #[account(mut)]
    pub keeper: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, constraint = keeper.key() == config.keeper @ ErrorCode::NotKeeper)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [SLOT_SEED, &slot.slot_id.to_le_bytes()], bump = slot.bump)]
    pub slot: Box<Account<'info, RoundSlot>>,
    #[account(mut, seeds = [POOL_SEED, slot.key().as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, Pool>>,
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
pub struct CreateProfile<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(
        init,
        payer = player,
        space = 8 + Profile::INIT_SPACE,
        seeds = [PROFILE_SEED, player.key().as_ref()],
        bump
    )]
    pub profile: Account<'info, Profile>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateProfile<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    /// CHECK: the player's profile PDA, delegated here.
    #[account(mut, del, seeds = [PROFILE_SEED, player.key().as_ref()], bump)]
    pub profile: UncheckedAccount<'info>,
    /// CHECK: optional rollup validator to pin to.
    pub validator: Option<UncheckedAccount<'info>>,
}

pub fn handle_init_config(_ctx: Context<InitConfig>, _fee_bps: u16, _min_bet: u64, _max_bet: u64) -> Result<()> {
    err!(ErrorCode::NotImplemented)
}

pub fn handle_init_slot(_ctx: Context<InitSlot>, _slot_id: u16) -> Result<()> {
    err!(ErrorCode::NotImplemented)
}

pub fn handle_delegate_slot(_ctx: Context<DelegateSlot>, _slot_id: u16) -> Result<()> {
    err!(ErrorCode::NotImplemented)
}

pub fn handle_init_pool_permission(_ctx: Context<InitPoolPermission>) -> Result<()> {
    err!(ErrorCode::NotImplemented)
}

pub fn handle_create_profile(_ctx: Context<CreateProfile>) -> Result<()> {
    err!(ErrorCode::NotImplemented)
}

pub fn handle_delegate_profile(_ctx: Context<DelegateProfile>) -> Result<()> {
    err!(ErrorCode::NotImplemented)
}
