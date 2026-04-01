use anchor_lang::prelude::*;

/// All custom errors for the L-ACE loyalty engine.
/// Every variant carries a human-readable message that surfaces in logs
/// and in the Anchor TypeScript client as an AnchorError.
#[error_code]
pub enum LaceError {
    // ── Authorization ─────────────────────────────────────────────────────────
    /// The signer is not the creator stored in GlobalConfig.
    #[msg("Unauthorized: only the program creator can perform this action")]
    UnauthorizedCreator,

    // ── Strategy slider ───────────────────────────────────────────────────────
    /// strategy_slider must be in the range [0, 100].
    #[msg("strategy_slider must be between 0 and 100 (inclusive)")]
    InvalidStrategySlider,

    /// whale_threshold (basis points) must be in the range [0, 10_000].
    #[msg("whale_threshold must be between 0 and 10_000 basis points (inclusive)")]
    InvalidWhaleThreshold,

    // ── Distribution ──────────────────────────────────────────────────────────
    /// The vault holds fewer lamports than are required to remain rent-exempt
    /// after distribution.
    #[msg("Vault balance is too low to distribute (must exceed rent-exemption reserve)")]
    InsufficientVaultBalance,

    /// The distributable amount is zero — nothing to send.
    #[msg("Distributable amount is zero; vault may be empty")]
    ZeroDistributableAmount,

    /// The number of whale shares provided does not match the number of whale
    /// accounts in remaining_accounts[0..num_whales].
    #[msg("Length of whale_shares must equal num_whales")]
    WhaleSharesLengthMismatch,

    /// The total of all whale_shares is zero, which would cause a division by
    /// zero when computing pro-rata payouts.
    #[msg("Sum of whale_shares is zero; cannot compute pro-rata distribution")]
    ZeroTotalWhaleShares,

    /// The number of fan amounts provided does not match the number of fan
    /// accounts in remaining_accounts[num_whales..].
    #[msg("Length of fan_amounts must equal the number of fan accounts provided")]
    FanAmountsLengthMismatch,

    /// remaining_accounts does not contain enough entries for the declared
    /// num_whales value.
    #[msg("remaining_accounts has fewer entries than num_whales declares")]
    NotEnoughWhaleAccounts,

    /// A whale account passed in remaining_accounts is not marked writable.
    #[msg("All whale accounts in remaining_accounts must be marked writable")]
    WhaleAccountNotWritable,

    /// A fan account passed in remaining_accounts is not marked writable.
    #[msg("All fan accounts in remaining_accounts must be marked writable")]
    FanAccountNotWritable,

    /// num_whales exceeds the hard cap of 100 whale wallets per instruction.
    #[msg("num_whales cannot exceed 100")]
    TooManyWhales,

    /// Arithmetic overflow or underflow during lamport calculation.
    #[msg("Arithmetic overflow while computing lamport distribution")]
    ArithmeticOverflow,

    // ── Buyback Engine ────────────────────────────────────────────────────────
    /// The OverflowVault does not hold enough SOL to execute a meaningful buyback
    /// (balance must exceed the rent-exemption reserve).
    #[msg("OverflowVault balance is too low to trigger a buyback")]
    InsufficientOverflowBalance,

    /// The buyback swap returned fewer tokens than `min_amount_out`.
    /// The backend should recalculate the quote and retry with updated slippage.
    #[msg("Swap output is below the minimum accepted amount (slippage exceeded)")]
    SlippageExceeded,

    /// An account passed to trigger_buyback does not match the expected pool
    /// or mint configuration (e.g. wrong DLMM program, wrong token_x_mint).
    #[msg("Invalid pool or mint account passed to trigger_buyback")]
    InvalidPool,
}
