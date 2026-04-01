/**
 * Fetch Top-N Whale Wallets for the Stability Silo
 *
 * Strategy:
 *   1. Pull all token holders from the Helius DAS getTokenAccounts API
 *      (paginated).
 *   2. Join with DB scores so whales with high loyalty scores are ranked higher
 *      (optional secondary sort — primary sort is token balance).
 *   3. Return the top N wallets with their token balances as `whale_shares`
 *      for the distribute_fees on-chain call.
 */

import axios from 'axios';
import { config } from '../config';
import { pool } from '../db/client';
import type { WhaleEntry } from '../types';

const HELIUS_DAS_URL = `${config.heliusRpcUrl}/?api-key=${config.heliusApiKey}`;

interface DASTokenAccount {
  address: string;
  mint: string;
  owner: string;
  amount: string;
  decimals: number;
}

interface DASTokenAccountsResponse {
  result: {
    total: number;
    limit: number;
    cursor?: string;
    token_accounts: DASTokenAccount[];
  };
}

/**
 * Page through all token accounts for a mint using Helius DAS.
 * Returns every holder with their raw balance.
 */
async function getAllHolders(mint: string): Promise<DASTokenAccount[]> {
  const allAccounts: DASTokenAccount[] = [];
  let cursor: string | undefined;

  do {
    const { data } = await axios.post<DASTokenAccountsResponse>(
      HELIUS_DAS_URL,
      {
        jsonrpc: '2.0',
        id: 'get-token-accounts',
        method: 'getTokenAccounts',
        params: {
          page: 1,          // cursor-based; page param ignored when cursor is set
          limit: 1000,
          cursor,
          displayOptions: {},
          mint,
        },
      },
    );

    const accounts = data.result?.token_accounts ?? [];
    allAccounts.push(...accounts);
    cursor = data.result?.cursor;

    // Small rate-limit buffer between pages.
    if (cursor) await new Promise((r) => setTimeout(r, 100));
  } while (cursor);

  return allAccounts;
}

/**
 * Return the top `count` whale wallets for a mint, sorted by token balance
 * descending.  DB loyalty scores are merged in for display/auditing purposes
 * but the on-chain whale_shares are raw token balances (the contract uses
 * them for pro-rata calculation).
 */
export async function fetchTopWhales(
  mint: string,
  count = config.topWhalesCount,
): Promise<WhaleEntry[]> {
  console.log(`[whales] Fetching all holders for mint=${mint}…`);
  const holders = await getAllHolders(mint);

  // Filter out zero-balance accounts.
  const nonZero = holders.filter((h) => BigInt(h.amount) > 0n);

  // Sort by balance descending, take top N.
  nonZero.sort((a, b) => {
    const diff = BigInt(b.amount) - BigInt(a.amount);
    return diff > 0n ? 1 : diff < 0n ? -1 : 0;
  });

  const topHolders = nonZero.slice(0, count);

  // Fetch cached loyalty scores from DB for enrichment.
  const addresses = topHolders.map((h) => h.owner);
  const scores = await pool.query<{ wallet_address: string; loyalty_score: string | null }>(
    `SELECT wallet_address, loyalty_score
     FROM wallet_mints
     WHERE mint = $1 AND wallet_address = ANY($2)`,
    [mint, addresses],
  );

  const scoreMap = new Map(scores.rows.map((r) => [r.wallet_address, Number(r.loyalty_score ?? 0)]));

  const whales: WhaleEntry[] = topHolders.map((h) => ({
    walletAddress: h.owner,
    tokenBalance: BigInt(h.amount),
    loyaltyScore: scoreMap.get(h.owner) ?? 0,
  }));

  console.log(`[whales] Found ${whales.length} whales for mint=${mint}`);
  return whales;
}
