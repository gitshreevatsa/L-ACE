use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::invoke_signed,
};
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, SyncNative, Token, TokenAccount},
};

use anchor_spl::token::spl_token;
use crate::{
    errors::LaceError,
    state::{CommunityRewardVault, GlobalConfig, OverflowVault},
};

// ─── Constants ────────────────────────────────────────────────────────────────

/// Meteora DAMM v2 (cp-amm) program ID.
/// Bags.fm tokens graduate from the DBC bonding curve onto a DAMM v2 pool.
/// Source: https://docs.bags.fm/principles/program-ids
pub const DAMM_PROGRAM_ID: Pubkey = pubkey!("cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG");

/// Wrapped SOL (native mint) — pulled from spl_token crate to avoid typos.
pub fn wsol_mint() -> Pubkey {
    spl_token::native_mint::ID
}

/// Anchor instruction discriminator for cp-amm `swap`: sha256("global:swap")[0..8].
/// Pre-computed — must match the deployed cp-amm program.
const SWAP_DISCRIMINATOR: [u8; 8] = [0xf8, 0xc6, 0x9e, 0x91, 0xe1, 0x75, 0x87, 0xc8];

// ─── trigger_buyback ──────────────────────────────────────────────────────────

/// Drains the OverflowVault's accumulated SOL, wraps it into WSOL, and
/// swaps it for the Creator's Token via a Meteora DAMM v2 (cp-amm) CPI swap.
/// The purchased tokens are credited to the CommunityRewardVault for
/// future Phase-3 distribution to fans and community members.
///
/// ## SOL Wrapping Flow
///
/// The OverflowVault is a program-owned PDA (owned by l_ace).  To use its
/// lamports in a token swap, we:
///
///   1. Directly credit them into the `overflow_wsol_ata` (valid for
///      program-owned accounts — no System Program CPI needed).
///   2. Call `token::sync_native` to reflect the new lamport balance as
///      the WSOL token balance.
///   3. Invoke `cp_amm::swap`, signing as the OverflowVault PDA so
///      DAMM v2 can debit the WSOL account.
///
/// ## DAMM v2 Swap Account Order
///
/// The cp-amm `SwapCtx` (with `#[event_cpi]`) expects accounts in this order:
///
/// ```text
///  1. pool_authority        (read)  — fixed PDA of cp-amm program
///  2. pool                  (write) — cp-amm Pool state account
///  3. input_token_account   (write) — overflow_wsol_ata (WSOL)
///  4. output_token_account  (write) — community_reward_vault (creator token)
///  5. token_a_vault         (write) — pool's token A reserve
///  6. token_b_vault         (write) — pool's token B reserve
///  7. token_a_mint          (read)
///  8. token_b_mint          (read)
///  9. payer                 (signer, write) — overflow_vault PDA
/// 10. token_a_program       (read)  — Token Program
/// 11. token_b_program       (read)  — Token Program
/// 12. event_authority       (read)  — fixed PDA of cp-amm program
/// 13. program               (read)  — cp-amm program itself (for event_cpi)
/// ```
///
/// Note: referral_token_account is omitted (None).
///
/// ## PDA Signer Seeds
///
/// The OverflowVault PDA signs as `payer` in the DAMM v2 swap:
///
/// ```text
/// seeds = [b"overflow", global_config.key(), overflow_vault_bump]
/// ```
///
/// ## Slippage Guard
///
/// `min_amount_out` is computed off-chain (backend) via cp-amm `getQuote()`.
/// We re-check post-swap and revert with `LaceError::SlippageExceeded` for
/// a clean client-side error code.
///
/// ## Compute Budget
///
/// DAMM v2 swaps are simpler than DLMM (no bin arrays).
/// Set compute unit limit to **400 000**:
///
/// ```ts
/// ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 })
/// ```
///
/// # Arguments
/// * `min_amount_out` – Minimum creator tokens to receive.  Computed by the
///                      backend via `cpAmm.getQuote()` with configured slippage.
///                      Transaction reverts if actual output is lower.
pub fn trigger_buyback(ctx: Context<TriggerBuyback>, min_amount_out: u64) -> Result<()> {
    // ═════════════════════════════════════════════════════════════════════════
    // STEP 0 — Pool token ordering validation
    // ═════════════════════════════════════════════════════════════════════════

    // Verify that one of the pool token mints is WSOL (we are selling SOL).
    // DAMM v2 stores tokens in canonical order (smaller pubkey = token A).
    // The backend must pass token_a_mint and token_b_mint in the correct order.
    let wsol = wsol_mint();
    let token_a_is_wsol = ctx.accounts.token_a_mint.key() == wsol;
    let token_b_is_wsol = ctx.accounts.token_b_mint.key() == wsol;
    require!(
        token_a_is_wsol || token_b_is_wsol,
        LaceError::InvalidPool,
    );

    // Verify the non-WSOL side is the creator's token.
    let expected_creator_token = ctx.accounts.creator_token_mint.key();
    let pool_creator_side = if token_a_is_wsol {
        ctx.accounts.token_b_mint.key()
    } else {
        ctx.accounts.token_a_mint.key()
    };
    require_keys_eq!(pool_creator_side, expected_creator_token, LaceError::InvalidPool);

    // ═════════════════════════════════════════════════════════════════════════
    // STEP 1 — Compute swap amount (all available SOL above rent reserve)
    // ═════════════════════════════════════════════════════════════════════════

    let rent = Rent::get()?;
    let overflow_rent_reserve =
        rent.minimum_balance(8 + OverflowVault::INIT_SPACE as usize);

    let overflow_lamports = ctx.accounts.overflow_vault.to_account_info().lamports();

    require!(
        overflow_lamports > overflow_rent_reserve,
        LaceError::InsufficientOverflowBalance
    );

    let swap_amount = overflow_lamports
        .checked_sub(overflow_rent_reserve)
        .ok_or(LaceError::ArithmeticOverflow)?;

    require!(swap_amount > 0, LaceError::InsufficientOverflowBalance);

    msg!(
        "trigger_buyback — wrapping {} lamports from overflow_vault",
        swap_amount
    );

    // ═════════════════════════════════════════════════════════════════════════
    // STEP 2 — Wrap SOL: direct lamport credit → WSOL ATA → sync_native
    // ═════════════════════════════════════════════════════════════════════════

    {
        let overflow_info = ctx.accounts.overflow_vault.to_account_info();
        let wsol_ata_info = ctx.accounts.overflow_wsol_ata.to_account_info();

        **overflow_info.try_borrow_mut_lamports()? = overflow_lamports
            .checked_sub(swap_amount)
            .ok_or(LaceError::ArithmeticOverflow)?;

        **wsol_ata_info.try_borrow_mut_lamports()? = wsol_ata_info
            .lamports()
            .checked_add(swap_amount)
            .ok_or(LaceError::ArithmeticOverflow)?;
    }

    token::sync_native(CpiContext::new(
        ctx.accounts.token_program.to_account_info(),
        SyncNative {
            account: ctx.accounts.overflow_wsol_ata.to_account_info(),
        },
    ))?;

    // ═════════════════════════════════════════════════════════════════════════
    // STEP 3 — Record pre-swap balance for post-swap slippage check
    // ═════════════════════════════════════════════════════════════════════════

    let balance_before = ctx.accounts.community_reward_vault.amount;

    // ═════════════════════════════════════════════════════════════════════════
    // STEP 4 — Build PDA signer seeds for OverflowVault
    // ═════════════════════════════════════════════════════════════════════════

    let global_config_key = ctx.accounts.global_config.key();
    let overflow_bump = ctx.accounts.global_config.overflow_vault_bump;
    let overflow_bump_ref = &[overflow_bump];

    let overflow_signer_seeds: &[&[u8]] = &[
        OverflowVault::SEED_PREFIX,
        global_config_key.as_ref(),
        overflow_bump_ref,
    ];

    // ═════════════════════════════════════════════════════════════════════════
    // STEP 5 — Meteora DAMM v2 swap CPI (raw invoke_signed)
    //
    // We use invoke_signed rather than declare_program! to avoid bundling the
    // cp-amm IDL.  The account ordering matches SwapCtx in the cp-amm program
    // (with #[event_cpi] appending event_authority + program at the end).
    // ═════════════════════════════════════════════════════════════════════════

    // Instruction data: discriminator (8) + amount_in (8) + minimum_amount_out (8)
    let mut ix_data = Vec::with_capacity(24);
    ix_data.extend_from_slice(&SWAP_DISCRIMINATOR);
    ix_data.extend_from_slice(&swap_amount.to_le_bytes());
    ix_data.extend_from_slice(&min_amount_out.to_le_bytes());

    let swap_ix = Instruction {
        program_id: DAMM_PROGRAM_ID,
        accounts: vec![
            // 1. pool_authority — fixed PDA of cp-amm, read-only
            AccountMeta::new_readonly(ctx.accounts.damm_pool_authority.key(), false),
            // 2. pool — cp-amm Pool state, mutable
            AccountMeta::new(ctx.accounts.damm_pool.key(), false),
            // 3. input_token_account — WSOL ATA owned by overflow_vault, mutable
            AccountMeta::new(ctx.accounts.overflow_wsol_ata.key(), false),
            // 4. output_token_account — community_reward_vault, mutable
            AccountMeta::new(ctx.accounts.community_reward_vault.key(), false),
            // 5. token_a_vault — pool's token A reserve, mutable
            AccountMeta::new(ctx.accounts.token_a_vault.key(), false),
            // 6. token_b_vault — pool's token B reserve, mutable
            AccountMeta::new(ctx.accounts.token_b_vault.key(), false),
            // 7. token_a_mint — read-only
            AccountMeta::new_readonly(ctx.accounts.token_a_mint.key(), false),
            // 8. token_b_mint — read-only
            AccountMeta::new_readonly(ctx.accounts.token_b_mint.key(), false),
            // 9. payer — OverflowVault PDA; signs via signer_seeds below
            AccountMeta::new(ctx.accounts.overflow_vault.key(), true),
            // 10. token_a_program
            AccountMeta::new_readonly(ctx.accounts.token_program.key(), false),
            // 11. token_b_program (same Token program for standard SPL tokens)
            AccountMeta::new_readonly(ctx.accounts.token_program.key(), false),
            // 12. event_authority — fixed PDA of cp-amm (for #[event_cpi])
            AccountMeta::new_readonly(ctx.accounts.damm_event_authority.key(), false),
            // 13. program — cp-amm program itself (required by #[event_cpi])
            AccountMeta::new_readonly(DAMM_PROGRAM_ID, false),
        ],
        data: ix_data,
    };

    invoke_signed(
        &swap_ix,
        &[
            ctx.accounts.damm_pool_authority.to_account_info(),
            ctx.accounts.damm_pool.to_account_info(),
            ctx.accounts.overflow_wsol_ata.to_account_info(),
            ctx.accounts.community_reward_vault.to_account_info(),
            ctx.accounts.token_a_vault.to_account_info(),
            ctx.accounts.token_b_vault.to_account_info(),
            ctx.accounts.token_a_mint.to_account_info(),
            ctx.accounts.token_b_mint.to_account_info(),
            ctx.accounts.overflow_vault.to_account_info(),
            ctx.accounts.token_program.to_account_info(),
            ctx.accounts.token_program.to_account_info(),
            ctx.accounts.damm_event_authority.to_account_info(),
            ctx.accounts.damm_program.to_account_info(),
        ],
        &[overflow_signer_seeds],
    )?;

    // ═════════════════════════════════════════════════════════════════════════
    // STEP 6 — Post-swap slippage check (belt-and-suspenders)
    // ═════════════════════════════════════════════════════════════════════════

    ctx.accounts.community_reward_vault.reload()?;
    let balance_after = ctx.accounts.community_reward_vault.amount;

    let tokens_received = balance_after
        .checked_sub(balance_before)
        .ok_or(LaceError::ArithmeticOverflow)?;

    require!(
        tokens_received >= min_amount_out,
        LaceError::SlippageExceeded
    );

    // ═════════════════════════════════════════════════════════════════════════
    // STEP 7 — Update on-chain accounting
    // ═════════════════════════════════════════════════════════════════════════

    ctx.accounts.overflow_vault.total_overflow = 0;

    if ctx.accounts.global_config.community_reward_vault_bump == 0 {
        ctx.accounts.global_config.community_reward_vault_bump =
            ctx.bumps.community_reward_vault;
    }

    msg!(
        "trigger_buyback complete — swapped {} lamports → {} creator tokens | \
         community_reward_vault balance: {}",
        swap_amount,
        tokens_received,
        balance_after,
    );

    Ok(())
}

