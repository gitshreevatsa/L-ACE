/**
 * X (Twitter) API Social Multiplier Check
 *
 * Returns a SocialCheckResult for a given wallet + token ticker.
 *
 * Anti-spam rules (HARD GATE — must pass BOTH):
 *   - Follower count  >= SOCIAL_MIN_FOLLOWERS  (default 50)
 *   - Account age     >= SOCIAL_MIN_ACCOUNT_AGE_DAYS  (default 30 days)
 *   If either fails → multiplier is forced to 1.0 (no social boost).
 *
 * Boost rules (applied only when anti-spam passes):
 *   - Ticker in bio   → 1.5× boost
 *   - Recent engagement (posted $TICKER in last 7 days) → 1.2× boost
 *   - Both            → 1.5 × 1.2 = 1.8× (stacked)
 *
 * Mode:
 *   X_API_MODE=mock  — returns deterministic mock data (dev/test)
 *   X_API_MODE=live  — calls the real X API v2
 */

import axios from 'axios';
import { config } from '../config';
import { pool } from '../db/client';
import type { SocialCheckResult } from '../types';

// ── X API v2 client ───────────────────────────────────────────────────────────

const X_API_BASE = 'https://api.twitter.com/2';

const xClient = axios.create({
  baseURL: X_API_BASE,
  headers: {
    Authorization: `Bearer ${config.xApiBearerToken}`,
  },
  timeout: 8_000,
});

interface XUserResponse {
  data: {
    id: string;
    name: string;
    username: string;
    created_at: string;
    public_metrics: {
      followers_count: number;
      following_count: number;
      tweet_count: number;
    };
    description: string;
  };
}

interface XSearchResponse {
  data?: Array<{ id: string; text: string }>;
  meta?: { result_count: number };
}

// ── Database: resolve X handle for wallet ────────────────────────────────────

async function getXHandleForWallet(walletAddress: string): Promise<string | null> {
  const result = await pool.query<{ x_handle: string }>(
    `SELECT x_handle FROM x_accounts WHERE wallet_address = $1`,
    [walletAddress],
  );
  return result.rows[0]?.x_handle ?? null;
}

// ── Live X API check ──────────────────────────────────────────────────────────

async function liveSocialCheck(
  xHandle: string,
  tokenTicker: string,
): Promise<SocialCheckResult> {
  // ── 1. Fetch user profile ─────────────────────────────────────────────────
  const userRes = await xClient.get<XUserResponse>(
    `/users/by/username/${xHandle}`,
    {
      params: {
        'user.fields': 'created_at,public_metrics,description',
      },
    },
  );

  const user = userRes.data.data;
  const followerCount = user.public_metrics.followers_count;
  const createdAt = new Date(user.created_at);
  const accountAgeDays = Math.floor(
    (Date.now() - createdAt.getTime()) / (1000 * 60 * 60 * 24),
  );

  // ── Anti-spam gate ────────────────────────────────────────────────────────
  const eligible =
    followerCount >= config.socialMinFollowers &&
    accountAgeDays >= config.socialMinAccountAgeDays;

  if (!eligible) {
    // Persist updated stats even if ineligible.
    await persistXAccount(xHandle, user.id, followerCount, createdAt, user.description, false, false);
    return {
      eligible: false,
      tickerInBio: false,
      recentEngagement: false,
      followerCount,
      accountAgeDays,
      multiplier: 1.0,
    };
  }

  // ── 2. Check ticker in bio ────────────────────────────────────────────────
  const tickerInBio =
    user.description.toLowerCase().includes(`$${tokenTicker.toLowerCase()}`) ||
    user.description.toLowerCase().includes(tokenTicker.toLowerCase());

  // ── 3. Check recent engagement (posts mentioning $TICKER in last 7 days) ──
  let recentEngagement = false;
  try {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
      .toISOString()
      .split('.')[0] + 'Z';

    const searchRes = await xClient.get<XSearchResponse>('/tweets/search/recent', {
      params: {
        query: `from:${xHandle} $${tokenTicker}`,
        start_time: sevenDaysAgo,
        max_results: 10,
      },
    });
    recentEngagement = (searchRes.data.meta?.result_count ?? 0) > 0;
  } catch {
    // Tweet search requires elevated access; treat as no engagement if unavailable.
    recentEngagement = false;
  }

  // ── 4. Compute multiplier ─────────────────────────────────────────────────
  let multiplier = 1.0;
  if (tickerInBio) multiplier *= config.socialTickerInBioMult;
  if (recentEngagement) multiplier *= config.socialRecentEngagementMult;

  await persistXAccount(xHandle, user.id, followerCount, createdAt, user.description, tickerInBio, recentEngagement);

  return { eligible, tickerInBio, recentEngagement, followerCount, accountAgeDays, multiplier };
}

async function persistXAccount(
  handle: string,
  userId: string,
  followerCount: number,
  createdAt: Date,
  description: string,
  tickerInBio: boolean,
  recentEngagement: boolean,
): Promise<void> {
  await pool.query(
    `UPDATE x_accounts
     SET x_user_id          = $2,
         follower_count      = $3,
         account_created_at  = $4,
         description         = $5,
         ticker_in_bio       = $6,
         recent_engagement   = $7,
         last_verified_at    = NOW(),
         updated_at          = NOW()
     WHERE x_handle = $1`,
    [handle, userId, followerCount, createdAt.toISOString(), description, tickerInBio, recentEngagement],
  );
}

// ── Mock X API check ──────────────────────────────────────────────────────────

/**
 * Deterministic mock — useful in tests and local dev where X API creds aren't set.
 * Hashes the wallet address to produce stable fake data.
 */
function mockSocialCheck(walletAddress: string): SocialCheckResult {
  // Use last char of wallet as a seed for determinism.
  const seed = walletAddress.charCodeAt(walletAddress.length - 1);
  const followerCount = 50 + (seed % 5000);
  const accountAgeDays = 30 + (seed % 365);
  const tickerInBio = seed % 3 === 0;
  const recentEngagement = seed % 5 === 0;

  const eligible = followerCount >= config.socialMinFollowers && accountAgeDays >= config.socialMinAccountAgeDays;
  let multiplier = 1.0;
  if (eligible) {
    if (tickerInBio) multiplier *= config.socialTickerInBioMult;
    if (recentEngagement) multiplier *= config.socialRecentEngagementMult;
  }

  return { eligible, tickerInBio, recentEngagement, followerCount, accountAgeDays, multiplier };
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Compute the social multiplier for a wallet + token ticker.
 *
 * If the wallet has no registered X handle, returns multiplier = 1.0 (no boost).
 * Falls back to mock mode when X_API_MODE != 'live'.
 */
export async function getSocialMultiplier(
  walletAddress: string,
  tokenTicker: string,
): Promise<SocialCheckResult> {
  if (config.xApiMode !== 'live') {
    return mockSocialCheck(walletAddress);
  }

  const xHandle = await getXHandleForWallet(walletAddress);
  if (!xHandle) {
    return {
      eligible: false,
      tickerInBio: false,
      recentEngagement: false,
      followerCount: 0,
      accountAgeDays: 0,
      multiplier: 1.0,
    };
  }

  try {
    return await liveSocialCheck(xHandle, tokenTicker);
  } catch (err) {
    console.error(`[social] X API error for ${xHandle}:`, err);
    // Fail open: return no boost rather than crashing the scoring run.
    return {
      eligible: false,
      tickerInBio: false,
      recentEngagement: false,
      followerCount: 0,
      accountAgeDays: 0,
      multiplier: 1.0,
    };
  }
}
