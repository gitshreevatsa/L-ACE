import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Trophy } from 'lucide-react';
import { fetchTopHolders, type TopHolder } from '../lib/api';

function shortenAddress(addr: string): string {
  if (addr.length <= 10) return addr;
  return `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

function Skeleton({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-block animate-pulse rounded bg-white/10 ${className}`} />
  );
}

const RANK_COLORS = ['#FFD700', '#C0C0C0', '#CD7F32', 'rgba(255,255,255,0.5)', 'rgba(255,255,255,0.4)'];

export function TopHoldersCard({ mint }: { mint: string }) {
  const [holders, setHolders] = useState<TopHolder[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchTopHolders(mint)
      .then((data) => {
        if (!cancelled) setHolders(data.slice(0, 5));
      })
      .catch(() => {/* silently fail */})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [mint]);

  return (
    <motion.div
      className="glass-sm p-4 flex flex-col gap-3"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
    >
      <div className="flex items-center gap-2">
        <Trophy size={13} style={{ color: '#FFD700' }} />
        <span className="text-xs font-semibold text-white/60 uppercase tracking-wider">
          Top Holders
        </span>
      </div>

      <div className="flex flex-col gap-2">
        {loading
          ? Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton className="w-4 h-3" />
                <Skeleton className="flex-1 h-3" />
                <Skeleton className="w-10 h-3" />
                <Skeleton className="w-8 h-3" />
              </div>
            ))
          : holders.length === 0
          ? <p className="text-xs text-white/30 text-center py-2">No holder data available</p>
          : holders.map((h, i) => (
              <div key={h.address} className="flex items-center gap-3 text-xs">
                <span
                  className="w-4 text-center font-bold shrink-0"
                  style={{ color: RANK_COLORS[i] ?? 'rgba(255,255,255,0.4)' }}
                >
                  {i + 1}
                </span>
                <span className="flex-1 font-mono text-white/60 truncate">
                  {shortenAddress(h.address)}
                </span>
                <span className="font-mono text-white/80 shrink-0">
                  {h.percentage != null ? `${h.percentage.toFixed(2)}%` : '—'}
                </span>
              </div>
            ))}
      </div>
    </motion.div>
  );
}
