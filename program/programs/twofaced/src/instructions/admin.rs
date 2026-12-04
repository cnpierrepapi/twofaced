//! Setup: config, round slots (created + delegated once), the pool's private permission,
//! and player profiles.

use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, Transfer as SplTransfer};
use anchor_lang::solana_program::{
    instruction::Instruction,
    program::{invoke, invoke_signed},
};
use anchor_lang::system_program::{transfer as transfer_lamports, Transfer as LamportsTransfer};
use ephemeral_rollups_sdk::access_control::instructions::{CloseEphemeralPermissionCpi, CreateEphemeralPermissionCpi};
use ephemeral_rollups_sdk::access_control::structs::EphemeralMembersArgs;
use ephemeral_rollups_sdk::anchor::{commit, delegate};
use ephemeral_rollups_sdk::consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephem::{FoldableIntentBuilder, MagicIntentBundleBuilder};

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
    /// Pays the permission's rent on the rollup (the slot sponsors everything there).
    #[account(mut, seeds = [SLOT_SEED, &slot.slot_id.to_le_bytes()], bump = slot.bump)]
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

// ---- teardown: give every lamport of rent back when the game ends ----

/// Runs on the rollup: hands a free slot, its pool and its escrow back to Solana. Sweeps any stray
/// USDC in the escrow to the treasury first and closes the pool's permission (its rent goes back to
/// the slot). The one save here is the slot's first, so MagicBlock's 10-save limit never bites.
#[commit]
#[derive(Accounts)]
pub struct RetireSlot<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ ErrorCode::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [SLOT_SEED, &slot.slot_id.to_le_bytes()], bump = slot.bump)]
    pub slot: Box<Account<'info, RoundSlot>>,
    #[account(mut, seeds = [POOL_SEED, slot.key().as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = slot)]
    pub slot_usdc: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = config.treasury)]
    pub treasury_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: the slot's ephemeral USDC account (address checked in the handler).
    pub slot_eata: UncheckedAccount<'info>,
    /// CHECK: the pool's permission PDA, checked by the permission program.
    #[account(mut)]
    pub pool_permission: UncheckedAccount<'info>,
    /// CHECK: fixed program id.
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    /// CHECK: fixed account.
    #[account(mut, address = EPHEMERAL_VAULT_ID)]
    pub ephemeral_vault: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    /// CHECK: fixed program id.
    #[account(address = EPHEMERAL_SPL_TOKEN_PROGRAM_ID)]
    pub ephemeral_token_program: UncheckedAccount<'info>,
    /// CHECK: the rollup validator's magic fee vault, ["magic-fee-vault", validator] under the delegation
    /// program. eSPL needs it because the escrow's owner (the slot) is itself delegated; without it the
    /// TEE rejects the transaction with MissingAccount (found in the devnet rehearsal, 4 Dec). Optional
    /// only because the older eSPL inside MagicSVM 0.3.1 accepts exactly 5 accounts; on devnet/mainnet
    /// always pass it.
    #[account(mut)]
    pub magic_fee_vault: Option<UncheckedAccount<'info>>,
}

/// Runs on Solana after retire_slot: closes the slot, its pool and both escrow accounts. Every
/// lamport (rent plus what is left of the slot's reserve) goes to the admin.
#[derive(Accounts)]
pub struct CloseSlot<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ ErrorCode::NotAdmin)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, close = admin, seeds = [SLOT_SEED, &slot.slot_id.to_le_bytes()], bump = slot.bump)]
    pub slot: Box<Account<'info, RoundSlot>>,
    #[account(mut, close = admin, seeds = [POOL_SEED, slot.key().as_ref()], bump = pool.bump)]
    pub pool: Box<Account<'info, Pool>>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    #[account(mut, associated_token::mint = usdc_mint, associated_token::authority = slot)]
    pub slot_usdc: Box<Account<'info, TokenAccount>>,
    /// CHECK: the slot's ephemeral USDC account (address checked in the handler; closed by eSPL).
    #[account(mut)]
    pub slot_eata: UncheckedAccount<'info>,
    /// CHECK: fixed program id.
    #[account(address = EPHEMERAL_SPL_TOKEN_PROGRAM_ID)]
    pub ephemeral_token_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

/// Runs on Solana: closes the config; its rent goes to the admin.
#[derive(Accounts)]
pub struct CloseConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(mut, close = admin, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ ErrorCode::NotAdmin)]
    pub config: Account<'info, Config>,
}

