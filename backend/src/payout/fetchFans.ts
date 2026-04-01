/**
 * Fetch Top-N Fan Wallets for the Growth Silo
 *
 * Fans are ranked by their loyalty_score (base × hold × social), not raw
 * balance.  This rewards engaged, long-term community members over pure
 * holders.
 *
 * The `requestedLamports` for each fan is a pro-rata share of the community
 * silo.  The on-chain program caps each individual payout at 5% of the silo
 * total, so this value is the *requested* amount — the contract enforces the cap.
 *
 * Idempotency:
 *   Wallets whose last_payout_at is TODAY are excluded so re-runs within the
 *   same calendar day never re-queue the same wallets.
 */

import { config } from '../config';
import { pool } from '../db/client';
import type { FanEntry } from '../types';

/**
 * Fetch top `count` fans by loyalty score for a given mint.
 *
 * @param mint              - Token mint address
 * @param communitySiloLamports - Total lamports in the community silo for this round
 * @param count             - Number of fans to include (default from config)
 */
export async function fetchTopFans(
  mint: string,
  communitySiloLamports: bigint,
  count = config.topFansCount,
): Promise<FanEntry[]> {
  // Exclude wallets already paid today (idempotency guard).
  const todayDate = new Date().toISOString().split('T')[0]; // 'yyyy-mm-dd'

  const rows = await pool.query<{
    wallet_address: string;
    loyalty_score: string;
  }>(
    `SELECT wallet_address, loyalty_score
     FROM wallet_mints
     WHERE mint = $1
       AND loyalty_score IS NOT NULL
       AND loyalty_score > 0
       AND (last_payout_at IS NULL OR last_payout_at::date < $2::date)
     ORDER BY loyalty_score DESC
     LIMIT $3`,
    [mint, todayDate, count],
  );

  if (rows.rows.length === 0) return [];

  // Pro-rata: each fan's share of the community silo proportional to their
  // loyalty score relative to the total score of all selected fans.
  const totalScore = rows.rows.reduce((sum, r) => sum + Number(r.loyalty_score), 0);

  const fans: FanEntry[] = rows.rows.map((r) => {
    const scoreShare = totalScore > 0 ? Number(r.loyalty_score) / totalScore : 0;
    const requestedLamports = BigInt(
      Math.floor(Number(communitySiloLamports) * scoreShare),
    );
    return {
      walletAddress: r.wallet_address,
      loyaltyScore: Number(r.loyalty_score),
      requestedLamports,
    };
  });

  console.log(
    `[fans] Selected ${fans.length} fans for mint=${mint} | ` +
    `total silo: ${communitySiloLamports} lamports`,
  );

  return fans;
}
