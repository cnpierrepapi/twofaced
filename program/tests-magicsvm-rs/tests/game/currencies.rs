//! Tables with their own stake token (his call 5 Dec): SOL (wrapped) and USDC tables in one program,
//! each with its own bet limits; the lowest possible minimum (1 base unit) and no maximum; profit
//! counted per currency. Tests 61-69 (PLAN 13).

use crate::common::*;
use solana_instruction::Instruction;
use solana_keypair::Keypair;
use solana_signer::Signer;
use twofaced::state::RoundStatus;

/// The first SOL table: set 1, Births-next-hour market, index 0 (sets are 20 tables wide: 5 markets x 4).
const SOL_TABLE: u16 = 20;
const LAMPORTS: u64 = 1_000_000_000;

/// Game::new() (USDC table 0) plus a SOL table at slot 20 with his limits (1 lamport, no max),
/// helpers pointed at the SOL table.
fn with_sol_table() -> Game {
    let mut g = Game::new();
    let wsol = g.wsol;
    g.setup_table(SOL_TABLE, &wsol, 1, u64::MAX);
    g.use_table(SOL_TABLE);
    g
}

#[test]
fn t61_each_table_carries_its_own_token_and_limits() {
    let mut g = with_sol_table();
    let slot = g.slot();
    assert_eq!(ad(slot.mint), g.wsol);
    assert_eq!((slot.min_bet, slot.max_bet), (1, u64::MAX));
    assert_eq!((slot.slot_id, slot.market, slot.slot_index), (SOL_TABLE, twofaced::MARKET_BIRTHS_1H, 0));
    assert_eq!(slot.status, RoundStatus::Free);
    assert_eq!(g.escrow(), 0);

    // the USDC table next to it is untouched
    g.use_table(SLOT_ID);
    assert_eq!(ad(g.slot().mint), g.usdc);
    assert_eq!((g.slot().min_bet, g.slot().max_bet), (TEST_MIN, TEST_MAX));

    // set 1 maps onto the same five markets
    assert_eq!(twofaced::market_of_slot(24), twofaced::MARKET_CLUB_100);
    assert_eq!(twofaced::market_of_slot(28), twofaced::MARKET_CROWN);
    assert_eq!(twofaced::market_of_slot(32), twofaced::MARKET_BIRTHS_15M);
    assert_eq!(twofaced::market_of_slot(39), twofaced::MARKET_RACE);
}

#[test]
fn t62_a_bet_must_be_in_the_tables_own_token() {
    let mut g = with_sol_table();
    let usdc_player = g.player(10 * USD);
    let wsol = g.wsol;
    let sol_player = g.player_with(&wsol, LAMPORTS);

    // USDC into the SOL table: refused
    g.open();
    let usdc_account = ata(&usdc_player.pubkey(), &g.usdc);
    let i = g.ix_place_bet(&usdc_player.pubkey(), &usdc_account, UP, UP, USD);
    let p = g.ix_protect_bet(&usdc_player.pubkey());
    expect_code(try_send(&mut g.svm, Ephemeral, &[&usdc_player], &[i, p]), code::CONSTRAINT_TOKEN_MINT);

    // wrapped SOL into the USDC table: refused
    g.use_table(SLOT_ID);
    g.open();
    let sol_account = ata(&sol_player.pubkey(), &wsol);
    let i = g.ix_place_bet(&sol_player.pubkey(), &sol_account, UP, UP, USD);
    let p = g.ix_protect_bet(&sol_player.pubkey());
    expect_code(try_send(&mut g.svm, Ephemeral, &[&sol_player], &[i, p]), code::CONSTRAINT_TOKEN_MINT);

    // each in its own table: fine
    g.bet(&usdc_player, UP, UP, USD);
    g.use_table(SOL_TABLE);
    g.bet(&sol_player, UP, UP, 7_000_000);
    assert_eq!(g.escrow(), 7_000_000);
}

#[test]
fn t63_limits_are_per_table_lowest_minimum_and_no_maximum() {
    let mut g = with_sol_table();
    let wsol = g.wsol;
    let a = g.player_with(&wsol, 300 * LAMPORTS);
    let b = g.player_with(&wsol, LAMPORTS);
    g.open();
    // 0 is below the lowest minimum; 1 lamport is fine
    expect_code(g.try_bet(&b, UP, UP, 0), code::BET_TOO_SMALL);
    g.bet(&b, UP, DOWN, 1);
    // far above the USDC table's $100 cap: fine here (no maximum)
    g.bet(&a, DOWN, DOWN, 250 * LAMPORTS);
    assert_eq!(g.escrow(), 250 * LAMPORTS + 1);

    // the USDC table keeps its own limits ($1 - $100)
    g.use_table(SLOT_ID);
    let c = g.player(500 * USD);
    g.open();
    expect_code(g.try_bet(&c, UP, UP, USD - 1), code::BET_TOO_SMALL);
    expect_code(g.try_bet(&c, UP, UP, 100 * USD + 1), code::BET_TOO_LARGE);
    g.bet(&c, UP, UP, 100 * USD);
}

