import { useEffect, useState } from 'react';
import { fetchLoyaltyData, fetchLeaderboard, type LoyaltyData, type LeaderboardEntry } from '../lib/api';

export function useLoyalty(wallet: string | null, mint: string | null) {
  const [loyalty, setLoyalty] = useState<LoyaltyData | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!wallet || !mint) return;

    let cancelled = false;

    async function load() {
      if (!wallet || !mint) return;
      setLoading(true);
      try {
        const [loyaltyData, board] = await Promise.all([
          fetchLoyaltyData(wallet, mint),
          fetchLeaderboard(mint),
        ]);
        if (!cancelled) {
          setLoyalty(loyaltyData);
          setLeaderboard(board);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load loyalty data');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
  }, [wallet, mint]);

  return { loyalty, leaderboard, loading, error };
}
