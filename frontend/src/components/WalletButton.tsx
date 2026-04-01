import { useWallet } from '@solana/wallet-adapter-react';
import { useWalletModal } from '@solana/wallet-adapter-react-ui';
import { motion } from 'framer-motion';

function truncate(addr: string) {
  return `${addr.slice(0, 4)}…${addr.slice(-4)}`;
}

/** Deterministic avatar color derived from the wallet address. */
function walletColor(addr: string): string {
  const hue = (parseInt(addr.slice(0, 4), 36) % 360 + 360) % 360;
  return `hsl(${hue}, 70%, 55%)`;
}

export function WalletButton() {
  const { publicKey, disconnect } = useWallet();
  const { setVisible } = useWalletModal();

  if (publicKey) {
    const addr = publicKey.toBase58();
    const color = walletColor(addr);

    return (
      <motion.button
        className="glass glass-hover px-3 py-2 text-xs font-mono flex items-center gap-2 cursor-pointer"
        onClick={() => disconnect()}
        whileTap={{ scale: 0.97 }}
      >
        <span
          className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center text-[9px] font-bold text-black/70"
          style={{ background: color }}
        >
          {addr.slice(0, 2).toUpperCase()}
        </span>
        {truncate(addr)}
      </motion.button>
    );
  }

  return (
    <motion.button
      className="btn-neon px-4 py-2 text-sm rounded-[10px]"
      onClick={() => setVisible(true)}
      whileTap={{ scale: 0.97 }}
    >
      Connect Wallet
    </motion.button>
  );
}
