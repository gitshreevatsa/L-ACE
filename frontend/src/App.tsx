import { useState, useMemo } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ConnectionProvider, WalletProvider, useWallet } from '@solana/wallet-adapter-react';
import { WalletModalProvider } from '@solana/wallet-adapter-react-ui';
import { PhantomWalletAdapter } from '@solana/wallet-adapter-phantom';
import { SolflareWalletAdapter } from '@solana/wallet-adapter-solflare';
import { Search, AlertCircle } from 'lucide-react';

import { StrategyStudio } from './pages/StrategyStudio';
import { LoyaltyHub } from './pages/LoyaltyHub';
import { TabBar, type TabId } from './components/TabBar';
import { WalletButton } from './components/WalletButton';
import { CreatorOnboarding } from './components/CreatorOnboarding';
import { useCreatorStatus } from './hooks/useCreatorStatus';
import { SOLANA_RPC } from './lib/constants';

import { Toaster } from 'sonner';

import '@solana/wallet-adapter-react-ui/styles.css';

const pageVariants = {
  initial: { opacity: 0, x: 20 },
  animate: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -20 },
};

function getMintFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  const mint = params.get('mint');
  return mint && mint.length >= 32 ? mint : null;
}

function setMintInUrl(mint: string) {
  const url = new URL(window.location.href);
  url.searchParams.set('mint', mint);
  window.history.replaceState(null, '', url.toString());
}

// ── Mint selector (landing screen when no ?mint= in URL) ─────────────────────

function MintSelector({ onSelect }: { onSelect: (mint: string) => void }) {
  const [input, setInput] = useState('');
  const [error, setError] = useState('');

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = input.trim();
    if (trimmed.length < 32) {
      setError('Enter a valid Solana mint address (32–44 chars)');
      return;
    }
    onSelect(trimmed);
  }

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center p-6 gap-6">
      <div className="text-center">
        <h1 className="text-2xl font-bold tracking-tight">L-ACE</h1>
        <p className="text-sm text-white/40 mt-1">Loyalty Allocation & Community Engine</p>
      </div>

      <motion.div
        className="glass w-full max-w-sm p-5 flex flex-col gap-4"
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
      >
        <p className="text-sm text-white/60">Enter a token mint address to get started</p>

        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <div className="relative">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-white/25 pointer-events-none"
            />
            <input
              type="text"
              value={input}
              onChange={(e) => { setInput(e.target.value); setError(''); }}
              placeholder="e.g. So11111111111111111111111111111112"
              className="w-full glass-sm pl-8 pr-3 py-2.5 text-xs font-mono bg-transparent outline-none placeholder:text-white/20 text-white/80"
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          {error && <p className="text-xs text-red-400/80">{error}</p>}

          <button type="submit" className="btn-neon py-2.5 text-sm font-bold rounded-xl">
            View Token
          </button>
        </form>
      </motion.div>

      <p className="text-[10px] text-white/20 text-center">
        Bags.fm embeds this as <code className="font-mono">?mint=ADDRESS</code>
      </p>
    </div>
  );
}

// ── Main app shell (after mint is known) ─────────────────────────────────────

function AppInner() {
  const [mint, setMint] = useState<string | null>(getMintFromUrl);
  const [activeTab, setActiveTab] = useState<TabId>('hub');
  const [onboardingDone, setOnboardingDone] = useState(false);

  const { publicKey } = useWallet();
  const wallet = publicKey?.toBase58() ?? null;

  // Check whether connected wallet is the mint's creator
  const creatorStatus = useCreatorStatus(wallet, mint);

  function handleMintSelect(m: string) {
    setMintInUrl(m);
    setMint(m);
  }

  // No mint yet → show selector
  if (!mint) {
    return <MintSelector onSelect={handleMintSelect} />;
  }

  // Wallet connected + is the creator + L-ACE not initialized + not just completed onboarding
  if (
    wallet &&
    creatorStatus.isCreator &&
    !creatorStatus.isInitialized &&
    !creatorStatus.loading &&
    !onboardingDone
  ) {
    return (
      <motion.div
        key="onboarding"
        variants={pageVariants}
        initial="initial"
        animate="animate"
        exit="exit"
        transition={{ duration: 0.25 }}
      >
        <CreatorOnboarding mint={mint} onComplete={() => setOnboardingDone(true)} />
      </motion.div>
    );
  }

  // Normal dashboard
  return (
    <div className="relative pb-24">
      {/* Ownership verification badge — shown while loading or if wallet connected */}
      {wallet && !creatorStatus.loading && (
        <OwnershipBadge
          isCreator={creatorStatus.isCreator}
          isInitialized={creatorStatus.isInitialized}
          error={creatorStatus.error}
        />
      )}

      <AnimatePresence mode="wait">
        {activeTab === 'studio' ? (
          <motion.div
            key="studio"
            variants={pageVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={{ duration: 0.25, ease: 'easeInOut' }}
          >
            <StrategyStudio mint={mint} isCreator={creatorStatus.isCreator} />
          </motion.div>
        ) : (
          <motion.div
            key="hub"
            variants={pageVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={{ duration: 0.25, ease: 'easeInOut' }}
          >
            <LoyaltyHub mint={mint} />
          </motion.div>
        )}
      </AnimatePresence>

      <TabBar active={activeTab} onChange={setActiveTab} />
    </div>
  );
}

// ── Small badge shown in the dashboard when wallet is connected ───────────────

function OwnershipBadge({
  isCreator,
  isInitialized,
  error,
}: {
  isCreator: boolean;
  isInitialized: boolean;
  error: string | null;
}) {
  if (error) return null; // silent — don't show errors in this badge

  if (!isCreator) return null; // fans see nothing special here

  return (
    <motion.div
      className="fixed top-3 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1.5 glass-sm px-3 py-1.5 text-[11px] font-mono"
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-[#00FF87] inline-block" />
      {isInitialized ? 'Creator · L-ACE active' : 'Creator · Uninitialized'}
    </motion.div>
  );
}

// ── Root with wallet providers ────────────────────────────────────────────────

export function App() {
  const wallets = useMemo(
    () => [new PhantomWalletAdapter(), new SolflareWalletAdapter()],
    [],
  );

  return (
    <ConnectionProvider endpoint={SOLANA_RPC}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <AppInner />
          <Toaster
            position="top-center"
            toastOptions={{
              style: {
                background: 'rgba(20,20,20,0.95)',
                border: '1px solid rgba(255,255,255,0.10)',
                color: '#fff',
                borderRadius: '12px',
                backdropFilter: 'blur(24px)',
                fontFamily: 'Inter, system-ui, sans-serif',
                fontSize: '13px',
              },
            }}
          />
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
