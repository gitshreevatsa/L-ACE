-- ============================================================
-- L-ACE Scoring Engine — PostgreSQL Schema
-- ============================================================

-- ── Mints ────────────────────────────────────────────────────────────────────
-- One row per Bags.fm creator token we are tracking.

CREATE TABLE IF NOT EXISTS token_mints (
    mint                        TEXT        PRIMARY KEY,
    creator_wallet              TEXT        NOT NULL,
    ticker                      TEXT,                          -- e.g. "BAGS"
    virtual_pool_address        TEXT,                          -- Bags.fm bonding curve PDA
    virtual_pool_opened_at      TIMESTAMPTZ,                   -- timestamp of initialize_virtual_pool tx
    cumulative_buy_sol          NUMERIC(20, 9)  NOT NULL DEFAULT 0,
                                                               -- running SOL spent on buys (for OG window)
    og_window_closed            BOOLEAN     NOT NULL DEFAULT FALSE,
                                                               -- true once cumulative_buy_sol >= 5 SOL
    damm_pool_address           TEXT,                          -- set after graduation from DBC to Meteora DAMM v2
    graduated_at                TIMESTAMPTZ,                   -- timestamp when token graduated
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Wallets ───────────────────────────────────────────────────────────────────
-- One row per unique wallet address we have ever seen interact with a tracked mint.

CREATE TABLE IF NOT EXISTS wallets (
    wallet_address              TEXT        PRIMARY KEY,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Wallet–Mint interactions ──────────────────────────────────────────────────
-- Records each wallet's relationship with a specific token mint.

CREATE TABLE IF NOT EXISTS wallet_mints (
    id                          BIGSERIAL   PRIMARY KEY,
    wallet_address              TEXT        NOT NULL REFERENCES wallets(wallet_address),
    mint                        TEXT        NOT NULL REFERENCES token_mints(mint),

    -- OG status ---------------------------------------------------------------
    is_virtual_og               BOOLEAN     NOT NULL DEFAULT FALSE,
    og_tagged_at                TIMESTAMPTZ,

    -- Hold-time tracking ------------------------------------------------------
    first_purchase_at           TIMESTAMPTZ,                   -- earliest confirmed buy tx
    last_purchase_at            TIMESTAMPTZ,

    -- Current on-chain token balance (refreshed before each scoring run) ------
    current_balance             NUMERIC(30, 0) NOT NULL DEFAULT 0,

    -- Scoring cache (invalidated on every payout run) -------------------------
    loyalty_score               NUMERIC(20, 6),
    score_calculated_at         TIMESTAMPTZ,

    -- Idempotency guard -------------------------------------------------------
    last_payout_at              TIMESTAMPTZ,
    last_payout_amount_lamports BIGINT,

    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    UNIQUE (wallet_address, mint)
);

CREATE INDEX IF NOT EXISTS idx_wallet_mints_mint_score
    ON wallet_mints (mint, loyalty_score DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_wallet_mints_og
    ON wallet_mints (mint, is_virtual_og)
    WHERE is_virtual_og = TRUE;

-- ── Raw transactions (buy events) ─────────────────────────────────────────────
-- Used for hold-time calculation and OG window tracking.

CREATE TABLE IF NOT EXISTS buy_transactions (
    id                          BIGSERIAL   PRIMARY KEY,
    signature                   TEXT        NOT NULL UNIQUE,
    wallet_address              TEXT        NOT NULL REFERENCES wallets(wallet_address),
    mint                        TEXT        NOT NULL REFERENCES token_mints(mint),
    sol_amount                  NUMERIC(20, 9) NOT NULL,        -- SOL paid
    token_amount                NUMERIC(30, 0),                 -- raw token units received
    slot                        BIGINT,
    block_time                  TIMESTAMPTZ NOT NULL,
    is_og_window                BOOLEAN     NOT NULL DEFAULT FALSE,
                                                               -- true if this buy was inside the OG window
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_buy_transactions_wallet_mint
    ON buy_transactions (wallet_address, mint, block_time ASC);

-- ── X / Social accounts ───────────────────────────────────────────────────────
-- Stores verified X (Twitter) handle data linked to a wallet.
-- Wallets self-report their handle; we verify via X API.

CREATE TABLE IF NOT EXISTS x_accounts (
    wallet_address              TEXT        PRIMARY KEY REFERENCES wallets(wallet_address),
    x_handle                    TEXT,                          -- Twitter @username (no @)
    x_user_id                   TEXT,
    follower_count              INT,
    account_created_at          TIMESTAMPTZ,                   -- X account creation date
    account_age_days            INT,                           -- refreshed by scoring engine
    description                 TEXT,                          -- bio text
    -- Computed fields refreshed by the scoring engine ----------------------
    ticker_in_bio               BOOLEAN     NOT NULL DEFAULT FALSE,
    recent_engagement           BOOLEAN     NOT NULL DEFAULT FALSE,
    social_multiplier_eligible  BOOLEAN NOT NULL DEFAULT FALSE, -- refreshed by scoring engine
    last_verified_at            TIMESTAMPTZ,
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Payout records ────────────────────────────────────────────────────────────
-- One row per payout event. Used as the idempotency guard:
-- if a row exists for (mint, payout_date), the coordinator skips that day.

CREATE TABLE IF NOT EXISTS payout_records (
    id                          BIGSERIAL   PRIMARY KEY,
    mint                        TEXT        NOT NULL REFERENCES token_mints(mint),
    payout_date                 DATE        NOT NULL,          -- DATE (not timestamp) for daily idempotency
    distribute_fees_tx          TEXT,                          -- Solana tx signature
    trigger_buyback_tx          TEXT,                          -- Solana tx signature
    total_whale_lamports        BIGINT,
    total_fan_lamports          BIGINT,
    overflow_lamports_swapped   BIGINT,
    min_amount_out              BIGINT,
    tokens_bought               BIGINT,
    status                      TEXT        NOT NULL DEFAULT 'pending',
                                                               -- pending | submitted | confirmed | failed
    error_message               TEXT,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    confirmed_at                TIMESTAMPTZ,

    UNIQUE (mint, payout_date)                                 -- enforces "one payout per day per mint"
);

CREATE INDEX IF NOT EXISTS idx_payout_records_mint_date
    ON payout_records (mint, payout_date DESC);

-- ── Webhook idempotency ───────────────────────────────────────────────────────
-- Prevents processing the same Helius webhook delivery twice.

CREATE TABLE IF NOT EXISTS processed_signatures (
    signature                   TEXT        PRIMARY KEY,
    processed_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── X OAuth 2.0 PKCE state ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS x_oauth_states (
    state               TEXT        PRIMARY KEY,
    wallet_address      TEXT        NOT NULL,
    code_verifier       TEXT        NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Expire states after 10 minutes (cleaned up by the callback handler)
CREATE INDEX IF NOT EXISTS idx_x_oauth_states_created
    ON x_oauth_states (created_at);
