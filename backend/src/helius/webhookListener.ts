/**
 * Helius Webhook Listener — VIRTUAL_OG Tracker
 *
 * Registers an Express POST route that Helius calls for every transaction
 * matching our address filter (set to BAGS_FM_PROGRAM_ID in the Helius dashboard).
 *
 * Two transaction types are handled:
 *
 *   1. initialize_virtual_pool
 *      Detected by Anchor discriminator match on an instruction that targets
 *      BAGS_FM_PROGRAM_ID.  Records the mint, pool address, and opening
 *      timestamp in `token_mints`.
 *
 *   2. Buy transaction (before the 5 SOL OG window closes)
 *      Detected by native SOL inflow to the pool + token outflow to user.
 *      Tags the buyer wallet as VIRTUAL_OG in `wallet_mints` if the
 *      cumulative_buy_sol for this mint is still < OG_WINDOW_SOL.
 *
 * Idempotency:
 *   Every processed tx signature is written to `processed_signatures`.
 *   A duplicate webhook delivery is silently ignored.
 *
 * Security:
 *   The `Authorization` header sent by Helius is compared against
 *   HELIUS_WEBHOOK_SECRET before any processing begins.
 */

import { Router, Request, Response } from 'express';
import bs58 from 'bs58';
import { config } from '../config';
import { pool, withTransaction, markSignatureProcessed, ensureWallet } from '../db/client';
import type { HeliusEnhancedTransaction, HeliusInstruction } from '../types';

export const webhookRouter = Router();

// ── Discriminator helpers ─────────────────────────────────────────────────────

/**
 * Decode base58 instruction data and compare the first 8 bytes to a known
 * Anchor discriminator.
 */
export function matchesDiscriminator(
  data: string,
  discriminator: Buffer,
): boolean {
  try {
    const decoded = Buffer.from(bs58.decode(data));
    return decoded.length >= 8 && decoded.subarray(0, 8).equals(discriminator);
  } catch {
    return false;
  }
}

/**
 * Walk a flat instruction list (including inner instructions) and return
 * the first instruction whose programId and discriminator match.
 */
export function findInstruction(
  instructions: HeliusInstruction[] | null | undefined,
  programId: string,
  discriminator: Buffer,
): HeliusInstruction | undefined {
  if (!instructions) return undefined;
  for (const ix of instructions) {
    if (ix.programId === programId && matchesDiscriminator(ix.data, discriminator)) {
      return ix;
    }
    const inner = findInstruction(ix.innerInstructions, programId, discriminator);
    if (inner) return inner;
  }
  return undefined;
}

// ── Handler: initialize_virtual_pool ─────────────────────────────────────────

/**
 * Persist a new token_mint row when Bags.fm initialises a virtual pool.
 *
 * The instruction accounts layout (from the Bags.fm IDL, filled in via .env):
 *   accounts[0] = creator wallet
 *   accounts[1] = mint address
 *   accounts[2] = virtual pool PDA
 *   (indices are provided as a comment; adjust once the real IDL is available)
 */
export async function handleInitializeVirtualPool(
  tx: HeliusEnhancedTransaction,
  ix: HeliusInstruction,
): Promise<void> {
  // Account indices — update these once the real Bags.fm IDL is confirmed.
  const creatorWallet = ix.accounts[0] ?? tx.feePayer;
  const mintAddress   = ix.accounts[1];
  const poolAddress   = ix.accounts[2];

  if (!mintAddress) {
    console.warn('[webhook] initialize_virtual_pool: no mint in accounts, skipping');
    return;
  }

  await pool.query(
    `INSERT INTO token_mints
       (mint, creator_wallet, virtual_pool_address, virtual_pool_opened_at)
     VALUES ($1, $2, $3, to_timestamp($4))
     ON CONFLICT (mint) DO UPDATE
       SET virtual_pool_address   = EXCLUDED.virtual_pool_address,
           virtual_pool_opened_at = EXCLUDED.virtual_pool_opened_at`,
    [mintAddress, creatorWallet, poolAddress ?? null, tx.timestamp],
  );

  console.log(
    `[webhook] New virtual pool: mint=${mintAddress} creator=${creatorWallet} ts=${tx.timestamp}`,
  );
}

// ── Handler: Buy transaction ──────────────────────────────────────────────────

/**
 * Process a buy transaction against an open OG window.
 *
 * A "buy" is identified by:
 *   - A native SOL transfer FROM the feePayer TO the pool address.
 *   - A token transfer TO the feePayer FOR the token mint associated with that pool.
 *
 * If cumulative_buy_sol for this mint is still < OG_WINDOW_SOL, the buyer
 * is tagged VIRTUAL_OG and the raw buy is recorded in buy_transactions.
 */