// ─── Account Validation ───────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct TriggerBuyback<'info> {
    // ── Authorization ─────────────────────────────────────────────────────────

    /// The Bags.fm creator.  Must sign — first authorization layer.
    #[account(mut)]
    pub creator: Signer<'info>,

    /// Program configuration.
    #[account(
        mut,
        seeds      = [GlobalConfig::SEED_PREFIX, creator.key().as_ref()],
        bump,
        constraint = global_config.creator_pubkey == creator.key()
                     @ LaceError::UnauthorizedCreator,
    )]
    pub global_config: Box<Account<'info, GlobalConfig>>,

    // ── Source vault ──────────────────────────────────────────────────────────

    /// OverflowVault PDA — holds residual fan-silo SOL from distribute_fees.
    /// Acts as the `payer` (signer) in the DAMM v2 swap CPI.
    #[account(
        mut,
        seeds = [OverflowVault::SEED_PREFIX, global_config.key().as_ref()],
        bump  = global_config.overflow_vault_bump,
    )]
    pub overflow_vault: Box<Account<'info, OverflowVault>>,

    // ── WSOL accounts ─────────────────────────────────────────────────────────

    /// Native SOL mint.
    #[account(address = spl_token::native_mint::ID @ LaceError::InvalidPool)]
    pub wsol_mint: Box<Account<'info, Mint>>,

    /// Wrapped SOL ATA owned by the overflow_vault PDA.
    /// Created on first call (`init_if_needed`).
    #[account(
        init_if_needed,
        payer                           = creator,
        associated_token::mint          = wsol_mint,
        associated_token::authority     = overflow_vault,
        associated_token::token_program = token_program,
    )]
    pub overflow_wsol_ata: Box<Account<'info, TokenAccount>>,

    // ── Creator token accounts ────────────────────────────────────────────────

    /// The Bags.fm creator's SPL token mint — the asset being purchased.
    pub creator_token_mint: Box<Account<'info, Mint>>,

    /// Community Reward Vault: PDA token account that receives all bought
    /// creator tokens.
    #[account(
        init_if_needed,
        payer        = creator,
        seeds        = [CommunityRewardVault::SEED_PREFIX, global_config.key().as_ref()],
        bump,
        token::mint      = creator_token_mint,
        token::authority = global_config,
    )]
    pub community_reward_vault: Box<Account<'info, TokenAccount>>,

    // ── Meteora DAMM v2 pool accounts ─────────────────────────────────────────
    //
    // These accounts are validated by the cp-amm program during CPI.
    // `address` constraint on damm_program prevents arbitrary CPI substitution.

    /// cp-amm Pool state account for the WSOL/Creator-Token pair.
    /// Mutable: fee accumulators and reserves are updated on swap.
    ///
    /// The client must derive this from:
    ///   `derivePoolAddress(config, tokenAMint, tokenBMint)` (cp-amm-sdk pda.ts)
    ///
    /// CHECK: validated by cp-amm during CPI.
    #[account(mut)]
    pub damm_pool: UncheckedAccount<'info>,

    /// Fixed pool authority PDA of the cp-amm program.
    /// Derived off-chain: `derivePoolAuthority()` from cp-amm-sdk.
    ///
    /// CHECK: validated by cp-amm during CPI (address constraint inside cp-amm).
    pub damm_pool_authority: UncheckedAccount<'info>,

    /// Pool's token A reserve token account. Mutable.
    /// Derive off-chain: `deriveTokenVaultAddress(tokenAMint, pool)`.
    ///
    /// CHECK: validated by cp-amm during CPI.
    #[account(mut)]
    pub token_a_vault: UncheckedAccount<'info>,

    /// Pool's token B reserve token account. Mutable.
    /// Derive off-chain: `deriveTokenVaultAddress(tokenBMint, pool)`.
    ///
    /// CHECK: validated by cp-amm during CPI.
    #[account(mut)]
    pub token_b_vault: UncheckedAccount<'info>,

    /// Mint of token A in this pool (WSOL or creator token — canonical order).
    ///
    /// CHECK: validated by cp-amm + cross-checked in handler body.
    pub token_a_mint: UncheckedAccount<'info>,

    /// Mint of token B in this pool (creator token or WSOL — canonical order).
    ///
    /// CHECK: validated by cp-amm + cross-checked in handler body.
    pub token_b_mint: UncheckedAccount<'info>,

    /// Event authority PDA of the cp-amm program (required by #[event_cpi]).
    /// Derived off-chain: `PublicKey.findProgramAddress([b"__event_authority"], DAMM_PROGRAM_ID)`
    ///
    /// CHECK: validated by cp-amm during CPI.
    pub damm_event_authority: UncheckedAccount<'info>,

    /// The Meteora DAMM v2 program.
    /// `address` constraint prevents arbitrary CPI substitution.
    ///
    /// CHECK: address-constrained to DAMM_PROGRAM_ID.
    #[account(address = DAMM_PROGRAM_ID @ LaceError::InvalidPool)]
    pub damm_program: UncheckedAccount<'info>,

    // ── System / SPL accounts ─────────────────────────────────────────────────

    /// SPL Token program — used for sync_native and as token programs in DAMM.
    pub token_program: Program<'info, Token>,

    /// Associated Token Program — required by init_if_needed ATA constraints.
    pub associated_token_program: Program<'info, AssociatedToken>,

    /// System Program — required by init_if_needed account creation.
    pub system_program: Program<'info, System>,
}
