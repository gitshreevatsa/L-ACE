/**
 * Checks whether the connected wallet is the legitimate creator of a given mint.
 *
 * Two-layer check:
 *   1. If GlobalConfig PDA already exists on-chain → wallet IS the creator
 *      (the program enforced creator_pubkey at init time; no spoofing possible).
 *   2. If GlobalConfig doesn't exist yet → read the mint account's mintAuthority.
 *      Only the mintAuthority can legitimately call initialize_config.
 *
 * Returns:
 *   isCreator         — wallet is allowed to manage this mint
 *   isInitialized     — GlobalConfig already exists on-chain
 *   loading / error
 */

import { useEffect, useState } from 'react';
import { Connection, PublicKey } from '@solana/web3.js';
import { MintLayout } from '@solana/spl-token';
import { deriveGlobalConfig, SOLANA_RPC } from '../lib/constants';

const connection = new Connection(SOLANA_RPC, 'confirmed');

export interface CreatorStatus {
  isCreator: boolean;
  isInitialized: boolean;
  loading: boolean;
  error: string | null;
}

export function useCreatorStatus(
  walletAddress: string | null,
  mint: string | null,
): CreatorStatus {
  const [status, setStatus] = useState<CreatorStatus>({
    isCreator: false,
    isInitialized: false,
    loading: false,
    error: null,
  });

  useEffect(() => {
    if (!walletAddress || !mint) {
      setStatus({ isCreator: false, isInitialized: false, loading: false, error: null });
      return;
    }

    let cancelled = false;

    async function check() {
      if (!walletAddress || !mint) return;
      setStatus((s) => ({ ...s, loading: true, error: null }));

      try {
        const walletPubkey = new PublicKey(walletAddress);
        const mintPubkey = new PublicKey(mint);
        const [globalConfigPda] = deriveGlobalConfig(walletPubkey);

        // Check 1: does GlobalConfig already exist for this wallet?
        const configInfo = await connection.getAccountInfo(globalConfigPda);
        if (configInfo !== null) {
          // Account exists → this wallet initialized L-ACE for some mint.
          // The program guarantees creator_pubkey == signer, so they're the creator.
          if (!cancelled) {
            setStatus({ isCreator: true, isInitialized: true, loading: false, error: null });
          }
          return;
        }

        // Check 2: GlobalConfig doesn't exist yet — check mint authority.
        const mintInfo = await connection.getAccountInfo(mintPubkey);
        if (!mintInfo) {
          if (!cancelled) {
            setStatus({ isCreator: false, isInitialized: false, loading: false, error: 'Mint account not found' });
          }
          return;
        }

        const mintData = MintLayout.decode(mintInfo.data);
        const mintAuthority = mintData.mintAuthorityOption === 0
          ? null
          : new PublicKey(mintData.mintAuthority);

        const isCreator = mintAuthority !== null && mintAuthority.equals(walletPubkey);

        if (!cancelled) {
          setStatus({ isCreator, isInitialized: false, loading: false, error: null });
        }
      } catch (err) {
        if (!cancelled) {
          setStatus({
            isCreator: false,
            isInitialized: false,
            loading: false,
            error: err instanceof Error ? err.message : 'Failed to verify ownership',
          });
        }
      }
    }

    check();
    return () => { cancelled = true; };
  }, [walletAddress, mint]);

  return status;
}
