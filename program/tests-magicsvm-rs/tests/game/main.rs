//! TWO FACED on MagicSVM: PLAN section 5 tests 1-46 (+41b), plus costs + teardown 54-60, one module per section.
//! Run in WSL (needs target/deploy/twofaced.so from `anchor build`):
//!   bash /mnt/c/Users/user/toolchains/twofaced-test.sh run

mod common;

mod bar;
mod betting;
mod challenges;
mod cleanup;
mod currencies;
mod late_keeper;
mod max_round;
mod opening;
mod oracle;
mod privacy;
mod scores;
mod settle;
mod teardown;
