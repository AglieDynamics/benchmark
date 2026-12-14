/**
 * Platform integration — "Send to platform".
 *
 * Pushes a PUBLISHED cycle's aggregated cells to the CryptoPayScale platform
 * (www.cryptopayscale.io/app) as a signed bundle of Summary-Dashboard payloads
 * (interop/cps-interop.js exportPlatformDashboard, schema
 * cps.platform.summary-dashboard/1). Only published, unsuppressed cuts ever
 * leave the module — never records, never employer names (BUSINESS_RULES §5, §8).
 *
 * Contract: docs/PLATFORM_INTEGRATION.md. Reference receiver: tools/platform-receiver.example.js
 */
import { createHmac, createHash } from 'node:crypto';
import { exportPlatformDashboard } from '../interop/cps-interop.js';
import { engine, CATALOG_VERSION } from './reference.js';
import { uuid } from './db.js';
import { HttpError } from './services.js';

export const BUNDLE_SCHEMA = 'cps.platform.cycle-bundle/1';

export function ensurePlatformSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS platform_syncs (
    id TEXT PRIMARY KEY,
    cycle_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('sent','failed')),
    http_status INTEGER,
    detail TEXT,
    payload_sha256 TEXT NOT NULL,
    dashboards INTEGER NOT NULL,
    actor TEXT,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')))`);
}

/** Build the bundle for one published cycle: one dashboard per lens × aggregate (lenses never blended). */
export function buildBundle(db, cycleId) {
  const cyc = db.prepare('SELECT * FROM cycles WHERE id=?').get(cycleId);
  if (!cyc) throw new HttpError(404, `cycle ${cycleId} not found`);
  if (cyc.status !== 'published') throw new HttpError(400, `cycle ${cycleId} is ${cyc.status} — only published cycles can be sent`);
  const rows = db.prepare(`SELECT * FROM published_cells WHERE cycle_id=? AND cps_code='' AND country='' AND suppressed=0`).all(cycleId);
  const dashboards = [];
  for (const lens of ['record', 'pulse']) {
    for (const aggregate of ['base', 'tcc', 'tdc']) {
      const cells = {};
      for (const r of rows.filter(x => x.lens === lens && x.aggregate === aggregate))
        // Market Pulse publishes P25/P50/P75 only (BUSINESS_RULES §7): extremes and employer counts never leave on that lens.
        (cells[r.level_id] ||= {})[aggregate] = lens === 'pulse'
          ? { p10: null, p25: r.p25, p50: r.p50, p75: r.p75, p90: null, avg: null, nco: 0, ninc: r.n_incumbents }
          : { p10: r.p10, p25: r.p25, p50: r.p50, p75: r.p75, p90: r.p90, avg: r.avg, nco: r.n_companies, ninc: r.n_incumbents };
      if (!Object.keys(cells).length) continue;
      dashboards.push(exportPlatformDashboard({ cells, levels: engine.levels, aggregate, lens, cycleId, catalogVersion: CATALOG_VERSION }));
    }
  }
  const suppressed = db.prepare(`SELECT COUNT(*) n FROM published_cells WHERE cycle_id=? AND cps_code='' AND suppressed=1`).get(cycleId).n;
  return {
    schema: BUNDLE_SCHEMA,
    source: 'cps-benchmark-module',
    cycleId, catalogVersion: CATALOG_VERSION, agedTo: cyc.aged_to, publishedAt: cyc.published_at,
    synthetic: !!cyc.synthetic,
    currency: 'USD', periodicity: 'annual',
    suppressedCellsOmitted: suppressed,
    dashboards,
  };
}

/** Stripe-style signature: header `t=<unix>,v1=<hex hmac_sha256(secret, "<t>.<body>")>` */
export function sign(secret, body, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}

export function createPlatformClient(db, { ingestUrl, secret, fetchImpl = fetch, timeoutMs = 15000 }) {
  ensurePlatformSchema(db);
  const configured = !!(ingestUrl && secret);

  function status() {
    let host = null;
    try { host = ingestUrl ? new URL(ingestUrl).host : null; } catch { host = 'invalid URL'; }
    return {
      configured, ingestHost: host,
      syncs: db.prepare('SELECT * FROM platform_syncs ORDER BY at DESC LIMIT 50').all()
        .map(s => ({ id: s.id, cycleId: s.cycle_id, status: s.status, httpStatus: s.http_status, detail: s.detail,
          payloadSha256: s.payload_sha256, dashboards: s.dashboards, at: s.at })),
    };
  }

  async function send(cycleId, { actor = 'admin', allowSynthetic = false } = {}) {
    if (!configured) throw new HttpError(409, 'platform not connected — set PLATFORM_INGEST_URL and PLATFORM_SHARED_SECRET');
    const bundle = buildBundle(db, cycleId);
    if (bundle.synthetic && !allowSynthetic) throw new HttpError(400, `cycle ${cycleId} is a synthetic demo market — confirm to send it as test data`);
    if (!bundle.dashboards.length) throw new HttpError(400, `cycle ${cycleId} has no publishable cells to send`);
    bundle.sentAt = new Date().toISOString();
    const deliveryId = uuid();
    const body = JSON.stringify(bundle);
    const contentHash = createHash('sha256').update(JSON.stringify({ ...bundle, sentAt: undefined })).digest('hex');
    let status = 'failed', httpStatus = null, detail;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const res = await fetchImpl(ingestUrl, {
        method: 'POST', signal: ctrl.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-CPS-Signature': sign(secret, body),
          'X-CPS-Delivery': deliveryId,
          'Idempotency-Key': `${cycleId}:${contentHash.slice(0, 32)}`,
          'User-Agent': 'cps-benchmark-module/1',
        },
        body,
      }).finally(() => clearTimeout(timer));
      httpStatus = res.status;
      const text = (await res.text().catch(() => '')).slice(0, 500);
      status = res.ok ? 'sent' : 'failed';
      detail = res.ok ? (text || 'accepted') : `platform responded ${res.status}: ${text}`;
    } catch (e) {
      detail = e.name === 'AbortError' ? `timed out after ${timeoutMs / 1000}s` : `could not reach platform: ${e.message}`;
    }
    db.prepare('INSERT INTO platform_syncs (id, cycle_id, status, http_status, detail, payload_sha256, dashboards, actor) VALUES (?,?,?,?,?,?,?,?)')
      .run(deliveryId, cycleId, status, httpStatus, detail, contentHash, bundle.dashboards.length, actor);
    db.prepare('INSERT INTO access_log (actor, action, target) VALUES (?,?,?)').run(actor, `platform-sync-${status}`, cycleId);
    return { deliveryId, cycleId, status, httpStatus, detail, dashboards: bundle.dashboards.length, synthetic: bundle.synthetic };
  }

  return { configured, status, send, buildBundle: id => buildBundle(db, id) };
}
