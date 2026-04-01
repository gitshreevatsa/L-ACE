/**
 * Meteora DAMM v2 Quote Helper
 *
 * Uses the @meteora-ag/cp-amm-sdk to fetch a swap quote for:
 *   WSOL (input) → Creator Token (output)
 *
 * Bags.fm tokens graduate from the DBC bonding curve onto a DAMM v2
 * (cp-amm) constant-product pool — not DLMM.
 *
 * Returns `minAmountOut` with the configured slippage applied so the
 * coordinator can pass it safely to trigger_buyback.
 */

import { Connection, PublicKey } from '@solana/web3.js';
import BN from 'bn.js';
import { CpAmm } from '@meteora-ag/cp-amm-sdk';
import { config } from '../config';

const WSOL_MINT = new PublicKey('So11111111111111111111111111111111111111112');

const connection = new Connection(config.solanaRpcUrl, 'confirmed');
const cpAmm = new CpAmm(connection);

export interface MeteoraQuoteResult {
  /** Expected output tokens (before slippage deduction) */
  outAmount: bigint;
  /** Minimum accepted output after slippage (passed to trigger_buyback) */
  minAmountOut: bigint;
  /** Price impact as a percentage (e.g. 0.5 = 0.5%) */
  priceImpactPct: number;
}

/**
 * Fetch a swap quote from Meteora DAMM v2 (cp-amm).
 *
 * @param poolAddress - On-chain address of the cp-amm Pool account
 * @param inLamports  - Amount of WSOL (lamports) being swapped
 * @param slippageBps - Allowed slippage in basis points (default from config)
 */
export async function getMeteoraQuote(
  poolAddress: string,
  inLamports: bigint,
  slippageBps = config.slippageBps,
): Promise<MeteoraQuoteResult> {
  const poolPubkey = new PublicKey(poolAddress);
  const poolState = await cpAmm.fetchPoolState(poolPubkey);

  // Resolve current slot and block time — required by getQuote for fee calculations.
  const slot = await connection.getSlot('confirmed');
  const blockTime = await connection.getBlockTime(slot);
  if (blockTime === null) throw new Error('Could not fetch block time from RPC');

  // Determine which pool token is WSOL (token A or token B).
  // DAMM v2 stores tokens in canonical order; WSOL may be either side.
  const isTokenAWsol = poolState.tokenAMint.equals(WSOL_MINT);
  const creatorTokenMint = isTokenAWsol ? poolState.tokenBMint : poolState.tokenAMint;

  // Fetch creator token decimals from on-chain mint account.
  const mintInfo = await connection.getParsedAccountInfo(creatorTokenMint);
  const creatorDecimals: number =
    (mintInfo.value?.data as { parsed?: { info?: { decimals?: number } } })
      ?.parsed?.info?.decimals ?? 6;

  const tokenADecimal = isTokenAWsol ? 9 : creatorDecimals;
  const tokenBDecimal = isTokenAWsol ? creatorDecimals : 9;

  // Convert slippage from basis points to percentage (100 bps = 1%).
  const slippagePct = slippageBps / 100;

  const quote = cpAmm.getQuote({
    inAmount: new BN(inLamports.toString()),
    inputTokenMint: WSOL_MINT,
    slippage: slippagePct,
    poolState,
    currentTime: blockTime,
    currentSlot: slot,
    tokenADecimal,
    tokenBDecimal,
    hasReferral: false,
  });

  const outAmount = BigInt(quote.swapOutAmount.toString());
  const minAmountOut = BigInt(quote.minSwapOutAmount.toString());
  const priceImpactPct = Number(quote.priceImpact);

  return { outAmount, minAmountOut, priceImpactPct };
}
