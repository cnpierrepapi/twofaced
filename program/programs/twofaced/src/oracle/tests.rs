//! Oracle decoding tests, written before the implementation.

use super::*;

const NOW: i64 = 1_800_000_000;

fn feed() -> Pubkey {
    crate::constants::SOL_USD_FEED
}

fn oracle_program() -> Pubkey {
    crate::constants::PRICE_ORACLE_PROGRAM_ID
}

/// A feed account body like the live ones (134 bytes on mainnet-tee, 3 Dec 2026).
fn body(price: i64, publish_time: i64, verification: u8, feed_id: &Pubkey) -> Vec<u8> {
    let mut d = vec![0u8; 134];
    d[VERIFICATION_OFFSET] = verification;
    d[FEED_ID_OFFSET..FEED_ID_OFFSET + 32].copy_from_slice(feed_id.as_ref());
    d[PRICE_OFFSET..PRICE_OFFSET + 8].copy_from_slice(&price.to_le_bytes());
    d[PUBLISH_TIME_OFFSET..PUBLISH_TIME_OFFSET + 8].copy_from_slice(&publish_time.to_le_bytes());
    d
}

fn read(key: &Pubkey, owner: &Pubkey, data: &[u8]) -> Result<i64, OracleError> {
    read_price(key, owner, data, &feed(), &oracle_program(), NOW, 60)
}

#[test]
fn reads_a_good_price() {
    // SOL at $72.18 with exponent -8
    let d = body(7_218_000_000, NOW - 1, VERIFICATION_FULL, &feed());
    assert_eq!(read(&feed(), &oracle_program(), &d), Ok(7_218_000_000));
}

#[test]
fn a_price_exactly_at_the_age_limit_is_accepted() {
    let d = body(1, NOW - 60, VERIFICATION_FULL, &feed());
    assert_eq!(read(&feed(), &oracle_program(), &d), Ok(1));
}

#[test]
fn rejects_another_feed_address() {
    let other = crate::constants::BTC_USD_FEED;
    let d = body(7_218_000_000, NOW, VERIFICATION_FULL, &other);
    assert_eq!(read(&other, &oracle_program(), &d), Err(OracleError::WrongFeed));
}

#[test]
fn rejects_a_look_alike_owned_by_someone_else() {
    let d = body(7_218_000_000, NOW, VERIFICATION_FULL, &feed());
    let attacker = Pubkey::new_unique();
    assert_eq!(read(&feed(), &attacker, &d), Err(OracleError::WrongOwner));
}

#[test]
fn rejects_a_stale_price() {
    let d = body(7_218_000_000, NOW - 61, VERIFICATION_FULL, &feed());
    assert_eq!(read(&feed(), &oracle_program(), &d), Err(OracleError::StalePrice));
}

#[test]
fn rejects_a_price_from_the_future() {
    // more than a few seconds ahead of our clock means something is off
    let d = body(7_218_000_000, NOW + 61, VERIFICATION_FULL, &feed());
    assert_eq!(read(&feed(), &oracle_program(), &d), Err(OracleError::StalePrice));
}

#[test]
fn rejects_zero_and_negative_prices() {
    for p in [0, -5] {
        let d = body(p, NOW, VERIFICATION_FULL, &feed());
        assert_eq!(read(&feed(), &oracle_program(), &d), Err(OracleError::BadPrice));
    }
}

#[test]
fn rejects_partial_verification_because_the_layout_shifts() {
    let d = body(7_218_000_000, NOW, 0, &feed());
    assert_eq!(read(&feed(), &oracle_program(), &d), Err(OracleError::BadLayout));
}

#[test]
fn rejects_a_body_whose_feed_id_is_not_the_account() {
    let d = body(7_218_000_000, NOW, VERIFICATION_FULL, &Pubkey::new_unique());
    assert_eq!(read(&feed(), &oracle_program(), &d), Err(OracleError::WrongFeed));
}

#[test]
fn rejects_a_short_account() {
    let d = vec![0u8; MIN_LEN - 1];
    assert_eq!(read(&feed(), &oracle_program(), &d), Err(OracleError::BadLayout));
}
