# L-ACE — Loyalty Allocation & Community Engine

> **Automated on-chain loyalty rewards for Bags.fm creator tokens — powered by Solana.**

L-ACE turns every trade fee into a daily reward for the people who matter most: long-term holders and engaged fans. A creator deploys the program once, sets a whale/community split, and walks away. Every 24 hours, the engine scores wallets, ranks them, and pays out directly — no manual step, no central escrow, no trust required.

---

## Table of Contents

1. [Overview](#overview)
2. [How It Works](#how-it-works)
3. [Architecture](#architecture)
4. [Repository Structure](#repository-structure)
5. [Tech Stack](#tech-stack)
6. [Prerequisites](#prerequisites)
7. [Local Development Setup](#local-development-setup)
   - [1. Clone & Install](#1-clone--install)
   - [2. Deploy the Smart Contract](#2-deploy-the-smart-contract)
   - [3. Configure Environment Variables](#3-configure-environment-variables)
   - [4. Set Up the Database](#4-set-up-the-database)
   - [5. Start the Backend](#5-start-the-backend)
   - [6. Start the Frontend](#6-start-the-frontend)
   - [7. Test the Creator Flow](#7-test-the-creator-flow)
8. [Smart Contract Reference](#smart-contract-reference)
   - [Program ID](#program-id)
   - [Account Architecture](#account-architecture)
   - [Instructions](#instructions)
   - [Error Codes](#error-codes)
9. [Backend Reference](#backend-reference)
   - [REST API Endpoints](#rest-api-endpoints)
   - [Loyalty Scoring Formula](#loyalty-scoring-formula)
   - [Daily Payout Cron](#daily-payout-cron)
   - [Database Schema](#database-schema)
10. [Frontend Reference](#frontend-reference)
    - [Pages](#pages)
    - [Data Hooks](#data-hooks)
11. [Environment Variables](#environment-variables)
12. [Production Deployment](#production-deployment)
13. [Security Considerations](#security-considerations)
14. [Design Decisions](#design-decisions)
15. [Contributing](#contributing)
16. [License](#license)

---

## Overview

[Bags.fm](https://bags.fm) is a Telegram mini-app for launching and trading creator tokens. Every trade collects a 1% SOL fee. L-ACE is the loyalty layer that turns those fees into a self-running reward system:

- **Whale silo** — top-100 holders by balance receive pro-rata SOL rewards.
- **Fan silo** — top-500 fans ranked by a loyalty score (hold time × social engagement) receive SOL rewards, each capped at 5% of the silo to prevent concentration.
- **Overflow buyback** — any unclaimed fan SOL is swapped for the creator's token on Meteora DAMM v2 and deposited into a Community Reward Vault for future fan distributions.

Creators control the whale/fan split with a single slider. Fans check their score, track quests, and watch their leaderboard position in a dedicated dashboard.

---

## How It Works

### Three Core Flows

#### 1 — Creator Initialization (one-time)

```
Creator opens ?mint=TOKEN_ADDRESS
  → Connects Phantom / Solflare
  → Signs initialize_config transaction
  → GlobalConfig PDA + Vault PDAs created on-chain
  → Strategy Studio unlocks
```

#### 2 — Daily Automated Payout (00:05 UTC)

```
Coordinator wakes up (node-cron)
  → Idempotency check: has today's payout already run?
  → Recalculate loyalty scores for all tracked wallets
  → Fetch top-100 whales (on-chain balance)
  → Fetch top-500 fans (loyalty score from DB)
  → Read OverflowVault lamports
  → Get Meteora DAMM v2 swap quote (1% slippage)
  → Send distribute_fees instruction
      Vault  →  whale silo (strategy_slider %)
             →  fan silo   (100 - strategy_slider %)
               each fan capped at 5% of silo
               excess → OverflowVault
  → Send trigger_buyback instruction (v0 VersionedTx + ALT)
      OverflowVault SOL  →  Meteora DAMM v2  →  creator token
                         →  CommunityRewardVault
  → Persist payout_records row (audit trail)
```

#### 3 — Fan Engagement (Loyalty Hub)

```
Fan connects wallet
  → GET /api/loyalty?wallet=&mint=
  → Backend calculates:
      base  = on-chain token balance
      hold  = multiplier from days held (1×, 1.5×, 2×)
      social = multiplier from X bio + engagement (up to 1.8×)
      finalScore = base × hold × social
  → Fan sees: score breakdown, leaderboard rank, quest progress
```

---

## Architecture

```
┌──────────────────────────────────────────────────────────┐
│                       Bags.fm iframe                     │
│   ?mint=TOKEN_ADDRESS injected dynamically per page      │
└───────────────────────┬──────────────────────────────────┘
                        │
              ┌─────────▼─────────┐
              │   React Frontend  │  Vite · TailwindCSS · Framer Motion
              │  StrategyStudio   │  (Creator: slider, vault stats)
              │  LoyaltyHub       │  (Fan: score, quests, leaderboard)
              └─────────┬─────────┘
                        │  REST (JSON)
              ┌─────────▼─────────┐
              │  Node.js Backend  │  Express · TypeScript · node-cron
              │  Scoring Engine   │  Loyalty formula, whale/fan ranking
              │  Payout Cron      │  00:05 UTC daily orchestration
              │  Helius Listener  │  Webhook → fee ingestion
              └───────┬───────────┘
                      │           │
         ┌────────────▼──┐   ┌────▼────────────┐
         │  PostgreSQL   │   │   Helius RPC     │  DAS API · Webhooks
         │  (7 tables)   │   │   + Webhooks     │
         └───────────────┘   └────┬────────────┘
                                  │  Anchor CPI
              ┌───────────────────▼──────────────────────┐
              │          L-ACE Anchor Program             │
              │  GlobalConfig PDA  ·  Vault PDA           │
              │  OverflowVault PDA · CommunityRewardVault │
              │                                           │
              │  initialize_config  ·  update_strategy    │
              │  distribute_fees    ·  trigger_buyback     │
              └──────────────────┬───────────────────────┘
                                 │
                    ┌────────────▼────────────┐
                    │   Meteora DAMM v2        │  Constant Product AMM
                    │   (SOL → creator token)  │  v0 VersionedTx + ALT
                    └─────────────────────────┘
```

---

## Repository Structure

```
Bags-Hackathon/
├── Anchor.toml                     # Anchor workspace config (cluster, programs, scripts)
├── Cargo.toml                      # Rust workspace
├── Cargo.lock
├── package.json                    # Root package (bs58 utility only)
├── LICENSE
├── README.md
├── SETUP.md                        # Condensed quick-start guide
│
├── programs/
│   └── l_ace/                      # Solana smart contract
│       ├── Cargo.toml
│       └── src/
│           ├── lib.rs              # Program entry — declares 4 instructions
│           ├── state.rs            # GlobalConfig, Vault, OverflowVault structs
│           ├── errors.rs           # 18 custom LaceError variants
│           └── instructions/
│               ├── mod.rs
│               ├── initialize.rs       # initialize_config handler
│               ├── update_strategy.rs  # update_strategy handler
│               ├── distribute_fees.rs  # distribute_fees handler (~600 lines)
│               └── trigger_buyback.rs  # trigger_buyback via Meteora DAMM v2
│
├── backend/
│   ├── package.json
│   ├── tsconfig.json
│   ├── .env.example                # All required env vars with comments
│   ├── schema.sql                  # PostgreSQL DDL — 7 tables + indexes
│   └── src/
│       ├── index.ts                # Express server entry + cron startup
│       ├── config.ts               # Typed .env loader (fails fast if missing)
│       ├── types.ts                # Shared TypeScript interfaces
│       ├── api/
│       │   └── routes.ts           # 6 GET endpoints + 2 POST endpoints
│       ├── db/
│       │   └── client.ts           # pg Pool + typed query helpers
│       ├── helius/
│       │   └── webhookListener.ts  # Helius enhanced transaction webhook handler
│       ├── payout/
│       │   ├── coordinator.ts      # 24h cron orchestrator (main payout logic)
│       │   ├── fetchWhales.ts      # Query top-100 holders from on-chain
│       │   ├── fetchFans.ts        # Query top-500 fans from DB by loyalty score
│       │   └── meteoraQuote.ts     # Meteora DAMM v2 swap quote fetcher
│       ├── scoring/
│       │   └── loyaltyScore.ts     # Loyalty formula: base × hold × social
│       ├── social/
│       │   └── xApiCheck.ts        # X (Twitter) bio + engagement verification
│       └── scripts/
│           └── backfill.ts         # One-off data backfill utility
│
├── frontend/
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts
│   ├── tailwind.config.js
│   ├── index.html
│   ├── .env.example
│   └── src/
│       ├── main.tsx
│       ├── App.tsx                 # Root — mint selector + page routing
│       ├── styles/
│       │   └── globals.css         # Tailwind base + glass-morphism tokens
│       ├── pages/
│       │   ├── StrategyStudio.tsx  # Creator dashboard
│       │   └── LoyaltyHub.tsx      # Fan dashboard
│       ├── components/             # 13 reusable UI components (see Frontend Reference)
│       ├── hooks/                  # 8 data-fetching hooks
│       └── lib/
│           ├── constants.ts        # Program ID, PDA seeds, quest definitions
│           └── api.ts              # Typed backend API client (all 8 endpoints)
│
└── idls/
    └── dlmm.json                   # Meteora DLMM IDL (type generation)
```

---

## Tech Stack

| Layer | Technology | Version |
|---|---|---|
| Smart Contract | Rust + Anchor | 0.32.0 |
| Backend Runtime | Node.js | 20 |
| Backend Language | TypeScript (strict) | 5.5 |
| Backend Framework | Express | 4.19 |
| Task Scheduling | node-cron | 3.0 |
| Database Driver | pg (node-postgres) | 8.12 |
| Blockchain SDK | @coral-xyz/anchor | 0.31.1 |
| Frontend Library | React | 18.3 |
| Frontend Build | Vite | 5.4 |
| CSS | TailwindCSS | 3.4 |
| Animation | Framer Motion | 11.3 |
| Charts | Recharts | 2.12 |
| Wallet Adapter | @solana/wallet-adapter | 0.9.x |
| Database | PostgreSQL | 16 |
| RPC + Webhooks | Helius | Mainnet / Devnet |
| AMM (buyback) | Meteora DAMM v2 | 1.4 |

---

## Prerequisites

Make sure all of these are installed before starting:

| Tool | Version | Install |
|---|---|---|
| Rust | stable >= 1.79 | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` |
| Solana CLI | >= 1.18 | [docs.solanalabs.com/cli/install](https://docs.solanalabs.com/cli/install) |
| Anchor CLI | 0.31 | `cargo install --git https://github.com/coral-xyz/anchor avm --locked && avm install 0.31.1 && avm use 0.31.1` |
| Node.js | >= 20 | [nodejs.org](https://nodejs.org) or `nvm install 20` |
| PostgreSQL | 16 | Docker recommended (see below) |
| Phantom | latest | [phantom.app](https://phantom.app) — browser extension for testing |

---

## Local Development Setup

### 1. Clone & Install

```bash
git clone https://github.com/YOUR_ORG/l-ace.git
cd l-ace

# Install root-level utils
npm install

# Install backend dependencies
cd backend && npm install && cd ..

# Install frontend dependencies
cd frontend && npm install && cd ..
```

### 2. Deploy the Smart Contract

**Step 1 — Generate a payout wallet** (the server wallet that signs daily payouts):

```bash
solana-keygen new --outfile payout-wallet.json --no-bip39-passphrase
# Save the public key — you'll need it for VITE_PAYOUT_AUTHORITY
solana address -k payout-wallet.json
```

**Step 2 — Get devnet SOL** for the payout wallet and your creator wallet:

```bash
solana airdrop 2 $(solana address -k payout-wallet.json) --url devnet
solana airdrop 2 $(solana address)                        --url devnet
```

**Step 3 — Build the program** (first pass generates the program keypair):

```bash
anchor build
# Note the program ID:
solana address -k target/deploy/l_ace-keypair.json
```

**Step 4 — Update the program ID** everywhere (replace `7sLr5PQ1f5yuCSPJGuaVz7i6btmLKfAr1TLLEKKaZSQ3` with your new ID):

- `programs/l_ace/src/lib.rs` — the `declare_id!("...")` macro
- `Anchor.toml` — the `[programs.devnet]` section
- `frontend/src/lib/constants.ts` — `L_ACE_PROGRAM_ID`
- `backend/.env` — `L_ACE_PROGRAM_ID`

**Step 5 — Rebuild and deploy:**

```bash
anchor build
anchor deploy --provider.cluster devnet
```

You should see: `Program Id: <YOUR_PROGRAM_ID>` — confirm it matches what you set above.

### 3. Configure Environment Variables

**Backend:**

```bash
cp backend/.env.example backend/.env
```

Open `backend/.env` and fill in every value (see [Environment Variables](#environment-variables) for a full description of each).

**Frontend:**

```bash
cp frontend/.env.example frontend/.env
```

Open `frontend/.env` and fill in:

```env
VITE_SOLANA_RPC=https://devnet.helius-rpc.com/?api-key=YOUR_HELIUS_KEY
VITE_BACKEND_URL=http://localhost:3001
VITE_PAYOUT_AUTHORITY=<public key from payout-wallet.json>
```

### 4. Set Up the Database

The fastest way is Docker:

```bash
docker run -d \
  --name lace-postgres \
  -p 5432:5432 \
  -e POSTGRES_USER=lace \
  -e POSTGRES_PASSWORD=lace \
  -e POSTGRES_DB=lace_db \
  postgres:16
```

Then run the migrations:

```bash
cd backend
npm run db:migrate
# Equivalent to: psql $DATABASE_URL < schema.sql
```

Verify the tables were created:

```bash
psql postgresql://lace:lace@localhost:5432/lace_db -c "\dt"
# Should list: token_mints, wallets, wallet_mints, buy_transactions,
#              x_accounts, payout_records, processed_signatures
```

### 5. Start the Backend

```bash
cd backend
npm run dev
```

You should see:

```
[L-ACE] Server listening on port 3001
[L-ACE] Database connected
[L-ACE] Payout cron scheduled (00:05 UTC daily)
```

Test the health endpoint:

```bash
curl http://localhost:3001/health
# {"status":"ok"}
```

### 6. Start the Frontend

```bash
cd frontend
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) — you'll see a mint address input field.

### 7. Test the Creator Flow

**Create a test SPL token** on devnet:

```bash
spl-token create-token --url devnet
# Outputs: Creating token <MINT_ADDRESS>

spl-token create-account <MINT_ADDRESS> --url devnet
spl-token mint <MINT_ADDRESS> 1000000 --url devnet
```

**Initialize L-ACE for the token:**

1. Open [http://localhost:5173?mint=MINT_ADDRESS](http://localhost:5173?mint=MINT_ADDRESS)
2. Connect your Phantom wallet (switch Phantom to Devnet: Settings > Developer Settings > Devnet)
3. Click **Initialize L-ACE**
4. Approve the transaction in Phantom
5. The Strategy Studio should unlock, showing the vault balance and strategy slider

**Simulate a fee deposit** (send SOL directly to the Vault PDA):

```bash
# Derive the Vault PDA address
node -e "
const anchor = require('@coral-xyz/anchor');
const [vault] = anchor.web3.PublicKey.findProgramAddressSync(
  [Buffer.from('vault'), new anchor.web3.PublicKey('GLOBAL_CONFIG_ADDRESS').toBytes()],
  new anchor.web3.PublicKey('YOUR_PROGRAM_ID')
);
console.log(vault.toString());
"

# Transfer 0.1 SOL to the vault
solana transfer <VAULT_ADDRESS> 0.1 --url devnet --allow-unfunded-recipient
```

The vault balance should appear in the Strategy Studio UI within a few seconds.

---

## Smart Contract Reference

### Program ID

```
7sLr5PQ1f5yuCSPJGuaVz7i6btmLKfAr1TLLEKKaZSQ3  (devnet / reference deployment)
```

Replace with your deployed program ID in all config files.

### Account Architecture

All accounts are **Program Derived Addresses (PDAs)** — no private keys, no external custody.

```
GlobalConfig PDA
  seeds: ["global-config", creator_pubkey]
  ├── creator_pubkey: Pubkey
  ├── payout_authority: Pubkey        ← backend server wallet
  ├── strategy_slider: u8             ← whale % (0–100, default 50)
  ├── whale_threshold: u16            ← basis points of supply for whale status
  ├── vault_bump: u8
  ├── overflow_vault_bump: u8
  ├── community_reward_vault_bump: u8
  ├── total_fees_received: u64        ← audit counter
  └── total_fees_distributed: u64     ← audit counter

Vault PDA
  seeds: ["vault", global_config]
  └── distribution_count: u64         ← monotonically increasing

OverflowVault PDA
  seeds: ["overflow", global_config]
  └── total_overflow: u64             ← cumulative unclaimed fan SOL

CommunityRewardVault PDA
  seeds: ["community-reward", global_config]
  └── SPL token account (creator token purchased via buyback)
```

### Instructions

#### `initialize_config`

Creates GlobalConfig, Vault, OverflowVault, and CommunityRewardVault PDAs.

| Parameter | Type | Description |
|---|---|---|
| `whale_threshold` | `u16` | Basis points of total supply required for whale status (e.g. 100 = 1%) |
| `payout_authority` | `Pubkey` | Backend server wallet that will sign daily payouts |

**Signer:** Creator wallet (becomes the permanent `creator_pubkey`)

---

#### `update_strategy`

Adjusts the whale/community split or whale threshold. Both fields are `Option<T>` — pass `None` to leave a field unchanged.

| Parameter | Type | Description |
|---|---|---|
| `new_slider` | `Option<u8>` | New whale percentage (0–100) |
| `new_whale_threshold` | `Option<u16>` | New whale threshold in basis points (0–10,000) |

**Signer:** Creator wallet

---

#### `distribute_fees`

The core payout instruction. Drains the Vault and distributes lamports to whales and fans. Uses `remaining_accounts` for recipient wallets.

| Parameter | Type | Description |
|---|---|---|
| `num_whales` | `u64` | Number of whale recipients |
| `whale_shares` | `Vec<u64>` | Pro-rata share (basis points) for each whale; must sum to <= 10,000 |
| `fan_amounts` | `Vec<u64>` | Exact lamport amount for each fan; capped at 5% of fan silo each |

**Flow:**
1. Compute `whale_silo = vault_balance × strategy_slider / 100`
2. Compute `fan_silo = vault_balance - whale_silo`
3. Pay each whale: `lamports = whale_silo × whale_shares[i] / 10_000`
4. Pay each fan up to `fan_amounts[i]`, hard-capped at `fan_silo × 5 / 100`
5. Remaining fan silo -> OverflowVault

**Signer:** `payout_authority`

---

#### `trigger_buyback`

Swaps OverflowVault SOL for the creator's token via Meteora DAMM v2, then deposits purchased tokens into CommunityRewardVault.

Uses a **v0 VersionedTransaction** with the Bags Public Address Lookup Table (ALT) to fit within Solana's transaction size limit.

| Parameter | Type | Description |
|---|---|---|
| `min_amount_out` | `u64` | Minimum tokens to receive (slippage guard, calculated off-chain from Meteora quote) |

**Signer:** `payout_authority`

---

### Error Codes

| Code | Variant | Trigger |
|---|---|---|
| 6000 | `UnauthorizedCreator` | Signer != `creator_pubkey` |
| 6001 | `UnauthorizedPayoutAuthority` | Signer != `payout_authority` |
| 6002 | `InvalidStrategySlider` | `new_slider` outside [0, 100] |
| 6003 | `InvalidWhaleThreshold` | `new_whale_threshold` outside [0, 10,000] |
| 6004 | `InsufficientVaultBalance` | Vault lamports < required for distribution |
| 6005 | `ZeroDistributableAmount` | Vault balance = 0 |
| 6006 | `WhaleSharesLengthMismatch` | `num_whales` != `whale_shares.len()` |
| 6007 | `FanAmountsLengthMismatch` | `fan_amounts.len()` != remaining fan accounts |
| 6008 | `TooManyWhales` | `num_whales` > 100 |
| 6009 | `ArithmeticOverflow` | Overflow in lamport arithmetic |
| 6010 | `InsufficientOverflowBalance` | OverflowVault < minimum for buyback |
| 6011 | `SlippageExceeded` | Buyback received < `min_amount_out` |
| 6012 | `InvalidPool` | Wrong Meteora pool or token mint |

---

## Backend Reference

### REST API Endpoints

Base URL: `http://localhost:3001` (development)

| Method | Path | Query Params | Description |
|---|---|---|---|
| `GET` | `/health` | — | Healthcheck |
| `GET` | `/api/vault-stats` | `mint` | Vault SOL, overflow balance, total distributed, distribution count, strategy slider, whale threshold |
| `GET` | `/api/loyalty` | `wallet`, `mint` | Personal loyalty score + component breakdown (base, hold multiplier, social multiplier, OG status) |
| `GET` | `/api/leaderboard` | `mint` | Top 10 fans by loyalty score with rank and OG badge |
| `GET` | `/api/buyback-history` | `mint` | OverflowVault balance snapshots over time (for charts) |
| `GET` | `/api/token-stats` | `mint`, `wallet` | On-chain token metadata + wallet balance + market data |
| `GET` | `/api/market-stats` | `mint` | Token stage, price, volume, bonding curve %, DAMM pool info |
| `POST` | `/webhook/helius` | — | Inbound Helius enhanced transaction events |
| `POST` | `/admin/run-payout` | — | Manual payout trigger (requires `X-Webhook-Secret` header) |

**Example — fetch vault stats:**

```bash
curl "http://localhost:3001/api/vault-stats?mint=TOKEN_MINT_ADDRESS"
```

```json
{
  "vaultBalance": 1500000000,
  "overflowBalance": 320000000,
  "totalDistributed": 8750000000,
  "distributionCount": 14,
  "strategySlider": 50,
  "whaleThreshold": 100
}
```

**Example — fetch personal loyalty score:**

```bash
curl "http://localhost:3001/api/loyalty?wallet=WALLET_ADDRESS&mint=TOKEN_MINT_ADDRESS"
```

```json
{
  "finalScore": 2250000,
  "baseScore": 1000000,
  "holdMultiplier": 1.5,
  "socialMultiplier": 1.5,
  "isOG": true,
  "daysHeld": 22,
  "xHandle": "@fan_wallet",
  "tickerInBio": true,
  "recentEngagement": false,
  "leaderboardRank": 7
}
```

---

### Loyalty Scoring Formula

```
finalScore = baseScore x holdMultiplier x socialMultiplier
```

| Component | Value | Condition |
|---|---|---|
| `baseScore` | raw token balance | from Helius DAS API |
| `holdMultiplier` | 1.0x | held <= 14 days |
| | 1.5x | held > 14 days |
| | 2.0x | held > 30 days |
| `socialMultiplier` | 1.0x | no X account linked |
| | 1.5x | token ticker in X bio |
| | 1.2x | recent post about token (last 7 days) |
| | 1.8x | ticker in bio AND recent engagement (stacked) |

**Social verification requirements** (anti-spam):
- X account must be >= 30 days old
- X account must have >= 50 followers
- Set `X_API_MODE=mock` in `.env` for local development without X API keys

**OG status** is granted to any wallet that purchased during the OG window (first `OG_WINDOW_SOL` SOL of trading volume, configurable via env var). OG status is stored permanently and displayed as a badge but does not currently affect the score formula — reserved for Phase 3.

---

### Daily Payout Cron

The coordinator (`backend/src/payout/coordinator.ts`) runs at **00:05 UTC** via `node-cron`.

**Idempotency:** A `UNIQUE(mint, payout_date)` constraint on `payout_records` prevents double-payouts. If the cron runs twice (e.g., after a crash restart), the second execution exits cleanly.

**Three-layer deduplication:**
1. **Webhook layer** — `processed_signatures` table deduplicates Helius deliveries
2. **Score layer** — `score_calculated_at` timestamp prevents redundant recalculation within the same run
3. **Payout layer** — `UNIQUE(mint, payout_date)` prevents double distribution

**Manual trigger** (for testing):

```bash
curl -X POST http://localhost:3001/admin/run-payout \
  -H "X-Webhook-Secret: YOUR_HELIUS_WEBHOOK_SECRET" \
  -H "Content-Type: application/json" \
  -d '{"mint": "TOKEN_MINT_ADDRESS"}'
```

---

### Database Schema

Seven tables in `backend/schema.sql`:

| Table | Purpose |
|---|---|
| `token_mints` | One row per tracked Bags.fm creator token (mint, creator wallet, bonding curve state, DAMM graduation) |
| `wallets` | One row per unique wallet address seen on-chain |
| `wallet_mints` | Junction table: wallet-mint relationship — holds OG status, hold time, balance, loyalty score cache, last payout timestamp |
| `buy_transactions` | Raw buy events (tx signature, SOL amount, token amount, timestamp, OG window tracking) |
| `x_accounts` | X (Twitter) handles linked to wallets (bio check result, engagement check, last verified timestamp) |
| `payout_records` | Full audit trail for each daily payout (tx signatures, amounts, whale count, fan count, status) |
| `processed_signatures` | Webhook idempotency — stores every processed Helius transaction signature |

---

## Frontend Reference

### Pages

**StrategyStudio** (`/` with creator wallet connected)

The creator's control panel:
- Initialize L-ACE for their token (one-time, calls `initialize_config`)
- Adjust whale/community split via `MomentumSlider` (calls `update_strategy`)
- View vault SOL balance, overflow accumulation, total distributed
- See projected fan count and next distribution date
- Token stats: price, volume, bonding curve %, top holders

**LoyaltyHub** (`/` with non-creator wallet connected)

The fan's dashboard:
- Personal loyalty score with full breakdown (base, hold, social multipliers)
- Leaderboard position + top 10 fan ranking
- Quest board: OG Backer / Hold 14 days / Hold 30 days / Ticker in X bio / Recent engagement
- Projected next payout amount based on current score
- Token stats: personal balance, % of supply, whale/fan eligibility

### Data Hooks

| Hook | Fetches | Endpoint |
|---|---|---|
| `useVaultStats(mint)` | Vault balance, overflow, distribution count, slider | `/api/vault-stats` |
| `useLoyalty(wallet, mint)` | Personal score breakdown, leaderboard rank | `/api/loyalty` |
| `useTokenStats(mint, wallet)` | On-chain metadata, wallet balance | `/api/token-stats` |
| `useMarketStats(mint)` | Price, volume, market cap, pool info | `/api/market-stats` |
| `useXStatus(wallet)` | X handle linked, bio check, engagement check | `/api/loyalty` |
| `useCreatorStatus(wallet, mint)` | Has wallet initialized L-ACE for this mint? | On-chain PDA lookup |
| `useCountUp(target, duration)` | Animated number counter | Local (no fetch) |

### Dynamic Mint Selection

The frontend is **completely generic** — it works for any Bags.fm creator token. The mint address is passed via the URL query parameter:

```
http://localhost:5173?mint=TOKEN_MINT_ADDRESS
```

Bags.fm injects this dynamically when embedding L-ACE as an iframe on each creator's token page. If no `?mint=` is present, the app shows a mint address input field.

---

## Environment Variables

### Backend (`backend/.env`)

```env
# Server
PORT=3001
NODE_ENV=development

# Database
DATABASE_URL=postgresql://lace:lace@localhost:5432/lace_db

# Solana
SOLANA_RPC_URL=https://devnet.helius-rpc.com/?api-key=YOUR_KEY
PAYOUT_KEYPAIR=<base58-encoded private key of payout-wallet.json>

# Program IDs
L_ACE_PROGRAM_ID=7sLr5PQ1f5yuCSPJGuaVz7i6btmLKfAr1TLLEKKaZSQ3
BAGS_FM_PROGRAM_ID=<Bags.fm bonding curve program ID>

# Helius
HELIUS_API_KEY=<your Helius API key>
HELIUS_WEBHOOK_SECRET=<random string — also used for /admin/run-payout auth>
HELIUS_RPC_URL=https://devnet.helius-rpc.com

# Meteora
METEORA_ALT_ADDRESS=Eq1EVs15EAWww1YtPTtWPzJRLPJoS6VYP9oW9SbNr3yp
METEORA_DAMM_PROGRAM_ID=cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG

# X (Twitter) API
X_API_BEARER_TOKEN=<X API bearer token, or leave blank if using mock mode>
X_API_MODE=mock   # "mock" skips real API calls — use for local dev

# Scoring parameters (tunable without code changes)
OG_WINDOW_SOL=5
HOLD_MULTIPLIER_14D=1.5
HOLD_MULTIPLIER_30D=2.0
SOCIAL_TICKER_IN_BIO_MULT=1.5
SOCIAL_RECENT_ENGAGEMENT_MULT=1.2
SOCIAL_MIN_FOLLOWERS=50
SOCIAL_MIN_ACCOUNT_AGE_DAYS=30

# Payout parameters
TOP_WHALES_COUNT=100
TOP_FANS_COUNT=500
SLIPPAGE_BPS=100
```

> **Security:** Never commit `backend/.env` or `payout-wallet.json`. Both are in `.gitignore`.

To encode your payout wallet keypair as base58:

```bash
node -e "
const bs58 = require('bs58');
const fs = require('fs');
const key = JSON.parse(fs.readFileSync('payout-wallet.json'));
console.log(bs58.encode(Buffer.from(key)));
"
```

### Frontend (`frontend/.env`)

```env
VITE_SOLANA_RPC=https://devnet.helius-rpc.com/?api-key=YOUR_KEY
VITE_BACKEND_URL=http://localhost:3001
VITE_PAYOUT_AUTHORITY=<public key of payout wallet>
```

---

## Production Deployment

### Smart Contract

```bash
# Switch to mainnet
anchor deploy --provider.cluster mainnet

# Fund your payout wallet on mainnet
solana transfer <PAYOUT_WALLET> 0.5 --url mainnet-beta
```

### Backend

Deploy to **Railway**, **Render**, or **Fly.io**:

1. Set all environment variables in the platform dashboard (never in committed files).
2. Set `NODE_ENV=production` and `SOLANA_RPC_URL` to your Helius mainnet URL.
3. Provision a managed PostgreSQL instance (Railway and Render both offer this).
4. Run `npm run db:migrate` against the production database after the first deploy.

### Frontend

Deploy to **Vercel** or **Netlify**:

1. Connect the repository.
2. Set `VITE_BACKEND_URL` to your production backend URL.
3. Set `VITE_SOLANA_RPC` to your Helius mainnet RPC URL.
4. Deploy — the build command is `npm run build`, output directory is `dist`.

### Helius Webhook

Configure in the Helius dashboard:

1. Create a new webhook.
2. Set URL to `https://your-backend-domain/webhook/helius`.
3. Select **Enhanced Transactions** type.
4. Add the L-ACE program ID and your creator token mints to the filter.
5. Copy the webhook secret into `HELIUS_WEBHOOK_SECRET` in your backend env.

### Production Checklist

- [ ] Smart contract deployed to mainnet; program ID updated in all 4 places
- [ ] Payout wallet funded with >= 0.5 SOL (for transaction fees)
- [ ] `backend/.env` contains mainnet RPC URL and real API keys
- [ ] `X_API_MODE=live` and `X_API_BEARER_TOKEN` set (for social scoring)
- [ ] Helius webhook configured and pointing to production backend
- [ ] PostgreSQL migrations run against production database
- [ ] Frontend deployed with correct `VITE_BACKEND_URL`
- [ ] Test one full payout cycle via `/admin/run-payout` before going live

---

## Security Considerations

### Private Key Handling

`payout-wallet.json` and `backend/.env` must never be committed to version control. Both are explicitly listed in `.gitignore`. In production, inject `PAYOUT_KEYPAIR` via your platform's secret manager, not via a file.

### Two Signing Authorities

The program enforces a hard separation between the creator (controls strategy configuration) and the payout authority (controls distributions). Even if the backend server is compromised, an attacker cannot change the whale/fan split. Even if the creator's wallet is compromised, an attacker cannot redirect payouts.

### Program-Owned Vaults

Vault and OverflowVault are Program Derived Addresses with no external private key. SOL transfers use direct lamport writes within the Anchor program — no `system_program` CPI required, which reduces the attack surface.

### Slippage Guard

The `trigger_buyback` instruction accepts a `min_amount_out` parameter computed from a fresh Meteora quote (with `SLIPPAGE_BPS` applied). If the on-chain swap returns fewer tokens than `min_amount_out`, the transaction reverts with `SlippageExceeded` — protecting against sandwich attacks.

### Webhook Authentication

The `/admin/run-payout` endpoint requires the `X-Webhook-Secret` header to match `HELIUS_WEBHOOK_SECRET`. Use a long random string (>= 32 bytes) and rotate it if exposed.

---

## Design Decisions

| Decision | Rationale |
|---|---|
| **One deployment serves all creators** | Mint is passed via `?mint=ADDRESS`. The Bags.fm platform injects this per creator page. No per-creator deployments needed. |
| **Off-chain scoring, on-chain enforcement** | Loyalty formula logic lives in the backend — it can be tuned without a contract redeploy. The contract only enforces authorization and arithmetic. |
| **Program-owned PDAs** | No private keys for vaults. Direct lamport manipulation is simpler, cheaper, and faster than SPL transfers for SOL rewards. |
| **Separate payout authority** | Creators never share private keys. The server wallet is dedicated to payouts only, limiting the blast radius of a compromise. |
| **Three idempotency layers** | Helius can deliver webhooks multiple times. Payouts must be exactly-once. Three independent guards (signature dedup, score cache, payout date constraint) cover all failure modes. |
| **5% fan payout cap** | Prevents a single fan from dominating the community silo. Excess accumulates in OverflowVault and loops back as a buyback, benefiting the whole community. |
| **Meteora DAMM v2 for buyback** | Bags.fm tokens graduate from a bonding curve to Meteora's Constant Product AMM. The buyback uses the same pool, so purchased tokens go to community members rather than external markets. |
| **v0 VersionedTransaction for buyback** | The Meteora DAMM v2 buyback instruction requires ~1.4M compute units and many accounts. A v0 tx with the Bags Public Address Lookup Table keeps the transaction within Solana's size limit. |

---

## Contributing

1. Fork the repository and create a feature branch: `git checkout -b feat/your-feature`
2. Make your changes — keep PRs focused on a single concern.
3. Ensure the backend typechecks: `cd backend && npm run build`
4. Ensure the frontend typechecks: `cd frontend && npm run build`
5. Run Anchor tests: `anchor test`
6. Open a pull request against `main` with a clear description of what changed and why.

---

## License

MIT License — see [LICENSE](./LICENSE) for full text.

Copyright (c) 2025 L-ACE Contributors
