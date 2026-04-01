import { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { fetchXStatus, type XStatus } from '../lib/api';

export function useXStatus(wallet: string | null): XStatus | null {
  const [xStatus, setXStatus] = useState<XStatus | null>(null);

  async function refresh(addr: string) {
    try {
      const status = await fetchXStatus(addr);
      setXStatus(status);
    } catch {
      // silently ignore — X status is non-critical
    }
  }

  // On mount: handle OAuth callback params
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('xConnected');
    const errored = params.get('xError');

    if (connected === '1') {
      toast.success('X account connected!');
      // Clean the param
      params.delete('xConnected');
      const newSearch = params.toString();
      window.history.replaceState(
        null,
        '',
        newSearch ? `?${newSearch}` : window.location.pathname,
      );
    } else if (errored === '1') {
      toast.error('Failed to connect X account. Please try again.');
      params.delete('xError');
      const newSearch = params.toString();
      window.history.replaceState(
        null,
        '',
        newSearch ? `?${newSearch}` : window.location.pathname,
      );
    }
  }, []);

  // Fetch whenever wallet changes
  useEffect(() => {
    if (!wallet) {
      setXStatus(null);
      return;
    }
    void refresh(wallet);
  }, [wallet]);

  return xStatus;
}
