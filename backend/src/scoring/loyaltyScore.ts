/**
 * L-ACE Loyalty Scoring Engine
 *
 * Formula:
 *   finalScore = baseScore × holdMultiplier × socialMultiplier
 *
 * Component breakdown:
 *
 *   baseScore        = current on-chain token balance (raw units)
 *                      fetched from Helius DAS API (getTokenAccounts)
 *
 *   holdMultiplier   = how long the wallet has held the token
 *                        > 30 days  →  2.0×
 *                        > 14 days  →  1.5×
 *                        ≤ 14 days  →  1.0×
 *
 *   socialMultiplier = X (Twitter) engagement (see xApiCheck.ts)
 *                        no handle / ineligible       →  1.0×
 *                        ticker in bio                →  1.5×
 *                        recent engagement            →  1.2×
 *                        both                         →  1.8× (stacked)
 *                        anti-spam gate failure       →  1.0× (forced)
 *
 * The function also:
 *   - Caches the result in `wallet_mints.loyalty_score`
 *   - Updates `wallet_mints.current_balance` with the live on-chain balance
 */

import axios from 'axios';
import { config } from '../config';
import { pool } from '../db/client';
import { getSocialMultiplier } from '../social/xApiCheck';
import type { LoyaltyScoreBreakdown } from '../types';

const LAMPORTS_PER_SOL = 1_000_000_000;

// ── Helius DAS: fetch current token balance ───────────────────────────────────

interface TokenAccountInfo {
  amount: string;
  decimals: number;
}

/**
 * Fetch the wallet's current balance for a specific mint via Helius DAS.
 * Returns raw token units (as a number — safe for mints where balance < 2^53).
 * Returns 0 if the wallet holds no tokens of this mint.
 */
async function fetchTokenBalance(
  walletAddress: string,
  mint: string,
): Promise<number> {
  const url = `${config.heliusRpcUrl}/?api-key=${config.heliusApiKey}`;

  const { data } = await axios.post<{
    result: { token_accounts: TokenAccountInfo[] };
  }>(url, {
    jsonrpc: '2.0',
    id: 'get-token-balance',
    method: 'getTokenAccounts',
    params: {
      page: 1,
      limit: 10,
      displayOptions: {},
      mint,
      owner: walletAddress,
    },
  });

  const accounts = data.result?.token_accounts ?? [];
  return accounts.reduce((sum, a) => sum + Number(a.amount), 0);
}

// ── Hold-time multiplier ──────────────────────────────────────────────────────

function holdMultiplierFor(firstPurchaseAt: Date | null): { days: number; multiplier: number } {
  if (!firstPurchaseAt) return { days: 0, multiplier: 1.0 };

  const now = Date.now();
  const days = (now - firstPurchaseAt.getTime()) / (1000 * 60 * 60 * 24);

  let multiplier: number;
  if (days > 30) {
    multiplier = config.holdMultiplier30d;
  } else if (days > 14) {
    multiplier = config.holdMultiplier14d;
  } else {
    multiplier = 1.0;
  }

  return { days: Math.floor(days), multiplier };
}

// ── Main scoring function ─────────────────────────────────────────────────────

/**
 * Calculate (and cache) the loyalty score for a single wallet × mint pair.
 *
 * Idempotent: safe to call multiple times; the DB row is overwritten with
 * the freshest calculation on every call.
 */
export async function calculateLoyaltyScore(
  walletAddress: string,
  tokenMint: string,
): Promise<LoyaltyScoreBreakdown> {
  // ── 1. Fetch wallet_mint row for hold-time and OG status ──────────────────
  const wmRows = await pool.query<{
    first_purchase_at: Date | null;
    is_virtual_og: boolean;
  }>(
    `SELECT first_purchase_at, is_virtual_og
     FROM wallet_mints
     WHERE wallet_address = $1 AND mint = $2`,
    [walletAddress, tokenMint],
  );

  const wm = wmRows.rows[0] ?? { first_purchase_at: null, is_virtual_og: false };

  // ── 2. Fetch current on-chain balance (base score) ────────────────────────
  const baseScore = await fetchTokenBalance(walletAddress, tokenMint);

  // ── 3. Hold-time multiplier ───────────────────────────────────────────────
  const { days: holdDays, multiplier: holdMultiplier } = holdMultiplierFor(
    wm.first_purchase_at,
  );

  // ── 4. Social multiplier ──────────────────────────────────────────────────
  // Fetch token ticker for the bio check.
  const tickerRows = await pool.query<{ ticker: string | null }>(
    `SELECT ticker FROM token_mints WHERE mint = $1`,
    [tokenMint],
  );
  const ticker = tickerRows.rows[0]?.ticker ?? tokenMint.slice(0, 6);

  const social = await getSocialMultiplier(walletAddress, ticker);
  const socialMultiplier = social.multiplier;

  // ── 5. Final score ────────────────────────────────────────────────────────
  const finalScore = baseScore * holdMultiplier * socialMultiplier;

  // ── 6. Persist to DB (cache) ──────────────────────────────────────────────
  await pool.query(
    `UPDATE wallet_mints
     SET current_balance     = $1,
         loyalty_score       = $2,
         score_calculated_at = NOW(),
         updated_at          = NOW()
     WHERE wallet_address = $3 AND mint = $4`,
    [baseScore, finalScore, walletAddress, tokenMint],
  );

  return {
    walletAddress,
    mint: tokenMint,
    baseScore,
    holdDays,
    holdMultiplier,
    socialMultiplier,
    finalScore,
    isVirtualOg: wm.is_virtual_og,
  };
}

/**
 * Recalculate loyalty scores for all wallets that hold a given mint.
 * Runs in batches to avoid overwhelming the Helius rate limit.
 */
export async function recalculateAllScores(
  mint: string,
  batchSize = 50,
): Promise<void> {
  const wallets = await pool.query<{ wallet_address: string }>(
    `SELECT wallet_address FROM wallet_mints WHERE mint = $1`,
    [mint],
  );

  const addresses = wallets.rows.map((r) => r.wallet_address);
  console.log(`[scoring] Recalculating scores for ${addresses.length} wallets (mint=${mint})`);

  for (let i = 0; i < addresses.length; i += batchSize) {
    const batch = addresses.slice(i, i + batchSize);
    await Promise.all(
      batch.map((addr) =>
        calculateLoyaltyScore(addr, mint).catch((err) =>
          console.error(`[scoring] Failed for ${addr}:`, err),
        ),
      ),
    );
    // Small delay between batches to respect Helius rate limits.
    if (i + batchSize < addresses.length) {
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  console.log(`[scoring] Done recalculating scores for mint=${mint}`);
}
