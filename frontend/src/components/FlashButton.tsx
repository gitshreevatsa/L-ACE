import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Zap } from 'lucide-react';
import { useWallet, useConnection } from '@solana/wallet-adapter-react';
import {
  PublicKey,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import { deriveGlobalConfig, L_ACE_PROGRAM_ID } from '../lib/constants';

interface FlashButtonProps {
  onFlash?: () => void;
  disabled?: boolean;
}

type State = 'idle' | 'signing' | 'sending' | 'confirmed' | 'error';

export function FlashButton({ onFlash, disabled = false }: FlashButtonProps) {
  const { publicKey, sendTransaction } = useWallet();
  const { connection } = useConnection();
  const [state, setState] = useState<State>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  async function handleFlash() {
    if (!publicKey || disabled) return;

    setState('signing');
    try {
      const [globalConfig] = deriveGlobalConfig(publicKey);

      // trigger_buyback discriminator (sha256("global:trigger_buyback")[0:8])
      // Pre-computed: [175, 166, 196, 77, 190, 142, 143, 82]
      const disc = Buffer.from([175, 166, 196, 77, 190, 142, 143, 82]);
      // minAmountOut = 0 (accept any; tighten with Meteora quote in production)
      const minOut = Buffer.alloc(8);

      const ix = new TransactionInstruction({
        programId: L_ACE_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: globalConfig, isSigner: false, isWritable: true },
          // remaining pool accounts must be filled from live config
        ],
        data: Buffer.concat([disc, minOut]),
      });

      const tx = new Transaction().add(ix);
      const { blockhash } = await connection.getLatestBlockhash();
      tx.recentBlockhash = blockhash;
      tx.feePayer = publicKey;

      setState('sending');
      const sig = await sendTransaction(tx, connection);
      await connection.confirmTransaction(sig, 'confirmed');

      setState('confirmed');
      onFlash?.();
      setTimeout(() => setState('idle'), 3000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Transaction failed');
      setState('error');
      setTimeout(() => setState('idle'), 4000);
    }
  }

  const label: Record<State, string> = {
    idle: 'Flash Buyback',
    signing: 'Approve in Wallet…',
    sending: 'Sending…',
    confirmed: 'Confirmed!',
    error: 'Error',
  };

  const isProcessing = state === 'signing' || state === 'sending';

  return (
    <div className="flex flex-col gap-2">
      <motion.button
        className="btn-neon w-full py-3 flex items-center justify-center gap-2 text-sm font-bold rounded-xl"
        onClick={handleFlash}
        disabled={!publicKey || disabled || isProcessing || state === 'confirmed'}
        whileTap={!isProcessing ? { scale: 0.97 } : {}}
        animate={
          state === 'idle'
            ? { boxShadow: ['0 0 16px #00FF8760', '0 0 32px #00FF87', '0 0 16px #00FF8760'] }
            : {}
        }
        transition={{ duration: 2, repeat: Infinity }}
      >
        {isProcessing ? (
          <span className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
        ) : (
          <Zap size={16} strokeWidth={2.5} />
        )}
        {label[state]}
      </motion.button>

      <AnimatePresence>
        {state === 'error' && (
          <motion.p
            className="text-xs text-red-400/80 text-center"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
          >
            {errorMsg}
          </motion.p>
        )}
        {state === 'confirmed' && (
          <motion.p
            className="text-xs text-[#00FF87] text-center"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
          >
            Buyback triggered on-chain!
          </motion.p>
        )}
      </AnimatePresence>

      {!publicKey && (
        <p className="text-[11px] text-white/25 text-center">Connect wallet to flash</p>
      )}
    </div>
  );
}
