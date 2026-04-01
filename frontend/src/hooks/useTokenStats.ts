import { useEffect, useState } from 'react';
import { fetchTokenStats, type TokenStats } from '../lib/api';

export function useTokenStats(mint: string | null, wallet: string | null) {
  const [stats, setStats] = useState<TokenStats | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!mint) return;
    let cancelled = false;

    async function load() {
      if (!mint) return;
      setLoading(true);
      try {
        const data = await fetchTokenStats(mint, wallet);
        if (!cancelled) setStats(data);
      } catch {
        // silently fail — UI shows dashes
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => { cancelled = true; };
  }, [mint, wallet]);

  return { stats, loading };
}
