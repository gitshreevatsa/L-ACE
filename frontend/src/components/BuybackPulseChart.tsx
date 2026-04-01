import { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { motion } from 'framer-motion';
import { fetchBuybackHistory, type BuybackDataPoint } from '../lib/api';

interface BuybackPulseChartProps {
  mint: string | null;
  isFlashing?: boolean;
}

interface ChartDatum {
  time: string;
  sol: number;
}

function toSol(lamports: number): number {
  return lamports / 1e9;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

// Custom animated dot for the last data point
function PulsingDot(props: {
  cx?: number;
  cy?: number;
  isFlashing?: boolean;
}) {
  const { cx = 0, cy = 0, isFlashing } = props;
  return (
    <g>
      {isFlashing && (
        <>
          <circle cx={cx} cy={cy} r={14} fill="#00FF87" opacity={0.15}>
            <animate attributeName="r" values="8;20;8" dur="1.4s" repeatCount="indefinite" />
            <animate attributeName="opacity" values="0.3;0;0.3" dur="1.4s" repeatCount="indefinite" />
          </circle>
          <circle cx={cx} cy={cy} r={7} fill="#00FF87" opacity={0.25}>
            <animate attributeName="r" values="4;12;4" dur="1.4s" repeatCount="indefinite" />
            <animate attributeName="opacity" values="0.5;0;0.5" dur="1.4s" repeatCount="indefinite" />
          </circle>
        </>
      )}
      <circle cx={cx} cy={cy} r={4} fill="#00FF87" stroke="#000" strokeWidth={2} />
    </g>
  );
}

// Custom tooltip
function ChartTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ value: number }>;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="glass-sm px-3 py-2 text-xs font-mono">
      <p className="text-[#00FF87]">{payload[0]?.value?.toFixed(3)} SOL</p>
    </div>
  );
}

// Fallback mock data when no mint is configured
function mockData(): ChartDatum[] {
  const now = Date.now();
  return Array.from({ length: 14 }, (_, i) => ({
    time: formatTime(now - (13 - i) * 86400_000),
    sol: 0.1 + Math.random() * 0.8 * (i / 14),
  }));
}

export function BuybackPulseChart({ mint, isFlashing = false }: BuybackPulseChartProps) {
  const [data, setData] = useState<ChartDatum[]>(mockData);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!mint) return;
    setLoading(true);
    fetchBuybackHistory(mint)
      .then((pts: BuybackDataPoint[]) => {
        if (pts.length === 0) return;
        setData(pts.map((p) => ({ time: formatTime(p.ts), sol: toSol(p.overflowLamports) })));
      })
      .catch(() => { /* keep mock data */ })
      .finally(() => setLoading(false));
  }, [mint]);

  return (
    <div className="relative">
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center z-10">
          <div className="w-4 h-4 border-2 border-[#00FF87] border-t-transparent rounded-full animate-spin" />
        </div>
      )}

      {/* Chart header */}
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs text-white/40 uppercase tracking-wide">Overflow Vault / Buyback Queue</p>
        <motion.div
          className="flex items-center gap-1.5 text-[10px] font-mono text-[#00FF87]"
          animate={isFlashing ? { opacity: [1, 0.3, 1] } : {}}
          transition={{ duration: 0.6, repeat: isFlashing ? Infinity : 0 }}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#00FF87] inline-block" />
          LIVE
        </motion.div>
      </div>

      <ResponsiveContainer width="100%" height={160}>
        <AreaChart data={data} margin={{ top: 8, right: 4, left: -28, bottom: 0 }}>
          <defs>
            <linearGradient id="greenGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#00FF87" stopOpacity={0.35} />
              <stop offset="100%" stopColor="#00FF87" stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="rgba(255,255,255,0.04)"
            vertical={false}
          />
          <XAxis
            dataKey="time"
            tick={{ fill: 'rgba(255,255,255,0.25)', fontSize: 9, fontFamily: 'JetBrains Mono' }}
            tickLine={false}
            axisLine={false}
          />
          <YAxis
            tick={{ fill: 'rgba(255,255,255,0.25)', fontSize: 9, fontFamily: 'JetBrains Mono' }}
            tickLine={false}
            axisLine={false}
            tickFormatter={(v: number) => `${v.toFixed(1)}`}
          />
          <Tooltip content={<ChartTooltip />} />
          <Area
            type="monotone"
            dataKey="sol"
            stroke="#00FF87"
            strokeWidth={2}
            fill="url(#greenGrad)"
            dot={false}
            activeDot={<PulsingDot isFlashing={isFlashing} />}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
