/**
 * REST API routes for the L-ACE frontend.
 *
 * GET /api/vault-stats?mint=   — live vault balance + strategy config
 * GET /api/loyalty?wallet=&mint= — per-wallet loyalty breakdown
 * GET /api/leaderboard?mint=   — top 10 by loyalty score
 * GET /api/buyback-history?mint= — overflow vault snapshots for chart
 */

import { Router } from 'express';
import { Connection, PublicKey } from '@solana/web3.js';
import { randomBytes, createHash } from 'crypto';
import { pool } from '../db/client';
import { config } from '../config';

// ── Solana connection + PDA helpers ───────────────────────────────────────────

const connection = new Connection(config.solanaRpcUrl, 'confirmed');
const L_ACE_PROGRAM_ID = new PublicKey(config.lAceProgramId);
const GLOBAL_CONFIG_SEED = Buffer.from('global-config');
const VAULT_SEED = Buffer.from('vault');
const OVERFLOW_VAULT_SEED = Buffer.from('overflow');
// Rent-exempt minimum for a 16-byte Anchor account (Vault / OverflowVault)
const RENT_EXEMPT_16 = 890_880;

function deriveGlobalConfig(creator: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [GLOBAL_CONFIG_SEED, creator.toBuffer()],
    L_ACE_PROGRAM_ID,
  )[0];
}

function deriveVault(globalConfig: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [VAULT_SEED, globalConfig.toBuffer()],
    L_ACE_PROGRAM_ID,
  )[0];
}

function deriveOverflowVault(globalConfig: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [OVERFLOW_VAULT_SEED, globalConfig.toBuffer()],
    L_ACE_PROGRAM_ID,
  )[0];
}

export const apiRouter = Router();

// ── /api/vault-stats ──────────────────────────────────────────────────────────

