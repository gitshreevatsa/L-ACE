import { motion } from 'framer-motion';
import { Star, Crown } from 'lucide-react';
import type { LeaderboardEntry } from '../lib/api';

interface LeaderboardProps {
  entries: LeaderboardEntry[];
  currentWallet?: string | null;
}

function truncate(addr: string) {
  return `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

function rankColor(rank: number): string {
  if (rank === 1) return 'text-[#FFD700]';
  if (rank === 2) return 'text-[rgba(200,200,200,0.9)]';
  if (rank === 3) return 'text-[#cd7f32]';
  return 'text-white/30';
}

function RankIcon({ rank }: { rank: number }) {
  if (rank === 1) return <Crown size={13} className="text-[#FFD700]" fill="#FFD700" />;
  return <span className={`font-bold font-mono text-xs tabular-nums ${rankColor(rank)}`}>{rank}</span>;
}

export function Leaderboard({ entries, currentWallet }: LeaderboardProps) {
  if (entries.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-10 text-white/25 text-sm">
        No leaderboard data yet
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-semibold text-white/60 uppercase tracking-wider mb-1">
        Top Loyalty Holders
      </p>

      {entries.slice(0, 10).map((entry, i) => {
        if (!entry.walletAddress) return null;
        const isMe = currentWallet && entry.walletAddress === currentWallet;

        return (
          <motion.div
            key={entry.walletAddress}
            className={`
              glass-sm flex items-center gap-3 px-3 py-2.5
              transition-all duration-200
              ${isMe ? 'border-[rgba(0,255,135,0.35)] bg-[rgba(0,255,135,0.06)] shadow-[0_0_12px_rgba(0,255,135,0.10)]' : ''}
              ${entry.rank === 1 ? 'border-[rgba(255,215,0,0.20)]' : ''}
            `}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.04, duration: 0.3 }}
          >
            {/* Rank */}
            <div className="w-6 flex items-center justify-center shrink-0">
              <RankIcon rank={entry.rank} />
            </div>

            {/* Avatar placeholder */}
            <div
              className="w-8 h-8 rounded-full shrink-0 flex items-center justify-center text-xs font-bold"
              style={{
                background: `hsl(${(entry.walletAddress.charCodeAt(0) * 37) % 360}, 60%, 25%)`,
                border: '1px solid rgba(255,255,255,0.10)',
              }}
            >
              {entry.walletAddress.slice(0, 2).toUpperCase()}
            </div>

            {/* Wallet + badges */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <span className={`text-sm font-mono ${isMe ? 'text-[#00FF87]' : 'text-white/80'}`}>
                  {truncate(entry.walletAddress)}
                </span>
                {isMe && (
                  <span className="text-[9px] font-bold bg-[#00FF87] text-black px-1.5 py-0.5 rounded-full leading-none">
                    YOU
                  </span>
                )}
                {entry.isOg && (
                  <Star size={10} className="text-[#FFD700] shrink-0" fill="#FFD700" />
                )}
              </div>
            </div>

            {/* Score */}
            <span
              className={`text-sm font-bold font-mono tabular-nums shrink-0 ${
                isMe ? 'neon-text' : entry.rank <= 3 ? rankColor(entry.rank) : 'text-white/50'
              }`}
            >
              {entry.loyaltyScore.toLocaleString()}
            </span>
          </motion.div>
        );
      })}
    </div>
  );
}
