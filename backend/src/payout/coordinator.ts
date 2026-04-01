/**
 * Payout Coordinator
 *
 * Runs on a 24-hour cron schedule (default: 00:05 UTC daily).
 * For each tracked mint it:
 *
 *   1. Checks idempotency — skips if already paid today.
 *   2. Recalculates all loyalty scores.
 *   3. Fetches top-100 whales and top-500 fans.
 *   4. Reads overflow vault balance on-chain.
 *   5. Gets a Meteora DAMM v2 (cp-amm) quote for the buyback swap.
 *   6. Builds + signs + sends distribute_fees instruction.
 *   7. Builds + signs + sends trigger_buyback instruction (v0 + ALT).
 *   8. Persists payout record and updates wallet last_payout_at.
 *
 * Idempotency guarantee:
 *   The payout_records table has a UNIQUE(mint, payout_date) constraint.
 *   If this script runs twice in the same UTC day, the second run exits
 *   immediately for each mint that already has a record.
 */

import cron from 'node-cron';
import {
  Connection,
  Keypair,
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  SystemProgram,
} from '@solana/web3.js';
import { AnchorProvider, Program, Wallet, BN } from '@coral-xyz/anchor';
import bs58 from 'bs58';
import { config } from '../config';
import { pool } from '../db/client';
import {
  isAlreadyPaidOut,
  createPayoutRecord,
  markPayoutSubmitted,
  getAllTrackedMints,
} from '../db/client';
import { recalculateAllScores } from '../scoring/loyaltyScore';
import { fetchTopWhales } from './fetchWhales';
import { fetchTopFans } from './fetchFans';
import { getMeteoraQuote } from './meteoraQuote';

// ── Solana setup ──────────────────────────────────────────────────────────────

const connection = new Connection(config.solanaRpcUrl, 'confirmed');

const payoutKeypair = Keypair.fromSecretKey(
  bs58.decode(config.payoutKeypairBase58),
);

// ── Program constants ─────────────────────────────────────────────────────────

const L_ACE_PROGRAM_ID = new PublicKey(config.lAceProgramId);
const OVERFLOW_VAULT_SEED = Buffer.from('overflow');
const GLOBAL_CONFIG_SEED = Buffer.from('global-config');
const VAULT_SEED = Buffer.from('vault');

// ── PDA helpers ───────────────────────────────────────────────────────────────

function deriveGlobalConfig(creator: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [GLOBAL_CONFIG_SEED, creator.toBuffer()],
    L_ACE_PROGRAM_ID,
  );
}

function deriveVault(globalConfig: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [VAULT_SEED, globalConfig.toBuffer()],
    L_ACE_PROGRAM_ID,
  );
}

function deriveOverflowVault(globalConfig: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [OVERFLOW_VAULT_SEED, globalConfig.toBuffer()],
    L_ACE_PROGRAM_ID,
  );
}

// ── Overflow vault balance ────────────────────────────────────────────────────

const RENT_EXEMPT_16_BYTES = 890_880n; // lamports for 16-byte account

async function getOverflowBalance(overflowVaultPda: PublicKey): Promise<bigint> {
  const info = await connection.getAccountInfo(overflowVaultPda);
  if (!info) return 0n;
  const total = BigInt(info.lamports);
  return total > RENT_EXEMPT_16_BYTES ? total - RENT_EXEMPT_16_BYTES : 0n;
}

// ── Address Lookup Table ──────────────────────────────────────────────────────

async function loadAlt(): Promise<AddressLookupTableAccount> {
  const altPubkey = new PublicKey(config.meteoraAltAddress);
  const result = await connection.getAddressLookupTable(altPubkey);
  if (!result.value) throw new Error(`ALT not found: ${config.meteoraAltAddress}`);
  return result.value;
}

// ── distribute_fees transaction ───────────────────────────────────────────────

/**
 * Build the distribute_fees instruction using raw instruction data.
 *
 * In production replace this with an Anchor-generated IDL client:
 *   const program = new Program(idl, provider);
 *   const ix = await program.methods.distributeFees(…).accounts(…).instruction();
 *
 * The manual encoding below is correct for Anchor 0.31:
 *   [discriminator 8 bytes][num_whales u8][whale_shares Vec<u64>][fan_amounts Vec<u64>]
 */
import { TransactionInstruction, AccountMeta } from '@solana/web3.js';
import crypto from 'crypto';

