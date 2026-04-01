import { motion } from 'framer-motion';

interface MomentumSliderProps {
  value: number; // 0–100, where 0 = full Stability, 100 = full Growth
  onChange: (v: number) => void;
  disabled?: boolean;
}

export function MomentumSlider({ value, onChange, disabled = false }: MomentumSliderProps) {
  const stabilityPct = 100 - value;
  const growthPct = value;

  return (
    <div className="flex flex-col gap-3">
      {/* Labels */}
      <div className="flex justify-between text-xs font-mono text-white/50 px-1">
        <span className="text-[#FFD700]/80">⚓ Stability</span>
        <span className="text-[#00FF87]/80">Growth ⚡</span>
      </div>

      {/* Track + Thumb */}
      <div className="relative">
        {/* Gradient track fill */}
        <div
          className="absolute top-1/2 left-0 h-1.5 rounded-full -translate-y-1/2 pointer-events-none"
          style={{
            width: `${value}%`,
            background: 'linear-gradient(90deg, #FFD700 0%, #00FF87 100%)',
            boxShadow: '0 0 8px #00FF8780',
          }}
        />
        <input
          type="range"
          min={0}
          max={100}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          disabled={disabled}
          className="relative z-10 w-full"
          style={{ opacity: disabled ? 0.5 : 1 }}
        />
      </div>

      {/* Projection pills */}
      <motion.div
        className="grid grid-cols-2 gap-2"
        layout
      >
        <motion.div
          className="glass-sm px-3 py-2 text-center"
          animate={{ borderColor: `rgba(255, 215, 0, ${0.08 + (stabilityPct / 100) * 0.3})` }}
          transition={{ duration: 0.4 }}
        >
          <p className="text-[10px] text-white/40 uppercase tracking-wide mb-0.5">Whale Silo</p>
          <p className="text-base font-bold font-mono text-[#FFD700]">{stabilityPct}%</p>
        </motion.div>
        <motion.div
          className="glass-sm px-3 py-2 text-center"
          animate={{ borderColor: `rgba(0, 255, 135, ${0.08 + (growthPct / 100) * 0.3})` }}
          transition={{ duration: 0.4 }}
        >
          <p className="text-[10px] text-white/40 uppercase tracking-wide mb-0.5">Community Silo</p>
          <p className="text-base font-bold font-mono text-[#00FF87]">{growthPct}%</p>
        </motion.div>
      </motion.div>
    </div>
  );
}