#[test]
fn t64_a_full_wrapped_sol_round_pays_exactly() {
    let mut g = with_sol_table();
    let wsol = g.wsol;
    let start = 2 * LAMPORTS;
    let ps: Vec<Keypair> = (0..3).map(|_| g.player_with(&wsol, start)).collect();
    let plans = [plan(UP, DOWN, 7_000_000), plan(UP, UP, 20_000_000), plan(DOWN, DOWN, 1)];
    let challenges = [(1usize, 0usize, true)];
    let treasury_before = g.tokens_of(&g.treasury.pubkey(), &wsol);

    g.play_round(&ps, &plans, &challenges, LINE, LINE - 1);
    let want = expected(&plans, &challenges, LINE, LINE - 1);
    let pool = g.pool();
    for (i, b) in want.bets.iter().enumerate() {
        assert_eq!(pool.final_payout[i], b.final_payout, "payout {i}");
    }
    g.pay_all();
    for (i, p) in ps.iter().enumerate() {
        let have = g.tokens_of(&p.pubkey(), &wsol);
        assert_eq!(have, start - plans[i].amount + want.bets[i].final_payout, "player {i} wrapped SOL");
    }
    assert_eq!(g.escrow(), want.fee + want.dust, "escrow holds only fee + dust");

    expect_ok(g.try_close(), "close_round");
    assert_eq!(g.escrow(), 0);
    assert_eq!(g.tokens_of(&g.treasury.pubkey(), &wsol), treasury_before + want.fee + want.dust);
    assert_eq!(g.slot().status, RoundStatus::Free);
}

#[test]
fn t65_profit_is_counted_per_currency() {
    let mut g = with_sol_table();
    let wsol = g.wsol;
    // one wallet with both tokens
    let me = g.player(50 * USD);
    g.deposit_token(&me, &wsol, LAMPORTS, false);
    let other = g.player(50 * USD);
    g.deposit_token(&other, &wsol, LAMPORTS, false);

    // USDC round: I win $10 (other loses $10, fee 3% of $20 capped at the losing side)
    g.use_table(SLOT_ID);
    let usdc_plans = [plan(UP, UP, 10 * USD), plan(DOWN, DOWN, 10 * USD)];
    g.play_round(&[me.insecure_clone(), other.insecure_clone()], &usdc_plans, &[], LINE, LINE + 1);
    g.pay_all();
    let usdc_want = expected(&usdc_plans, &[], LINE, LINE + 1);

    // SOL round: I lose 0.05 SOL
    g.use_table(SOL_TABLE);
    let sol_plans = [plan(UP, UP, 50_000_000), plan(DOWN, DOWN, 30_000_000)];
    g.play_round(&[me.insecure_clone(), other.insecure_clone()], &sol_plans, &[], LINE, LINE - 1);
    g.pay_all();
    let sol_want = expected(&sol_plans, &[], LINE, LINE - 1);

    let profile = g.profile(&me.pubkey());
    assert_eq!(profile.rounds, 2);
    assert_eq!(profile.net_pnl, usdc_want.bets[0].final_payout as i64 - (10 * USD) as i64, "USDC P&L");
    assert_eq!(profile.net_pnl_sol, sol_want.bets[0].final_payout as i64 - 50_000_000, "SOL P&L");
    assert_eq!(profile.net_pnl_sol, -50_000_000);
    let theirs = g.profile(&other.pubkey());
    assert_eq!(theirs.net_pnl, -((10 * USD) as i64));
    assert_eq!(theirs.net_pnl_sol, sol_want.bets[1].final_payout as i64 - 30_000_000);
}