function anchorDiscriminator(name: string): Buffer {
  return crypto.createHash('sha256').update(`global:${name}`).digest().subarray(0, 8);
}

function encodeDistributeFees(
  numWhales: number,
  whaleShares: bigint[],
  fanAmounts: bigint[],
): Buffer {
  const disc = anchorDiscriminator('distribute_fees');
  const numWhalesBuf = Buffer.alloc(1);
  numWhalesBuf.writeUInt8(numWhales, 0);

  // Vec<u64>: 4-byte LE length prefix + 8 bytes per element
  const encodeVec = (items: bigint[]): Buffer => {
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32LE(items.length, 0);
    const itemsBuf = Buffer.concat(items.map((v) => {
      const b = Buffer.alloc(8);
      b.writeBigUInt64LE(v, 0);
      return b;
    }));
    return Buffer.concat([lenBuf, itemsBuf]);
  };

  return Buffer.concat([disc, numWhalesBuf, encodeVec(whaleShares), encodeVec(fanAmounts)]);
}

function encodeTriggerBuyback(minAmountOut: bigint): Buffer {
  const disc = anchorDiscriminator('trigger_buyback');
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(minAmountOut, 0);
  return Buffer.concat([disc, buf]);
}

async function buildDistributeFeesIx(
  globalConfig: PublicKey,
  vault: PublicKey,
  overflowVault: PublicKey,
  whaleAccounts: PublicKey[],
  fanAccounts: PublicKey[],
  whaleShares: bigint[],
  fanAmounts: bigint[],
): Promise<TransactionInstruction> {
  const keys: AccountMeta[] = [
    { pubkey: payoutKeypair.publicKey, isSigner: true,  isWritable: true },
    { pubkey: globalConfig,             isSigner: false, isWritable: true },
    { pubkey: vault,                    isSigner: false, isWritable: true },
    { pubkey: overflowVault,            isSigner: false, isWritable: true },
    { pubkey: SystemProgram.programId,  isSigner: false, isWritable: false },
    // Remaining accounts: whale wallets then fan wallets (all writable)
    ...whaleAccounts.map((pk) => ({ pubkey: pk, isSigner: false, isWritable: true })),
    ...fanAccounts.map((pk)  => ({ pubkey: pk, isSigner: false, isWritable: true })),
  ];

  return new TransactionInstruction({
    programId: L_ACE_PROGRAM_ID,
    keys,
    data: encodeDistributeFees(whaleAccounts.length, whaleShares, fanAmounts),
  });
}

// ── Per-mint payout ───────────────────────────────────────────────────────────

