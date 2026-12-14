/**
 * Reference receiver for "Send to platform" — copy into the platform.
 * Contract: docs/PLATFORM_INTEGRATION.md
 *
 * 1. verifyCpsSignature(): framework-agnostic; call it with the RAW request body.
 * 2. Run this file directly for a local stand-in platform:
 *      PLATFORM_SHARED_SECRET=dev-secret node tools/platform-receiver.example.js
 *    then start the module with
 *      PLATFORM_INGEST_URL=http://localhost:4000/api/cps/ingest PLATFORM_SHARED_SECRET=dev-secret npm start
 *    Received bundles are written to var/platform-inbox/.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * @param {string} secret       PLATFORM_SHARED_SECRET (same value on both sides)
 * @param {string} header       value of the X-CPS-Signature header: "t=<unix>,v1=<hex>"
 * @param {string} rawBody      the exact request body string (do NOT re-serialize parsed JSON)
 * @param {number} toleranceSec reject deliveries older/newer than this (replay protection)
 * @returns {boolean}
 */
export function verifyCpsSignature(secret, header, rawBody, toleranceSec = 300) {
  const parts = Object.fromEntries(String(header || '').split(',').map(kv => kv.trim().split('=')));
  const t = Number(parts.t), v1 = parts.v1;
  if (!t || !v1 || !/^[0-9a-f]{64}$/.test(v1)) return false;
  if (Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  return timingSafeEqual(expected, Buffer.from(v1, 'hex'));
}

/** Minimal shape check of the bundle before storing it. */
export function validateBundle(b) {
  if (b?.schema !== 'cps.platform.cycle-bundle/1') return 'unknown schema';
  if (!b.cycleId || !Array.isArray(b.dashboards)) return 'missing cycleId/dashboards';
  for (const d of b.dashboards)
    if (d.schema !== 'cps.platform.summary-dashboard/1' || !['record', 'pulse'].includes(d.lens) || !Array.isArray(d.sublevels))
      return 'bad dashboard payload';
  return null;
}

/* ---------------- local stand-in server (node tools/platform-receiver.example.js) ---------------- */
if (import.meta.url === `file://${process.argv[1]}`) {
  const { createServer } = await import('node:http');
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const secret = process.env.PLATFORM_SHARED_SECRET || 'dev-secret';
  const inbox = new URL('../var/platform-inbox/', import.meta.url).pathname;
  mkdirSync(inbox, { recursive: true });
  const seen = new Set();                           // idempotency: same key → 200, not stored twice
  createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/api/cps/ingest') { res.writeHead(404).end(); return; }
    let raw = ''; req.on('data', c => raw += c); req.on('end', () => {
      if (!verifyCpsSignature(secret, req.headers['x-cps-signature'], raw)) { res.writeHead(401).end('bad signature'); return; }
      let b; try { b = JSON.parse(raw); } catch { res.writeHead(400).end('bad json'); return; }
      const err = validateBundle(b); if (err) { res.writeHead(422).end(err); return; }
      const key = req.headers['idempotency-key'];
      if (!seen.has(key)) {
        seen.add(key);
        writeFileSync(`${inbox}${b.cycleId}.json`, JSON.stringify(b, null, 1));   // re-send of a cycle replaces it
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ ok: true, cycleId: b.cycleId, dashboards: b.dashboards.length }));
      console.log(`received ${b.cycleId}: ${b.dashboards.length} dashboards${b.synthetic ? ' (synthetic)' : ''}`);
    });
  }).listen(+process.env.PORT || 4000, () => console.log('stand-in platform on http://localhost:4000/api/cps/ingest'));
}
