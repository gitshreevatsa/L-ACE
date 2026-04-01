import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Gift } from 'lucide-react';
import { useWallet, useConnection } from '@solana/wallet-adapter-react';
import {
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import { deriveGlobalConfig, L_ACE_PROGRAM_ID } from '../lib/constants';

type State = 'idle' | 'signing' | 'sending' | 'confirmed' | 'error';

export function ClaimButton({ disabled = false }: { disabled?: boolean }) {
  const { publicKey, sendTransaction } = useWallet();
  const { connection } = useConnection();
  const [state, setState] = useState<State>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  async function handleClaim() {
    if (!publicKey) return;
    setState('signing');

    try {
      const [globalConfig] = deriveGlobalConfig(publicKey);

      // claim_rewards discriminator: sha256("global:claim_rewards")[0:8]
      // Pre-computed: [149, 95, 181, 242, 77, 90, 223, 183]
      const disc = Buffer.from([149, 95, 181, 242, 77, 90, 223, 183]);

      const ix = new TransactionInstruction({
        programId: L_ACE_PROGRAM_ID,
        keys: [
          { pubkey: publicKey, isSigner: true, isWritable: true },
          { pubkey: globalConfig, isSigner: false, isWritable: false },
          // community_reward_vault and other accounts depend on final IDL
        ],
        data: disc,
      });

      const tx = new Transaction().add(ix);
      const { blockhash } = await connection.getLatestBlockhash();
      tx.recentBlockhash = blockhash;
      tx.feePayer = publicKey;

      setState('sending');
      const sig = await sendTransaction(tx, connection);
      await connection.confirmTransaction(sig, 'confirmed');

      setState('confirmed');
      setTimeout(() => setState('idle'), 4000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Transaction failed');
      setState('error');
      setTimeout(() => setState('idle'), 4000);
    }
  }

  const isProcessing = state === 'signing' || state === 'sending';

  const label: Record<State, string> = {
    idle: 'Claim Rewards',
    signing: 'Approve in Wallet…',
    sending: 'Sending…',
    confirmed: 'Claimed!',
    error: 'Error',
  };

  return (
    <div className="flex flex-col gap-2">
      <motion.button
        className="btn-neon w-full py-3 flex items-center justify-center gap-2 text-sm font-bold rounded-xl"
        onClick={handleClaim}
        disabled={!publicKey || disabled || isProcessing || state === 'confirmed'}
        whileTap={{ scale: 0.97 }}
      >
        {isProcessing ? (
          <span className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
        ) : (
          <Gift size={16} strokeWidth={2.5} />
        )}
        {label[state]}
      </motion.button>

      <AnimatePresence>
        {state === 'error' && (
          <motion.p
            className="text-xs text-red-400/80 text-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            {errorMsg}
          </motion.p>
        )}
        {state === 'confirmed' && (
          <motion.p
            className="text-xs text-[#00FF87] text-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            Rewards claimed successfully!
          </motion.p>
        )}
      </AnimatePresence>

      {!publicKey && (
        <p className="text-[11px] text-white/25 text-center">Connect wallet to claim</p>
      )}
    </div>
  );
}
