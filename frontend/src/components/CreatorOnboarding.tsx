/**
 * CreatorOnboarding
 *
 * Shown to a wallet that owns a mint but hasn't initialized L-ACE yet.
 * Walks through:
 *   1. Calls initialize_config on-chain (creates GlobalConfig + Vault PDAs)
 *   2. Registers the mint in the backend DB (POST /api/register-mint)
 *   3. On success, parent re-checks and transitions to Strategy Studio
 */

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle, ChevronRight, Rocket } from 'lucide-react';
import { useWallet, useConnection } from '@solana/wallet-adapter-react';
import {
  Transaction,
  TransactionInstruction,
  SystemProgram,
  PublicKey,
} from '@solana/web3.js';
import { GlassCard } from './GlassCard';
import { deriveGlobalConfig, deriveVault, OVERFLOW_VAULT_SEED, L_ACE_PROGRAM_ID, BACKEND_URL } from '../lib/constants';
import crypto from 'crypto';

function discriminator(name: string): Buffer {
  return Buffer.from(
    crypto.createHash('sha256').update(`global:${name}`).digest()
  ).subarray(0, 8);
}

type Step = 'idle' | 'tx_pending' | 'tx_done' | 'registering' | 'done' | 'error';

interface CreatorOnboardingProps {
  mint: string;
  onComplete: () => void;
}

function StepRow({ label, done, active }: { label: string; done: boolean; active: boolean }) {
  return (
    <div className={`flex items-center gap-3 py-2 transition-opacity duration-300 ${!active && !done ? 'opacity-30' : ''}`}>
      {done ? (
        <CheckCircle size={16} className="text-[#00FF87] shrink-0" />
      ) : (
        <div className={`w-4 h-4 rounded-full border-2 shrink-0 ${active ? 'border-[#00FF87] animate-pulse' : 'border-white/20'}`} />
      )}
      <span className={`text-sm ${done ? 'text-white/70' : active ? 'text-white' : 'text-white/40'}`}>
        {label}
      </span>
    </div>
  );
}

