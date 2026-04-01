import { motion } from 'framer-motion';
import { useCountUp } from '../hooks/useCountUp';
import type { VaultStats } from '../lib/api';

interface ProjectionCardsProps {
  stats: VaultStats | null;
  sliderValue: number;
}

function lamportsToSol(lamports: string | number): number {
  return Number(lamports) / 1e9;
}

function ProjectionCard({
  label,
  value,
  suffix,
  color,
  sublabel,
  delay,
}: {
  label: string;
  value: number;
  suffix: string;
  color: 'green' | 'gold';
  sublabel?: string;
  delay?: number;
}) {
  const animated = useCountUp(value, 900, 3);
  const colorClass = color === 'green' ? 'text-[#00FF87]' : 'text-[#FFD700]';
  const glowColor = color === 'green' ? 'rgba(0,255,135,0.12)' : 'rgba(255,215,0,0.12)';
  const borderColor = color === 'green' ? 'rgba(0,255,135,0.20)' : 'rgba(255,215,0,0.20)';

  return (
    <motion.div
      className="glass-sm px-4 py-3"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: delay ?? 0, duration: 0.4 }}
      style={{ boxShadow: `0 0 20px ${glowColor}`, borderColor }}
    >
      <p className="text-[10px] text-white/40 uppercase tracking-wide">{label}</p>
      <p className={`text-xl font-bold font-mono mt-1 tabular-nums ${colorClass}`}>
        {animated.toFixed(3)}
        <span className="text-xs font-normal ml-1 text-white/50">{suffix}</span>
      </p>
      {sublabel && <p className="text-[10px] text-white/30 mt-0.5">{sublabel}</p>}
    </motion.div>
  );
}

export function ProjectionCards({ stats, sliderValue }: ProjectionCardsProps) {
  const vaultSol = stats ? lamportsToSol(stats.vaultLamports) : 0;
  const overflowSol = stats ? lamportsToSol(stats.overflowLamports) : 0;
  const growthPct = sliderValue / 100;
  const stabilityPct = 1 - growthPct;

  const whaleSilo = vaultSol * stabilityPct;
  const communitySilo = vaultSol * growthPct;

  return (
    <div className="grid grid-cols-2 gap-3">
      <ProjectionCard
        label="Whale Silo Est."
        value={whaleSilo}
        suffix="SOL"
        color="gold"
        sublabel={`Top ${stats?.whaleThreshold ?? 100} holders`}
        delay={0}
      />
      <ProjectionCard
        label="Community Est."
        value={communitySilo}
        suffix="SOL"
        color="green"
        sublabel="Top 500 fans"
        delay={0.05}
      />
      <ProjectionCard
        label="Overflow / Buyback"
        value={overflowSol}
        suffix="SOL"
        color="gold"
        sublabel="Queued for swap"
        delay={0.10}
      />
      <ProjectionCard
        label="Total Distributed"
        value={stats ? lamportsToSol(stats.totalDistributed) : 0}
        suffix="SOL"
        color="green"
        sublabel={`${stats?.distributionCount ?? 0} rounds`}
        delay={0.15}
      />
    </div>
  );
}
