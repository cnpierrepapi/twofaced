use anchor_lang::prelude::*;

#[error_code]
pub enum ErrorCode {
    #[msg("only the keeper can do this")]
    NotKeeper,
    #[msg("only the admin can do this")]
    NotAdmin,
    #[msg("unknown market")]
    UnknownMarket,
    #[msg("slot index out of range")]
    BadSlot,
    #[msg("round times must be open < lock < close")]
    BadTimes,
    #[msg("this slot's last round is not closed yet")]
    SlotBusy,
    #[msg("betting is not open")]
    BettingClosed,
    #[msg("bet is below the minimum")]
    BetTooSmall,
    #[msg("bet is above the maximum")]
    BetTooLarge,
    #[msg("this wallet already bet in this round")]
    AlreadyBet,
    #[msg("the round is full")]
    RoundFull,
    #[msg("side must be 1 (UP) or 2 (DOWN)")]
    BadSide,
    #[msg("you need a bet in this round to challenge")]
    NoBetInRound,
    #[msg("challenge target is not in this round")]
    BadTarget,
    #[msg("you can't challenge yourself")]
    SelfChallenge,
    #[msg("you already challenged that player")]
    DuplicateChallenge,
    #[msg("no challenges left this round")]
    TooManyChallenges,
    #[msg("wrong price feed account")]
    WrongFeed,
    #[msg("price is stale")]
    StalePrice,
    #[msg("price must be positive")]
    BadPrice,
    #[msg("too early for this step")]
    TooEarly,
    #[msg("round is not in the right state for this step")]
    WrongState,
    #[msg("player already paid")]
    AlreadyPaid,
    #[msg("players still unpaid")]
    UnpaidPlayers,
    #[msg("settlement math failed")]
    SettlementFailed,
    #[msg("arithmetic overflow")]
    Overflow,
    #[msg("not implemented yet")]
    NotImplemented,
    // Added after NotImplemented so no earlier code number moves.
    #[msg("too late for this step: the round will be voided at settle")]
    TooLate,
    #[msg("fee must be at most 100% and 0 < min bet <= max bet")]
    BadConfig,
}