export function CreatorOnboarding({ mint, onComplete }: CreatorOnboardingProps) {
  const { publicKey, sendTransaction } = useWallet();
  const { connection } = useConnection();
  const [step, setStep] = useState<Step>('idle');
  const [errorMsg, setErrorMsg] = useState('');

  async function handleInitialize() {
    if (!publicKey) return;
    setStep('tx_pending');
    setErrorMsg('');

    try {
      // ── Derive PDAs ──────────────────────────────────────────────────────────
      const [globalConfig] = deriveGlobalConfig(publicKey);
      const [vault] = deriveVault(globalConfig);
      const [overflowVault] = PublicKey.findProgramAddressSync(
        [OVERFLOW_VAULT_SEED, globalConfig.toBuffer()],
        L_ACE_PROGRAM_ID,
      );

      // ── Build initialize_config instruction ──────────────────────────────────
      // initialize_config(whale_threshold: u16, payout_authority: Pubkey)
      // payout_authority = the backend server wallet that will sign daily payouts.
      // Its PUBLIC KEY is safe to expose here — it's just an address.
      const payoutAuthorityAddress = import.meta.env['VITE_PAYOUT_AUTHORITY'];
      if (!payoutAuthorityAddress) throw new Error('VITE_PAYOUT_AUTHORITY not set in .env');
      const payoutAuthorityPubkey = new PublicKey(payoutAuthorityAddress);

      const disc = discriminator('initialize_config');
      const whaleThreshold = Buffer.alloc(2);
      whaleThreshold.writeUInt16LE(100, 0); // 100 = top 100 holders
      // Pubkey is 32 bytes, passed as-is after whale_threshold
      const payoutAuthorityBytes = Buffer.from(payoutAuthorityPubkey.toBytes());

      const ix = new TransactionInstruction({
        programId: L_ACE_PROGRAM_ID,
        keys: [
          { pubkey: publicKey,        isSigner: true,  isWritable: true  },
          { pubkey: globalConfig,     isSigner: false, isWritable: true  },
          { pubkey: vault,            isSigner: false, isWritable: true  },
          { pubkey: overflowVault,    isSigner: false, isWritable: true  },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data: Buffer.concat([disc, whaleThreshold, payoutAuthorityBytes]),
      });

      const tx = new Transaction().add(ix);
      const { blockhash } = await connection.getLatestBlockhash();
      tx.recentBlockhash = blockhash;
      tx.feePayer = publicKey;

      const sig = await sendTransaction(tx, connection);
      await connection.confirmTransaction(sig, 'confirmed');
      setStep('tx_done');

      // ── Register mint in backend ─────────────────────────────────────────────
      setStep('registering');
      const res = await fetch(`${BACKEND_URL}/api/register-mint`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mint,
          creatorWallet: publicKey.toBase58(),
          initTx: sig,
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error ?? `Backend registration failed (${res.status})`);
      }

      setStep('done');
      setTimeout(onComplete, 1200);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Something went wrong');
      setStep('error');
    }
  }

  const txDone = step === 'tx_done' || step === 'registering' || step === 'done';
  const regDone = step === 'done';

  return (
    <div className="flex flex-col gap-4 p-4 max-w-md mx-auto">
      <div className="pt-4">
        <h1 className="text-lg font-bold">Set Up L-ACE</h1>
        <p className="text-xs text-white/40 mt-0.5 font-mono break-all">{mint}</p>
      </div>

      <GlassCard className="p-4" glow="green">
        <p className="text-sm text-white/70 mb-4 leading-relaxed">
          Your wallet is the <span className="text-white font-semibold">mint authority</span> for this token.
          Initialize L-ACE to unlock loyalty scoring and automatic payouts for your community.
        </p>

        <div className="flex flex-col divide-y divide-white/05">
          <StepRow
            label="Create on-chain vaults (GlobalConfig + Vault PDAs)"
            done={txDone}
            active={step === 'tx_pending'}
          />
          <StepRow
            label="Register token in L-ACE backend"
            done={regDone}
            active={step === 'registering'}
          />
        </div>
      </GlassCard>

      {/* What you get */}
      <GlassCard className="p-4">
        <p className="text-xs font-semibold text-white/50 uppercase tracking-wider mb-3">
          What this unlocks
        </p>
        <ul className="flex flex-col gap-2 text-sm text-white/60">
          {[
            'Daily automatic SOL payouts to top holders and loyal fans',
            'Momentum strategy slider (Stability ↔ Growth)',
            'Buyback blitz — buy pressure on demand',
            'Loyalty scores, quest board, leaderboard for your community',
          ].map((item) => (
            <li key={item} className="flex items-start gap-2">
              <ChevronRight size={13} className="text-[#00FF87] mt-0.5 shrink-0" />
              {item}
            </li>
          ))}
        </ul>
      </GlassCard>

      {/* CTA */}
      <AnimatePresence mode="wait">
        {step === 'done' ? (
          <motion.div
            key="done"
            className="flex items-center justify-center gap-2 py-3 text-[#00FF87] font-semibold text-sm"
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
          >
            <CheckCircle size={18} />
            L-ACE initialized! Opening dashboard…
          </motion.div>
        ) : (
          <motion.button
            key="btn"
            className="btn-neon w-full py-3 flex items-center justify-center gap-2 text-sm font-bold rounded-xl"
            onClick={handleInitialize}
            disabled={!publicKey || step === 'tx_pending' || step === 'registering'}
            whileTap={{ scale: 0.97 }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
          >
            {(step === 'tx_pending' || step === 'registering') ? (
              <span className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
            ) : (
              <Rocket size={16} strokeWidth={2.5} />
            )}
            {step === 'tx_pending' ? 'Approve in wallet…'
              : step === 'registering' ? 'Registering…'
              : 'Initialize L-ACE'}
          </motion.button>
        )}
      </AnimatePresence>

      {step === 'error' && (
        <motion.p
          className="text-xs text-red-400/80 text-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
        >
          {errorMsg}
        </motion.p>
      )}

      {!publicKey && (
        <p className="text-xs text-white/30 text-center">Connect your wallet to continue</p>
      )}
    </div>
  );
}
