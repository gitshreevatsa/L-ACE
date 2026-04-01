import { useEffect, useState } from 'react';
import { fetchMarketStats, type MarketStats } from '../lib/api';

export function useMarketStats(mint: string | null) {
  const [stats, setStats] = useState<MarketStats | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!mint) return;
    let cancelled = false;
    async function load() {
      if (!mint) return;
      setLoading(true);
      try {
        const data = await fetchMarketStats(mint);
        if (!cancelled) setStats(data);
      } catch {
        // silently fail
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [mint]);

  return { stats, loading };
}
