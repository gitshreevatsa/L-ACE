/// L-ACE — Loyalty Allocation & Community Engine
///
/// Project L-ACE is the on-chain loyalty engine for Bags.fm.  It receives 1%
/// SOL royalties from every Bags.fm trade into a program-owned Vault PDA and
/// distributes them across two silos:
///
///   • Whale Silo  — pro-rata SOL to the top-100 holders (strategy_slider %).
///   • Community   — SOL distributed to fan wallets subject to a 5% individual
///                   cap; residual overflow accumulates in OverflowVault.
///
/// ## Account hierarchy
///
/// ```text
///    GlobalConfig  (PDA: ["global-config", creator])
///        │
///        ├── Vault               (PDA: ["vault",             global_config])
///        ├── OverflowVault       (PDA: ["overflow",          global_config])
///        └── CommunityRewardVault(PDA: ["community-reward",  global_config])
///                                     ↑ SPL token account, authority = GlobalConfig
/// ```
///
/// ## Instructions
///
/// | Instruction            | Who can call   | Summary                                    |
/// |------------------------|----------------|--------------------------------------------|
/// | initialize_config      | creator (once) | Bootstrap config + both SOL vaults         |
/// | update_strategy        | creator only   | Adjust slider / whale threshold            |
/// | distribute_fees        | creator only   | Drain vault → whale + fan + OverflowVault  |
/// | trigger_buyback        | creator only   | Swap overflow SOL for creator token via    |
/// |                        |                | Meteora DAMM v2 → CommunityRewardVault     |
use anchor_lang::prelude::*;

pub mod errors;
pub mod instructions;
pub mod state;

use instructions::*;

// Placeholder — replaced automatically by `anchor keys sync` after first build:
//   anchor build && anchor keys sync
declare_id!("7sLr5PQ1f5yuCSPJGuaVz7i6btmLKfAr1TLLEKKaZSQ3");

#[program]
pub mod l_ace {
    use super::*;

    // ── Bootstrap ─────────────────────────────────────────────────────────────

    /// Initializes the GlobalConfig singleton plus the Vault and OverflowVault
    /// PDAs.  Must be called exactly once by the Bags.fm creator.
    ///
    /// # Arguments
    /// * `whale_threshold` – Initial whale qualification floor in basis points
    ///                       of token supply (e.g. 100 = 1.00 %).
    pub fn initialize_config(
        ctx: Context<InitializeConfig>,
        whale_threshold: u16,
        payout_authority: Pubkey,
    ) -> Result<()> {
        instructions::initialize::initialize_config(ctx, whale_threshold, payout_authority)
    }

    // ── Administration ────────────────────────────────────────────────────────

    /// Updates the distribution strategy.
    ///
    /// Only the `creator_pubkey` stored in `GlobalConfig` may call this.
    /// Pass `None` to leave a field unchanged.
    ///
    /// # Arguments
    /// * `new_slider`          – New whale-silo % [0, 100].
    /// * `new_whale_threshold` – New whale floor in basis points [0, 10_000].
    pub fn update_strategy(
        ctx: Context<UpdateStrategy>,
        new_slider: Option<u8>,
        new_whale_threshold: Option<u16>,
    ) -> Result<()> {
        instructions::update_strategy::update_strategy(ctx, new_slider, new_whale_threshold)
    }

    // ── Distribution ──────────────────────────────────────────────────────────

    /// Drains the Vault and distributes lamports to whale wallets, fan wallets
    /// (placeholder), and the OverflowVault.
    ///
    /// Only the `creator_pubkey` may call this instruction.
    ///
    /// # Arguments
    /// * `num_whales`    – How many leading entries in `remaining_accounts` are
    ///                     whale wallets (max 100).
    /// * `whale_shares`  – Relative weight per whale wallet (arbitrary units;
    ///                     length must equal `num_whales`).
    /// * `fan_amounts`   – Requested payout per fan wallet in lamports; each
    ///                     capped at 5 % of the community silo.  Length must
    ///                     equal `remaining_accounts.len() − num_whales`.
    pub fn distribute_fees(
        ctx: Context<DistributeFees>,
        num_whales: u8,
        whale_shares: Vec<u64>,
        fan_amounts: Vec<u64>,
    ) -> Result<()> {
        instructions::distribute_fees::distribute_fees(
            ctx,
            num_whales,
            whale_shares,
            fan_amounts,
        )
    }

    // ── Buyback Engine ────────────────────────────────────────────────────────

    /// Drains all available SOL from the OverflowVault, wraps it into WSOL,
    /// and swaps it for the Creator's Token via Meteora DAMM v2 (cp-amm).
    ///
    /// The purchased tokens are deposited into the CommunityRewardVault PDA
    /// for future Phase-3 fan distribution.
    ///
    /// Only the `creator_pubkey` may call this instruction.
    ///
    /// # Compute budget
    /// Set `ComputeBudgetInstruction::set_compute_unit_limit(400_000)` in
    /// the same transaction.
    ///
    /// # Versioned transactions
    /// Use a v0 VersionedTransaction with the Bags Public LUT pre-loaded:
    ///   Mainnet: `Eq1EVs15EAWww1YtPTtWPzJRLPJoS6VYP9oW9SbNr3yp`
    ///
    /// # Arguments
    /// * `min_amount_out` – Minimum creator tokens to receive (backend-computed
    ///                      from a fresh cp-amm getQuote with configured slippage).
    ///                      Reverts with `LaceError::SlippageExceeded` if unmet.
    pub fn trigger_buyback(
        ctx: Context<TriggerBuyback>,
        min_amount_out: u64,
    ) -> Result<()> {
        instructions::trigger_buyback::trigger_buyback(ctx, min_amount_out)
    }
}
