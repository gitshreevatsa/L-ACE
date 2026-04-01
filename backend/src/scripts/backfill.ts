/**
 * Backfill script — replays historical on-chain transactions through the same
 * handler logic as the live webhook, using standard Solana RPC calls via the
 * configured Helius RPC endpoint (no dependency on api.helius.xyz).
 *
 * Usage:
 *   npm run backfill
 *   npm run backfill -- --mint <mint_address>
 *
 * Without --mint: walks all transactions for BAGS_FM_PROGRAM_ID.
 * With    --mint: looks up that mint's virtual_pool_address and walks it instead.
 */

import * as path from 'path';
import * as dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

import {
  Connection,
  PublicKey,
  ParsedTransactionWithMeta,
  ParsedInstruction,
  PartiallyDecodedInstruction,
} from '@solana/web3.js';
import { pool, markSignatureProcessed } from '../db/client';
import { config } from '../config';
import {
  findInstruction,
  handleInitializeVirtualPool,
  handleBuyTransaction,
} from '../helius/webhookListener';
import type {
  HeliusEnhancedTransaction,
  HeliusInstruction,
  HeliusNativeTransfer,
  HeliusTokenTransfer,
} from '../types';

// Use a dedicated backfill RPC (env override or public mainnet) to avoid
// consuming the Helius API key rate limit shared with the live backend.
const BACKFILL_RPC =
  process.env['BACKFILL_RPC_URL'] ??
  'https://api.mainnet-beta.solana.com';
const connection = new Connection(BACKFILL_RPC, 'confirmed');

// ── Retry wrapper for 429 / transient RPC errors ──────────────────────────────
async function withRetry<T>(fn: () => Promise<T>, label: string): Promise<T> {
  const delays = [2000, 5000, 10000, 20000, 30000];
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      const msg = (err as Error).message ?? '';
      const is429 = msg.includes('429') || msg.includes('Too Many Requests');
      if (is429 && attempt < delays.length) {
        const wait = delays[attempt]!;
        console.warn(`[backfill] 429 on ${label}, waiting ${wait / 1000}s (attempt ${attempt + 1})…`);
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      throw err;
    }
  }
  throw new Error(`[backfill] ${label} failed after all retries`);
}

// ── CLI arg parsing ───────────────────────────────────────────────────────────

function parseArgs(): { mint: string | null } {
  const args = process.argv.slice(2);
  const idx = args.indexOf('--mint');
  return { mint: idx !== -1 && args[idx + 1] ? args[idx + 1]! : null };
}

// ── Convert standard Solana RPC tx → HeliusEnhancedTransaction ───────────────
// The webhook handlers only need: feePayer, signature, slot, timestamp,
// transactionError, instructions (with programId + base58 data + accounts),
// nativeTransfers (from/to/amount), tokenTransfers (mint/owner/amount).

function convertInstruction(
  ix: ParsedInstruction | PartiallyDecodedInstruction,
  innerIxs: HeliusInstruction[],
): HeliusInstruction {
  if ('data' in ix) {
    // PartiallyDecodedInstruction — has raw base58 data, exactly what we need
    return {
      programId: ix.programId.toBase58(),
      accounts: ix.accounts.map((a) => a.toBase58()),
      data: ix.data,
      innerInstructions: innerIxs,
    };
  }
  // ParsedInstruction (system/token programs) — no raw data; handlers ignore these
  return {
    programId: ix.programId.toBase58(),
    accounts: [],
    data: '',
    innerInstructions: innerIxs,
  };
}

