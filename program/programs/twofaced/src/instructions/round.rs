//! Keeper steps on the rollup: open a round, publish the visible bar, lock, settle (the reveal),
//! close.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer as SplTransfer};
use ephemeral_rollups_sdk::access_control::instructions::UpdateEphemeralPermissionCpi;
use ephemeral_rollups_sdk::access_control::structs::EphemeralMembersArgs;
use ephemeral_rollups_sdk::anchor::commit;
use ephemeral_rollups_sdk::consts::{EPHEMERAL_VAULT_ID, MAGIC_PROGRAM_ID, PERMISSION_PROGRAM_ID};
use ephemeral_rollups_sdk::ephem::{FoldableIntentBuilder, MagicIntentBundleBuilder};

use crate::constants::*;
use crate::error::ErrorCode;
use crate::oracle::{self, OracleError};
use crate::settlement::{self, BetIn, ChallengeIn, Outcome, Side};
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

/// Seconds the keeper has after lock_ts / close_ts. Later than that, the round is voided (his rule, 3 Dec):
/// the feed only holds the latest price, so a late keeper would decide the round on the wrong price.
pub const KEEPER_WINDOW_SECONDS: i64 = 60;

/// Sets the pool's permission: private with no members (betting) or public (the reveal).
fn set_pool_privacy<'info>(
    slot: &Account<'info, RoundSlot>,
    pool: &Account<'info, Pool>,
    permission: &AccountInfo<'info>,
    permission_program: &AccountInfo<'info>,
    vault: &AccountInfo<'info>,
    magic_program: &AccountInfo<'info>,
    private: bool,
) -> Result<()> {
    let slot_id = slot.slot_id.to_le_bytes();
    let slot_bump = [slot.bump];
    let slot_seeds: &[&[u8]] = &[SLOT_SEED, &slot_id, &slot_bump];
    let slot_key = slot.key();
    let pool_bump = [pool.bump];
    let pool_seeds: &[&[u8]] = &[POOL_SEED, slot_key.as_ref(), &pool_bump];
    UpdateEphemeralPermissionCpi {
        permissioned_account: pool.to_account_info(),
        permission: permission.clone(),
        payer: slot.to_account_info(),
        authority: pool.to_account_info(),
        vault: vault.clone(),
        magic_program: magic_program.clone(),
        permission_program: permission_program.clone(),
        authority_is_signer: false,
        args: EphemeralMembersArgs { is_private: private, members: vec![] },
    }
    .invoke_signed(&[slot_seeds, pool_seeds])?;
    Ok(())
}

/// Reads the market's pinned feed with every safety check (address, owner, layout, age, sign).
fn read_market_price(slot: &RoundSlot, feed: &AccountInfo, now: i64) -> Result<i64> {
    let expected = feed_for_market(slot.market).ok_or(ErrorCode::UnknownMarket)?;
    let data = feed.try_borrow_data()?;
    oracle::read_price(
        feed.key,
        feed.owner,
        &data,
        &expected,
        &PRICE_ORACLE_PROGRAM_ID,
        now,
        MAX_PRICE_AGE_SECONDS,
    )
    .map_err(|e| match e {
        OracleError::WrongFeed | OracleError::WrongOwner | OracleError::BadLayout => ErrorCode::WrongFeed.into(),
        OracleError::StalePrice => ErrorCode::StalePrice.into(),
        OracleError::BadPrice => ErrorCode::BadPrice.into(),
    })
}

/// Moves the pending (batched) stakes onto the visible bar.
fn publish(slot: &mut RoundSlot, pool: &mut Pool) -> Result<()> {
    slot.visible_up = slot.visible_up.checked_add(pool.pending_up).ok_or(ErrorCode::Overflow)?;
    slot.visible_down = slot.visible_down.checked_add(pool.pending_down).ok_or(ErrorCode::Overflow)?;
    pool.pending_up = 0;
    pool.pending_down = 0;
    pool.pending_count = 0;
    Ok(())
}

pub fn handle_open_round(ctx: Context<OpenRound>, lock_ts: i64, close_ts: i64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let slot = &mut ctx.accounts.round.slot;
    require!(slot.status == RoundStatus::Free, ErrorCode::SlotBusy);
    require!(now < lock_ts && lock_ts < close_ts, ErrorCode::BadTimes);

    slot.round_number = slot.round_number.checked_add(1).ok_or(ErrorCode::Overflow)?;
    slot.status = RoundStatus::Open;
    slot.open_ts = now;
    slot.lock_ts = lock_ts;
    slot.close_ts = close_ts;
    slot.lock_price = 0;
    slot.close_price = 0;
    slot.visible_up = 0;
    slot.visible_down = 0;
    slot.player_count = 0;
    for entry in slot.roster.iter_mut() {
        *entry = RosterEntry::default();
    }
    slot.result = RESULT_NONE;
    slot.real_up = 0;
    slot.real_down = 0;
    slot.fee = 0;
    slot.dust = 0;
    slot.paid_count = 0;

    let pool = &mut ctx.accounts.round.pool;
    pool.round_number = slot.round_number;
    pool.real_side.fill(SIDE_NONE);
    pool.amount.fill(0);
    pool.pending_up = 0;
    pool.pending_down = 0;
    pool.pending_count = 0;
    pool.profit.fill(0);
    pool.final_payout.fill(0);
    pool.challenge_right.fill([0; MAX_CHALLENGES]);
    pool.challenge_moved.fill([0; MAX_CHALLENGES]);

    // the last settle made the pool public; hide it again for the new round
    set_pool_privacy(
        &ctx.accounts.round.slot,
        &ctx.accounts.round.pool,
        &ctx.accounts.pool_permission.to_account_info(),
        &ctx.accounts.permission_program.to_account_info(),
        &ctx.accounts.ephemeral_vault.to_account_info(),
        &ctx.accounts.magic_program.to_account_info(),
        true,
    )
}

