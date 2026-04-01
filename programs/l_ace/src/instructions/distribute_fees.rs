use anchor_lang::prelude::*;
use crate::state::{GlobalConfig, OverflowVault, Vault};
use crate::errors::LaceError;

// ─── distribute_fees ──────────────────────────────────────────────────────────

/// Core distribution instruction.  Drains the SOL vault and routes lamports to
/// whale wallets, fan wallets (placeholder), and the overflow vault.
///
/// ## Two-Silo Split
///
/// ```text
/// vault_balance (distributable)
///   │
///   ├─ whale_silo  = distributable × strategy_slider / 100
///   │    └─ Pro-rata across remaining_accounts[0..num_whales]
///   │         weight_i = whale_shares[i] / Σ whale_shares
///   │
///   └─ community_silo = distributable − whale_silo
///        ├─ Fan payouts (PLACEHOLDER)
///        │    Each fan receives min(requested_amount, 5% of community_silo).
///        │    Fans are remaining_accounts[num_whales..]
///        └─ Overflow = community_silo − Σ actual_fan_payouts
///             → moved to overflow_vault
/// ```
///
/// ## Arguments
/// * `num_whales`    – How many entries in `remaining_accounts` are whale
///                     wallets (leading slice).  Max 100.
/// * `whale_shares`  – Relative weight of each whale wallet.  Must have exactly
///                     `num_whales` entries.  Units are arbitrary (token balance,
///                     percentage × 1e6, etc.) — only the ratio matters.
/// * `fan_amounts`   – Requested payout (in lamports) for each fan wallet.
///                     Must have exactly `remaining_accounts.len() − num_whales`
///                     entries.  Each is capped to 5% of `community_silo`.
///                     Pass an empty `Vec` when there are no fan accounts.
///
/// ## remaining_accounts layout
/// ```text
/// [ whale_0, whale_1, …, whale_{N-1}, fan_0, fan_1, …, fan_{M-1} ]
///   ←────────── num_whales ──────────→ ←──── len − num_whales ────→
/// ```
/// Every account in this list **must be marked writable** by the caller.
pub fn distribute_fees(
    ctx: Context<DistributeFees>,
    num_whales: u8,
    whale_shares: Vec<u64>,
    fan_amounts: Vec<u64>,
) -> Result<()> {
    // ═════════════════════════════════════════════════════════════════════════
    // STEP 0 — Structural validation of instruction arguments
    // ═════════════════════════════════════════════════════════════════════════

    let num_whales_usize = num_whales as usize;

    // Hard cap: no more than 100 whale wallets per call.
    require!(
        num_whales_usize <= GlobalConfig::MAX_WHALES,
        LaceError::TooManyWhales
    );

    // remaining_accounts must contain at least num_whales entries.
    require!(
        ctx.remaining_accounts.len() >= num_whales_usize,
        LaceError::NotEnoughWhaleAccounts
    );

    // whale_shares length must exactly match num_whales.
    require!(
        whale_shares.len() == num_whales_usize,
        LaceError::WhaleSharesLengthMismatch
    );

    // fan_amounts length must exactly match the number of fan accounts.
    let num_fans = ctx.remaining_accounts.len().saturating_sub(num_whales_usize);
    require!(
        fan_amounts.len() == num_fans,
        LaceError::FanAmountsLengthMismatch
    );

    // ═════════════════════════════════════════════════════════════════════════
    // STEP 1 — Validate every account in remaining_accounts is writable
    // ═════════════════════════════════════════════════════════════════════════

    // We do this in one pass before any lamport transfers so that a partially-
    // validated state never exists.
    for (i, acct) in ctx.remaining_accounts.iter().enumerate() {
        if i < num_whales_usize {
            require!(acct.is_writable, LaceError::WhaleAccountNotWritable);
        } else {
            require!(acct.is_writable, LaceError::FanAccountNotWritable);
        }
    }

    // ═════════════════════════════════════════════════════════════════════════
    // STEP 2 — Compute distributable balance
    // ═════════════════════════════════════════════════════════════════════════

    // Retain the minimum rent-exemption so the vault account is never closed
    // by the runtime.
    let vault_info = ctx.accounts.vault.to_account_info();
    let rent = Rent::get()?;
    let vault_rent_reserve = rent.minimum_balance(8 + Vault::INIT_SPACE as usize);

    let vault_lamports = vault_info.lamports();
    require!(
        vault_lamports > vault_rent_reserve,
        LaceError::InsufficientVaultBalance
    );

    let distributable = vault_lamports
        .checked_sub(vault_rent_reserve)
        .ok_or(LaceError::ArithmeticOverflow)?;

    require!(distributable > 0, LaceError::ZeroDistributableAmount);

    // ═════════════════════════════════════════════════════════════════════════
    // STEP 3 — Split into two silos using the strategy_slider
    // ═════════════════════════════════════════════════════════════════════════

    let slider = ctx.accounts.global_config.strategy_slider as u64;

    // whale_silo = distributable × slider / 100
    // community_silo = distributable − whale_silo
    // Using checked arithmetic throughout to guard against overflow.
    let whale_silo = distributable
        .checked_mul(slider)
        .ok_or(LaceError::ArithmeticOverflow)?
        .checked_div(100)
        .ok_or(LaceError::ArithmeticOverflow)?;

    let community_silo = distributable
        .checked_sub(whale_silo)
        .ok_or(LaceError::ArithmeticOverflow)?;

    msg!(
        "distribute_fees — distributable: {} lamports | whale_silo: {} | community_silo: {}",
        distributable,
        whale_silo,
        community_silo,
    );

    // ═════════════════════════════════════════════════════════════════════════
    // STEP 4 — Whale Silo: pro-rata distribution across top-100 wallets
    // ═════════════════════════════════════════════════════════════════════════

    let mut whale_distributed: u64 = 0;

    if num_whales_usize > 0 && whale_silo > 0 {
        // Compute the sum of all shares (denominator for pro-rata math).
        let total_shares: u64 = whale_shares
            .iter()
            .try_fold(0u64, |acc, &s| acc.checked_add(s))
            .ok_or(LaceError::ArithmeticOverflow)?;

        require!(total_shares > 0, LaceError::ZeroTotalWhaleShares);

        let whale_accounts = &ctx.remaining_accounts[..num_whales_usize];

        for (i, whale_info) in whale_accounts.iter().enumerate() {
            let share = whale_shares[i];

            // Skip zero-weight wallets (e.g. dust entries).
            if share == 0 {
                continue;
            }

            // payout_i = whale_silo × share_i / total_shares
            // Integer division floors the result; dust accumulates and stays
            // in the vault until the next distribution round.
            let payout = whale_silo
                .checked_mul(share)
                .ok_or(LaceError::ArithmeticOverflow)?
                .checked_div(total_shares)
                .ok_or(LaceError::ArithmeticOverflow)?;

            if payout == 0 {
                continue;
            }

            // Direct lamport transfer: valid because the vault is owned by
            // this program (Anchor `#[account]` with `init` sets ownership).
            // Total lamports across accounts is conserved.
            **vault_info.try_borrow_mut_lamports()? = vault_info
                .lamports()
                .checked_sub(payout)
                .ok_or(LaceError::ArithmeticOverflow)?;

            **whale_info.try_borrow_mut_lamports()? = whale_info
                .lamports()
                .checked_add(payout)
                .ok_or(LaceError::ArithmeticOverflow)?;

            whale_distributed = whale_distributed
                .checked_add(payout)
                .ok_or(LaceError::ArithmeticOverflow)?;

            msg!(
                "Whale[{}] {} ← {} lamports (share {}/{})",
                i,
                whale_info.key(),
                payout,
                share,
                total_shares,
            );
        }
    }

    msg!("Whale silo distributed: {} lamports", whale_distributed);

    // ═════════════════════════════════════════════════════════════════════════
    // STEP 5 — Community / Fan Silo (PLACEHOLDER with 5% individual cap)
    //
    // ┌─ PLACEHOLDER NOTICE ────────────────────────────────────────────────┐
    // │  The full fan distribution logic (Merkle-proof verification,        │
    // │  on-chain snapshot verification, etc.) is deferred to Phase 2.      │
    // │  This implementation:                                               │
    // │    • Accepts fan wallet addresses via remaining_accounts.           │
    // │    • Caps each fan payout at 5% of community_silo.                 │
    // │    • Routes all residual SOL to the overflow_vault.                 │
    // └─────────────────────────────────────────────────────────────────────┘
    // ═════════════════════════════════════════════════════════════════════════

    let mut fan_distributed: u64 = 0;

    if num_fans > 0 && community_silo > 0 {
        let fan_accounts = &ctx.remaining_accounts[num_whales_usize..];

        // 5% individual cap on the community_silo.
        // max_per_fan = community_silo × FAN_CAP_NUMERATOR / FAN_CAP_DENOM
        let max_per_fan = community_silo
            .checked_mul(GlobalConfig::FAN_CAP_NUMERATOR)
            .ok_or(LaceError::ArithmeticOverflow)?
            .checked_div(GlobalConfig::FAN_CAP_DENOM)
            .ok_or(LaceError::ArithmeticOverflow)?;

        for (i, fan_info) in fan_accounts.iter().enumerate() {
            let requested = fan_amounts[i];

            // Enforce the 5% per-fan cap.
            let capped_payout = requested.min(max_per_fan);

            // Never overspend the community silo.
            let remaining_community = community_silo
                .checked_sub(fan_distributed)
                .ok_or(LaceError::ArithmeticOverflow)?;

            let actual_payout = capped_payout.min(remaining_community);

            if actual_payout == 0 {
                msg!(
                    "Fan[{}] {} — skipped (requested {} lamports, cap {} lamports, remaining {} lamports)",
                    i,
                    fan_info.key(),
                    requested,
                    max_per_fan,
                    remaining_community,
                );
                continue;
            }

            // Transfer lamports from vault → fan wallet.
            **vault_info.try_borrow_mut_lamports()? = vault_info
                .lamports()
                .checked_sub(actual_payout)
                .ok_or(LaceError::ArithmeticOverflow)?;

            **fan_info.try_borrow_mut_lamports()? = fan_info
                .lamports()
                .checked_add(actual_payout)
                .ok_or(LaceError::ArithmeticOverflow)?;

            fan_distributed = fan_distributed
                .checked_add(actual_payout)
                .ok_or(LaceError::ArithmeticOverflow)?;

            msg!(
                "Fan[{}] {} ← {} lamports (requested {}, cap {}/wallet)",
                i,
                fan_info.key(),
                actual_payout,
                requested,
                max_per_fan,
            );
        }
    }

    msg!("Fan silo distributed: {} lamports", fan_distributed);

    // ═════════════════════════════════════════════════════════════════════════
    // STEP 6 — Overflow: route residual community_silo to overflow_vault
    // ═════════════════════════════════════════════════════════════════════════

    let overflow = community_silo
        .checked_sub(fan_distributed)
        .ok_or(LaceError::ArithmeticOverflow)?;

    if overflow > 0 {
        let overflow_vault_info = ctx.accounts.overflow_vault.to_account_info();

        **vault_info.try_borrow_mut_lamports()? = vault_info
            .lamports()
            .checked_sub(overflow)
            .ok_or(LaceError::ArithmeticOverflow)?;

        **overflow_vault_info.try_borrow_mut_lamports()? = overflow_vault_info
            .lamports()
            .checked_add(overflow)
            .ok_or(LaceError::ArithmeticOverflow)?;

        // Update running overflow counter.
        ctx.accounts.overflow_vault.total_overflow = ctx
            .accounts
            .overflow_vault
            .total_overflow
            .checked_add(overflow)
            .ok_or(LaceError::ArithmeticOverflow)?;

        msg!(
            "Overflow: {} lamports → overflow_vault (cumulative overflow: {})",
            overflow,
            ctx.accounts.overflow_vault.total_overflow,
        );
    }

    // ═════════════════════════════════════════════════════════════════════════
    // STEP 7 — Update GlobalConfig accounting + Vault sequence number
    // ═════════════════════════════════════════════════════════════════════════

    let total_out = whale_distributed
        .checked_add(fan_distributed)
        .ok_or(LaceError::ArithmeticOverflow)?
        .checked_add(overflow)
        .ok_or(LaceError::ArithmeticOverflow)?;

    ctx.accounts.global_config.total_fees_distributed = ctx
        .accounts
        .global_config
        .total_fees_distributed
        .checked_add(whale_distributed.checked_add(fan_distributed).ok_or(LaceError::ArithmeticOverflow)?)
        .ok_or(LaceError::ArithmeticOverflow)?;

    ctx.accounts.vault.distribution_count = ctx
        .accounts
        .vault
        .distribution_count
        .checked_add(1)
        .ok_or(LaceError::ArithmeticOverflow)?;

    msg!(
        "Distribution #{} complete | whale: {} | fan: {} | overflow: {} | total_out: {}",
        ctx.accounts.vault.distribution_count,
        whale_distributed,
        fan_distributed,
        overflow,
        total_out,
    );

    Ok(())
}