apiRouter.get('/vault-stats', async (req, res) => {
  const mint = req.query['mint'] as string | undefined;
  if (!mint) {
    res.status(400).json({ error: 'mint param required' });
    return;
  }

  try {
    // Look up creator wallet for this mint
    const mintRow = await pool.query<{ creator_wallet: string }>(
      `SELECT creator_wallet FROM token_mints WHERE mint = $1`,
      [mint],
    );

    // Pull payout aggregate from DB
    const payoutRow = await pool.query<{
      total_distributed: string;
      distribution_count: string;
    }>(
      `SELECT
         COALESCE(SUM(COALESCE(total_whale_lamports,0) + COALESCE(total_fan_lamports,0)), 0)::text AS total_distributed,
         COUNT(*)::text AS distribution_count
       FROM payout_records
       WHERE mint = $1 AND status = 'submitted'`,
      [mint],
    );

    const totalDistributed = payoutRow.rows[0]?.total_distributed ?? '0';
    const distributionCount = parseInt(payoutRow.rows[0]?.distribution_count ?? '0', 10);

    // If mint not registered, return zeros — L-ACE not initialized for this mint yet
    if (!mintRow.rows[0]) {
      res.json({
        vaultLamports: '0',
        overflowLamports: '0',
        totalDistributed,
        distributionCount,
        strategySlider: 50,
        whaleThreshold: 100,
      });
      return;
    }

    // Derive on-chain PDAs
    const creatorPubkey = new PublicKey(mintRow.rows[0].creator_wallet);
    const globalConfigPda = deriveGlobalConfig(creatorPubkey);
    const vaultPda = deriveVault(globalConfigPda);
    const overflowPda = deriveOverflowVault(globalConfigPda);

    // Read all three accounts in parallel
    const [globalConfigInfo, vaultInfo, overflowInfo] = await Promise.all([
      connection.getAccountInfo(globalConfigPda),
      connection.getAccountInfo(vaultPda),
      connection.getAccountInfo(overflowPda),
    ]);

    // Parse GlobalConfig account data (Anchor layout, skip 8-byte discriminator):
    // offset 72 = strategy_slider (u8)
    // offset 73 = whale_threshold (u16 LE)
    let strategySlider = 50;
    let whaleThreshold = 100;
    if (globalConfigInfo && globalConfigInfo.data.length >= 75) {
      strategySlider = globalConfigInfo.data.readUInt8(72);
      whaleThreshold = globalConfigInfo.data.readUInt16LE(73);
    }

    // Vault balance = total lamports minus rent-exempt minimum for 16-byte account
    const vaultLamports = vaultInfo
      ? Math.max(0, vaultInfo.lamports - RENT_EXEMPT_16).toString()
      : '0';
    const overflowLamports = overflowInfo
      ? Math.max(0, overflowInfo.lamports - RENT_EXEMPT_16).toString()
      : '0';

    res.json({
      vaultLamports,
      overflowLamports,
      totalDistributed,
      distributionCount,
      strategySlider,
      whaleThreshold,
    });
  } catch (err) {
    console.error('[api] vault-stats error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── /api/loyalty ──────────────────────────────────────────────────────────────

apiRouter.get('/loyalty', async (req, res) => {
  const { wallet, mint } = req.query as { wallet?: string; mint?: string };
  if (!wallet || !mint) {
    res.status(400).json({ error: 'wallet and mint params required' });
    return;
  }

  try {
    const row = await pool.query<{
      loyalty_score: string | null;
      current_balance: string | null;
      first_purchase_at: string | null;
      is_virtual_og: boolean;
      last_payout_at: string | null;
    }>(
      `SELECT
         loyalty_score,
         current_balance,
         first_purchase_at,
         is_virtual_og,
         last_payout_at
       FROM wallet_mints
       WHERE wallet_address = $1 AND mint = $2`,
      [wallet, mint],
    );

    if (!row.rows[0]) {
      res.json({
        walletAddress: wallet,
        loyaltyScore: 0,
        baseBalance: '0',
        holdDays: 0,
        holdMultiplier: 1,
        socialMultiplier: 1,
        isOg: false,
        lastPayoutAt: null,
      });
      return;
    }

    const r = row.rows[0];
    const holdDays = r.first_purchase_at
      ? Math.floor((Date.now() - new Date(r.first_purchase_at).getTime()) / 86400_000)
      : 0;

    // Derive multipliers from hold days (mirrors loyaltyScore.ts logic)
    const holdMultiplier = holdDays >= 30 ? 2.0 : holdDays >= 14 ? 1.5 : 1.0;
    // social multiplier: frontend shows quest completion status; score already includes it
    const loyaltyScore = parseFloat(r.loyalty_score ?? '0');
    const base = BigInt(r.current_balance ?? '0');
    const baseAsNum = Number(base);
    const socialMultiplier =
      baseAsNum > 0 && holdMultiplier > 0
        ? loyaltyScore / (baseAsNum * holdMultiplier) || 1
        : 1;

    res.json({
      walletAddress: wallet,
      loyaltyScore,
      baseBalance: r.current_balance ?? '0',
      holdDays,
      holdMultiplier,
      socialMultiplier: Math.round(socialMultiplier * 10) / 10,
      isOg: r.is_virtual_og,
      lastPayoutAt: r.last_payout_at,
    });
  } catch (err) {
    console.error('[api] loyalty error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── /api/leaderboard ──────────────────────────────────────────────────────────

apiRouter.get('/leaderboard', async (req, res) => {
  const mint = req.query['mint'] as string | undefined;
  if (!mint) {
    res.status(400).json({ error: 'mint param required' });
    return;
  }

  try {
    const rows = await pool.query<{
      wallet_address: string;
      loyalty_score: string;
      is_virtual_og: boolean;
    }>(
      `SELECT wallet_address, loyalty_score, is_virtual_og
       FROM wallet_mints
       WHERE mint = $1
         AND loyalty_score IS NOT NULL
         AND loyalty_score > 0
       ORDER BY loyalty_score DESC
       LIMIT 10`,
      [mint],
    );

    const leaderboard = rows.rows.map((r, i) => ({
      rank: i + 1,
      walletAddress: r.wallet_address,
      loyaltyScore: parseFloat(r.loyalty_score),
      isOg: r.is_virtual_og,
    }));

    res.json(leaderboard);
  } catch (err) {
    console.error('[api] leaderboard error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── /api/buyback-history ──────────────────────────────────────────────────────

apiRouter.get('/buyback-history', async (req, res) => {
  const mint = req.query['mint'] as string | undefined;
  if (!mint) {
    res.status(400).json({ error: 'mint param required' });
    return;
  }

  try {
    const rows = await pool.query<{
      payout_date: string;
      overflow_lamports_swapped: string | null;
    }>(
      `SELECT payout_date, overflow_lamports_swapped
       FROM payout_records
       WHERE mint = $1
       ORDER BY payout_date ASC
       LIMIT 30`,
      [mint],
    );

    const history = rows.rows.map((r) => ({
      ts: new Date(r.payout_date).getTime(),
      overflowLamports: parseInt(r.overflow_lamports_swapped ?? '0', 10),
    }));

    res.json(history);
  } catch (err) {
    console.error('[api] buyback-history error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── /api/token-stats ──────────────────────────────────────────────────────────
// Fully on-chain: Helius DAS for metadata + holder count + wallet balance.
// DB used only for OG window data (supplement, not required).

apiRouter.get('/token-stats', async (req, res) => {
  const { mint, wallet } = req.query as { mint?: string; wallet?: string };
  if (!mint) {
    res.status(400).json({ error: 'mint param required' });
    return;
  }

  const heliusUrl = `${config.heliusRpcUrl}/?api-key=${config.heliusApiKey}`;
  const axios = (await import('axios')).default;

  try {
    // ── 1. Token metadata via Helius DAS getAsset ─────────────────────────────
    const assetRes = await axios.post<{
      result: {
        content?: { metadata?: { name?: string; symbol?: string }; links?: { image?: string } };
        token_info?: { supply?: number; decimals?: number };
        created_at?: number | string | null;
      };
    }>(heliusUrl, {
      jsonrpc: '2.0', id: 'get-asset', method: 'getAsset',
      params: { id: mint, displayOptions: { showFungible: true } },
    });

    const asset = assetRes.data.result;
    const tokenName: string = asset?.content?.metadata?.name ?? '';
    const tokenSymbol: string = asset?.content?.metadata?.symbol ?? '';
    const tokenImage: string = asset?.content?.links?.image ?? '';
    const totalSupply: number = asset?.token_info?.supply ?? 0;
    const decimals: number = asset?.token_info?.decimals ?? 6;
    // created_at from DAS: may be a Unix timestamp (seconds) or ISO string
    const dasCreatedAt: number | null = (() => {
      const raw = asset?.created_at;
      if (!raw) return null;
      if (typeof raw === 'number') return raw * 1000; // seconds → ms
      const parsed = Date.parse(raw);
      return isNaN(parsed) ? null : parsed;
    })();

    // ── 2. Total holder count — Jupiter datapi (bags.fm aggregates this) ──────
    let totalHolders = 0;
    try {
      const jupHoldersRes = await axios.get<Array<Record<string, unknown>>>(
        `https://datapi.jup.ag/v1/assets/search?query=${mint}&verified=false`,
        {
          timeout: 5000,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'application/json',
          },
        },
      );
      const match = (jupHoldersRes.data ?? []).find((a) => a?.['id'] === mint);
      totalHolders = typeof match?.['holderCount'] === 'number' ? match['holderCount'] : 0;
    } catch (holdersErr) {
      console.warn('[api] token-stats Jupiter holders fetch failed:', (holdersErr as Error).message);
    }

    // ── 3. Connected wallet: balance + classification ─────────────────────────
    let walletBalance = '0';
    let walletBalanceUi = 0;        // human-readable (divided by decimals)
    let isWhale = false;
    let isFan = false;
    let walletPctOfSupply = 0;      // percentage of total supply

    if (wallet) {
      const balRes = await axios.post<{
        result: { token_accounts: Array<{ amount: string }> };
      }>(heliusUrl, {
        jsonrpc: '2.0', id: 'wallet-balance', method: 'getTokenAccounts',
        params: { page: 1, limit: 10, mint, owner: wallet, displayOptions: {} },
      });
      const accounts = balRes.data.result?.token_accounts ?? [];
      const raw = accounts.reduce((s, a) => s + Number(a.amount), 0);
      walletBalance = raw.toString();
      walletBalanceUi = decimals > 0 ? raw / Math.pow(10, decimals) : raw;

      if (totalSupply > 0) {
        walletPctOfSupply = (raw / totalSupply) * 100;
      }

      // Whale/fan: if L-ACE initialized read on-chain threshold (in bps of supply)
      // else fallback: top-1% of supply = whale, top-10% = fan
      let whaleBps = 10; // default: 0.10% of supply = whale (10 bps)
      let creatorWallet: string | null = null;

      const mintRow = await pool.query<{ creator_wallet: string }>(
        `SELECT creator_wallet FROM token_mints WHERE mint = $1`,
        [mint],
      );
      creatorWallet = mintRow.rows[0]?.creator_wallet ?? null;

      if (creatorWallet) {
        try {
          const gcPda = deriveGlobalConfig(new PublicKey(creatorWallet));
          const gcInfo = await connection.getAccountInfo(gcPda);
          if (gcInfo && gcInfo.data.length >= 75) {
            whaleBps = gcInfo.data.readUInt16LE(73); // whale_threshold in bps
          }
        } catch { /* keep default */ }
      }

      // whaleBps = basis points of total supply (1 bp = 0.01%)
      const walletBps = totalSupply > 0 ? (raw / totalSupply) * 10_000 : 0;
      isWhale = walletBps >= whaleBps;
      isFan = !isWhale && walletPctOfSupply > 0;
    }

    // ── 4. OG window data from DB (best-effort supplement) ───────────────────
    const mintRow = await pool.query<{
      ticker: string | null;
      cumulative_buy_sol: string;
      og_window_closed: boolean;
      virtual_pool_opened_at: string | null;
    }>(
      `SELECT ticker, cumulative_buy_sol, og_window_closed, virtual_pool_opened_at
       FROM token_mints WHERE mint = $1`,
      [mint],
    );
    const dbMeta = mintRow.rows[0] ?? null;

    res.json({
      // On-chain metadata
      tokenName,
      tokenSymbol: tokenSymbol || dbMeta?.ticker || null,
      tokenImage,
      totalSupply,
      decimals,
      totalHolders,
      // Connected wallet
      walletBalance,
      walletBalanceUi,
      walletPctOfSupply,
      isWhale,
      isFan,
      // OG window (from DB — null if mint not yet registered)
      ogWindowClosed: dbMeta?.og_window_closed ?? null,
      cumulativeBuySol: dbMeta ? parseFloat(dbMeta.cumulative_buy_sol) : null,
      ogWindowCapSol: config.ogWindowSol,
      tokenAgeMs: dbMeta?.virtual_pool_opened_at
        ? Date.now() - new Date(dbMeta.virtual_pool_opened_at).getTime()
        : dasCreatedAt !== null
        ? Date.now() - dasCreatedAt
        : null,
    });
  } catch (err) {
    console.error('[api] token-stats error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── /api/market-stats ─────────────────────────────────────────────────────────
// Returns live market data for a given mint.
// Price, volume, and market cap come from the Jupiter datapi (datapi.jup.ag),
// which aggregates data from Bags.fm / DEX pools in real-time.

apiRouter.get('/market-stats', async (req, res) => {
  const mint = req.query['mint'] as string | undefined;
  if (!mint) {
    res.status(400).json({ error: 'mint param required' });
    return;
  }

  const axios = (await import('axios')).default;

  try {
    // ── 1. DB row (stage + OG window data) ────────────────────────────────
    const dbRow = await pool.query<{
      damm_pool_address: string | null;
      graduated_at: string | null;
      virtual_pool_address: string | null;
      cumulative_buy_sol: string;
      og_window_closed: boolean;
    }>(
      `SELECT damm_pool_address, graduated_at, virtual_pool_address,
              cumulative_buy_sol, og_window_closed
       FROM token_mints WHERE mint = $1`,
      [mint],
    );
    const db = dbRow.rows[0] ?? null;

    // ── 2. Jupiter datapi — price, volume, market cap ──────────────────────
    interface JupAsset {
      usdPrice?: number;
      mcap?: number;
      fdv?: number;
      liquidity?: number;
      bondingCurve?: number;          // 0–100 percentage
      topHoldersPercentage?: number;  // e.g. 32.06
      botHoldersPercentage?: number;  // e.g. 14.31
      stats24h?: {
        buyVolume?: number;
        sellVolume?: number;
        numBuys?: number;
        numSells?: number;
        numTraders?: number;
        numNetBuyers?: number;
        priceChange?: number;
        holderChange?: number;
        liquidityChange?: number;
        volumeChange?: number;
      };
    }
    let jup: JupAsset = {};
    try {
      const jupRes = await axios.get<JupAsset[]>(
        `https://datapi.jup.ag/v1/assets/search?query=${mint}&verified=false`,
        {
          timeout: 5000,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'application/json',
          },
        },
      );
      const match = (jupRes.data ?? []).find((a) => a && (a as { id?: string }).id === mint);
      if (match) jup = match;
    } catch (jupErr) {
      console.warn('[api] market-stats Jupiter fetch failed:', (jupErr as Error).message);
    }

    // ── 3. SOL price for priceInSol (CoinGecko fallback) ──────────────────
    const WSOL = 'So11111111111111111111111111111111111111112';
    let solPriceUsdc: number | null = null;
    try {
      const solRes = await axios.get<{ data: Record<string, { price: number }> }>(
        `https://price.jup.ag/v6/price?ids=${WSOL}`,
        { timeout: 4000 },
      );
      solPriceUsdc = solRes.data?.data?.[WSOL]?.price ?? null;
    } catch { /* try CoinGecko */ }
    if (!solPriceUsdc) {
      try {
        const cgRes = await axios.get<{ solana: { usd: number } }>(
          'https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd',
          { timeout: 4000 },
        );
        solPriceUsdc = cgRes.data?.solana?.usd ?? null;
      } catch { /* non-critical */ }
    }

    // ── 4. Derive fields ───────────────────────────────────────────────────
    const priceUsdc: number | null = jup.usdPrice ?? null;
    const priceInSol: number | null =
      priceUsdc !== null && solPriceUsdc ? priceUsdc / solPriceUsdc : null;
    const marketCapUsdc: number | null = jup.mcap ?? jup.fdv ?? null;
    const volume24h: number | null =
      jup.stats24h
        ? (jup.stats24h.buyVolume ?? 0) + (jup.stats24h.sellVolume ?? 0)
        : null;

    // ── 5. Stage ───────────────────────────────────────────────────────────
    const stage: 'graduated' | 'bonding_curve' | 'pre_launch' =
      db?.damm_pool_address
        ? 'graduated'
        : db?.virtual_pool_address || (jup.bondingCurve !== undefined && jup.bondingCurve < 100)
        ? 'bonding_curve'
        : 'pre_launch';

    // ── 6. DAMM pool stats (only if graduated) ────────────────────────────
    let dammStats: {
      poolAddress: string;
      solLiquidity: number;
      tokenLiquidity: number;
      priceInSol: number;
    } | null = null;

    if (stage === 'graduated' && db?.damm_pool_address) {
      try {
        const { CpAmm } = await import('@meteora-ag/cp-amm-sdk');

        const cpAmm = new CpAmm(connection);
        const poolPubkey = new PublicKey(db.damm_pool_address);
        const poolState = await cpAmm.fetchPoolState(poolPubkey);

        const [vaultAInfo, vaultBInfo] = await Promise.all([
          connection.getTokenAccountBalance(poolState.tokenAVault),
          connection.getTokenAccountBalance(poolState.tokenBVault),
        ]);

        const mintA = poolState.tokenAMint.toBase58();
        const mintB = poolState.tokenBMint.toBase58();
        const isAWsol = mintA === WSOL;
        const isBWsol = mintB === WSOL;

        // Fetch decimals from the asset data we already have (or fall back to 6)
        const heliusUrl = `${config.heliusRpcUrl}/?api-key=${config.heliusApiKey}`;
        let tokenDecimals = 6;
        try {
          const assetRes = await axios.post<{
            result: { token_info?: { decimals?: number } };
          }>(heliusUrl, {
            jsonrpc: '2.0', id: 'get-asset', method: 'getAsset',
            params: { id: mint, displayOptions: { showFungible: true } },
          });
          tokenDecimals = assetRes.data.result?.token_info?.decimals ?? 6;
        } catch { /* keep default */ }

        const solReserve = isAWsol
          ? Number(vaultAInfo.value.amount) / 1e9
          : isBWsol
          ? Number(vaultBInfo.value.amount) / 1e9
          : 0;
        const tokenReserve = isAWsol
          ? Number(vaultBInfo.value.amount)
          : Number(vaultAInfo.value.amount);
        const tokenReserveUi = tokenDecimals > 0
          ? tokenReserve / Math.pow(10, tokenDecimals)
          : tokenReserve;

        dammStats = {
          poolAddress: db.damm_pool_address,
          solLiquidity: solReserve,
          tokenLiquidity: tokenReserveUi,
          priceInSol: tokenReserveUi > 0 ? solReserve / tokenReserveUi : 0,
        };
      } catch (dammErr) {
        console.error('[api] market-stats DAMM fetch error:', dammErr);
      }
    }

    // ── 7. Respond ─────────────────────────────────────────────────────────
    res.json({
      stage,
      priceUsdc,
      priceInSol,
      solPriceUsdc,
      volume24h,
      marketCapUsdc,
      bondingCurve: jup.bondingCurve ?? null,
      topHoldersPercentage: jup.topHoldersPercentage ?? null,
      botHoldersPercentage: jup.botHoldersPercentage ?? null,
      stats24h: jup.stats24h
        ? {
            buyVolume: jup.stats24h.buyVolume ?? null,
            sellVolume: jup.stats24h.sellVolume ?? null,
            numBuys: jup.stats24h.numBuys ?? null,
            numSells: jup.stats24h.numSells ?? null,
            numTraders: jup.stats24h.numTraders ?? null,
            numNetBuyers: jup.stats24h.numNetBuyers ?? null,
            priceChange: jup.stats24h.priceChange ?? null,
            holderChange: jup.stats24h.holderChange ?? null,
            liquidityChange: jup.stats24h.liquidityChange ?? null,
            volumeChange: jup.stats24h.volumeChange ?? null,
          }
        : null,
      cumulativeBuySol: db ? parseFloat(db.cumulative_buy_sol) : null,
      ogWindowCapSol: config.ogWindowSol,
      ogWindowClosed: db?.og_window_closed ?? null,
      virtualPoolAddress: db?.virtual_pool_address ?? null,
      graduatedAt: db?.graduated_at ?? null,
      dammStats,
    });
  } catch (err) {
    console.error('[api] market-stats error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── /api/top-holders ──────────────────────────────────────────────────────────
// Proxies to Bags API to avoid CORS issues in the browser.
// Real Bags API response shape:
//   { success: boolean, response: Array<{ tokenAccount, tokenAccountOwner, uiAmount, decimals, label?, ... }> }
// We normalize to: { address, amount, percentage }[]

interface BagsHolderEntry {
  tokenAccount: string;
  tokenAccountOwner: string;
  amount: string;
  decimals: number;
  uiAmount: number;
  label?: string;
  icon?: string;
  labelType?: string;
}

interface BagsTopHoldersResponse {
  success: boolean;
  response: BagsHolderEntry[];
}

apiRouter.get('/top-holders', async (req, res) => {
  const mint = req.query['mint'] as string | undefined;
  if (!mint) {
    res.status(400).json({ error: 'mint param required' });
    return;
  }

  const axios = (await import('axios')).default;

  try {
    const bagsRes = await axios.get<BagsTopHoldersResponse>(
      `https://api2.bags.fm/api/v1/token/${mint}/top-holders`,
      {
        timeout: 6000,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'application/json',
        },
      },
    );

    // Unwrap the { success, response } wrapper returned by Bags API
    const raw = bagsRes.data;
    const entries: BagsHolderEntry[] = Array.isArray(raw)
      ? (raw as BagsHolderEntry[])            // guard: in case API ever returns a bare array
      : (raw?.response ?? []);

    // Compute total supply from the top-holders list so we can derive percentages
    const totalUiAmount = entries.reduce((sum, e) => sum + (e.uiAmount ?? 0), 0);

    const normalized = entries.map((e) => ({
      address: e.tokenAccountOwner || e.tokenAccount,
      amount: e.uiAmount ?? 0,
      percentage: totalUiAmount > 0 ? (e.uiAmount / totalUiAmount) * 100 : 0,
    }));

    res.json(normalized);
  } catch (err) {
    console.error('[api] top-holders error:', err);
    res.status(500).json({ error: 'Failed to fetch top holders' });
  }
});

// ── /api/register-mint ────────────────────────────────────────────────────────
// Called by CreatorOnboarding after initialize_config succeeds on-chain.
// Body: { mint, creatorWallet, initTx }

apiRouter.post('/register-mint', async (req, res) => {
  const { mint, creatorWallet, initTx } = req.body as {
    mint?: string;
    creatorWallet?: string;
    initTx?: string;
  };

  if (!mint || !creatorWallet) {
    res.status(400).json({ error: 'mint and creatorWallet required' });
    return;
  }

  // Basic address validation — prevent obviously bad input.
  try {
    new PublicKey(mint);
    new PublicKey(creatorWallet);
  } catch {
    res.status(400).json({ error: 'Invalid Solana address' });
    return;
  }

  try {
    // Upsert: if the row already exists (e.g. re-registration after error), update creator.
    await pool.query(
      `INSERT INTO token_mints (mint, creator_wallet)
       VALUES ($1, $2)
       ON CONFLICT (mint) DO UPDATE SET creator_wallet = EXCLUDED.creator_wallet`,
      [mint, creatorWallet],
    );

    // Also ensure creator wallet exists in the wallets table.
    await pool.query(
      `INSERT INTO wallets (wallet_address) VALUES ($1) ON CONFLICT DO NOTHING`,
      [creatorWallet],
    );

    console.log(`[api] Registered mint=${mint} creator=${creatorWallet} initTx=${initTx ?? 'none'}`);
    res.json({ ok: true });
  } catch (err) {
    console.error('[api] register-mint error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── /api/auth/x/start ─────────────────────────────────────────────────────────
// Initiates X OAuth 2.0 PKCE flow. Redirects the browser to X's consent screen.
// Query params:
//   wallet — the Solana wallet address initiating the connection

apiRouter.get('/auth/x/start', async (req, res) => {
  const wallet = req.query['wallet'] as string | undefined;

  // Validate wallet param
  if (!wallet || wallet.trim().length === 0 || wallet.length > 100) {
    res.status(400).json({ error: 'wallet param required (non-empty, ≤ 100 chars)' });
    return;
  }

  // Guard: X OAuth must be configured
  if (!config.xClientId) {
    res.status(503).json({ error: 'X OAuth not configured' });
    return;
  }

  try {
    // Generate PKCE values
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
    const state = randomBytes(16).toString('base64url');

    // Purge expired states (older than 10 minutes) before inserting
    await pool.query(
      `DELETE FROM x_oauth_states WHERE created_at < NOW() - INTERVAL '10 minutes'`,
    );

    // Persist PKCE state for the callback to retrieve
    await pool.query(
      `INSERT INTO x_oauth_states (state, wallet_address, code_verifier)
       VALUES ($1, $2, $3)`,
      [state, wallet.trim(), codeVerifier],
    );

    // Build X OAuth 2.0 authorization URL
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: config.xClientId,
      redirect_uri: config.xRedirectUri,
      scope: 'tweet.read users.read offline.access',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });

    const authorizeUrl = `https://twitter.com/i/oauth2/authorize?${params.toString()}`;
    res.redirect(authorizeUrl);
  } catch (err) {
    console.error('[api] auth/x/start error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ── /api/auth/x/callback ──────────────────────────────────────────────────────
// OAuth 2.0 callback endpoint. X redirects here with ?code=&state=.
// Exchanges the code for tokens, fetches the user profile, and upserts x_accounts.
// Always redirects the browser (never returns JSON) so the OAuth flow stays intact.

interface XTokenResponse {
  access_token: string;
  token_type: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
}

interface XMeResponse {
  data: {
    id: string;
    name: string;
    username: string;
    created_at?: string;
    public_metrics?: {
      followers_count: number;
    };
    description?: string;
  };
}

apiRouter.get('/auth/x/callback', async (req, res) => {
  const { code, state, error: oauthError } = req.query as {
    code?: string;
    state?: string;
    error?: string;
  };

  const frontendError = `${config.frontendUrl}/?xError=1`;

  // X may redirect with ?error= if the user denied access
  if (oauthError) {
    console.warn('[api] auth/x/callback: X returned error:', oauthError);
    res.redirect(frontendError);
    return;
  }

  if (!code || !state) {
    console.warn('[api] auth/x/callback: missing code or state');
    res.redirect(frontendError);
    return;
  }

  try {
    // Look up PKCE state — must exist and be < 10 minutes old
    const stateRow = await pool.query<{
      wallet_address: string;
      code_verifier: string;
      created_at: string;
    }>(
      `SELECT wallet_address, code_verifier, created_at
       FROM x_oauth_states
       WHERE state = $1
         AND created_at > NOW() - INTERVAL '10 minutes'`,
      [state],
    );

    if (!stateRow.rows[0]) {
      console.warn('[api] auth/x/callback: state not found or expired:', state);
      res.redirect(frontendError);
      return;
    }

    const { wallet_address: walletAddress, code_verifier: codeVerifier } = stateRow.rows[0];

    // Delete the state immediately — one-time use only
    await pool.query(`DELETE FROM x_oauth_states WHERE state = $1`, [state]);

    // Exchange authorization code for access token
    const axios = (await import('axios')).default;
    const basicAuth = Buffer.from(`${config.xClientId}:${config.xClientSecret}`).toString('base64');

    const tokenRes = await axios.post<XTokenResponse>(
      'https://api.twitter.com/2/oauth2/token',
      new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: config.xRedirectUri,
        code_verifier: codeVerifier,
      }).toString(),
      {
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Authorization: `Basic ${basicAuth}`,
        },
        timeout: 10_000,
      },
    );

    const { access_token: accessToken } = tokenRes.data;

    // Fetch user profile using the freshly-issued access token
    const meRes = await axios.get<XMeResponse>(
      'https://api.twitter.com/2/users/me',
      {
        params: { 'user.fields': 'created_at,public_metrics,description' },
        headers: { Authorization: `Bearer ${accessToken}` },
        timeout: 10_000,
      },
    );

    const user = meRes.data.data;
    const xHandle = user.username;
    const xUserId = user.id;
    const followerCount = user.public_metrics?.followers_count ?? null;
    const accountCreatedAt = user.created_at ? new Date(user.created_at) : null;
    const description = user.description ?? null;

    // Ensure the wallet exists in the wallets table before the FK reference
    await pool.query(
      `INSERT INTO wallets (wallet_address) VALUES ($1) ON CONFLICT DO NOTHING`,
      [walletAddress],
    );

    // Upsert x_accounts — update all profile fields on re-connection
    await pool.query(
      `INSERT INTO x_accounts
         (wallet_address, x_handle, x_user_id, follower_count, account_created_at, description, last_verified_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
       ON CONFLICT (wallet_address) DO UPDATE SET
         x_handle           = EXCLUDED.x_handle,
         x_user_id          = EXCLUDED.x_user_id,
         follower_count     = EXCLUDED.follower_count,
         account_created_at = EXCLUDED.account_created_at,
         description        = EXCLUDED.description,
         last_verified_at   = NOW(),
         updated_at         = NOW()`,
      [walletAddress, xHandle, xUserId, followerCount, accountCreatedAt, description],
    );

    console.log(`[api] auth/x/callback: connected @${xHandle} to wallet ${walletAddress}`);
    res.redirect(`${config.frontendUrl}/?xConnected=1`);
  } catch (err) {
    console.error('[api] auth/x/callback error:', err);
    res.redirect(frontendError);
  }
});

// ── /api/x-status ─────────────────────────────────────────────────────────────
// Returns the current X connection status and computed social multiplier for a wallet.
// Query params:
//   wallet — the Solana wallet address to check

interface XStatusResponse {
  connected: boolean;
  username: string | null;
  tickerInBio: boolean | null;
  recentEngagement: boolean | null;
  eligible: boolean | null;
  followerCount: number | null;
  accountAgeDays: number | null;
  socialMultiplier: number;
}

apiRouter.get('/x-status', async (req, res) => {
  const wallet = req.query['wallet'] as string | undefined;
  if (!wallet || wallet.trim().length === 0) {
    res.status(400).json({ error: 'wallet param required' });
    return;
  }

  try {
    const row = await pool.query<{
      x_handle: string | null;
      follower_count: number | null;
      account_created_at: string | null;
      ticker_in_bio: boolean;
      recent_engagement: boolean;
      social_multiplier_eligible: boolean;
    }>(
      `SELECT x_handle, follower_count, account_created_at,
              ticker_in_bio, recent_engagement, social_multiplier_eligible
       FROM x_accounts
       WHERE wallet_address = $1`,
      [wallet.trim()],
    );

    if (!row.rows[0]) {
      const notConnected: XStatusResponse = {
        connected: false,
        username: null,
        tickerInBio: null,
        recentEngagement: null,
        eligible: null,
        followerCount: null,
        accountAgeDays: null,
        socialMultiplier: 1.0,
      };
      res.json(notConnected);
      return;
    }

    const r = row.rows[0];

    // Compute account age in days from the stored creation date
    const accountAgeDays = r.account_created_at
      ? Math.floor((Date.now() - new Date(r.account_created_at).getTime()) / 86_400_000)
      : null;

    // Recompute eligibility gate using the same thresholds as xApiCheck.ts
    const eligible =
      (r.follower_count ?? 0) >= config.socialMinFollowers &&
      (accountAgeDays ?? 0) >= config.socialMinAccountAgeDays;

    // Derive social multiplier using the same stacking logic as xApiCheck.ts
    let socialMultiplier = 1.0;
    if (eligible) {
      if (r.ticker_in_bio) socialMultiplier *= config.socialTickerInBioMult;
      if (r.recent_engagement) socialMultiplier *= config.socialRecentEngagementMult;
    }

    const response: XStatusResponse = {
      connected: true,
      username: r.x_handle ? `@${r.x_handle}` : null,
      tickerInBio: r.ticker_in_bio,
      recentEngagement: r.recent_engagement,
      eligible,
      followerCount: r.follower_count,
      accountAgeDays,
      socialMultiplier: Math.round(socialMultiplier * 100) / 100,
    };

    res.json(response);
  } catch (err) {
    console.error('[api] x-status error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});
