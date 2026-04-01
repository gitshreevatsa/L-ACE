import { useEffect, useState } from 'react';
import { fetchVaultStats, type VaultStats } from '../lib/api';

const POLL_INTERVAL_MS = 15_000;

export function useVaultStats(mint: string | null) {
  const [stats, setStats] = useState<VaultStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!mint) return;

    let cancelled = false;

    async function load() {
      if (!mint) return;
      setLoading(true);
      try {
        const data = await fetchVaultStats(mint);
        if (!cancelled) setStats(data);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load vault stats');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    const interval = setInterval(load, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [mint]);

  return { stats, loading, error };
}