// ─── Account Validation ───────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct DistributeFees<'info> {
    /// The payout authority — the backend server wallet, NOT the creator's personal key.
    ///
    /// Must sign the transaction. This separates automated payout signing from
    /// the creator's personal wallet: creators never share their private key with
    /// the backend; they only grant this address payout rights at initialize_config.
    #[account(mut)]
    pub payout_authority: Signer<'info>,

    /// Program GlobalConfig.
    ///
    /// Seeds are derived from the stored creator_pubkey (not the signer) so the
    /// PDA lookup is still creator-scoped. The constraint checks that the signer
    /// matches the payout_authority field set at initialization.
    #[account(
        mut,
        seeds      = [GlobalConfig::SEED_PREFIX, global_config.creator_pubkey.as_ref()],
        bump,
        constraint = global_config.payout_authority == payout_authority.key()
                     @ LaceError::UnauthorizedCreator,
    )]
    pub global_config: Account<'info, GlobalConfig>,

    /// Primary SOL vault.
    ///
    /// `mut` is required because lamports will be debited.
    /// PDA is re-derived to prevent substitution of a look-alike account.
    #[account(
        mut,
        seeds  = [Vault::SEED_PREFIX, global_config.key().as_ref()],
        bump   = global_config.vault_bump,
    )]
    pub vault: Account<'info, Vault>,

    /// Overflow vault — receives residual fan-silo lamports.
    ///
    /// `mut` is required because lamports will be credited and
    /// `total_overflow` will be incremented.
    #[account(
        mut,
        seeds  = [OverflowVault::SEED_PREFIX, global_config.key().as_ref()],
        bump   = global_config.overflow_vault_bump,
    )]
    pub overflow_vault: Account<'info, OverflowVault>,

    // ── Dynamic accounts ──────────────────────────────────────────────────────
    // Whale and fan recipient wallets are provided via `ctx.remaining_accounts`.
    // Layout: [whale_0, …, whale_{N-1}, fan_0, …, fan_{M-1}]
    //
    // All must be marked writable by the caller.  Validation is performed
    // inside the instruction body before any lamport transfers occur.
    //
    // We intentionally do NOT include System Program here: direct lamport
    // manipulation on program-owned accounts does not require a CPI, so
    // the System Program is unnecessary overhead.
}
