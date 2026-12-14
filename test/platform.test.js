/* "Send to platform" integration tests — node --test test/ */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { openDb } from '../server/db.js';
import { setLedgerKey } from '../server/ledger.js';
import { createApp } from '../server/app.js';
import { sign } from '../server/platform.js';
import { verifyCpsSignature, validateBundle } from '../tools/platform-receiver.example.js';
import { importPlatformDashboard } from '../interop/cps-interop.js';

const SECRET = 'shared-secret-for-tests';
const TOKEN = 'admin-t';
let receiver, rUrl, received = [], receiverMode = 'ok';
const apps = [];

async function startApp(platform) {
  const db = openDb(':memory:');
  const server = createApp({ db, adminToken: TOKEN, evidenceDir: '/tmp/cps-test-evidence', platform });
  await new Promise(ok => server.listen(0, ok));
  apps.push({ server, db });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  return (path, { method = 'GET', body, admin = true } = {}) => fetch(base + path, {
    method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(admin ? { Authorization: 'Bearer ' + TOKEN } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async r => ({ status: r.status, body: await r.json() }));
}

before(async () => {
  setLedgerKey('k');
  receiver = createServer((req, res) => {
    let raw = ''; req.on('data', c => raw += c); req.on('end', () => {
      if (receiverMode === 'down') { res.writeHead(503).end('maintenance'); return; }
      const ok = verifyCpsSignature(SECRET, req.headers['x-cps-signature'], raw);
      received.push({ ok, headers: req.headers, body: JSON.parse(raw) });
      res.writeHead(ok ? 200 : 401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok }));
    });
  });
  await new Promise(ok => receiver.listen(0, ok));
  rUrl = `http://127.0.0.1:${receiver.address().port}/api/cps/ingest`;
});
after(() => { receiver.close(); for (const a of apps) { a.server.close(); a.db.close(); } });

test('signature helper round-trips and rejects tampering / replay', () => {
  const body = '{"a":1}';
  assert.ok(verifyCpsSignature(SECRET, sign(SECRET, body), body));
  assert.ok(!verifyCpsSignature(SECRET, sign(SECRET, body), '{"a":2}'));
  assert.ok(!verifyCpsSignature('other', sign(SECRET, body), body));
  assert.ok(!verifyCpsSignature(SECRET, sign(SECRET, body, Math.floor(Date.now() / 1000) - 3600), body));
  assert.ok(!verifyCpsSignature(SECRET, 'garbage', body));
});

test('not connected: status says so, send refused, JSON export still works', async () => {
  const call = await startApp({});
  const s = await call('/platform/status');
  assert.equal(s.body.configured, false);
  assert.equal((await call('/platform/sync/Q4-2026', { method: 'POST', body: { allowSynthetic: true } })).status, 409);
  const ex = await call('/platform/export/Q4-2026');
  assert.equal(ex.status, 200);
  assert.equal(validateBundle(ex.body), null);
  assert.equal((await call('/platform/export/Q4-2026', { admin: false })).status, 401);
});

test('send: admin-only, synthetic needs confirmation, open cycle refused', async () => {
  const call = await startApp({ ingestUrl: rUrl, secret: SECRET });
  assert.equal((await call('/platform/sync/Q4-2026', { method: 'POST', body: {}, admin: false })).status, 401);
  const syn = await call('/platform/sync/Q4-2026', { method: 'POST', body: {} });
  assert.equal(syn.status, 400);
  assert.match(syn.body.error, /synthetic/);
  assert.equal((await call('/platform/sync/Q1-2027', { method: 'POST', body: { allowSynthetic: true } })).status, 400);
  assert.equal(received.length, 0, 'nothing sent');
});

test('send: signed bundle of aggregated dashboards, both lenses, logged', async () => {
  received = []; receiverMode = 'ok';
  const call = await startApp({ ingestUrl: rUrl, secret: SECRET });
  const r = await call('/platform/sync/Q4-2026', { method: 'POST', body: { allowSynthetic: true } });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'sent');
  assert.equal(received.length, 1);
  const got = received[0];
  assert.ok(got.ok, 'receiver verified signature');
  assert.ok(got.headers['idempotency-key'].startsWith('Q4-2026:'));
  const b = got.body;
  assert.equal(validateBundle(b), null);
  assert.equal(b.synthetic, true);
  assert.equal(b.dashboards.length, 6, '2 lenses × 3 aggregates');
  assert.deepEqual([...new Set(b.dashboards.map(d => d.lens))].sort(), ['pulse', 'record']);
  // Market Pulse never carries extremes, averages or employer counts
  for (const d of b.dashboards.filter(d => d.lens === 'pulse'))
    for (const sl of d.sublevels) {
      assert.equal(sl.market.min, null); assert.equal(sl.market.max, null); assert.equal(sl.market.average, null);
      assert.equal(sl.samples.firms, 0);
      assert.ok(sl.market.median > 0);
    }
  // aggregated only: no incumbent-level fields anywhere
  assert.ok(!/"(name|title|base_annual|email|participant|organization)"/.test(JSON.stringify(b)));
  // round-trips through the platform importer
  const imp = importPlatformDashboard(b.dashboards.find(d => d.lens === 'record' && d.component === 'Basic Salary'));
  assert.equal(Object.keys(imp.cells).length, 21);
  // idempotency key stable for identical content
  await call('/platform/sync/Q4-2026', { method: 'POST', body: { allowSynthetic: true } });
  assert.equal(received[1].headers['idempotency-key'], got.headers['idempotency-key']);
  const s = await call('/platform/status');
  assert.equal(s.body.syncs.length, 2);
  assert.ok(s.body.syncs.every(x => x.status === 'sent'));
});

test('platform failure or wrong secret is recorded as failed, never thrown away', async () => {
  receiverMode = 'down';
  const call = await startApp({ ingestUrl: rUrl, secret: SECRET });
  const r = await call('/platform/sync/Q4-2026', { method: 'POST', body: { allowSynthetic: true } });
  assert.equal(r.body.status, 'failed');
  assert.match(r.body.detail, /503/);
  receiverMode = 'ok';
  const wrong = await startApp({ ingestUrl: rUrl, secret: 'not-the-shared-secret' });
  const w = await wrong('/platform/sync/Q4-2026', { method: 'POST', body: { allowSynthetic: true } });
  assert.equal(w.body.status, 'failed');
  assert.match(w.body.detail, /401/);
  const down = await startApp({ ingestUrl: 'http://127.0.0.1:9/nothing', secret: SECRET });
  const d = await down('/platform/sync/Q4-2026', { method: 'POST', body: { allowSynthetic: true } });
  assert.equal(d.body.status, 'failed');
  assert.match(d.body.detail, /could not reach/);
});

test('suppressed cells are never sent', async () => {
  received = [];
  const call = await startApp({ ingestUrl: rUrl, secret: SECRET });
  const desc = 'I design and build smart contracts in Solidity for our DeFi lending protocol, own gas optimization and upgradeability architecture, lead remediation of audit findings and mentor two junior engineers.';
  await call('/submissions/org', { method: 'POST', admin: false, body: { organization: { name: 'Solo' },
    rows: [{ title: 'Senior Smart Contract Engineer', description: desc, level_system: 'cps', level: 'P4', base_annual: 150000, country: 'UAE' }] } });
  await call('/cycles/Q1-2027/publish', { method: 'POST' });
  const r = await call('/platform/sync/Q1-2027', { method: 'POST', body: {} });
  assert.equal(r.status, 400, 'nothing publishable → nothing sent');
  assert.equal(received.length, 0);
});
