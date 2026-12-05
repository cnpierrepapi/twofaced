//! Player steps on the rollup: place a bet (public call + hidden real side and amount), make
//! the bet private to its owner, challenge other players' calls, and get paid out.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer as SplTransfer};
use ephemeral_rollups_sdk::access_control::instructions::{CloseEphemeralPermissionCpi, CreateEphemeralPermissionCpi};
use ephemeral_rollups_sdk::access_control::structs::{
    EphemeralMembersArgs, Member, AUTHORITY_FLAG, TX_BALANCES_FLAG, TX_LOGS_FLAG, TX_MESSAGE_FLAG,
};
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
    #[account(mut, token::mint = slot.mint, token::authority = player)]
    pub player_tokens: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = slot.mint, token::authority = slot)]
    pub slot_tokens: Box<Account<'info, TokenAccount>>,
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
    #[account(mut, token::mint = slot.mint, token::authority = player)]
    pub player_tokens: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = slot.mint, token::authority = slot)]
    pub slot_tokens: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [PROFILE_SEED, player.key().as_ref()], bump = profile.bump)]
    pub profile: Box<Account<'info, Profile>>,
    /// CHECK: fixed program id.
    #[account(address = PERMISSION_PROGRAM_ID)]
    pub permission_program: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

fn valid_side(side: u8) -> bool {
    side == SIDE_UP || side == SIDE_DOWN
}

pub fn handle_place_bet(ctx: Context<PlaceBet>, call: u8, real_side: u8, amount: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let player = ctx.accounts.player.key();
    {
        let slot = &ctx.accounts.slot;
        require!(
            slot.status == RoundStatus::Open && now >= slot.open_ts && now < slot.lock_ts,
            ErrorCode::BettingClosed
        );
        require!(valid_side(call) && valid_side(real_side), ErrorCode::BadSide);
        // limits belong to the table (his call 5 Dec: lowest possible minimum, no maximum)
        require!(amount >= slot.min_bet, ErrorCode::BetTooSmall);
        require!(amount <= slot.max_bet, ErrorCode::BetTooLarge);
        let n = slot.player_count as usize;
        require!(!slot.roster[..n].iter().any(|e| e.player == player), ErrorCode::AlreadyBet);
        require!(n < MAX_PLAYERS, ErrorCode::RoundFull);
    }

    ctx.accounts.create_ephemeral_bet((8 + Bet::INIT_SPACE) as u32)?;
    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            SplTransfer {
                from: ctx.accounts.player_tokens.to_account_info(),
                to: ctx.accounts.slot_tokens.to_account_info(),
                authority: ctx.accounts.player.to_account_info(),
            },
        ),
        amount,
    )?;

    let slot_key = ctx.accounts.slot.key();
    let slot = &mut ctx.accounts.slot;
    let index = slot.player_count;
    let bet = Bet {
        slot: slot_key,
        player,
        round_number: slot.round_number,
        index,
        call,
        real_side,
        amount,
        bump: ctx.bumps.bet,
    };
    {
        let info = ctx.accounts.bet.to_account_info();
        let mut data = info.try_borrow_mut_data()?;
        bet.try_serialize(&mut &mut data[..])?;
    }

    let i = index as usize;
    slot.roster[i] = RosterEntry { player, call, ..RosterEntry::default() };
    slot.player_count = index + 1;
    let pool = &mut ctx.accounts.pool;
    pool.real_side[i] = real_side;
    pool.amount[i] = amount;
    // the visible bar is made of CALLS, weighted by the real stake
    if call == SIDE_UP {
        pool.pending_up = pool.pending_up.checked_add(amount).ok_or(ErrorCode::Overflow)?;
    } else {
        pool.pending_down = pool.pending_down.checked_add(amount).ok_or(ErrorCode::Overflow)?;
    }
    pool.pending_count = pool.pending_count.saturating_add(1);
    Ok(())
}

pub fn handle_protect_bet(ctx: Context<ProtectBet>) -> Result<()> {
    if !ctx.accounts.bet_permission.data_is_empty() {
        msg!("bet already protected");
        return Ok(());
    }
    let slot_id = ctx.accounts.slot.slot_id.to_le_bytes();
    let slot_bump = [ctx.accounts.slot.bump];
    let slot_seeds: &[&[u8]] = &[SLOT_SEED, &slot_id, &slot_bump];
    let slot_key = ctx.accounts.slot.key();
    let player = ctx.accounts.player.key();
    let bet_bump = [ctx.accounts.bet.bump];
    let bet_seeds: &[&[u8]] = &[BET_SEED, slot_key.as_ref(), player.as_ref(), &bet_bump];
    CreateEphemeralPermissionCpi {
        permissioned_account: ctx.accounts.bet.to_account_info(),
        permission: ctx.accounts.bet_permission.to_account_info(),
        payer: ctx.accounts.slot.to_account_info(),
        vault: ctx.accounts.ephemeral_vault.to_account_info(),
        magic_program: ctx.accounts.magic_program.to_account_info(),
        permission_program: ctx.accounts.permission_program.to_account_info(),
        // readable by the bettor only (not the keeper, not the admin)
        args: EphemeralMembersArgs {
            is_private: true,
            members: vec![Member {
                flags: AUTHORITY_FLAG | TX_LOGS_FLAG | TX_MESSAGE_FLAG | TX_BALANCES_FLAG,
                pubkey: player,
            }],
        },
    }
    .invoke_signed(&[slot_seeds, bet_seeds])?;
    Ok(())
}

