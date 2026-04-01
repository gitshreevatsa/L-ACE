use anchor_lang::prelude::*;
use crate::state::GlobalConfig;
use crate::errors::LaceError;

// ─── update_strategy ──────────────────────────────────────────────────────────

/// Updates `strategy_slider` and/or `whale_threshold` on the GlobalConfig.
///
/// **Authorization**: Only the `creator_pubkey` stored in `GlobalConfig` may
/// call this instruction.  The constraint is enforced at two layers:
///   1. The `creator` account must sign the transaction (`Signer<'info>`).
///   2. The `#[account(has_one = creator_pubkey @ ...)]` constraint on
///      `global_config` requires `creator.key() == global_config.creator_pubkey`.
///
/// Both layers must pass simultaneously; defeating one does not bypass the other.
///
/// # Arguments
/// * `new_slider`          – New whale-silo percentage [0, 100]. Pass `None` to
///                           leave unchanged.
/// * `new_whale_threshold` – New whale threshold in basis points [0, 10_000].
///                           Pass `None` to leave unchanged.
pub fn update_strategy(
    ctx: Context<UpdateStrategy>,
    new_slider: Option<u8>,
    new_whale_threshold: Option<u16>,
) -> Result<()> {
    // ── Validate new_slider ───────────────────────────────────────────────────
    if let Some(slider) = new_slider {
        require!(slider <= 100, LaceError::InvalidStrategySlider);
    }

    // ── Validate new_whale_threshold ──────────────────────────────────────────
    if let Some(threshold) = new_whale_threshold {
        require!(threshold <= 10_000, LaceError::InvalidWhaleThreshold);
    }

    // ── Apply updates ─────────────────────────────────────────────────────────
    let config = &mut ctx.accounts.global_config;

    if let Some(slider) = new_slider {
        let old_slider = config.strategy_slider;
        config.strategy_slider = slider;
        msg!(
            "strategy_slider updated: {} → {} (whale silo {}%, community silo {}%)",
            old_slider,
            slider,
            slider,
            100u8.saturating_sub(slider),
        );
    }

    if let Some(threshold) = new_whale_threshold {
        let old_threshold = config.whale_threshold;
        config.whale_threshold = threshold;
        msg!(
            "whale_threshold updated: {} bps → {} bps",
            old_threshold,
            threshold,
        );
    }

    Ok(())
}

// ─── Account Validation ───────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct UpdateStrategy<'info> {
    /// The creator of this L-ACE deployment.
    ///
    /// Must sign — `Signer<'info>` enforces that `creator.is_signer == true`.
    /// This is the FIRST layer of authorization.
    pub creator: Signer<'info>,

    /// The program's GlobalConfig.
    ///
    /// `constraint = ... creator_pubkey == creator.key()` is the SECOND layer:
    /// Anchor evaluates the expression and returns `LaceError::UnauthorizedCreator`
    /// if they differ.
    ///
    /// NOTE: `has_one = creator_pubkey` cannot be used here because `has_one`
    /// requires the account alias in this struct to match the stored field name
    /// exactly (i.e. we would need a field named `creator_pubkey`, not `creator`).
    /// An explicit `constraint` expression is the correct and unambiguous form.
    ///
    /// Together with `Signer<'info>` above this prevents:
    ///   • Any account passing validation without a valid signature.
    ///   • Any signer that is not the stored creator from mutating config.
    ///
    /// `seeds` + `bump` re-derive the PDA on every call, ensuring the account
    /// was not substituted with a look-alike.
    #[account(
        mut,
        seeds      = [GlobalConfig::SEED_PREFIX, creator.key().as_ref()],
        bump,
        constraint = global_config.creator_pubkey == creator.key()
                     @ LaceError::UnauthorizedCreator,
    )]
    pub global_config: Account<'info, GlobalConfig>,
}