const INIT_EPHEMERAL_ATA_DISCRIMINATOR: u8 = 0;
const DELEGATE_EPHEMERAL_ATA_DISCRIMINATOR: u8 = 4;
const UNDELEGATE_EPHEMERAL_ATA_DISCRIMINATOR: u8 = 5;
const CLOSE_EPHEMERAL_ATA_DISCRIMINATOR: u8 = 10;

fn slot_eata_address(slot: &Pubkey, mint: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[slot.as_ref(), mint.as_ref()], &EPHEMERAL_SPL_TOKEN_PROGRAM_ID).0
}

pub fn handle_init_config(ctx: Context<InitConfig>, fee_bps: u16, min_bet: u64, max_bet: u64) -> Result<()> {
    require!(
        fee_bps as u64 <= crate::settlement::BPS && min_bet > 0 && min_bet <= max_bet,
        ErrorCode::BadConfig
    );
    let config = &mut ctx.accounts.config;
    config.admin = ctx.accounts.admin.key();
    config.keeper = ctx.accounts.keeper.key();
    config.treasury = ctx.accounts.treasury.key();
    config.usdc_mint = ctx.accounts.usdc_mint.key();
    config.fee_bps = fee_bps;
    config.min_bet = min_bet;
    config.max_bet = max_bet;
    config.bump = ctx.bumps.config;
    Ok(())
}

pub fn handle_init_slot(ctx: Context<InitSlot>, slot_id: u16) -> Result<()> {
    let market = (slot_id / SLOTS_PER_MARKET as u16) as u8;
    require!(market < MARKET_COUNT, ErrorCode::UnknownMarket);

    let slot = &mut ctx.accounts.slot;
    slot.slot_id = slot_id;
    slot.market = market;
    slot.slot_index = (slot_id % SLOTS_PER_MARKET as u16) as u8;
    slot.bump = ctx.bumps.slot;
    slot.status = RoundStatus::Free;
    slot.roster = [RosterEntry::default(); MAX_PLAYERS];
    let slot_key = slot.key();

    let pool = &mut ctx.accounts.pool;
    pool.slot = slot_key;
    pool.bump = ctx.bumps.pool;

    // Rent for everything the slot sponsors on the rollup (bets, permissions); refunded as they close.
    transfer_lamports(
        CpiContext::new(
            ctx.accounts.system_program.key(),
            LamportsTransfer {
                from: ctx.accounts.admin.to_account_info(),
                to: ctx.accounts.slot.to_account_info(),
            },
        ),
        SLOT_SPONSOR_LAMPORTS,
    )?;

    // The escrow: the slot's ephemeral USDC account, delegated to the rollup.
    let espl = ctx.accounts.ephemeral_token_program.key();
    invoke(
        &Instruction {
            program_id: espl,
            accounts: vec![
                AccountMeta::new(ctx.accounts.slot_eata.key(), false),
                AccountMeta::new(ctx.accounts.admin.key(), true),
                AccountMeta::new_readonly(slot_key, false),
                AccountMeta::new_readonly(ctx.accounts.usdc_mint.key(), false),
                AccountMeta::new_readonly(ctx.accounts.system_program.key(), false),
            ],
            data: vec![INIT_EPHEMERAL_ATA_DISCRIMINATOR],
        },
        &[
            ctx.accounts.slot_eata.to_account_info(),
            ctx.accounts.admin.to_account_info(),
            ctx.accounts.slot.to_account_info(),
            ctx.accounts.usdc_mint.to_account_info(),
            ctx.accounts.system_program.to_account_info(),
            ctx.accounts.ephemeral_token_program.to_account_info(),
        ],
    )?;
    let mut data = vec![DELEGATE_EPHEMERAL_ATA_DISCRIMINATOR];
    if let Some(validator) = ctx.accounts.validator.as_ref() {
        data.extend_from_slice(validator.key().as_ref());
    }
    invoke(
        &Instruction {
            program_id: espl,
            accounts: vec![
                AccountMeta::new(ctx.accounts.admin.key(), true),
                AccountMeta::new(ctx.accounts.slot_eata.key(), false),
                AccountMeta::new_readonly(espl, false),
                AccountMeta::new(ctx.accounts.slot_eata_buffer.key(), false),
                AccountMeta::new(ctx.accounts.slot_eata_record.key(), false),
                AccountMeta::new(ctx.accounts.slot_eata_metadata.key(), false),
                AccountMeta::new_readonly(ctx.accounts.delegation_program.key(), false),
                AccountMeta::new_readonly(ctx.accounts.system_program.key(), false),
            ],
            data,
        },
        &[
            ctx.accounts.admin.to_account_info(),
            ctx.accounts.slot_eata.to_account_info(),
            ctx.accounts.ephemeral_token_program.to_account_info(),
            ctx.accounts.slot_eata_buffer.to_account_info(),
            ctx.accounts.slot_eata_record.to_account_info(),
            ctx.accounts.slot_eata_metadata.to_account_info(),
            ctx.accounts.delegation_program.to_account_info(),
            ctx.accounts.system_program.to_account_info(),
        ],
    )?;
    Ok(())
}

