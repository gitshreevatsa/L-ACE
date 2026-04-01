/**
 * L-ACE Scoring Engine — Express Server
 *
 * Exposes:
 *   POST /webhook/helius   — Helius enhanced transaction webhook
 *   GET  /health           — healthcheck (used by load balancers / uptime monitors)
 *   POST /admin/run-payout — manually trigger one payout cycle (guarded by secret)
 *
 * On startup:
 *   - Connects to Postgres
 *   - Starts the 24-hour payout cron
 */

import express from 'express';
import 'dotenv/config';

import { config } from './config';
import { pool } from './db/client';
import { webhookRouter } from './helius/webhookListener';
import { startPayoutCron, runPayoutCycle } from './payout/coordinator';
import { apiRouter } from './api/routes';

const app = express();

// Parse JSON bodies — Helius sends application/json.
app.use(express.json({ limit: '2mb' }));

// CORS for frontend iframe embedding (Bags.fm)
app.use((_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  next();
});

// ── Routes ────────────────────────────────────────────────────────────────────

app.use('/webhook', webhookRouter);
app.use('/api', apiRouter);

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', ts: new Date().toISOString() });
});

// Manual payout trigger — protected by the webhook secret re-used as an admin token.
app.post('/admin/run-payout', async (req, res) => {
  const auth = req.headers['authorization'];
  if (auth !== config.heliusWebhookSecret) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  res.json({ message: 'Payout cycle started' });

  // Run asynchronously so the HTTP response returns immediately.
  runPayoutCycle().catch((err) =>
    console.error('[admin] Manual payout cycle error:', err),
  );
});

// ── Startup ───────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  // Verify DB connectivity on boot.
  try {
    await pool.query('SELECT 1');
    console.log('[startup] PostgreSQL connected');
  } catch (err) {
    console.error('[startup] PostgreSQL connection failed:', err);
    process.exit(1);
  }

  // Start the 24h cron.
  startPayoutCron();

  // Start HTTP server.
  app.listen(config.port, () => {
    console.log(`[startup] L-ACE backend listening on port ${config.port} (${config.nodeEnv})`);
    console.log(`[startup] Webhook endpoint: POST http://localhost:${config.port}/webhook/helius`);
  });
}

main().catch((err) => {
  console.error('[startup] Fatal error:', err);
  process.exit(1);
});
