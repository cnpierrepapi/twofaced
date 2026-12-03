//! Reads a MagicBlock pricing-oracle feed account (Pyth Lazer data, Pyth `PriceUpdateV2` layout),
//! decoded by offset so the program needs no Pyth crate.
//!
//! Layout (Borsh, little-endian), with verification level Full:
//!   0..8    discriminator
//!   8..40   write authority
//!   40      verification level (1 = Full; Partial is 2 bytes and shifts everything, so it's rejected)
//!   41..73  feed id (MagicBlock stores the feed account's own address here)
//!   73..81  price (i64)
//!   81..89  confidence (u64)
//!   89..93  exponent (i32, NOT the real scale on MagicBlock feeds: use constants::FEED_EXPONENT)
//!   93..101 publish time (i64, unix seconds)
//!
//! MagicBlock's docs: pin the feed address, check the owner, require a positive price and a fresh
//! publish time. Anyone can create a look-alike account, so none of these checks is optional.

use anchor_lang::prelude::Pubkey;

pub const PRICE_OFFSET: usize = 73;
pub const PUBLISH_TIME_OFFSET: usize = 93;
pub const VERIFICATION_OFFSET: usize = 40;
pub const FEED_ID_OFFSET: usize = 41;
pub const MIN_LEN: usize = 101;
pub const VERIFICATION_FULL: u8 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OracleError {
    WrongFeed,
    WrongOwner,
    BadLayout,
    StalePrice,
    BadPrice,
}

/// Returns the raw price (scale `constants::FEED_EXPONENT`) after every safety check.
pub fn read_price(
    key: &Pubkey,
    owner: &Pubkey,
    data: &[u8],
    expected_feed: &Pubkey,
    oracle_program: &Pubkey,
    now: i64,
    max_age_seconds: u64,
) -> Result<i64, OracleError> {
    if key != expected_feed {
        return Err(OracleError::WrongFeed);
    }
    if owner != oracle_program {
        return Err(OracleError::WrongOwner);
    }
    if data.len() < MIN_LEN || data[VERIFICATION_OFFSET] != VERIFICATION_FULL {
        return Err(OracleError::BadLayout);
    }
    if &data[FEED_ID_OFFSET..FEED_ID_OFFSET + 32] != key.as_ref() {
        return Err(OracleError::WrongFeed);
    }
    let price = i64::from_le_bytes(data[PRICE_OFFSET..PRICE_OFFSET + 8].try_into().unwrap());
    let published = i64::from_le_bytes(
        data[PUBLISH_TIME_OFFSET..PUBLISH_TIME_OFFSET + 8]
            .try_into()
            .unwrap(),
    );
    let max_age = max_age_seconds as i64;
    if now.saturating_sub(published) > max_age || published.saturating_sub(now) > max_age {
        return Err(OracleError::StalePrice);
    }
    if price <= 0 {
        return Err(OracleError::BadPrice);
    }
    Ok(price)
}

#[cfg(test)]
mod tests;
