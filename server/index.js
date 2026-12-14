/** Entry point: node server/index.js  (env: PORT, DB_PATH, ADMIN_TOKEN, LEDGER_KEY, DATA_DIR, PLATFORM_INGEST_URL, PLATFORM_SHARED_SECRET) */
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { setLedgerKey } from './ledger.js';
import { createApp } from './app.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const prod = process.env.NODE_ENV === 'production';
const DATA_DIR = process.env.DATA_DIR || join(ROOT, 'var');
const PORT = +process.env.PORT || 3000;

let adminToken = process.env.ADMIN_TOKEN;
if (!adminToken) {
  if (prod) { console.error('ADMIN_TOKEN is required in production'); process.exit(1); }
  adminToken = 'dev-admin';
  console.warn('⚠  ADMIN_TOKEN not set — using "dev-admin" (development only)');
}
const ledgerKey = process.env.LEDGER_KEY || (prod ? null : 'dev-ledger-key');
if (!ledgerKey) { console.error('LEDGER_KEY is required in production'); process.exit(1); }
setLedgerKey(ledgerKey);

const db = openDb(process.env.DB_PATH || join(DATA_DIR, 'cps.sqlite'));
const server = createApp({ db, adminToken, evidenceDir: join(DATA_DIR, 'evidence'),
  log: process.env.LOG_REQUESTS ? console.log : () => {},
  platform: { ingestUrl: process.env.PLATFORM_INGEST_URL, secret: process.env.PLATFORM_SHARED_SECRET } });

server.listen(PORT, () => {
  console.log(`CryptoPayScale running → http://localhost:${PORT}`);
  console.log(`  site  http://localhost:${PORT}/    app  http://localhost:${PORT}/app/    api  http://localhost:${PORT}/api/v1/meta`);
});
const stop = () => server.close(() => { db.close(); process.exit(0); });
process.on('SIGINT', stop); process.on('SIGTERM', stop);
