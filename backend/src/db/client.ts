import { Pool, PoolClient } from 'pg';
import { config } from '../config';

// Single connection pool shared across the entire process.
export const pool = new Pool({
  connectionString: config.databaseUrl,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

pool.on('error', (err) => {
  console.error('[db] Unexpected pool error:', err.message);
});

// ── Convenience helpers ───────────────────────────────────────────────────────

/** Run a single parameterised query on a pooled connection. */
export async function query<T extends Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const { rows } = await pool.query<T>(sql, params);
  return rows;
}

/** Run multiple queries inside a single transaction. Rolls back on error. */
export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ── Domain-specific queries ───────────────────────────────────────────────────

/**
 * Upsert a wallet row — safe to call on every transaction we process.
 */
export async function ensureWallet(walletAddress: string): Promise<void> {
  await pool.query(
    `INSERT INTO wallets (wallet_address)
     VALUES ($1)
     ON CONFLICT (wallet_address) DO NOTHING`,
    [walletAddress],
  );
}

/**
 * Fetch all tracked mints (used by the payout coordinator to iterate over tokens).
 */
export async function getAllTrackedMints(): Promise<
  Array<{ mint: string; virtual_pool_address: string; ticker: string }>
> {
  return query(
    `SELECT mint, virtual_pool_address, ticker
     FROM token_mints
     WHERE virtual_pool_opened_at IS NOT NULL`,
  );
}

/**
 * Returns true if the payout for (mint, today) has already been submitted.
 * This is the idempotency guard — prevents double-paying on re-runs.
 */
export async function isAlreadyPaidOut(
  mint: string,
  payoutDate: string, // 'yyyy-mm-dd'
): Promise<boolean> {
  const rows = await query<{ id: number }>(
    `SELECT id FROM payout_records
     WHERE mint = $1
       AND payout_date = $2
       AND status IN ('submitted', 'confirmed')`,
    [mint, payoutDate],
  );
  return rows.length > 0;
}

/**
 * Insert a new payout record in 'pending' state.
 * Returns the auto-generated ID.
 */
export async function createPayoutRecord(
  mint: string,
  payoutDate: string,
  overflowLamports: bigint,
  minAmountOut: bigint,
): Promise<number> {
  const rows = await query<{ id: number }>(
    `INSERT INTO payout_records
       (mint, payout_date, overflow_lamports_swapped, min_amount_out, status)
     VALUES ($1, $2, $3, $4, 'pending')
     RETURNING id`,
    [mint, payoutDate, overflowLamports.toString(), minAmountOut.toString()],
  );
  return rows[0]!.id;
}

/**
 * Mark a payout record as submitted with the transaction signatures.
 */
export async function markPayoutSubmitted(
  id: number,
  distributeFeeTx: string,
  triggerBuybackTx: string,
  tokensBought: bigint,
): Promise<void> {
  await pool.query(
    `UPDATE payout_records
     SET status = 'submitted',
         distribute_fees_tx = $2,
         trigger_buyback_tx = $3,
         tokens_bought = $4
     WHERE id = $1`,
    [id, distributeFeeTx, triggerBuybackTx, tokensBought.toString()],
  );
}

/**
 * Record that we have processed a Helius webhook signature (idempotency).
 * Returns false if the signature was already processed.
 */
export async function markSignatureProcessed(signature: string): Promise<boolean> {
  const result = await pool.query(
    `INSERT INTO processed_signatures (signature)
     VALUES ($1)
     ON CONFLICT (signature) DO NOTHING`,
    [signature],
  );
  return (result.rowCount ?? 0) > 0;
}