pub fn handle_publish_split(ctx: Context<KeeperRound>) -> Result<()> {
    require!(ctx.accounts.slot.status == RoundStatus::Open, ErrorCode::WrongState);
    publish(&mut ctx.accounts.slot, &mut ctx.accounts.pool)
}

pub fn handle_lock_round(ctx: Context<LockRound>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let slot = &mut ctx.accounts.round.slot;
    require!(slot.status == RoundStatus::Open, ErrorCode::WrongState);
    require!(now >= slot.lock_ts, ErrorCode::TooEarly);
    require!(now <= slot.lock_ts + KEEPER_WINDOW_SECONDS, ErrorCode::TooLate);
    let price = read_market_price(slot, &ctx.accounts.price_feed, now)?;
    publish(slot, &mut ctx.accounts.round.pool)?;
    slot.lock_price = price;
    slot.status = RoundStatus::Locked;
    Ok(())
}

fn side_of(raw: u8) -> Side {
    if raw == SIDE_UP {
        Side::Up
    } else {
        Side::Down
    }
}

pub fn handle_settle_round(ctx: Context<SettleRound>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let slot = &mut ctx.accounts.round.slot;

    // Decide the outcome. A missed lock or close (late keeper) voids the round without a price.
    let outcome = match slot.status {
        RoundStatus::Open => {
            require!(now > slot.lock_ts + KEEPER_WINDOW_SECONDS, ErrorCode::WrongState);
            Outcome::Flat
        }
        RoundStatus::Locked => {
            require!(now >= slot.close_ts, ErrorCode::TooEarly);
            if now > slot.close_ts + KEEPER_WINDOW_SECONDS {
                Outcome::Flat
            } else {
                let close = read_market_price(slot, &ctx.accounts.price_feed, now)?;
                slot.close_price = close;
                if close > slot.lock_price {
                    Outcome::Up
                } else if close < slot.lock_price {
                    Outcome::Down
                } else {
                    Outcome::Flat
                }
            }
        }
        _ => return err!(ErrorCode::WrongState),
    };

    let pool = &mut ctx.accounts.round.pool;
    publish(slot, pool)?;

    let n = slot.player_count as usize;
    let bets: Vec<BetIn> = (0..n)
        .map(|i| BetIn {
            amount: pool.amount[i],
            real: side_of(pool.real_side[i]),
            call: side_of(slot.roster[i].call),
        })
        .collect();
    let mut challenges = Vec::new();
    for (i, entry) in slot.roster[..n].iter().enumerate() {
        for c in &entry.challenges[..entry.challenge_count as usize] {
            challenges.push(ChallengeIn { challenger: i, target: c.target as usize, says_lie: c.says_lie == 1 });
        }
    }
    let fee_bps = ctx.accounts.round.config.fee_bps as u64;
    let result = settlement::settle(&bets, &challenges, outcome, fee_bps).map_err(|_| ErrorCode::SettlementFailed)?;

    for (i, b) in result.bets.iter().enumerate() {
        pool.profit[i] = b.profit;
        pool.final_payout[i] = b.final_payout;
    }
    let mut next = 0;
    for (i, entry) in slot.roster[..n].iter().enumerate() {
        for k in 0..entry.challenge_count as usize {
            pool.challenge_right[i][k] = result.challenges[next].right as u8;
            pool.challenge_moved[i][k] = result.challenges[next].moved;
            next += 1;
        }
    }
    slot.result = match result.winner {
        Some(Side::Up) => RESULT_UP,
        Some(Side::Down) => RESULT_DOWN,
        None => RESULT_VOID,
    };
    slot.real_up = result.real_up;
    slot.real_down = result.real_down;
    slot.fee = result.fee;
    slot.dust = result.dust;
    slot.paid_count = 0;
    slot.status = RoundStatus::Settled;

    // the reveal: the pool (every real side and amount, every payout) becomes public
    set_pool_privacy(
        &ctx.accounts.round.slot,
        &ctx.accounts.round.pool,
        &ctx.accounts.pool_permission.to_account_info(),
        &ctx.accounts.permission_program.to_account_info(),
        &ctx.accounts.ephemeral_vault.to_account_info(),
        &ctx.accounts.magic_program.to_account_info(),
        false,
    )
}

pub fn handle_close_round(ctx: Context<CloseRound>) -> Result<()> {
    let slot = &ctx.accounts.slot;
    require!(slot.status == RoundStatus::Settled, ErrorCode::WrongState);
    require!(slot.paid_count == slot.player_count, ErrorCode::UnpaidPlayers);

    // Everything left in the escrow is fee + rounding dust (plus anything sent to it by mistake).
    let left = ctx.accounts.slot_usdc.amount;
    if left > 0 {
        let slot_id = slot.slot_id.to_le_bytes();
        let slot_bump = [slot.bump];
        let slot_seeds: &[&[u8]] = &[SLOT_SEED, &slot_id, &slot_bump];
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

    ctx.accounts.slot.status = RoundStatus::Free;
    ctx.accounts.slot.exit(&crate::ID)?;
    MagicIntentBundleBuilder::new(
        ctx.accounts.keeper.to_account_info(),
        ctx.accounts.magic_context.to_account_info(),
        ctx.accounts.magic_program.to_account_info(),
    )
    .commit(&[ctx.accounts.slot.to_account_info()])
    .build_and_invoke()?;
    Ok(())
}
