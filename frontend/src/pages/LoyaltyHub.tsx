import { motion } from 'framer-motion';
import { useWallet } from '@solana/wallet-adapter-react';

import { GlassCard } from '../components/GlassCard';
import { LoyaltyScoreCard } from '../components/LoyaltyScoreCard';
import { QuestBoard } from '../components/QuestBoard';
import { Leaderboard } from '../components/Leaderboard';
import { ClaimButton } from '../components/ClaimButton';
import { WalletButton } from '../components/WalletButton';
import { TokenStatsCard } from '../components/TokenStatsCard';
import { MarketStatsCard } from '../components/MarketStatsCard';
import { TopHoldersCard } from '../components/TopHoldersCard';
import { useLoyalty } from '../hooks/useLoyalty';
import { useTokenStats } from '../hooks/useTokenStats';
import { useMarketStats } from '../hooks/useMarketStats';
import { useXStatus } from '../hooks/useXStatus';

export function LoyaltyHub({ mint }: { mint: string }) {
  const { publicKey } = useWallet();
  const wallet = publicKey?.toBase58() ?? null;

  const { loyalty, leaderboard, loading } = useLoyalty(wallet, mint);
  const { stats: tokenStats, loading: tokenStatsLoading } = useTokenStats(mint, wallet);
  const { stats: marketStats, loading: marketLoading } = useMarketStats(mint);
  const xStatus = useXStatus(wallet);

  return (
    <motion.div
      className="flex flex-col gap-4 p-4 max-w-md mx-auto min-h-dvh"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
    >
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between pt-2">
        <div>
          <h1 className="text-lg font-bold tracking-tight">Loyalty Hub</h1>
          <p className="text-xs text-white/35 mt-0.5">Your community standing</p>
        </div>
        <WalletButton />
      </div>

      {/* ── Token Stats — always visible ───────────────────────────────── */}
      <TokenStatsCard
        stats={tokenStats}
        loading={tokenStatsLoading}
        mint={mint}
        walletConnected={!!publicKey}
      />

      {/* ── Market Stats ───────────────────────────────────────────────── */}
      <MarketStatsCard stats={marketStats} loading={marketLoading} />

      {/* ── Top Holders ────────────────────────────────────────────────── */}
      <TopHoldersCard mint={mint} />

      {/* ── Connect prompt ──────────────────────────────────────────────── */}
      {!publicKey && (
        <motion.div
          className="glass p-6 flex flex-col items-center gap-4 text-center"
          initial={{ opacity: 0, scale: 0.97 }}
          animate={{ opacity: 1, scale: 1 }}
        >
          <div className="w-16 h-16 rounded-full bg-[rgba(0,255,135,0.10)] flex items-center justify-center">
            <span className="text-3xl">👛</span>
          </div>
          <p className="text-sm text-white/60">
            Connect your wallet to see your loyalty score and claim rewards
          </p>
          <WalletButton />
        </motion.div>
      )}

      {/* ── Score Card ─────────────────────────────────────────────────── */}
      {publicKey && (
        <LoyaltyScoreCard data={loyalty} loading={loading} xStatus={xStatus} />
      )}

      {/* ── Claim Button ───────────────────────────────────────────────── */}
      {publicKey && (
        <GlassCard className="p-4">
          <p className="text-xs font-semibold text-white/60 uppercase tracking-wider mb-3">
            Pending Rewards
          </p>
          {loyalty?.lastPayoutAt && (
            <p className="text-xs text-white/35 mb-3">
              Last payout: {new Date(loyalty.lastPayoutAt).toLocaleDateString()}
            </p>
          )}
          <ClaimButton disabled={loading} />
        </GlassCard>
      )}

      {/* ── Quest Board ─────────────────────────────────────────────────── */}
      <GlassCard className="p-4">
        <QuestBoard loyalty={loyalty} xStatus={xStatus} wallet={wallet} />
      </GlassCard>

      {/* ── Leaderboard ─────────────────────────────────────────────────── */}
      <GlassCard className="p-4">
        <Leaderboard entries={leaderboard} currentWallet={wallet} />
      </GlassCard>

      {/* ── Footer ───────────────────────────────────────────────────────── */}
      <p className="text-[10px] text-white/20 text-center pb-4">
        Scores update daily · Payouts every 24h at 00:05 UTC
      </p>
    </motion.div>
  );
}
