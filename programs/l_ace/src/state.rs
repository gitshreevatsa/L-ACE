use anchor_lang::prelude::*;

// ─── GlobalConfig ─────────────────────────────────────────────────────────────

/// Singleton program configuration account, owned by L-ACE.
///
/// One instance per deployment.  Stored at the PDA:
///   seeds = [b"global-config", creator_pubkey]
///
/// Fields
/// ──────
/// `creator_pubkey`     – the Bags.fm authority; the only signer that may call
///                        `update_strategy`.
/// `payout_authority`  – a separate key (typically the L-ACE backend wallet)
///                        that may call `distribute_fees` and `trigger_buyback`.
///                        Separating it from creator_pubkey means the backend
///                        never needs the creator's personal private key.
/// `strategy_slider`    – unsigned byte in [0, 100].  Determines how the vault
///                        balance is split:
///                          whale_silo%   = strategy_slider
///                          community%    = 100 − strategy_slider
///                        Default: 50 (50 / 50 split).
/// `whale_threshold`    – Minimum ownership share (in basis points of token
///                        supply, i.e. 1 bp = 0.01%) required for a wallet to
///                        qualify as a "whale" and appear in the top-100 list.
///                        The on-chain program does NOT verify this; the caller
///                        is responsible for passing only qualifying wallets.
///                        Stored here so clients can read the threshold and
///                        construct the correct accounts list off-chain.
/// `vault_bump`         – Canonical bump for the Vault PDA.
/// `overflow_vault_bump`– Canonical bump for the OverflowVault PDA.
/// `total_fees_received`– Running counter of lamports ever deposited into the
///                        vault.  Useful for analytics and audit trails.
/// `total_fees_distributed`– Running counter of lamports ever paid out to
///                           whale + fan wallets (excludes overflow).
#[account]
#[derive(InitSpace)]
pub struct GlobalConfig {
    /// The Bags.fm creator / program authority.
    /// Controls: update_strategy.
    pub creator_pubkey: Pubkey,         // 32

    /// Backend wallet authorized to execute automated payouts.
    /// Controls: distribute_fees, trigger_buyback.
    /// Set once at initialize_config; never changes.
    pub payout_authority: Pubkey,       // 32

    /// Whale silo percentage (0–100).  community_silo = 100 – this value.
    pub strategy_slider: u8,            // 1

    /// Minimum whale qualification threshold in basis points of token supply.
    /// Stored for client-side reference; not enforced on-chain.
    pub whale_threshold: u16,           // 2

    /// Canonical bump for the [b"vault"] PDA.
    pub vault_bump: u8,                 // 1

    /// Canonical bump for the [b"overflow"] PDA.
    pub overflow_vault_bump: u8,        // 1

    /// Canonical bump for the [b"community-reward"] token account PDA.
    /// Written by `trigger_buyback` on the first call (or by a dedicated init ix).
    /// Zero means the vault has not yet been initialized.
    pub community_reward_vault_bump: u8, // 1

    /// Cumulative lamports deposited by Bags.fm into the vault (audit trail).
    pub total_fees_received: u64,       // 8

    /// Cumulative lamports distributed to whale + fan wallets.
    pub total_fees_distributed: u64,    // 8
    // Total data: 54 bytes → with 8-byte Anchor discriminator → 62 bytes on-chain.
}

impl GlobalConfig {
    /// Seed prefix used to derive the GlobalConfig PDA.
    pub const SEED_PREFIX: &'static [u8] = b"global-config";

    /// Default strategy_slider value: 50% whale / 50% community.
    pub const DEFAULT_SLIDER: u8 = 50;

    /// Maximum number of whale wallets allowed in a single distribute_fees call.
    pub const MAX_WHALES: usize = 100;

    /// Fan individual cap: 5% of the community silo.
    /// Expressed as a numerator; divide by FAN_CAP_DENOM to get the fraction.
    pub const FAN_CAP_NUMERATOR: u64 = 5;
    pub const FAN_CAP_DENOM: u64 = 100;
}

// ─── Vault ───────────────────────────────────────────────────────────────────

/// The primary SOL vault that receives 1% royalties from Bags.fm.
///
/// PDA: seeds = [b"vault", global_config.key()]
///
/// This account carries no application data beyond its Anchor discriminator
/// (8 bytes).  It exists solely to hold lamports under program authority so
/// that `distribute_fees` can debit it with a PDA-signed CPI / direct lamport
/// manipulation.
///
/// Only the program itself may debit lamports from this account.
/// Bags.fm deposits into it via a standard SOL transfer (System Program).
#[account]
#[derive(InitSpace)]
pub struct Vault {
    /// Monotonically increasing sequence number; incremented on every
    /// successful distribute_fees call.  Allows clients to detect missed
    /// distributions and replay protection.
    pub distribution_count: u64, // 8
    // Total data: 8 bytes → with discriminator → 16 bytes on-chain.
}

impl Vault {
    /// Seed prefix for the Vault PDA.
    pub const SEED_PREFIX: &'static [u8] = b"vault";
}

// ─── OverflowVault ────────────────────────────────────────────────────────────

/// Secondary vault that accumulates unclaimed fan-silo SOL.
///
/// PDA: seeds = [b"overflow", global_config.key()]
///
/// SOL accumulates here when:
///   1. No fan accounts are provided (entire community_silo overflows).
///   2. Fan payouts hit the 5% individual cap and leave a residual.
///
/// A future phase will introduce a `drain_overflow` instruction to redistribute
/// or burn this balance according to governance decisions.
#[account]
#[derive(InitSpace)]
pub struct OverflowVault {
    /// Total lamports accumulated in this vault across all distribution rounds.
    pub total_overflow: u64, // 8
    // Total data: 8 bytes → with discriminator → 16 bytes on-chain.
}

impl OverflowVault {
    /// Seed prefix for the OverflowVault PDA.
    pub const SEED_PREFIX: &'static [u8] = b"overflow";
}

// ─── CommunityRewardVault ────────────────────────────────────────────────────

/// Namespace holder for the CommunityRewardVault seed prefix.
///
/// The vault itself is a standard SPL Token account (not a program-owned data
/// account), derived as a PDA of l_ace with:
///   seeds = [b"community-reward", global_config.key()]
///
/// Its Anchor type in instructions is `Account<'info, TokenAccount>`.
///
/// Properties:
///   - mint      = creator_token_mint (the Bags.fm creator's SPL token)
///   - authority = global_config PDA  (only l_ace can move tokens out)
///
/// Tokens accumulate here after each `trigger_buyback` and are distributed
/// in a future Phase-3 claim instruction.
pub struct CommunityRewardVault;

impl CommunityRewardVault {
    /// Seed prefix for the CommunityRewardVault PDA token account.
    pub const SEED_PREFIX: &'static [u8] = b"community-reward";
}
