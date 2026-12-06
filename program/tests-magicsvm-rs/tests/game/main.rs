//! TWO FACED on MagicSVM: PLAN section 5 tests 1-46 (+41b), costs + teardown 54-60, currencies 61-69 and the
//! CoinGecko markets (PLAN 14b, markets.rs), one module per section.
//! Run in WSL (needs target/deploy/twofaced.so from `anchor build`):
//!   bash /mnt/c/Users/user/toolchains/twofaced-test.sh run

mod common;

mod bar;
mod betting;
mod challenges;
mod cleanup;
mod currencies;
mod late_keeper;
mod markets;
mod max_round;
mod opening;
mod privacy;
mod scores;
mod settle;
mod teardown;
