import { useState, useCallback } from 'react';
import { motion } from 'framer-motion';
import {
  Transaction,
  TransactionInstruction,
  SystemProgram,
} from '@solana/web3.js';
import { useWallet, useConnection } from '@solana/wallet-adapter-react';

import { toast } from 'sonner';

import { GlassCard } from '../components/GlassCard';
import { MomentumSlider } from '../components/MomentumSlider';
import { ProjectionCards } from '../components/ProjectionCards';
import { BuybackPulseChart } from '../components/BuybackPulseChart';
import { FlashButton } from '../components/FlashButton';
import { StatPill } from '../components/StatPill';
import { WalletButton } from '../components/WalletButton';
import { useVaultStats } from '../hooks/useVaultStats';
import { deriveGlobalConfig, L_ACE_PROGRAM_ID } from '../lib/constants';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export function StrategyStudio({ mint, isCreator }: { mint: string; isCreator: boolean }) {
  const { publicKey, sendTransaction } = useWallet();
  const { connection } = useConnection();
  const { stats, loading: statsLoading } = useVaultStats(mint);

  const [sliderValue, setSliderValue] = useState(stats?.strategySlider ?? 50);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [isFlashing, setIsFlashing] = useState(false);

  // Sync slider with fetched on-chain value
  if (stats && sliderValue === 50 && stats.strategySlider !== 50) {
    setSliderValue(stats.strategySlider);
  }

  const handleSaveStrategy = useCallback(async () => {
    if (!publicKey) return;
    setSaveState('saving');

    try {
      const [globalConfig] = deriveGlobalConfig(publicKey);

      // update_strategy discriminator: sha256("global:update_strategy")[0:8]
      // Pre-computed: [211, 113, 119, 163, 13, 248, 0, 245]
      const disc = Buffer.from([211, 113, 119, 163, 13, 248, 0, 245]);

      // Encode: Option<u8> = Some(sliderValue) → [1, sliderValue]; None → [0]
      const newSlider = Buffer.from([1, sliderValue]);
      // Option<u16> = None
      const newThreshold = Buffer.from([0]);

      const ix = new TransactionInstruction({
        programId: L_ACE_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: false },
          { pubkey: globalConfig, isSigner: false, isWritable: true },
        ],
        data: Buffer.concat([disc, newSlider, newThreshold]),
      });

      const tx = new Transaction().add(ix);
      const { blockhash } = await connection.getLatestBlockhash();
      tx.recentBlockhash = blockhash;
      tx.feePayer = publicKey;

      const sig = await sendTransaction(tx, connection);
      await connection.confirmTransaction(sig, 'confirmed');

      setSaveState('saved');
      toast.success('Strategy saved on-chain', {
        description: `Tx: ${sig.slice(0, 8)}…${sig.slice(-8)}`,
      });
      setTimeout(() => setSaveState('idle'), 3000);
    } catch (err) {
      setSaveState('error');
      const msg = err instanceof Error ? err.message : 'Transaction failed';
      toast.error('Failed to save strategy', {
        description: msg.length > 80 ? msg.slice(0, 80) + '…' : msg,
      });
      setTimeout(() => setSaveState('idle'), 3000);
    }
  }, [publicKey, sliderValue, sendTransaction, connection]);

  function handleFlash() {
    setIsFlashing(true);
    setTimeout(() => setIsFlashing(false), 4000);
  }

  const saveLabel: Record<SaveState, string> = {
    idle: 'Save Strategy',
    saving: 'Saving…',
    saved: 'Saved On-Chain ✓',
    error: 'Failed — retry?',
  };

  const isSaving = saveState === 'saving';

  return (
    <motion.div
      className="flex flex-col gap-4 p-4 max-w-md mx-auto min-h-dvh"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
    >
      {/* ── Header ─────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between pt-2">
        <div>
          <h1 className="text-lg font-bold tracking-tight">Strategy Studio</h1>
          <p className="text-xs text-white/35 mt-0.5">L-ACE Creator Dashboard</p>
        </div>
        <WalletButton />
      </div>

      {/* ── Vault Stats ─────────────────────────────────────────────────── */}
      <div className="flex gap-2 overflow-x-auto scrollbar-hide pb-1">
        <StatPill
          label="Vault"
          value={stats ? Number(stats.vaultLamports) / 1e9 : 0}
          decimals={3}
          suffix=" SOL"
          color="green"
        />
        <StatPill
          label="Overflow"
          value={stats ? Number(stats.overflowLamports) / 1e9 : 0}
          decimals={3}
          suffix=" SOL"
          color="gold"
        />
        <StatPill
          label="Rounds"
          value={stats?.distributionCount ?? 0}
          color="white"
        />
      </div>

      {/* ── Momentum Slider Card ─────────────────────────────────────────── */}
      <GlassCard className="p-4">
        <p className="text-xs font-semibold text-white/60 uppercase tracking-wider mb-3">
          Momentum Strategy
        </p>
        <MomentumSlider
          value={sliderValue}
          onChange={setSliderValue}
          disabled={!publicKey || !isCreator || isSaving}
        />

        <motion.button
          className="btn-neon w-full py-2.5 mt-4 text-sm font-bold rounded-xl"
          onClick={handleSaveStrategy}
          disabled={!publicKey || !isCreator || isSaving || saveState === 'saved'}
          whileTap={{ scale: 0.97 }}
        >
          {isSaving && (
            <span className="inline-block w-3.5 h-3.5 border-2 border-black border-t-transparent rounded-full animate-spin mr-2 align-middle" />
          )}
          {saveLabel[saveState]}
        </motion.button>

        {!publicKey && (
          <p className="text-[11px] text-white/25 text-center mt-2">
            Connect wallet to save
          </p>
        )}
        {publicKey && !isCreator && (
          <p className="text-[11px] text-white/25 text-center mt-2">
            Only the token creator can change strategy
          </p>
        )}
      </GlassCard>

      {/* ── Projection Cards ─────────────────────────────────────────────── */}
      <GlassCard className="p-4">
        <p className="text-xs font-semibold text-white/60 uppercase tracking-wider mb-3">
          Payout Projections
        </p>
        <ProjectionCards stats={stats} sliderValue={sliderValue} />
      </GlassCard>

      {/* ── Buyback Pulse Chart ───────────────────────────────────────────── */}
      <GlassCard className="p-4" glow={isFlashing ? 'green' : 'none'}>
        <BuybackPulseChart mint={mint} isFlashing={isFlashing} />
      </GlassCard>

      {/* ── Flash Buyback ─────────────────────────────────────────────────── */}
      <GlassCard className="p-4">
        <p className="text-xs font-semibold text-white/60 uppercase tracking-wider mb-3">
          Buyback Blitz
        </p>
        <p className="text-xs text-white/35 mb-4">
          Immediately trigger a buyback with the current overflow vault balance.
          Use when you want to create immediate buying pressure.
        </p>
        <FlashButton onFlash={handleFlash} disabled={statsLoading || !isCreator} />
      </GlassCard>

      {/* ── Footer ───────────────────────────────────────────────────────── */}
      <p className="text-[10px] text-white/20 text-center pb-4">
        L-ACE © Bags.fm — All actions are final and on-chain
      </p>
    </motion.div>
  );
}