pub fn handle_challenge(ctx: Context<Challenge>, target_index: u8, says_lie: bool) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let player = ctx.accounts.player.key();
    let slot = &mut ctx.accounts.slot;
    require!(
        slot.status == RoundStatus::Open && now >= slot.open_ts && now < slot.lock_ts,
        ErrorCode::BettingClosed
    );
    let n = slot.player_count as usize;
    let me = slot.roster[..n]
        .iter()
        .position(|e| e.player == player)
        .ok_or(ErrorCode::NoBetInRound)?;
    require!((target_index as usize) < n, ErrorCode::BadTarget);
    require!(target_index as usize != me, ErrorCode::SelfChallenge);
    let entry = &mut slot.roster[me];
    let count = entry.challenge_count as usize;
    require!(
        !entry.challenges[..count].iter().any(|c| c.target == target_index),
        ErrorCode::DuplicateChallenge
    );
    require!(count < MAX_CHALLENGES, ErrorCode::TooManyChallenges);
    entry.challenges[count] = ChallengeEntry { target: target_index, says_lie: says_lie as u8 };
    entry.challenge_count += 1;
    Ok(())
}

pub fn handle_pay_out(ctx: Context<PayOut>, index: u8) -> Result<()> {
    let i = index as usize;
    {
        let slot = &ctx.accounts.slot;
        require!(slot.status == RoundStatus::Settled, ErrorCode::WrongState);
        require!(i < slot.player_count as usize, ErrorCode::BadTarget);
        require!(slot.roster[i].player == ctx.accounts.player.key(), ErrorCode::BadTarget);
        require!(!slot.roster[i].paid, ErrorCode::AlreadyPaid);
    }

    let slot_id = ctx.accounts.slot.slot_id.to_le_bytes();
    let slot_bump = [ctx.accounts.slot.bump];
    let slot_seeds: &[&[u8]] = &[SLOT_SEED, &slot_id, &slot_bump];
    let pool = &ctx.accounts.pool;
    let payout = pool.final_payout[i];
    if payout > 0 {
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                SplTransfer {
                    from: ctx.accounts.slot_tokens.to_account_info(),
                    to: ctx.accounts.player_tokens.to_account_info(),
                    authority: ctx.accounts.slot.to_account_info(),
                },
                &[slot_seeds],
            ),
            payout,
        )?;
    }

    // scores
    let entry = ctx.accounts.slot.roster[i];
    let real = pool.real_side[i];
    let amount = pool.amount[i];
    let result = ctx.accounts.slot.result;
    let mut right_reads = 0u32;
    for k in 0..entry.challenge_count as usize {
        right_reads += pool.challenge_right[i][k] as u32;
    }
    let profile = &mut ctx.accounts.profile;
    profile.rounds += 1;
    if entry.call == real {
        profile.true_calls += 1;
    } else {
        profile.bluffs += 1;
        let real_side_won = (result == RESULT_UP && real == SIDE_UP) || (result == RESULT_DOWN && real == SIDE_DOWN);
        if real_side_won {
            profile.bluffs_won += 1;
        }
    }
    profile.reads += entry.challenge_count as u32;
    profile.right_reads += right_reads;
    // P&L per currency: SOL tables in lamports, the others in their token's units. There is no bet
    // maximum, so these score counters saturate rather than fail: a stats overflow must never block a
    // pay-out (the money above has already moved exactly).
    let change = (payout as i128 - amount as i128).clamp(i64::MIN as i128, i64::MAX as i128) as i64;
    if ctx.accounts.slot.mint == NATIVE_MINT {
        profile.net_pnl_sol = profile.net_pnl_sol.saturating_add(change);
    } else {
        profile.net_pnl = profile.net_pnl.saturating_add(change);
    }

    // close the bet (and its permission); rent goes back to the slot. Rollup-only accounts hold no
    // lamports (their rent sits in the ephemeral vault), so existence is checked on the data.
    if !ctx.accounts.bet_permission.data_is_empty() {
        let slot_key = ctx.accounts.slot.key();
        let player = ctx.accounts.player.key();
        let bet_bump = [ctx.bumps.bet];
        let bet_seeds: &[&[u8]] = &[BET_SEED, slot_key.as_ref(), player.as_ref(), &bet_bump];
        CloseEphemeralPermissionCpi {
            permissioned_account: ctx.accounts.bet.to_account_info(),
            permission: ctx.accounts.bet_permission.to_account_info(),
            payer: ctx.accounts.slot.to_account_info(),
            authority: ctx.accounts.bet.to_account_info(),
            vault: ctx.accounts.vault.to_account_info(),
            magic_program: ctx.accounts.magic_program.to_account_info(),
            permission_program: ctx.accounts.permission_program.to_account_info(),
            authority_is_signer: false,
        }
        .invoke_signed(&[slot_seeds, bet_seeds])?;
    }
    if !ctx.accounts.bet.data_is_empty() {
        ctx.accounts.close_ephemeral_bet()?;
    }

    let slot = &mut ctx.accounts.slot;
    slot.roster[i].paid = true;
    slot.paid_count += 1;
    Ok(())
}