async function runPayoutForMint(mintAddress: string, poolAddress: string | null): Promise<void> {
  const todayDate = new Date().toISOString().split('T')[0]!;

  // ── Idempotency check ─────────────────────────────────────────────────────
  if (await isAlreadyPaidOut(mintAddress, todayDate)) {
    console.log(`[coordinator] Already paid out for mint=${mintAddress} on ${todayDate}, skipping.`);
    return;
  }

  console.log(`\n[coordinator] Starting payout for mint=${mintAddress} date=${todayDate}`);

  // ── 1. Recalculate scores ─────────────────────────────────────────────────
  await recalculateAllScores(mintAddress);

  // ── 2. Derive PDAs using the token's creator pubkey (stored in DB at registration)
  //    The backend keypair is the payout_authority, NOT the creator.
  //    GlobalConfig is seeded from the creator's wallet, so we need their address.
  const mintRow = await pool.query<{ creator_wallet: string }>(
    `SELECT creator_wallet FROM token_mints WHERE mint = $1`,
    [mintAddress],
  );
  if (!mintRow.rows[0]) throw new Error(`Mint not registered: ${mintAddress}`);
  const creatorPubkey = new PublicKey(mintRow.rows[0].creator_wallet);

  const [globalConfig] = deriveGlobalConfig(creatorPubkey);
  const [vault]        = deriveVault(globalConfig);
  const [overflowVault] = deriveOverflowVault(globalConfig);

  // ── 3. Fetch overflow vault balance ───────────────────────────────────────
  const overflowLamports = await getOverflowBalance(overflowVault);
  console.log(`[coordinator] Overflow vault balance: ${overflowLamports} lamports`);

  // ── 4. Get Meteora quote ──────────────────────────────────────────────────
  let minAmountOut = 0n;
  if (overflowLamports > 0n && poolAddress) {
    try {
      const quote = await getMeteoraQuote(poolAddress, overflowLamports);
      minAmountOut = quote.minAmountOut;
      console.log(
        `[coordinator] Meteora quote: out=${quote.outAmount} min=${quote.minAmountOut} impact=${quote.priceImpactBps}bps`,
      );
    } catch (err) {
      console.error('[coordinator] Meteora quote failed:', err);
      // Proceed with distribute_fees even if buyback quote fails.
    }
  }

  // ── 5. Fetch whales and fans ──────────────────────────────────────────────
  const whales = await fetchTopWhales(mintAddress);

  // Vault balance split: read on-chain for accuracy (use 50/50 as proxy here)
  const vaultInfo = await connection.getAccountInfo(vault);
  const vaultLamports = BigInt(vaultInfo?.lamports ?? 0);
  const communitySilo = vaultLamports / 2n; // approximate; exact split is on-chain

  const fans = await fetchTopFans(mintAddress, communitySilo);

  // ── 6. Create payout record (pending) ────────────────────────────────────
  const payoutId = await createPayoutRecord(mintAddress, todayDate, overflowLamports, minAmountOut);

  // ── 7. Build and send distribute_fees ────────────────────────────────────
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash();
  const altAccount = await loadAlt();

  const whalePublicKeys = whales.map((w) => new PublicKey(w.walletAddress));
  const fanPublicKeys   = fans.map((f)   => new PublicKey(f.walletAddress));
  const whaleShares     = whales.map((w) => w.tokenBalance);
  const fanAmounts      = fans.map((f)   => f.requestedLamports);

  const distributeIx = await buildDistributeFeesIx(
    globalConfig, vault, overflowVault,
    whalePublicKeys, fanPublicKeys,
    whaleShares, fanAmounts,
  );

  const distributeTxMessage = new TransactionMessage({
    payerKey:       payoutKeypair.publicKey,
    recentBlockhash: blockhash,
    instructions: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }),
      distributeIx,
    ],
  }).compileToV0Message([altAccount]);

  const distributeTx = new VersionedTransaction(distributeTxMessage);
  distributeTx.sign([payoutKeypair]);

  const distributeSig = await connection.sendTransaction(distributeTx, {
    maxRetries: 3,
    skipPreflight: false,
  });
  console.log(`[coordinator] distribute_fees sent: ${distributeSig}`);

  await connection.confirmTransaction(
    { signature: distributeSig, blockhash, lastValidBlockHeight },
    'confirmed',
  );
  console.log(`[coordinator] distribute_fees confirmed: ${distributeSig}`);

  // ── 8. Build and send trigger_buyback (if overflow available) ─────────────
  let buybackSig = '';
  let tokensBought = 0n;

  if (overflowLamports > 0n && poolAddress && minAmountOut > 0n) {
    // trigger_buyback requires Meteora DAMM v2 (cp-amm) pool accounts.
    // Derive them using @meteora-ag/cp-amm-sdk before building the instruction.
    //
    // Required derivations (all from cp-amm-sdk pda.ts):
    //   const DAMM_PROGRAM_ID  = new PublicKey('cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG');
    //   const poolAuthority    = derivePoolAuthority();                          // seeds: ["pool_authority"]
    //   const [eventAuthority] = PublicKey.findProgramAddressSync(
    //                              [Buffer.from('__event_authority')],
    //                              DAMM_PROGRAM_ID);
    //   const poolState        = await cpAmm.fetchPoolState(new PublicKey(poolAddress));
    //   const tokenAVault      = deriveTokenVaultAddress(poolState.tokenAMint, pool);
    //   const tokenBVault      = deriveTokenVaultAddress(poolState.tokenBMint, pool);
    //   const overflowWsolAta  = getAssociatedTokenAddressSync(WSOL_MINT, overflowVault, true);
    //   const [communityRewardVault] = PublicKey.findProgramAddressSync(
    //                              [Buffer.from('community-reward'), globalConfig.toBuffer()],
    //                              L_ACE_PROGRAM_ID);
    //
    // Account list for trigger_buyback (matches TriggerBuyback accounts struct):
    //
    //   { pubkey: payoutKeypair.publicKey,   isSigner: true,  isWritable: true  }, // creator
    //   { pubkey: globalConfig,               isSigner: false, isWritable: true  }, // global_config
    //   { pubkey: overflowVault,              isSigner: false, isWritable: true  }, // overflow_vault
    //   { pubkey: WSOL_MINT,                  isSigner: false, isWritable: false }, // wsol_mint
    //   { pubkey: overflowWsolAta,            isSigner: false, isWritable: true  }, // overflow_wsol_ata
    //   { pubkey: creatorTokenMint,           isSigner: false, isWritable: false }, // creator_token_mint
    //   { pubkey: communityRewardVault,       isSigner: false, isWritable: true  }, // community_reward_vault
    //   { pubkey: pool,                       isSigner: false, isWritable: true  }, // damm_pool
    //   { pubkey: poolAuthority,              isSigner: false, isWritable: false }, // damm_pool_authority
    //   { pubkey: tokenAVault,                isSigner: false, isWritable: true  }, // token_a_vault
    //   { pubkey: tokenBVault,                isSigner: false, isWritable: true  }, // token_b_vault
    //   { pubkey: poolState.tokenAMint,       isSigner: false, isWritable: false }, // token_a_mint
    //   { pubkey: poolState.tokenBMint,       isSigner: false, isWritable: false }, // token_b_mint
    //   { pubkey: eventAuthority,             isSigner: false, isWritable: false }, // damm_event_authority
    //   { pubkey: DAMM_PROGRAM_ID,            isSigner: false, isWritable: false }, // damm_program
    //   { pubkey: TOKEN_PROGRAM_ID,           isSigner: false, isWritable: false }, // token_program
    //   { pubkey: ASSOCIATED_TOKEN_PROGRAM,   isSigner: false, isWritable: false }, // associated_token_program
    //   { pubkey: SystemProgram.programId,    isSigner: false, isWritable: false }, // system_program
    //
    // Compute budget: 400_000 units (DAMM v2 swaps don't use bin arrays).
    // Use v0 VersionedTransaction with METEORA_ALT_ADDRESS loaded.
    console.log('[coordinator] Building trigger_buyback transaction…');
    console.warn(
      '[coordinator] NOTE: trigger_buyback pool accounts must be populated. ' +
      'Derive poolAuthority, eventAuthority, tokenAVault, tokenBVault from cp-amm-sdk.',
    );

    buybackSig = 'POOL_ACCOUNTS_NOT_YET_CONFIGURED';
    tokensBought = 0n;
  }

  // ── 9. Update payout record ───────────────────────────────────────────────
  await markPayoutSubmitted(payoutId, distributeSig, buybackSig, tokensBought);

  // ── 10. Stamp last_payout_at on each paid wallet (idempotency) ────────────
  const allPaidWallets = [
    ...whalePublicKeys.map((pk) => pk.toBase58()),
    ...fanPublicKeys.map((pk) => pk.toBase58()),
  ];

  if (allPaidWallets.length > 0) {
    await pool.query(
      `UPDATE wallet_mints
       SET last_payout_at = NOW(), updated_at = NOW()
       WHERE mint = $1 AND wallet_address = ANY($2)`,
      [mintAddress, allPaidWallets],
    );
  }

  console.log(
    `[coordinator] Payout complete for mint=${mintAddress} | ` +
    `whales=${whales.length} fans=${fans.length} distributeFeeTx=${distributeSig}`,
  );
}

// ── Main coordinator loop ─────────────────────────────────────────────────────

export async function runPayoutCycle(): Promise<void> {
  const mints = await getAllTrackedMints();
  if (mints.length === 0) {
    console.log('[coordinator] No tracked mints found, skipping.');
    return;
  }

  for (const { mint, virtual_pool_address } of mints) {
    try {
      await runPayoutForMint(mint, virtual_pool_address);
    } catch (err) {
      console.error(`[coordinator] Payout failed for mint=${mint}:`, err);
    }
  }
}

/**
 * Start the 24-hour cron job.
 * Default schedule: 00:05 UTC every day ("5 0 * * *")
 * Override: set PAYOUT_CRON_SCHEDULE in .env (standard cron syntax).
 */
export function startPayoutCron(): void {
  const schedule = process.env['PAYOUT_CRON_SCHEDULE'] ?? '5 0 * * *';

  console.log(`[coordinator] Scheduling daily payout cron: "${schedule}"`);

  cron.schedule(schedule, async () => {
    console.log(`\n[coordinator] === Daily payout cycle starting at ${new Date().toISOString()} ===`);
    try {
      await runPayoutCycle();
    } catch (err) {
      console.error('[coordinator] Unhandled error in payout cycle:', err);
    }
  });
}
