import { motion } from 'framer-motion';
import { TrendingUp, Droplets, Zap } from 'lucide-react';
import type { MarketStats } from '../lib/api';

// ── Skeleton helper ───────────────────────────────────────────────────────────

function Skeleton({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-block animate-pulse rounded bg-white/10 ${className}`}
    />
  );
}

// ── Number formatters ─────────────────────────────────────────────────────────

function formatUsd(value: number | null): string {
  if (value === null) return '—';
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}

function formatPrice(price: number): string {
  if (price <= 0) return '$0';
  if (price >= 1) return `$${price.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  if (price >= 0.01) return `$${price.toFixed(4)}`;
  if (price >= 0.0001) return `$${price.toFixed(6)}`;
  // Very small numbers: compute how many decimal places to show 4 sig figs
  const magnitude = Math.floor(Math.log10(price));
  const decimals = Math.min(-magnitude + 3, 12);
  return `$${price.toFixed(decimals)}`;
}

// ── Stage badge ───────────────────────────────────────────────────────────────

function StageBadge({
  stage,
  bondingCurve,
}: {
  stage: MarketStats['stage'];
  bondingCurve?: number | null;
}) {
  if (stage === 'graduated') {
    return (
      <span
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
        style={{ background: 'rgba(255,215,0,0.15)', color: '#FFD700' }}
      >
        <Zap size={10} />
        Graduated · Meteora DAMM
      </span>
    );
  }
  if (stage === 'bonding_curve') {
    return (
      <span
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
        style={{ background: 'rgba(0,255,135,0.15)', color: '#00FF87' }}
      >
        <TrendingUp size={10} />
        Bonding Curve{bondingCurve != null ? ` · ${bondingCurve.toFixed(1)}%` : ''}
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
      style={{ background: 'rgba(255,255,255,0.08)', color: 'rgba(255,255,255,0.5)' }}
    >
      Pre-Launch
    </span>
  );
}

// ── Trading activity panel ────────────────────────────────────────────────────

function TradingStats({
  stats24h,
}: {
  stats24h: MarketStats['stats24h'];
}) {
  const numBuys = stats24h?.numBuys ?? null;
  const numSells = stats24h?.numSells ?? null;
  const numTraders = stats24h?.numTraders ?? null;
  const priceChange = stats24h?.priceChange ?? null;

  const priceChangeColor =
    priceChange === null ? 'rgba(255,255,255,0.5)' : priceChange >= 0 ? '#00FF87' : '#FF4D4D';
  const priceChangeSign = priceChange !== null && priceChange >= 0 ? '+' : '';

  return (
    <div className="flex flex-col gap-1 w-full">
      <div className="flex items-center gap-2 text-xs font-mono">
        <span style={{ color: '#00FF87' }}>
          B: {numBuys !== null ? numBuys.toLocaleString() : '—'}
        </span>
        <span className="text-white/30">/</span>
        <span style={{ color: '#FF4D4D' }}>
          S: {numSells !== null ? numSells.toLocaleString() : '—'}
        </span>
      </div>
      <div className="flex items-center gap-3 text-[10px] text-white/50">
        <span>
          Traders:{' '}
          <span className="text-white/80 font-mono">
            {numTraders !== null ? numTraders.toLocaleString() : '—'}
          </span>
        </span>
        {priceChange !== null && (
          <span>
            24h:{' '}
            <span className="font-mono font-semibold" style={{ color: priceChangeColor }}>
              {priceChangeSign}{priceChange.toFixed(2)}%
            </span>
          </span>
        )}
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export function MarketStatsCard({
  stats,
  loading,
}: {
  stats: MarketStats | null;
  loading: boolean;
}) {
  return (
    <motion.div
      className="glass-sm p-4 flex flex-col gap-3"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-white/60 uppercase tracking-wider">
          Market Stats
        </span>
        {loading ? (
          <Skeleton className="w-24 h-4" />
        ) : stats ? (
          <StageBadge stage={stats.stage} bondingCurve={stats.bondingCurve} />
        ) : null}
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        {/* Price */}
        <div className="flex flex-col gap-0.5">
          <span className="text-[10px] text-white/40 uppercase tracking-wider">Price</span>
          {loading ? (
            <Skeleton className="w-20 h-4" />
          ) : (
            <span className="text-sm font-mono font-semibold">
              {stats?.priceUsdc != null
                ? formatPrice(stats.priceUsdc)
                : stats?.priceInSol != null
                ? `${formatPrice(stats.priceInSol).replace('$', '')} SOL`
                : '—'}
            </span>
          )}
        </div>

        {/* 24h Volume */}
        <div className="flex flex-col gap-0.5">
          <span className="text-[10px] text-white/40 uppercase tracking-wider">24h Volume</span>
          {loading ? (
            <Skeleton className="w-16 h-4" />
          ) : (
            <span className="text-sm font-semibold">{formatUsd(stats?.volume24h ?? null)}</span>
          )}
        </div>

        {/* Market Cap */}
        <div className="flex flex-col gap-0.5">
          <span className="text-[10px] text-white/40 uppercase tracking-wider">Mkt Cap</span>
          {loading ? (
            <Skeleton className="w-16 h-4" />
          ) : (
            <span className="text-sm font-semibold">{formatUsd(stats?.marketCapUsdc ?? null)}</span>
          )}
        </div>

        {/* Graduated: SOL Liquidity | Otherwise: Trading Activity */}
        {!loading && stats?.stage === 'graduated' && stats.dammStats ? (
          <div className="flex flex-col gap-0.5">
            <span className="text-[10px] text-white/40 uppercase tracking-wider">SOL Liquidity</span>
            <span className="text-sm font-semibold" style={{ color: '#FFD700' }}>
              {stats.dammStats.solLiquidity.toFixed(2)} SOL
            </span>
          </div>
        ) : !loading && stats ? (
          <div className="flex flex-col gap-0.5 col-span-2">
            <span className="text-[10px] text-white/40 uppercase tracking-wider">Trading Activity (24h)</span>
            <TradingStats stats24h={stats.stats24h ?? null} />
          </div>
        ) : loading ? (
          <div className="flex flex-col gap-0.5">
            <Skeleton className="w-16 h-3 mb-1" />
            <Skeleton className="w-24 h-4" />
          </div>
        ) : null}
      </div>

      {/* Holder composition pills */}
      {!loading && stats && (stats.topHoldersPercentage !== null || stats.botHoldersPercentage !== null) && (
        <div className="flex items-center gap-2 flex-wrap">
          {stats.topHoldersPercentage !== null && (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium"
              style={{ background: 'rgba(255,215,0,0.12)', color: '#FFD700' }}
            >
              Top holders: {stats.topHoldersPercentage.toFixed(1)}%
            </span>
          )}
          {stats.botHoldersPercentage !== null && (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium"
              style={{ background: 'rgba(255,77,77,0.12)', color: '#FF8080' }}
            >
              Bot holders: {stats.botHoldersPercentage.toFixed(1)}%
            </span>
          )}
        </div>
      )}

      {/* DAMM section */}
      {!loading && stats?.stage === 'graduated' && stats.dammStats && (
        <motion.div
          className="mt-1 pt-3 border-t border-white/8 flex flex-col gap-2"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.1 }}
        >
          <div className="flex items-center gap-1.5 mb-0.5">
            <Droplets size={12} style={{ color: '#FFD700' }} />
            <span className="text-[11px] font-semibold" style={{ color: '#FFD700' }}>
              Meteora DAMM v2
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="flex flex-col gap-0.5">
              <span className="text-[10px] text-white/40">SOL Reserve</span>
              <span className="text-xs font-mono font-semibold">
                {stats.dammStats.solLiquidity.toFixed(2)}
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-[10px] text-white/40">Token Reserve</span>
              <span className="text-xs font-mono font-semibold">
                {stats.dammStats.tokenLiquidity >= 1_000_000
                  ? `${(stats.dammStats.tokenLiquidity / 1_000_000).toFixed(1)}M`
                  : stats.dammStats.tokenLiquidity >= 1_000
                  ? `${(stats.dammStats.tokenLiquidity / 1_000).toFixed(1)}K`
                  : stats.dammStats.tokenLiquidity.toFixed(0)}
              </span>
            </div>
            <div className="flex flex-col gap-0.5">
              <span className="text-[10px] text-white/40">Price in SOL</span>
              <span className="text-xs font-mono font-semibold">
                {stats.dammStats.priceInSol.toFixed(8)}
              </span>
            </div>
          </div>
        </motion.div>
      )}
    </motion.div>
  );
}
