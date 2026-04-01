// ─── Shared TypeScript types for the L-ACE Scoring Engine ────────────────────

// ── Helius Enhanced Transaction types ────────────────────────────────────────

export interface HeliusNativeTransfer {
  fromUserAccount: string;
  toUserAccount: string;
  amount: number; // lamports
}

export interface HeliusTokenTransfer {
  fromUserAccount: string;
  toUserAccount: string;
  fromTokenAccount: string;
  toTokenAccount: string;
  tokenAmount: number;
  mint: string;
  tokenStandard: string;
}

export interface HeliusInstruction {
  accounts: string[];
  data: string; // base58
  programId: string;
  innerInstructions: HeliusInstruction[];
}

export interface HeliusEnhancedTransaction {
  signature: string;
  slot: number;
  timestamp: number; // unix seconds
  fee: number;
  feePayer: string;
  description: string;
  type: string;
  source: string;
  nativeTransfers: HeliusNativeTransfer[];
  tokenTransfers: HeliusTokenTransfer[];
  instructions: HeliusInstruction[];
  transactionError: unknown | null;
}

// ── Helius DAS API types ──────────────────────────────────────────────────────

export interface DASTokenAccount {
  address: string;
  mint: string;
  owner: string;
  amount: string; // raw u64 as string
  decimals: number;
}

export interface HeliusGetTokenAccountsResponse {
  total: number;
  limit: number;
  cursor?: string;
  token_accounts: DASTokenAccount[];
}

// ── Scoring types ─────────────────────────────────────────────────────────────

export interface SocialCheckResult {
  /** Whether the X account passes the anti-spam filter */
  eligible: boolean;
  tickerInBio: boolean;
  recentEngagement: boolean;
  followerCount: number;
  accountAgeDays: number;
  /** Final multiplier: 1.0 if ineligible, up to 1.5×1.2=1.8 if eligible */
  multiplier: number;
}

export interface LoyaltyScoreBreakdown {
  walletAddress: string;
  mint: string;
  baseScore: number;         // raw token balance
  holdDays: number;
  holdMultiplier: number;    // 1.0 | 1.5 | 2.0
  socialMultiplier: number;  // 1.0 – 1.8
  finalScore: number;        // baseScore × holdMultiplier × socialMultiplier
  isVirtualOg: boolean;
}

// ── Payout types ──────────────────────────────────────────────────────────────

export interface WhaleEntry {
  walletAddress: string;
  tokenBalance: bigint;   // raw token units (used as pro-rata whale_shares)
  loyaltyScore: number;
}

export interface FanEntry {
  walletAddress: string;
  loyaltyScore: number;
  requestedLamports: bigint; // computed payout, subject to 5% cap on-chain
}

export interface PayoutPlan {
  mint: string;
  payoutDate: string;        // ISO date yyyy-mm-dd
  whales: WhaleEntry[];
  fans: FanEntry[];
  minAmountOut: bigint;      // for trigger_buyback slippage guard
  overflowLamports: bigint;  // current overflow vault balance
}