export async function handleBuyTransaction(
  tx: HeliusEnhancedTransaction,
): Promise<void> {
  // Find a token transfer where the feePayer received tokens (the buy).
  const tokenIn = tx.tokenTransfers.find(
    (t) => t.toUserAccount === tx.feePayer && t.tokenAmount > 0,
  );
  if (!tokenIn) return; // not a token purchase we care about

  const mint = tokenIn.mint;

  // Find the corresponding SOL outflow from the buyer.
  const solOut = tx.nativeTransfers.find(
    (t) => t.fromUserAccount === tx.feePayer && t.amount > 0,
  );
  const solAmountLamports = solOut?.amount ?? 0;
  const solAmountSol = solAmountLamports / 1e9;

  await withTransaction(async (client) => {
    // Load the mint row — skip if we haven't seen its initialize_virtual_pool yet.
    const mintRows = await client.query<{
      og_window_closed: boolean;
      cumulative_buy_sol: string;
    }>(
      `SELECT og_window_closed, cumulative_buy_sol
       FROM token_mints
       WHERE mint = $1
       FOR UPDATE`,
      [mint],
    );

    if (mintRows.rowCount === 0) return; // not a tracked mint
    const mintRow = mintRows.rows[0]!;
    if (mintRow.og_window_closed) return; // OG window already closed

    const cumulativeSol = parseFloat(mintRow.cumulative_buy_sol) + solAmountSol;
    const isInOgWindow = cumulativeSol <= config.ogWindowSol;
    const windowNowClosed = cumulativeSol >= config.ogWindowSol;

    // Upsert buyer wallet.
    await client.query(
      `INSERT INTO wallets (wallet_address) VALUES ($1) ON CONFLICT DO NOTHING`,
      [tx.feePayer],
    );

    // Record the raw buy transaction.
    await client.query(
      `INSERT INTO buy_transactions
         (signature, wallet_address, mint, sol_amount, token_amount, slot,
          block_time, is_og_window)
       VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7), $8)
       ON CONFLICT (signature) DO NOTHING`,
      [
        tx.signature,
        tx.feePayer,
        mint,
        solAmountSol,
        tokenIn.tokenAmount,
        tx.slot,
        tx.timestamp,
        isInOgWindow,
      ],
    );

    // Upsert wallet_mints — set first_purchase_at on first insert.
    await client.query(
      `INSERT INTO wallet_mints
         (wallet_address, mint, is_virtual_og, og_tagged_at, first_purchase_at, last_purchase_at)
       VALUES ($1, $2, $3, $4, to_timestamp($5), to_timestamp($5))
       ON CONFLICT (wallet_address, mint) DO UPDATE
         SET last_purchase_at = to_timestamp($5),
             is_virtual_og = wallet_mints.is_virtual_og OR $3,
             og_tagged_at = CASE
               WHEN NOT wallet_mints.is_virtual_og AND $3 THEN to_timestamp($5)
               ELSE wallet_mints.og_tagged_at
             END`,
      [
        tx.feePayer,
        mint,
        isInOgWindow,
        isInOgWindow ? new Date(tx.timestamp * 1000).toISOString() : null,
        tx.timestamp,
      ],
    );

    // Update cumulative SOL and close the window if threshold reached.
    await client.query(
      `UPDATE token_mints
       SET cumulative_buy_sol = $1,
           og_window_closed   = $2
       WHERE mint = $3`,
      [cumulativeSol, windowNowClosed, mint],
    );

    if (isInOgWindow) {
      console.log(
        `[webhook] OG tagged: wallet=${tx.feePayer} mint=${mint} ` +
        `cumSOL=${cumulativeSol.toFixed(4)}/${config.ogWindowSol}`,
      );
    }
    if (windowNowClosed) {
      console.log(`[webhook] OG window CLOSED for mint=${mint} at ${cumulativeSol.toFixed(4)} SOL`);
    }
  });
}

// ── Main webhook route ────────────────────────────────────────────────────────

webhookRouter.post('/helius', async (req: Request, res: Response) => {
  // ── 1. Verify Helius webhook secret ──────────────────────────────────────
  const authHeader = req.headers['authorization'];
  if (authHeader !== config.heliusWebhookSecret) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  // Helius sends an array of enhanced transactions per webhook call.
  const transactions: HeliusEnhancedTransaction[] = Array.isArray(req.body)
    ? req.body
    : [req.body];

  // Acknowledge immediately — Helius expects a fast 200 response.
  res.status(200).json({ received: transactions.length });

  // ── 2. Process each transaction asynchronously ────────────────────────────
  for (const tx of transactions) {
    if (!tx.signature) continue;

    // Idempotency: skip if already processed.
    const isNew = await markSignatureProcessed(tx.signature);
    if (!isNew) continue;

    // Skip failed transactions.
    if (tx.transactionError !== null) continue;

    try {
      // Check for initialize_virtual_pool.
      const initIx = findInstruction(
        tx.instructions,
        config.bagsFmProgramId,
        config.discriminators.initializeVirtualPool as unknown as Buffer,
      );
      if (initIx) {
        await handleInitializeVirtualPool(tx, initIx);
        continue; // init tx won't also be a buy
      }

      // Check for a buy event.
      await handleBuyTransaction(tx);
    } catch (err) {
      console.error(`[webhook] Error processing ${tx.signature}:`, err);
    }
  }
});