#[test]
fn t66_huge_stakes_settle_to_the_unit() {
    // no maximum: stakes near the top of what a token can hold (u64 total supply ~1.8e19)
    let mut g = Game::new();
    let usdc = g.usdc;
    g.setup_table(1, &usdc, 1, u64::MAX);
    g.use_table(1);
    let big = 4_000_000_000_000_000_000u64; // 4e18
    let ps: Vec<Keypair> = (0..4).map(|_| g.player_with(&usdc, big)).collect();
    let plans = [plan(UP, UP, big), plan(UP, DOWN, big - 7), plan(DOWN, DOWN, 3), plan(DOWN, UP, big / 3)];
    let challenges = [(0usize, 1usize, true), (2, 3, false)];
    g.play_round(&ps, &plans, &challenges, LINE, LINE + 1);
    let want = expected(&plans, &challenges, LINE, LINE + 1);
    let pool = g.pool();
    for (i, b) in want.bets.iter().enumerate() {
        assert_eq!(pool.final_payout[i], b.final_payout, "payout {i}");
    }
    g.pay_all();
    let paid: u128 = want.bets.iter().map(|b| b.final_payout as u128).sum();
    let pot: u128 = plans.iter().map(|p| p.amount as u128).sum();
    assert_eq!(paid + want.fee as u128 + want.dust as u128, pot, "money conserved");
    assert_eq!(g.escrow() as u128, want.fee as u128 + want.dust as u128);
}

#[test]
fn t67_table_limits_must_make_sense() {
    let mut g = Game::new();
    let admin = g.admin.insecure_clone();
    let wsol = g.wsol;
    let cu = compute_limit_ix(INIT_SLOT_COMPUTE_UNITS);
    let i = g.ix_init_table(&admin.pubkey(), SOL_TABLE, &wsol, 0, u64::MAX);
    expect_code(try_send(&mut g.svm, Base, &[&admin], &[cu.clone(), i]), code::BAD_CONFIG);
    let i = g.ix_init_table(&admin.pubkey(), SOL_TABLE, &wsol, 10, 9);
    expect_code(try_send(&mut g.svm, Base, &[&admin], &[cu.clone(), i]), code::BAD_CONFIG);
    let i = g.ix_init_table(&admin.pubkey(), SOL_TABLE, &wsol, 1, 1);
    expect_ok(try_send(&mut g.svm, Base, &[&admin], &[cu, i]), "min = max is fine");
}

#[test]
fn t68_the_fee_goes_to_the_treasury_account_in_the_tables_token() {
    let mut g = with_sol_table();
    let wsol = g.wsol;
    let ps: Vec<Keypair> = (0..2).map(|_| g.player_with(&wsol, LAMPORTS)).collect();
    g.play_round(&ps, &[plan(UP, UP, 10_000_000), plan(DOWN, DOWN, 10_000_000)], &[], LINE, LINE + 1);
    g.pay_all();
    // pointing the fee at the treasury's USDC account is refused
    let keeper = g.keeper.insecure_clone();
    let mut wrong: Instruction = g.ix_close(&keeper.pubkey());
    let usdc_treasury = ata(&g.treasury.pubkey(), &g.usdc);
    let at = wrong.accounts.iter().position(|m| m.pubkey == ata(&g.treasury.pubkey(), &wsol)).expect("treasury account");
    wrong.accounts[at].pubkey = usdc_treasury;
    expect_code(try_send(&mut g.svm, Ephemeral, &[&keeper], &[wrong]), code::CONSTRAINT_TOKEN_MINT);
    expect_ok(g.try_close(), "close_round with the wrapped-SOL treasury account");
}

#[test]
fn t69_a_sol_table_tears_down_and_gives_its_rent_back() {
    let mut g = with_sol_table();
    let wsol = g.wsol;
    let ps: Vec<Keypair> = (0..2).map(|_| g.player_with(&wsol, LAMPORTS)).collect();
    g.play_round(&ps, &[plan(UP, DOWN, 10_000_000), plan(DOWN, DOWN, 5_000_000)], &[(1, 0, true)], LINE, LINE - 1);
    g.pay_all();
    expect_ok(g.try_close(), "close_round");
    let admin = g.admin.insecure_clone();
    expect_ok(g.try_retire(&admin), "retire_slot");
    let slot = slot_pda(SOL_TABLE);
    let before = g.base_lamports(&admin.pubkey());
    let held: u64 = [slot, pool_pda(&slot), ata(&slot, &wsol), eata(&slot, &wsol)].iter().map(|a| g.base_lamports(a)).sum();
    expect_ok(g.try_close_slot(&admin), "close_slot");
    for a in [slot, pool_pda(&slot), ata(&slot, &wsol), eata(&slot, &wsol)] {
        assert_eq!(g.base_lamports(&a), 0, "{a} closed");
    }
    assert_eq!(g.base_lamports(&admin.pubkey()), before + held, "every lamport back to the admin");
}