function toEnhancedTx(
  tx: ParsedTransactionWithMeta,
  signature: string,
): HeliusEnhancedTransaction {
  const accountKeys = tx.transaction.message.accountKeys;
  const feePayer = accountKeys[0]?.pubkey.toBase58() ?? '';
  const preBalances = tx.meta?.preBalances ?? [];
  const postBalances = tx.meta?.postBalances ?? [];

  // ── Instructions (top-level + inner) ─────────────────────────────────────
  const innerMap = new Map<number, HeliusInstruction[]>();
  for (const group of tx.meta?.innerInstructions ?? []) {
    innerMap.set(
      group.index,
      group.instructions.map((ix) => convertInstruction(ix as ParsedInstruction | PartiallyDecodedInstruction, [])),
    );
  }

  const instructions: HeliusInstruction[] = tx.transaction.message.instructions.map(
    (ix, i) => convertInstruction(ix as ParsedInstruction | PartiallyDecodedInstruction, innerMap.get(i) ?? []),
  );

  // ── Native transfers from SOL balance deltas ──────────────────────────────
  // We only need "from feePayer" for buy detection — balance[0] decrease = SOL out.
  const nativeTransfers: HeliusNativeTransfer[] = [];
  for (let i = 0; i < accountKeys.length; i++) {
    const pre = preBalances[i] ?? 0;
    const post = postBalances[i] ?? 0;
    if (pre > post) {
      nativeTransfers.push({
        fromUserAccount: accountKeys[i]!.pubkey.toBase58(),
        toUserAccount: '',   // destination not needed by handlers
        amount: pre - post,
      });
    }
  }

  // ── Token transfers from pre/post token balance deltas ────────────────────
  const tokenTransfers: HeliusTokenTransfer[] = [];
  const preTokenMap = new Map<number, { owner: string; mint: string; amount: number }>();

  for (const b of tx.meta?.preTokenBalances ?? []) {
    preTokenMap.set(b.accountIndex, {
      owner: b.owner ?? '',
      mint: b.mint,
      amount: Number(b.uiTokenAmount.amount),
    });
  }

  for (const b of tx.meta?.postTokenBalances ?? []) {
    const pre = preTokenMap.get(b.accountIndex);
    const postAmount = Number(b.uiTokenAmount.amount);
    const preAmount = pre?.amount ?? 0;
    const delta = postAmount - preAmount;

    if (delta > 0) {
      tokenTransfers.push({
        fromUserAccount: '',         // not needed by handlers
        toUserAccount: b.owner ?? '',
        fromTokenAccount: '',
        toTokenAccount: accountKeys[b.accountIndex]?.pubkey.toBase58() ?? '',
        tokenAmount: delta,
        mint: b.mint,
        tokenStandard: 'Fungible',
      });
    }
  }

  return {
    signature,
    slot: tx.slot,
    timestamp: tx.blockTime ?? 0,
    fee: tx.meta?.fee ?? 0,
    feePayer,
    description: '',
    type: '',
    source: '',
    nativeTransfers,
    tokenTransfers,
    instructions,
    transactionError: tx.meta?.err ?? null,
  };
}

// ── Resolve pool address from mint (for tokens not yet in DB) ─────────────────
// Scans the mint's own transaction history to find the initializeVirtualPool ix
// and extracts the pool address from its accounts array (index 2).

async function resolvePoolFromMint(mint: string): Promise<string | null> {
  console.log(`[backfill] Scanning mint=${mint} transactions to find virtual pool…`);
  const mintPubkey = new PublicKey(mint);
  let before: string | undefined;

  for (let page = 0; page < 20; page++) {
    const sigInfos = await withRetry(
      () => connection.getSignaturesForAddress(mintPubkey, { limit: 10, before }),
      'getSignaturesForAddress(mint)',
    );
    if (sigInfos.length === 0) break;

    const sigs = sigInfos.map((s) => s.signature);

    for (const sig of sigs) {
      const raw = await withRetry(
        () => connection.getParsedTransaction(sig, {
          maxSupportedTransactionVersion: 0,
          commitment: 'confirmed',
        }),
        'getParsedTransaction(mint)',
      );
      if (!raw || raw.meta?.err) { await new Promise((r) => setTimeout(r, 300)); continue; }
      const enhanced = toEnhancedTx(raw, sig);
      const initIx = findInstruction(
        enhanced.instructions,
        config.bagsFmProgramId,
        config.discriminators.initializeVirtualPool as unknown as Buffer,
      );
      if (initIx) {
        const poolAddr = initIx.accounts[2] ?? null;
        if (poolAddr) {
          console.log(`[backfill] Found virtual pool=${poolAddr} for mint=${mint}`);
          return poolAddr;
        }
      }
      await new Promise((r) => setTimeout(r, 300));
    }

    before = sigs[sigs.length - 1];
    await new Promise((r) => setTimeout(r, 500));
  }

  return null;
}

