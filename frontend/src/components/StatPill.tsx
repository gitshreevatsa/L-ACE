import { useCountUp } from '../hooks/useCountUp';

interface StatPillProps {
  label: string;
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  color?: 'green' | 'gold' | 'white';
}

export function StatPill({
  label,
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
  color = 'white',
}: StatPillProps) {
  const animated = useCountUp(value, 900, decimals);

  const colorClass =
    color === 'green'
      ? 'neon-text'
      : color === 'gold'
      ? 'gold-text'
      : 'text-white';

  return (
    <div className="glass-sm px-3 py-2 flex flex-col items-center min-w-[80px]">
      <span className={`text-lg font-bold font-mono tabular-nums ${colorClass}`}>
        {prefix}{animated.toLocaleString()}{suffix}
      </span>
      <span className="text-[10px] text-white/40 mt-0.5 uppercase tracking-wide">{label}</span>
    </div>
  );
}
