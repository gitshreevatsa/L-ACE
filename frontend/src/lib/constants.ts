import { PublicKey } from '@solana/web3.js';
import { Buffer } from 'buffer';

export const L_ACE_PROGRAM_ID = new PublicKey(
  '7sLr5PQ1f5yuCSPJGuaVz7i6btmLKfAr1TLLEKKaZSQ3',
);

export const GLOBAL_CONFIG_SEED = Buffer.from('global-config');
export const VAULT_SEED = Buffer.from('vault');
export const OVERFLOW_VAULT_SEED = Buffer.from('overflow');
export const COMMUNITY_REWARD_VAULT_SEED = Buffer.from('community-reward');

export const BACKEND_URL = import.meta.env['VITE_BACKEND_URL'] ?? 'http://localhost:3000';

export const SOLANA_RPC = import.meta.env['VITE_SOLANA_RPC'] ?? 'https://api.mainnet-beta.solana.com';

/** Derive GlobalConfig PDA for a given creator wallet. */
export function deriveGlobalConfig(creator: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [GLOBAL_CONFIG_SEED, creator.toBuffer()],
    L_ACE_PROGRAM_ID,
  );
}

/** Derive Vault PDA. */
export function deriveVault(globalConfig: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [VAULT_SEED, globalConfig.toBuffer()],
    L_ACE_PROGRAM_ID,
  );
}

export const QUEST_DEFINITIONS = [
  { id: 'og', label: 'OG Backer', desc: 'Buy within first 5 SOL', multiplier: '2.0×', done: false, comingSoon: false },
  { id: 'hold30', label: 'Diamond Hands 30d', desc: 'Hold for 30+ days', multiplier: '2.0×', done: false, comingSoon: false },
  { id: 'hold14', label: 'Hold 14 Days', desc: 'Hold for 14+ days', multiplier: '1.5×', done: false, comingSoon: false },
  { id: 'bio', label: 'Ticker in Bio', desc: 'Add $TICKER to your X bio', multiplier: '1.5×', done: false, comingSoon: true },
  { id: 'engage', label: 'Recent Engagement', desc: 'Like or repost within 7 days', multiplier: '1.2×', done: false, comingSoon: true },
];
