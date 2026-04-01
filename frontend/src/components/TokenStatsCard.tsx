import { motion } from 'framer-motion';
import { Users, Wallet, Crown, Star, Clock } from 'lucide-react';
import type { TokenStats } from '../lib/api';

interface TokenStatsCardProps {
  stats: TokenStats | null;
  loading: boolean;
  mint: string;
  walletConnected: boolean;
}

function formatAmount(ui: number): string {
  if (ui === 0) return '0';
  if (ui >= 1_000_000_000) return `${(ui / 1_000_000_000).toFixed(2)}B`;
  if (ui >= 1_000_000) return `${(ui / 1_000_000).toFixed(2)}M`;
  if (ui >= 1_000) return `${(ui / 1_000).toFixed(2)}K`;
  return ui.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function formatAge(ms: number): string {
  const days = Math.floor(ms / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return '1 day old';
  if (days < 30) return `${days} days old`;
  const months = Math.floor(days / 30);
  return `${months} month${months > 1 ? 's' : ''} old`;
}

function Skeleton() {
  return <span className="inline-block w-14 h-3.5 bg-white/10 rounded animate-pulse" />;
}

function ClassificationBadge({ isWhale, isFan }: { isWhale: boolean; isFan: boolean }) {
  if (isWhale) return (
    <span className="flex items-center gap-1 text-[10px] font-bold bg-[rgba(255,215,0,0.15)] text-[#FFD700] border border-[rgba(255,215,0,0.25)] px-2 py-0.5 rounded-full">
      <Crown size={9} fill="#FFD700" /> WHALE
    </span>
  );
  if (isFan) return (
    <span className="flex items-center gap-1 text-[10px] font-bold bg-[rgba(0,255,135,0.12)] text-[#00FF87] border border-[rgba(0,255,135,0.20)] px-2 py-0.5 rounded-full">
      <Star size={9} fill="#00FF87" /> FAN
    </span>
  );
  return (
    <span className="text-[10px] font-bold text-white/30 border border-white/10 px-2 py-0.5 rounded-full">
      HOLDER
    </span>
  );
}

export function TokenStatsCard({ stats, loading, mint, walletConnected }: TokenStatsCardProps) {
  const ogPct = stats?.cumulativeBuySol != null
    ? Math.min(100, (stats.cumulativeBuySol / stats.ogWindowCapSol) * 100)
    : null;

  return (
    <motion.div
      className="glass p-4 flex flex-col gap-4"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
    >
      {/* ── Header: token identity ───────────────────────────────────────── */}
      <div className="flex items-center gap-3">
        {stats?.tokenImage ? (
          <img
            src={stats.tokenImage}
            alt={stats.tokenSymbol ?? ''}
            className="w-10 h-10 rounded-full shrink-0 object-cover"
            style={{ border: '1px solid rgba(255,255,255,0.10)' }}
          />
        ) : (
          <div className="w-10 h-10 rounded-full shrink-0 bg-white/08 border border-white/10" />
        )}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm font-bold text-white leading-tight">
              {loading ? <Skeleton /> : (stats?.tokenName || '—')}
            </p>
            {stats?.tokenSymbol && (
              <span className="text-[10px] font-mono text-white/40">${stats.tokenSymbol}</span>
            )}
          </div>
          {stats?.tokenAgeMs != null && (
            <p className="flex items-center gap-1 text-[10px] text-white/30 mt-0.5">
              <Clock size={9} />
              {formatAge(stats.tokenAgeMs)}
            </p>
          )}
        </div>
        {walletConnected && stats && (
          <ClassificationBadge isWhale={stats.isWhale} isFan={stats.isFan} />
        )}
      </div>

      {/* ── Stats grid ───────────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 gap-3">
        {/* Total holders */}
        <div className="glass-sm px-3 py-2.5 flex flex-col gap-1">
          <div className="flex items-center gap-1.5 text-white/40">
            <Users size={11} />
            <span className="text-[10px] uppercase tracking-wide">Holders</span>
          </div>
          <p className="text-lg font-bold font-mono text-white">
            {loading ? <Skeleton /> : (stats?.totalHolders.toLocaleString() ?? '—')}
          </p>
          <p className="text-[9px] text-white/25">token holders</p>
        </div>

        {/* My balance */}
        <div className="glass-sm px-3 py-2.5 flex flex-col gap-1">
          <div className="flex items-center gap-1.5 text-white/40">
            <Wallet size={11} />
            <span className="text-[10px] uppercase tracking-wide">My Balance</span>
          </div>
          <p className="text-lg font-bold font-mono text-[#00FF87]">
            {!walletConnected
              ? <span className="text-white/20 text-sm">—</span>
              : loading
                ? <Skeleton />
                : formatAmount(stats?.walletBalanceUi ?? 0)}
          </p>
          {walletConnected && stats && stats.walletPctOfSupply > 0 && (
            <p className="text-[9px] text-white/25">
              {stats.walletPctOfSupply.toFixed(3)}% of supply
            </p>
          )}
          {!walletConnected && (
            <p className="text-[9px] text-white/25">connect wallet</p>
          )}
        </div>
      </div>

      {/* ── OG window — only shown if DB has registered this mint ────────── */}
      {stats?.cumulativeBuySol != null && ogPct !== null && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-white/40 uppercase tracking-wide">OG Window</span>
            <span className="text-[10px] font-mono text-white/50">
              {stats.cumulativeBuySol.toFixed(2)} / {stats.ogWindowCapSol} SOL
            </span>
          </div>
          <div className="h-1.5 bg-white/08 rounded-full overflow-hidden">
            <motion.div
              className="h-full rounded-full"
              style={{
                background: stats.ogWindowClosed
                  ? 'rgba(255,215,0,0.6)'
                  : 'linear-gradient(90deg, #00FF87, #00cc6a)',
                boxShadow: stats.ogWindowClosed ? '0 0 8px #FFD70060' : '0 0 8px #00FF8760',
              }}
              initial={{ width: 0 }}
              animate={{ width: `${ogPct}%` }}
              transition={{ duration: 0.8, ease: 'easeOut' }}
            />
          </div>
          <p className="text-[9px] text-white/25">
            {stats.ogWindowClosed
              ? 'OG window closed — early backers locked in'
              : 'OG window open — first 5 SOL buyers get OG status'}
          </p>
        </div>
      )}

      {/* Mint address */}
      <p className="text-[9px] text-white/15 font-mono truncate">{mint}</p>
    </motion.div>
  );
}
