//! PLAN 5, privacy: tests 13-17 (read rules as the rollup applies them, via set_authorized_user).
//!
//! Test 16 (escrow balance) is NOT here: MagicSVM keys privacy to the exact address read, and an
//! escrow's permission sits on its eATA while transfers use the projected token account, so the
//! simulator would always show the pot. It is checked on devnet-tee instead (PLAN 5, keeper tests).

use crate::common::*;
use solana_signer::Signer;

#[test]
fn t13_another_wallet_cannot_read_your_bet() {
    let mut g = Game::new();
    g.open();
    let a = g.player(50 * USD);
    let b = g.player(50 * USD);
    g.bet(&a, UP, DOWN, 10 * USD);
    g.bet(&b, DOWN, DOWN, 10 * USD);
    let bet_a = bet_pda(&slot_pda(SLOT_ID), &a.pubkey());

    let permission = g.svm.ephemeral().get_account(&permission_pda(&bet_a)).expect("bet permission");
    let permission = ephemeral_rollups_sdk::access_control::structs::EphemeralPermission::from_bytes(&permission.data).unwrap();
    let members: Vec<String> = permission.members.iter().map(|m| format!("{} flags {}", m.pubkey, m.flags)).collect();
    assert!(permission.private);
    // The permission program always adds the calling program's own address (flags 0). Nobody else is in.
    assert_eq!(
        members,
        vec![format!("{} flags 0", program_id()), format!("{} flags 15", a.pubkey())],
        "bet permission members"
    );
    assert!(g.can_read(Some(a.pubkey()), &bet_a), "owner reads own bet");
    assert!(!g.can_read(Some(b.pubkey()), &bet_a), "another player");
    assert!(!g.can_read(None, &bet_a), "logged-out viewer");
}

#[test]
fn t14_keeper_and_admin_cannot_read_a_bet() {
    let mut g = Game::new();
    g.open();
    let a = g.player(50 * USD);
    g.bet(&a, UP, DOWN, 10 * USD);
    let bet_a = bet_pda(&slot_pda(SLOT_ID), &a.pubkey());
    let (keeper, admin, treasury) = (g.keeper.pubkey(), g.admin.pubkey(), g.treasury.pubkey());
    assert!(!g.can_read(Some(keeper), &bet_a));
    assert!(!g.can_read(Some(admin), &bet_a));
    assert!(!g.can_read(Some(treasury), &bet_a));
}

#[test]
fn t15_nobody_can_read_the_pool_before_settle() {
    let mut g = Game::new();
    g.open();
    let a = g.player(50 * USD);
    g.bet(&a, UP, DOWN, 10 * USD);
    let pool = pool_pda(&slot_pda(SLOT_ID));
    let (keeper, admin) = (g.keeper.pubkey(), g.admin.pubkey());
    for viewer in [None, Some(a.pubkey()), Some(keeper), Some(admin)] {
        assert!(!g.can_read(viewer, &pool), "{viewer:?} read the pool while betting");
    }
    g.lock_at(PRICE_100);
    for viewer in [None, Some(a.pubkey()), Some(keeper), Some(admin)] {
        assert!(!g.can_read(viewer, &pool), "{viewer:?} read the pool while locked");
    }
    // the slot itself (roster, calls, visible bar) is public all along
    assert!(g.can_read(None, &slot_pda(SLOT_ID)));
}

#[test]
fn t17_settle_reveals_the_pool_to_everyone_and_bets_stay_private() {
    let mut g = Game::new();
    let ps = g.players(2, 50 * USD);
    g.play_round(&ps, &[plan(UP, DOWN, 10 * USD), plan(DOWN, DOWN, 10 * USD)], &[], PRICE_100, PRICE_100 - 1);
    let pool = pool_pda(&slot_pda(SLOT_ID));
    assert!(g.can_read(None, &pool), "the reveal: pool is public after settle");
    let bet_a = bet_pda(&slot_pda(SLOT_ID), &ps[0].pubkey());
    assert!(!g.can_read(Some(ps[1].pubkey()), &bet_a), "a bet stays private to its owner");
    assert!(g.can_read(Some(ps[0].pubkey()), &bet_a));
}
