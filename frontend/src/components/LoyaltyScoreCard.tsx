import { motion } from 'framer-motion';
import { Shield, Star } from 'lucide-react';
import { useCountUp } from '../hooks/useCountUp';
import type { LoyaltyData, XStatus } from '../lib/api';

interface LoyaltyScoreCardProps {
  data: LoyaltyData | null;
  loading?: boolean;
  xStatus?: XStatus | null;
}

function MultiplierBadge({
  label,
  value,
  active,
  icon,
}: {
  label: string;
  value: string;
  active: boolean;
  icon: React.ReactNode;
}) {
  return (
    <div
      className={`glass-sm flex items-center gap-1.5 px-2.5 py-1.5 transition-all duration-300 ${
        active
          ? 'border-[rgba(0,255,135,0.30)] shadow-[0_0_12px_rgba(0,255,135,0.15)]'
          : 'opacity-40'
      }`}
    >
      <span className={active ? 'text-[#00FF87]' : 'text-white/30'}>{icon}</span>
      <div>
        <p className="text-[9px] text-white/40 uppercase leading-none">{label}</p>
        <p className={`text-xs font-bold font-mono ${active ? 'text-[#00FF87]' : 'text-white/40'}`}>
          {value}
        </p>
      </div>
    </div>
  );
}

export function LoyaltyScoreCard({ data, loading = false, xStatus }: LoyaltyScoreCardProps) {
  const score = useCountUp(data?.loyaltyScore ?? 0, 1200, 0);

  if (loading) {
    return (
      <div className="glass p-5 flex flex-col gap-3 animate-pulse">
        <div className="h-3 bg-white/10 rounded w-1/3" />
        <div className="h-16 bg-white/10 rounded-xl" />
        <div className="h-3 bg-white/10 rounded w-2/3" />
      </div>
    );
  }

  const holdMult = data?.holdMultiplier ?? 1;
  const isOg = data?.isOg ?? false;
  const holdDays = data?.holdDays ?? 0;
  const xConnected = xStatus?.connected ?? false;
  const xEligible = xStatus?.eligible ?? false;
  const socialMult = xStatus?.socialMultiplier ?? 1;

  // Score tier
  let tier = 'Scout';
  let tierColor = 'text-white/50';
  if (score >= 10000) { tier = 'Legend'; tierColor = 'text-[#FFD700]'; }
  else if (score >= 5000) { tier = 'Diamond'; tierColor = 'text-[#00FF87]'; }
  else if (score >= 1000) { tier = 'Gold'; tierColor = 'text-[#FFD70080]'; }
  else if (score >= 100) { tier = 'Silver'; tierColor = 'text-white/70'; }

  return (
    <motion.div
      className="glass p-5 flex flex-col gap-4"
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4 }}
    >
      {/* Score display */}
      <div className="flex items-end justify-between">
        <div>
          <p className="text-[10px] text-white/40 uppercase tracking-widest mb-1">
            Loyalty Score
          </p>
          <motion.p
            className="text-5xl font-bold font-mono tabular-nums neon-text leading-none"
            key={score}
          >
            {score.toLocaleString()}
          </motion.p>
          <p className={`text-xs font-semibold mt-1 ${tierColor}`}>{tier}</p>
        </div>

        {/* Circular ring */}
        <div className="relative w-16 h-16">
          <svg viewBox="0 0 64 64" className="w-full h-full -rotate-90">
            <circle
              cx="32" cy="32" r="26"
              fill="none"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth="6"
            />
            <circle
              cx="32" cy="32" r="26"
              fill="none"
              stroke="#00FF87"
              strokeWidth="6"
              strokeDasharray={`${2 * Math.PI * 26}`}
              strokeDashoffset={`${2 * Math.PI * 26 * (1 - Math.min(score / 10000, 1))}`}
              strokeLinecap="round"
              style={{ filter: 'drop-shadow(0 0 6px #00FF87)', transition: 'stroke-dashoffset 1s ease' }}
            />
          </svg>
          {isOg && (
            <div className="absolute inset-0 flex items-center justify-center">
              <Star size={14} className="text-[#FFD700]" fill="#FFD700" />
            </div>
          )}
        </div>
      </div>

      {/* Multiplier badges */}
      <div className="flex flex-wrap gap-2">
        <MultiplierBadge
          label="OG Status"
          value="2.0×"
          active={isOg}
          icon={<Star size={11} fill={isOg ? '#FFD700' : 'none'} />}
        />
        <MultiplierBadge
          label={`Hold ${holdDays}d`}
          value={`${holdMult.toFixed(1)}×`}
          active={holdMult > 1}
          icon={<Shield size={11} />}
        />
        <MultiplierBadge
          label={
            !xConnected
              ? 'Social — Connect X'
              : `Social ${socialMult.toFixed(1)}×`
          }
          value={
            !xConnected
              ? '—'
              : `${socialMult.toFixed(1)}×`
          }
          active={xConnected && xEligible}
          icon={<span className="text-[11px] leading-none">𝕏</span>}
        />
      </div>

      {/* Score formula */}
      <div className="glass-sm px-3 py-2 flex items-center justify-between text-[10px] font-mono text-white/30">
        <span>Balance</span>
        <span>×</span>
        <span className={holdMult > 1 ? 'text-[#00FF87]/70' : ''}>Hold {holdMult.toFixed(1)}×</span>
        <span>×</span>
        <span className={isOg ? 'text-[#FFD700]/70' : ''}>OG {isOg ? '2.0' : '1.0'}×</span>
        <span>×</span>
        <span className={xConnected && xEligible ? 'text-[#00FF87]/70' : ''}>
          Social {xConnected ? `${socialMult.toFixed(1)}` : '1.0'}×
        </span>
        <span>=</span>
        <span className="neon-text font-bold">{score.toLocaleString()}</span>
      </div>
    </motion.div>
  );
}