// ── Walk all transactions for a given address ─────────────────────────────────

async function walkAddress(address: string): Promise<void> {
  const pubkey = new PublicKey(address);
  let processed = 0;
  let skipped = 0;
  let errors = 0;
  let before: string | undefined;

  while (true) {
    // ── 1. Fetch next page of signatures ───────────────────────────────────
    const sigInfos = await withRetry(
      () => connection.getSignaturesForAddress(pubkey, { limit: 10, before }),
      'getSignaturesForAddress',
    );

    if (sigInfos.length === 0) {
      console.log('[backfill] No more signatures — done.');
      break;
    }

    const sigs = sigInfos.map((s) => s.signature);

    // ── 2 & 3. Fetch + process one transaction at a time ───────────────────
    for (const sig of sigs) {
      const raw = await withRetry(
        () => connection.getParsedTransaction(sig, {
          maxSupportedTransactionVersion: 0,
          commitment: 'confirmed',
        }),
        'getParsedTransaction',
      );
      await new Promise((r) => setTimeout(r, 300));

      if (!raw) { skipped++; continue; }

      const isNew = await markSignatureProcessed(sig);
      if (!isNew) { skipped++; continue; }

      if (raw.meta?.err !== null && raw.meta?.err !== undefined) {
        skipped++;
        continue;
      }

      const tx = toEnhancedTx(raw, sig);

      try {
        const initIx = findInstruction(
          tx.instructions,
          config.bagsFmProgramId,
          config.discriminators.initializeVirtualPool as unknown as Buffer,
        );
        if (initIx) {
          await handleInitializeVirtualPool(tx, initIx);
        } else {
          await handleBuyTransaction(tx);
        }
        processed++;
      } catch (err) {
        console.error(`[backfill] Error on ${sig}:`, (err as Error).message);
        errors++;
      }
    }

    console.log(
      `[backfill] +${sigs.length} sigs | processed ${processed} | skipped ${skipped} | errors ${errors}`,
    );

    before = sigs[sigs.length - 1];

    // Rate-limit buffer between pages
    await new Promise((r) => setTimeout(r, 1500));
  }

  console.log(
    `[backfill] Complete — processed ${processed}, skipped ${skipped}, errors ${errors}`,
  );
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const { mint } = parseArgs();

  let address: string;

  if (mint) {
    // Check DB first
    const row = await pool.query<{ virtual_pool_address: string | null }>(
      `SELECT virtual_pool_address FROM token_mints WHERE mint = $1`,
      [mint],
    );
    const poolAddr = row.rows[0]?.virtual_pool_address ?? null;

    if (poolAddr) {
      address = poolAddr;
      console.log(`[backfill] mint=${mint} pool=${address}`);
    } else {
      // Not in DB — scan mint's own txs to find the virtual pool, much cheaper
      // than scanning the entire program
      const resolved = await resolvePoolFromMint(mint);
      if (resolved) {
        address = resolved;
      } else {
        // Last resort: still nothing — process the single mint address directly
        // (will pick up any buys where the mint appears in token transfers)
        console.log(`[backfill] Could not resolve pool for mint=${mint}, walking mint address`);
        address = mint;
      }
    }
  } else {
    address = config.bagsFmProgramId;
    console.log(`[backfill] program=${address}`);
  }

  await walkAddress(address);

  await pool.end();
  process.exit(0);
}

main().catch((err) => {
  console.error('[backfill] Fatal:', err);
  pool.end().finally(() => process.exit(1));
});