pub fn handle_delegate_slot(ctx: Context<DelegateSlot>, slot_id: u16) -> Result<()> {
    let validator = ctx.accounts.validator.as_ref().map(|v| v.key());
    let id = slot_id.to_le_bytes();
    ctx.accounts.delegate_slot(
        &ctx.accounts.admin,
        &[SLOT_SEED, &id],
        DelegateConfig { validator, ..Default::default() },
    )?;
    let slot_key = ctx.accounts.slot.key();
    ctx.accounts.delegate_pool(
        &ctx.accounts.admin,
        &[POOL_SEED, slot_key.as_ref()],
        DelegateConfig { validator, ..Default::default() },
    )?;
    Ok(())
}

pub fn handle_init_pool_permission(ctx: Context<InitPoolPermission>) -> Result<()> {
    if !ctx.accounts.pool_permission.data_is_empty() {
        msg!("pool permission already exists");
        return Ok(());
    }
    let slot_id = ctx.accounts.slot.slot_id.to_le_bytes();
    let slot_bump = [ctx.accounts.slot.bump];
    let slot_seeds: &[&[u8]] = &[SLOT_SEED, &slot_id, &slot_bump];
    let slot_key = ctx.accounts.slot.key();
    let pool_bump = [ctx.accounts.pool.bump];
    let pool_seeds: &[&[u8]] = &[POOL_SEED, slot_key.as_ref(), &pool_bump];
    CreateEphemeralPermissionCpi {
        permissioned_account: ctx.accounts.pool.to_account_info(),
        permission: ctx.accounts.pool_permission.to_account_info(),
        payer: ctx.accounts.slot.to_account_info(),
        vault: ctx.accounts.ephemeral_vault.to_account_info(),
        magic_program: ctx.accounts.magic_program.to_account_info(),
        permission_program: ctx.accounts.permission_program.to_account_info(),
        // private, no members: nobody can read the real bets until settle flips it public
        args: EphemeralMembersArgs { is_private: true, members: vec![] },
    }
    .invoke_signed(&[slot_seeds, pool_seeds])?;
    Ok(())
}

pub fn handle_create_profile(ctx: Context<CreateProfile>) -> Result<()> {
    let profile = &mut ctx.accounts.profile;
    profile.player = ctx.accounts.player.key();
    profile.bump = ctx.bumps.profile;
    Ok(())
}

