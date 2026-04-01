import { BACKEND_URL } from './constants';

export interface XStatus {
  connected: boolean;
  username: string | null;
  tickerInBio: boolean;
  recentEngagement: boolean;
  eligible: boolean;
  followerCount: number | null;
  accountAgeDays: number | null;
  socialMultiplier: number;
}

export async function fetchXStatus(wallet: string): Promise<XStatus> {
  return get<XStatus>(`/api/x-status?wallet=${wallet}`);
}

export function getXConnectUrl(wallet: string): string {
  return `${BACKEND_URL}/api/auth/x/start?wallet=${wallet}`;
}

export interface VaultStats {
  vaultLamports: string;
  overflowLamports: string;
  totalDistributed: string;
  distributionCount: number;
  strategySlider: number;
  whaleThreshold: number;
}

export interface LoyaltyData {
  walletAddress: string;
  loyaltyScore: number;
  baseBalance: string;
  holdDays: number;
  holdMultiplier: number;
  socialMultiplier: number;
  isOg: boolean;
  lastPayoutAt: string | null;
}

export interface LeaderboardEntry {
  rank: number;
  walletAddress: string;
  loyaltyScore: number;
  isOg: boolean;
}

export interface TokenStats {
  // on-chain metadata
  tokenName: string;
  tokenSymbol: string | null;
  tokenImage: string;
  totalSupply: number;
  decimals: number;
  totalHolders: number;
  // connected wallet
  walletBalance: string;
  walletBalanceUi: number;
  walletPctOfSupply: number;
  isWhale: boolean;
  isFan: boolean;
  // OG window (null if mint not registered in DB yet)
  ogWindowClosed: boolean | null;
  cumulativeBuySol: number | null;
  ogWindowCapSol: number;
  tokenAgeMs: number | null;
}

export interface MarketStats {
  stage: 'bonding_curve' | 'graduated' | 'pre_launch';
  priceUsdc: number | null;
  priceInSol: number | null;
  solPriceUsdc: number | null;
  volume24h: number | null;
  marketCapUsdc: number | null;
  bondingCurve: number | null;
  topHoldersPercentage: number | null;
  botHoldersPercentage: number | null;
  stats24h: {
    buyVolume: number | null;
    sellVolume: number | null;
    numBuys: number | null;
    numSells: number | null;
    numTraders: number | null;
    numNetBuyers: number | null;
    priceChange: number | null;
    holderChange: number | null;
    liquidityChange: number | null;
    volumeChange: number | null;
  } | null;
  cumulativeBuySol: number | null;
  ogWindowCapSol: number;
  ogWindowClosed: boolean | null;
  virtualPoolAddress: string | null;
  graduatedAt: string | null;
  dammStats: {
    poolAddress: string;
    solLiquidity: number;
    tokenLiquidity: number;
    priceInSol: number;
  } | null;
}

export interface BuybackDataPoint {
  ts: number;
  overflowLamports: number;
}

export interface TopHolder {
  address: string;
  amount: number;
  percentage: number;
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${BACKEND_URL}${path}`);
  if (!res.ok) throw new Error(`API error ${res.status}: ${path}`);
  return res.json() as Promise<T>;
}

export async function fetchVaultStats(mint: string): Promise<VaultStats> {
  return get<VaultStats>(`/api/vault-stats?mint=${mint}`);
}

export async function fetchLoyaltyData(wallet: string, mint: string): Promise<LoyaltyData> {
  return get<LoyaltyData>(`/api/loyalty?wallet=${wallet}&mint=${mint}`);
}

export async function fetchLeaderboard(mint: string): Promise<LeaderboardEntry[]> {
  return get<LeaderboardEntry[]>(`/api/leaderboard?mint=${mint}`);
}

export async function fetchTokenStats(mint: string, wallet?: string | null): Promise<TokenStats> {
  const q = wallet ? `?mint=${mint}&wallet=${wallet}` : `?mint=${mint}`;
  return get<TokenStats>(`/api/token-stats${q}`);
}

export async function fetchBuybackHistory(mint: string): Promise<BuybackDataPoint[]> {
  return get<BuybackDataPoint[]>(`/api/buyback-history?mint=${mint}`);
}

export async function fetchMarketStats(mint: string): Promise<MarketStats> {
  return get<MarketStats>(`/api/market-stats?mint=${mint}`);
}

export async function fetchTopHolders(mint: string): Promise<TopHolder[]> {
  return get<TopHolder[]>(`/api/top-holders?mint=${mint}`);
}

/** Trigger a manual payout cycle (admin). */
export async function triggerManualPayout(secret: string): Promise<void> {
  const res = await fetch(`${BACKEND_URL}/admin/run-payout`, {
    method: 'POST',
    headers: { Authorization: secret },
  });
  if (!res.ok) throw new Error('Unauthorized or server error');
}
