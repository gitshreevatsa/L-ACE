use anchor_lang::prelude::*;
use crate::state::{GlobalConfig, OverflowVault, Vault};
use crate::errors::LaceError;

// ─── initialize_config ────────────────────────────────────────────────────────

/// Creates and initializes the `GlobalConfig` singleton.
///
/// Must be called exactly once by the Bags.fm creator wallet.
/// After this call the creator is permanently stored in `GlobalConfig` and
/// becomes the sole authority for `update_strategy` and `distribute_fees`.
///
/// # Arguments
/// * `whale_threshold` – Initial whale qualification threshold (basis points).
pub fn initialize_config(
    ctx: Context<InitializeConfig>,
    whale_threshold: u16,
    payout_authority: Pubkey,
) -> Result<()> {
    // ── Validate inputs ───────────────────────────────────────────────────────
    require!(
        whale_threshold <= 10_000,
        LaceError::InvalidWhaleThreshold
    );

    // ── Derive and cache PDA bumps ────────────────────────────────────────────
    // Anchor fills ctx.bumps.<field_name> after constraint verification.
    let vault_bump = ctx.bumps.vault;
    let overflow_vault_bump = ctx.bumps.overflow_vault;

    // ── Populate GlobalConfig fields ──────────────────────────────────────────
    let config = &mut ctx.accounts.global_config;
    config.creator_pubkey        = ctx.accounts.creator.key();
    config.payout_authority      = payout_authority;
    config.strategy_slider       = GlobalConfig::DEFAULT_SLIDER;
    config.whale_threshold       = whale_threshold;
    config.vault_bump            = vault_bump;
    config.overflow_vault_bump   = overflow_vault_bump;
    config.total_fees_received   = 0;
    config.total_fees_distributed = 0;

    // ── Initialize Vault ──────────────────────────────────────────────────────
    ctx.accounts.vault.distribution_count = 0;

    // ── Initialize OverflowVault ──────────────────────────────────────────────
    ctx.accounts.overflow_vault.total_overflow = 0;

    msg!(
        "L-ACE initialized. Creator: {}, slider: {}, whale_threshold: {} bps",
        config.creator_pubkey,
        config.strategy_slider,
        config.whale_threshold,
    );

    Ok(())
}

// ─── Account Validation ───────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    /// The Bags.fm authority that is initializing the program.
    /// Must sign the transaction; pays for all new account rent.
    #[account(mut)]
    pub creator: Signer<'info>,

    /// GlobalConfig singleton PDA.
    ///
    /// Seeds bind this account to the creator's pubkey so that each
    /// creator can only ever have one GlobalConfig.
    /// `init` prevents double-initialization (reinitialization attack guard).
    #[account(
        init,
        payer  = creator,
        space  = 8 + GlobalConfig::INIT_SPACE,
        seeds  = [GlobalConfig::SEED_PREFIX, creator.key().as_ref()],
        bump,
    )]
    pub global_config: Account<'info, GlobalConfig>,

    /// Primary SOL vault PDA.
    ///
    /// Initialized here so that Bags.fm can immediately begin depositing
    /// royalties.  Seeds include `global_config.key()` to prevent PDA sharing
    /// across different creator deployments.
    #[account(
        init,
        payer  = creator,
        space  = 8 + Vault::INIT_SPACE,
        seeds  = [Vault::SEED_PREFIX, global_config.key().as_ref()],
        bump,
    )]
    pub vault: Account<'info, Vault>,

    /// Overflow vault PDA.
    ///
    /// Receives any fan-silo SOL that exceeds the 5% individual cap.
    #[account(
        init,
        payer  = creator,
        space  = 8 + OverflowVault::INIT_SPACE,
        seeds  = [OverflowVault::SEED_PREFIX, global_config.key().as_ref()],
        bump,
    )]
    pub overflow_vault: Account<'info, OverflowVault>,

    /// Required by Anchor's `init` to allocate new accounts.
    pub system_program: Program<'info, System>,
}
