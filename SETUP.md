# L-ACE Setup & Run Guide

## Prerequisites (install once)

```bash
# 1. Rust
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source ~/.cargo/env

# 2. Solana CLI
sh -c "$(curl -sSfL https://release.solana.com/stable/install)"
# Add to PATH (paste the export line it prints, then restart terminal)

# 3. Anchor CLI
cargo install --git https://github.com/coral-xyz/anchor anchor-cli --locked

# 4. Node.js 18+ (if not installed)
# macOS:  brew install node
# or download from https://nodejs.org

# 5. PostgreSQL (local via Docker — easiest)
docker run -d \
  --name lace-db \
  -p 5432:5432 \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=lace \
  postgres:16

# Verify installs
solana --version    # expect 1.18+
anchor --version    # expect 0.31+
node --version      # expect 18+
```

---

## Step 1 — Generate a payout wallet

```bash
# This wallet is the backend's signing key for automated daily payouts.
# It is NOT your personal wallet — treat it like a server secret.
solana-keygen new --outfile payout-wallet.json --no-bip39-passphrase

# Print its public address (you'll need this in Step 2)
solana address -k payout-wallet.json

# Fund it with a little SOL for transaction fees (devnet only):
solana config set --url devnet
solana airdrop 2 $(solana address -k payout-wallet.json)

# Get the Base58 private key for the .env file:
cat payout-wallet.json | python3 -c \
  "import sys, json, base58; print(base58.b58encode(bytes(json.load(sys.stdin))).decode())"
# If base58 not installed: pip3 install base58
```

---

## Step 2 — Deploy the Solana program

```bash
cd Bags-Hackathon

# Point Anchor at devnet and your payout wallet
# Edit Anchor.toml → set: wallet = "./payout-wallet.json"

# Build first to generate the keypair
anchor build

# Get the auto-generated program ID
solana address -k target/deploy/l_ace-keypair.json
# Example output: 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU

# !! Paste that address into TWO places before rebuilding:
#   1. Anchor.toml  → [programs.devnet] l_ace = "7xKXt..."
#   2. programs/l_ace/src/lib.rs → declare_id!("7xKXt...")
#   3. frontend/src/lib/constants.ts → L_ACE_PROGRAM_ID = new PublicKey("7xKXt...")
#   4. backend/.env → L_ACE_PROGRAM_ID=7xKXt...

# Rebuild with the real program ID baked in
anchor build

# Deploy to devnet
anchor deploy --provider.cluster devnet
# Prints: Program Id: 7xKXt...   ← confirm it matches
```

---

## Step 3 — Set up the database

```bash
cd Bags-Hackathon/backend

# Copy the example env file
cp .env.example .env

# Edit .env — minimum values needed for local dev:
#   DATABASE_URL=postgresql://postgres:postgres@localhost:5432/lace
#   SOLANA_RPC_URL=https://api.devnet.solana.com
#   PAYOUT_KEYPAIR=<base58 PRIVATE key from Step 1>   ← your L-ACE platform wallet
#   L_ACE_PROGRAM_ID=<program ID from Step 2>
#   HELIUS_API_KEY=<from helius.dev — free tier works>
#   HELIUS_WEBHOOK_SECRET=any_random_string_you_choose
#   HELIUS_RPC_URL=https://devnet.helius-rpc.com
#   BAGS_FM_PROGRAM_ID=<leave placeholder for now>
#   X_API_MODE=mock   ← no Twitter credentials needed

# Run the database schema
npm run db:migrate
# This runs: psql $DATABASE_URL -f schema.sql
```

---

## Step 4 — Start the backend

```bash
cd Bags-Hackathon/backend
npm install
npm run dev
# Running at http://localhost:3001
# Test it: curl http://localhost:3001/health
```

---

## Step 5 — Start the frontend

```bash
cd Bags-Hackathon/frontend

# Copy env
cp .env.example .env
# Edit .env:
#   VITE_SOLANA_RPC=https://api.devnet.solana.com
#   VITE_BACKEND_URL=http://localhost:3001
#   VITE_PAYOUT_AUTHORITY=<PUBLIC key from Step 1 — solana address -k payout-wallet.json>

npm install
npm run dev
# Opens at http://localhost:5173
```

---

## Step 6 — Test the creator flow

```bash
# 1. Open http://localhost:5173 in browser
# 2. Switch Phantom wallet to Devnet
#    (Phantom → Settings → Developer Settings → Devnet)
# 3. Airdrop SOL to your Phantom wallet:
solana airdrop 2 <your_phantom_wallet_address>
# 4. Create a test token mint:
spl-token create-token
# Prints: Creating token <MINT_ADDRESS>
# 5. Open http://localhost:5173
# 6. Paste <MINT_ADDRESS> → connect Phantom
# 7. "Initialize L-ACE" button appears → approve tx in Phantom
# 8. Strategy Studio unlocks
```

---

## Step 7 — Test payouts manually

```bash
# Trigger a payout cycle without waiting for the 24h cron:
curl -X POST http://localhost:3001/admin/run-payout \
  -H "Authorization: any_random_string_you_choose"
#                     ^ same value as HELIUS_WEBHOOK_SECRET in .env

# Watch backend logs for:
# [coordinator] Starting payout for mint=...
```

---

## Common commands

```bash
# Rebuild program after code changes
anchor build

# Run Anchor tests
anchor test

# Reset local database (wipe all data)
psql postgresql://postgres:postgres@localhost:5432/lace -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
npm run db:migrate

# Check your devnet SOL balance
solana balance

# View program logs on devnet
solana logs <PROGRAM_ID>

# Build frontend for production
cd frontend && npm run build
# Output in frontend/dist/ — deploy this folder to Vercel / Netlify
```

---

## Deploying to production

```bash
# Backend (Railway / Render / Fly.io)
# 1. Push repo to GitHub
# 2. Create new service pointing at /backend
# 3. Set all env vars from .env in the platform dashboard
# 4. Set SOLANA_RPC_URL to mainnet Helius URL

# Frontend (Vercel — easiest)
cd frontend
npx vercel
# Follow prompts — set VITE_BACKEND_URL to your deployed backend URL

# After frontend is live, set up Helius webhook:
# helius.dev → Webhooks → New
#   Webhook URL: https://your-backend.railway.app/webhook/helius
#   Authorization: <your HELIUS_WEBHOOK_SECRET>
#   Transaction types: Enhanced Transactions
#   Account filter: <BAGS_FM_PROGRAM_ID>
```
