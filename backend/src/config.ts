import 'dotenv/config';

function required(key: string): string {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required env var: ${key}`);
  return val;
}

function optional(key: string, fallback: string): string {
  return process.env[key] ?? fallback;
}

function requiredNumber(key: string): number {
  const val = required(key);
  const n = Number(val);
  if (Number.isNaN(n)) throw new Error(`Env var ${key} must be a number, got: ${val}`);
  return n;
}

export const config = {
  port: Number(optional('PORT', '3001')),
  nodeEnv: optional('NODE_ENV', 'development'),

  // ── Database ───────────────────────────────────────────────────────────────
  databaseUrl: required('DATABASE_URL'),

  // ── Solana ─────────────────────────────────────────────────────────────────
  solanaRpcUrl: required('SOLANA_RPC_URL'),
  payoutKeypairBase58: required('PAYOUT_KEYPAIR'),

  // ── Program IDs ────────────────────────────────────────────────────────────
  lAceProgramId: required('L_ACE_PROGRAM_ID'),
  bagsFmProgramId: required('BAGS_FM_PROGRAM_ID'),

  // ── Helius ─────────────────────────────────────────────────────────────────
  heliusApiKey: required('HELIUS_API_KEY'),
  heliusWebhookSecret: required('HELIUS_WEBHOOK_SECRET'),
  heliusRpcUrl: required('HELIUS_RPC_URL'),

  // ── Meteora ────────────────────────────────────────────────────────────────
  meteoraAltAddress: required('METEORA_ALT_ADDRESS'),
  meteoraDammProgramId: required('METEORA_DAMM_PROGRAM_ID'),

  // ── X API ──────────────────────────────────────────────────────────────────
  xApiBearerToken: optional('X_API_BEARER_TOKEN', ''),
  xApiMode: optional('X_API_MODE', 'mock') as 'mock' | 'live',

  // ── X OAuth 2.0 PKCE ───────────────────────────────────────────────────────
  xClientId: optional('X_CLIENT_ID', ''),
  xClientSecret: optional('X_CLIENT_SECRET', ''),
  xRedirectUri: optional('X_REDIRECT_URI', 'http://localhost:3001/api/auth/x/callback'),
  frontendUrl: optional('FRONTEND_URL', 'http://localhost:5173'),

  // ── Scoring parameters ─────────────────────────────────────────────────────
  ogWindowSol: Number(optional('OG_WINDOW_SOL', '5')),
  holdMultiplier14d: Number(optional('HOLD_MULTIPLIER_14D', '1.5')),
  holdMultiplier30d: Number(optional('HOLD_MULTIPLIER_30D', '2.0')),
  socialTickerInBioMult: Number(optional('SOCIAL_TICKER_IN_BIO_MULT', '1.5')),
  socialRecentEngagementMult: Number(optional('SOCIAL_RECENT_ENGAGEMENT_MULT', '1.2')),
  socialMinFollowers: Number(optional('SOCIAL_MIN_FOLLOWERS', '50')),
  socialMinAccountAgeDays: Number(optional('SOCIAL_MIN_ACCOUNT_AGE_DAYS', '30')),

  // ── Payout parameters ──────────────────────────────────────────────────────
  topWhalesCount: Number(optional('TOP_WHALES_COUNT', '100')),
  topFansCount: Number(optional('TOP_FANS_COUNT', '500')),
  slippageBps: Number(optional('SLIPPAGE_BPS', '100')),

  // ── Anchor discriminators (sha256("global:<ix_name>")[0..8]) ───────────────
  // Pre-computed; used by the webhook listener to identify instructions.
  // Recompute with: node -e "const c=require('crypto');console.log([...c.createHash('sha256').update('global:initialize_virtual_pool').digest().slice(0,8)])"
  discriminators: {
    initializeVirtualPool: Buffer.from([
      0x3f, 0x1a, 0xc1, 0x02, 0xd4, 0x9e, 0x5b, 0x78,
    ]),
    buy: Buffer.from([
      0x66, 0x06, 0x3d, 0x12, 0x01, 0xda, 0xeb, 0xea,
    ]),
  },
} as const;