pub fn handle_retire_slot(ctx: Context<RetireSlot>) -> Result<()> {
    require!(ctx.accounts.slot.status == RoundStatus::Free, ErrorCode::SlotBusy);
    let slot_key = ctx.accounts.slot.key();
    require_keys_eq!(
        ctx.accounts.slot_eata.key(),
        slot_eata_address(&slot_key, &ctx.accounts.config.usdc_mint),
        ErrorCode::BadConfig
    );
    let slot_id = ctx.accounts.slot.slot_id.to_le_bytes();
    let slot_bump = [ctx.accounts.slot.bump];
    let slot_seeds: &[&[u8]] = &[SLOT_SEED, &slot_id, &slot_bump];

    // 1. Anything still in the escrow (only possible if someone sent USDC after close_round).
    let left = ctx.accounts.slot_usdc.amount;
    if left > 0 {
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                SplTransfer {
                    from: ctx.accounts.slot_usdc.to_account_info(),
                    to: ctx.accounts.treasury_usdc.to_account_info(),
                    authority: ctx.accounts.slot.to_account_info(),
                },
                &[slot_seeds],
            ),
            left,
        )?;
    }

    // 2. The pool's permission lives only on the rollup: close it, rent back to the slot.
    if !ctx.accounts.pool_permission.data_is_empty() {
        let pool_bump = [ctx.accounts.pool.bump];
        let pool_seeds: &[&[u8]] = &[POOL_SEED, slot_key.as_ref(), &pool_bump];
        CloseEphemeralPermissionCpi {
            permissioned_account: ctx.accounts.pool.to_account_info(),
            permission: ctx.accounts.pool_permission.to_account_info(),
            payer: ctx.accounts.slot.to_account_info(),
            authority: ctx.accounts.pool.to_account_info(),
            vault: ctx.accounts.ephemeral_vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            authority_is_signer: false,
        }
        .invoke_signed(&[slot_seeds, pool_seeds])?;
    }

    // 3. The escrow back to Solana (eSPL), signed by its owner, the slot. The slot is itself delegated,
    //    so the live eSPL also wants the validator's magic fee vault.
    let mut metas = vec![
        AccountMeta::new_readonly(slot_key, true),
        AccountMeta::new(ctx.accounts.slot_usdc.key(), false),
        AccountMeta::new_readonly(ctx.accounts.slot_eata.key(), false),
        AccountMeta::new(ctx.accounts.magic_context.key(), false),
        AccountMeta::new_readonly(ctx.accounts.magic_program.key(), false),
    ];
    let mut infos = vec![
        ctx.accounts.slot.to_account_info(),
        ctx.accounts.slot_usdc.to_account_info(),
        ctx.accounts.slot_eata.to_account_info(),
        ctx.accounts.magic_context.to_account_info(),
        ctx.accounts.magic_program.to_account_info(),
        ctx.accounts.ephemeral_token_program.to_account_info(),
    ];
    if let Some(vault) = ctx.accounts.magic_fee_vault.as_ref() {
        metas.push(AccountMeta::new(vault.key(), false));
        infos.push(vault.to_account_info());
    }
    invoke_signed(
        &Instruction {
            program_id: ctx.accounts.ephemeral_token_program.key(),
            accounts: metas,
            data: vec![UNDELEGATE_EPHEMERAL_ATA_DISCRIMINATOR],
        },
        &infos,
        &[slot_seeds],
    )?;

    // 4. Slot and pool back to Solana, saved as they are now.
    ctx.accounts.slot.exit(&crate::ID)?;
    ctx.accounts.pool.exit(&crate::ID)?;
    MagicIntentBundleBuilder::new(
        ctx.accounts.admin.to_account_info(),
        ctx.accounts.magic_context.to_account_info(),
        ctx.accounts.magic_program.to_account_info(),
    )
    .commit_and_undelegate(&[ctx.accounts.slot.to_account_info(), ctx.accounts.pool.to_account_info()])
    .build_and_invoke()?;
    Ok(())
}

pub fn handle_close_slot(ctx: Context<CloseSlot>) -> Result<()> {
    let slot_key = ctx.accounts.slot.key();
    require_keys_eq!(
        ctx.accounts.slot_eata.key(),
        slot_eata_address(&slot_key, &ctx.accounts.usdc_mint.key()),
        ErrorCode::BadConfig
    );
    let slot_id = ctx.accounts.slot.slot_id.to_le_bytes();
    let slot_bump = [ctx.accounts.slot.bump];
    let slot_seeds: &[&[u8]] = &[SLOT_SEED, &slot_id, &slot_bump];

    // The escrow's eSPL account: rent to the admin.
    invoke_signed(
        &Instruction {
            program_id: ctx.accounts.ephemeral_token_program.key(),
            accounts: vec![
                AccountMeta::new_readonly(slot_key, true),
                AccountMeta::new(ctx.accounts.slot_eata.key(), false),
                AccountMeta::new(ctx.accounts.admin.key(), false),
            ],
            data: vec![CLOSE_EPHEMERAL_ATA_DISCRIMINATOR],
        },
        &[
            ctx.accounts.slot.to_account_info(),
            ctx.accounts.slot_eata.to_account_info(),
            ctx.accounts.admin.to_account_info(),
            ctx.accounts.ephemeral_token_program.to_account_info(),
        ],
        &[slot_seeds],
    )?;

    // The escrow's USDC token account: rent to the admin.
    token::close_account(CpiContext::new_with_signer(
        ctx.accounts.token_program.key(),
        CloseAccount {
            account: ctx.accounts.slot_usdc.to_account_info(),
            destination: ctx.accounts.admin.to_account_info(),
            authority: ctx.accounts.slot.to_account_info(),
        },
        &[slot_seeds],
    ))?;
    // slot and pool close on exit (`close = admin`), reserve included.
    Ok(())
}

pub fn handle_close_config(_ctx: Context<CloseConfig>) -> Result<()> {
    Ok(())
}

pub fn handle_delegate_profile(ctx: Context<DelegateProfile>) -> Result<()> {
    let validator = ctx.accounts.validator.as_ref().map(|v| v.key());
    let player = ctx.accounts.player.key();
    ctx.accounts.delegate_profile(
        &ctx.accounts.player,
        &[PROFILE_SEED, player.as_ref()],
        DelegateConfig { validator, ..Default::default() },
    )?;
    Ok(())
}
