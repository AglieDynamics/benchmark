/* End-to-end API tests — node --test test/  (in-memory DB, random port) */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDb } from '../server/db.js';
import { setLedgerKey } from '../server/ledger.js';
import { createApp } from '../server/app.js';

let server, base, db;
const TOKEN = 'test-token';
const call = async (path, { method = 'GET', body, admin, raw, type } = {}) => {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (raw) headers['Content-Type'] = type;
  if (admin) headers.Authorization = 'Bearer ' + TOKEN;
  const r = await fetch(base + path, { method, headers, body: raw || (body ? JSON.stringify(body) : undefined) });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, body: ct.includes('json') ? await r.json() : await r.text() };
};

before(async () => {
  setLedgerKey('test-key');
  db = openDb(':memory:');
  server = createApp({ db, adminToken: TOKEN, evidenceDir: new URL('../var/test-evidence', import.meta.url).pathname });
  await new Promise(ok => server.listen(0, ok));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); db.close(); });

const SC_DESC = 'I design and build smart contracts in Solidity for our DeFi lending protocol, own gas optimization and upgradeability architecture, lead remediation of audit findings and mentor two junior engineers.';

test('static: site, survey, app shell, engine module', async () => {
  for (const p of ['/', '/survey', '/app/', '/app/slot', '/mvp', '/lib/cps-engine.js', '/robots.txt'])
    assert.equal((await call(p)).status, 200, p);
  assert.equal((await call('/app/../server/db.js')).status, 404);
  assert.equal((await call('/nope')).status, 404);
});

test('catalog + levels', async () => {
  const all = await call('/api/v1/catalog/jobs');
  assert.equal(all.body.length, 502);
  const tel = await call('/api/v1/catalog/jobs?module=TEL&stream=P');
  assert.ok(tel.body.length > 0 && tel.body.every(j => j.mod === 'TEL' && j.lvl[0] === 'P'));
  const lv = await call('/api/v1/catalog/levels');
  assert.equal(lv.body.length, 21);
  const j = await call('/api/v1/catalog/jobs/' + encodeURIComponent('CPS-DAS.EN.SCPC.P4'));
  assert.ok(j.body.family.some(f => f.code === 'CPS-DAS.EN.SCPC.P3'));
});

test('slotting: match bands, validation, level derivation', async () => {
  const m = await call('/api/v1/slotting/match', { method: 'POST', body: { description: SC_DESC, titleHint: 'Senior Smart Contract Engineer' } });
  assert.equal(m.body[0].job.code, 'CPS-DAS.EN.SCPC.P4');
  assert.equal(m.body[0].band, 'auto');
  assert.equal((await call('/api/v1/slotting/match', { method: 'POST', body: { description: 'too short' } })).status, 400);
  const l = await call('/api/v1/slotting/level', { method: 'POST', body: { answers: [5, 5, 5, 5, 2, 5] } });
  assert.deepEqual(l.body, { level: 'P4', spine: 13 });
  assert.equal((await call('/api/v1/slotting/level', { method: 'POST', body: { answers: [9, 9, 9, 9, 9, 9] } })).status, 400);
});

test('rosetta convert', async () => {
  const r = await call('/api/v1/rosetta/convert?system=hay&level=17');
  assert.equal(r.body.cpsLevel, 'M3');
  assert.equal((await call('/api/v1/rosetta/convert?system=bogus&level=1')).status, 400);
});

test('market cells: demo cycle, both lenses', async () => {
  const rec = await call('/api/v1/market/cells?cycleId=Q4-2026&lens=record&aggregate=base');
  assert.equal(rec.body.length, 21);
  assert.ok(rec.body.every(c => c.synthetic && !c.suppressed));
  const pulse = await call('/api/v1/market/cells?cycleId=Q4-2026&lens=pulse&aggregate=base&level=P4');
  assert.equal(pulse.body.length, 1);
  assert.equal((await call('/api/v1/market/cells?lens=record')).status, 400);
});

let individualId, submissionId;
test('individual submission: server re-scores, gates, ledger encrypts identity', async () => {
  const r = await call('/api/v1/submissions/individual', { method: 'POST', body: {
    titleHint: 'Senior Smart Contract Engineer', description: SC_DESC, cpsCode: 'CPS-DAS.EN.SCPC.P4', matchPct: 12,
    answers: [5, 5, 5, 5, 2, 5], baseAnnual: 150000, country: 'UAE', tier: 'T2', email: 'someone@example.com' } });
  assert.equal(r.status, 201);
  assert.ok(r.body.matchPct >= 75, 'client matchPct ignored');
  assert.equal(r.body.derivedLevel, 'P4');
  assert.equal(r.body.status, 'accepted');
  individualId = r.body.id; submissionId = r.body.submissionId;
  const sub = db.prepare('SELECT payload FROM submissions WHERE id=?').get(submissionId);
  assert.ok(!sub.payload.includes('someone@example.com'), 'identity never in the benchmark store');
  const led = db.prepare('SELECT subject_pii FROM trust_ledger WHERE record_id=?').get(individualId);
  assert.ok(led.subject_pii && !Buffer.from(led.subject_pii).toString().includes('someone'), 'identity encrypted');
});

test('implausible pay is quarantined, not deleted', async () => {
  const r = await call('/api/v1/submissions/individual', { method: 'POST', body: {
    description: SC_DESC, cpsCode: 'CPS-DAS.EN.SCPC.P4', answers: [5, 5, 5, 5, 2, 5], baseAnnual: 12000, country: 'UAE', tier: 'T3' } });
  assert.equal(r.body.status, 'quarantined');
  assert.ok(r.body.gates.some(g => g.n === 'Plausibility' && !g.ok));
});

test('evidence upload + admin verification', async () => {
  const up = await call(`/api/v1/submissions/${submissionId}/evidence`, { method: 'POST', raw: Buffer.from('%PDF-1.4 test'), type: 'application/pdf' });
  assert.equal(up.status, 202);
  assert.equal((await call(`/api/v1/records/${individualId}/evidence/verify`, { method: 'POST', body: { decision: 'verified' } })).status, 401);
  const v = await call(`/api/v1/records/${individualId}/evidence/verify`, { method: 'POST', admin: true, body: { decision: 'verified' } });
  assert.equal(v.body.ledger.evidenceStatus, 'verified');
});

let reviewId;
test('org submission: demo CSV → accepted / review / fx guard', async () => {
  const csv = readFileSync(new URL('../data/demo-org-upload.csv', import.meta.url), 'utf8').trim().split('\n');
  const head = csv[0].split(',');
  const { parseCSV } = await import('../src/cps-engine.js');
  const rows = parseCSV(csv.join('\n')).slice(1).map(r => Object.fromEntries(head.map((k, i) => [k, r[i]])));
  rows.push({ title: 'AED analyst', description: 'Monitors stablecoin and exchange balances daily, reconciles on-chain transfers', level_system: 'cps', level: 'P2', base_annual: 20000, country: 'UAE', currency: 'AED', periodicity: 'monthly' });
  const r = await call('/api/v1/submissions/org', { method: 'POST', body: { organization: { name: 'Gulf Digital Capital LLC' }, rows } });
  assert.equal(r.status, 201);
  assert.equal(r.body.results.length, 8);
  assert.equal(r.body.unresolved.length, 1);
  assert.match(r.body.unresolved[0].reason, /fx-normalization/);
  assert.equal(r.body.accepted + r.body.review + r.body.quarantined, 8);
  assert.ok(r.body.results.every(x => x.tier === 'T1'));
  reviewId = r.body.results.find(x => x.status === 'pending')?.id;
});

test('review queue: admin-only, resolve appends to ledger', async () => {
  assert.equal((await call('/api/v1/review-queue')).status, 401);
  const q = await call('/api/v1/review-queue', { admin: true });
  assert.ok(Array.isArray(q.body));
  if (!reviewId) return;
  const rec = q.body.find(x => x.id === reviewId);
  const res = await call(`/api/v1/review-queue/${reviewId}/resolve`, { method: 'POST', admin: true, body: { cpsCode: rec.candidates[0].code, note: 'checked' } });
  assert.equal(res.status, 200);
  assert.ok(['accepted', 'quarantined'].includes(res.body.status));
  assert.ok(res.body.ledger.decisionLog.length >= 2);
  assert.equal(res.body.reviewerId, 'admin');
});

test('feedback report: KPIs, positions, simulation', async () => {
  const company = JSON.parse(readFileSync(new URL('../data/demo-company.json', import.meta.url)));
  const inc = company.incumbents.map(i => ({ name: i.name, levelId: i.lvl, pay: i.base }));
  const r = await call('/api/v1/reports/feedback', { method: 'POST', body: { cycleId: 'Q4-2026', lens: 'record', aggregate: 'base', incumbents: inc } });
  assert.equal(r.body.rows.length, inc.length);
  assert.ok(r.body.kpis.medianCompa > 0.5 && r.body.kpis.medianCompa < 2);
  assert.ok(r.body.curve.length > 5);
  const raised = await call('/api/v1/reports/feedback', { method: 'POST', body: { cycleId: 'Q4-2026', lens: 'record', aggregate: 'base', raiseSalariesPct: 10, incumbents: inc } });
  assert.ok(raised.body.kpis.costToP50 < r.body.kpis.costToP50);
  const pulse = await call('/api/v1/reports/feedback', { method: 'POST', body: { cycleId: 'Q4-2026', lens: 'pulse', aggregate: 'tcc', incumbents: inc.slice(0, 3) } });
  assert.equal(pulse.status, 200);
});

test('publish cycle: thin cells suppressed, records published, next cycle opens', async () => {
  assert.equal((await call('/api/v1/cycles/Q1-2027/publish', { method: 'POST' })).status, 401);
  const p = await call('/api/v1/cycles/Q1-2027/publish', { method: 'POST', admin: true });
  assert.equal(p.status, 200);
  assert.equal(p.body.nextOpenCycle, 'Q2-2027');
  assert.ok(p.body.suppressed > 0, 'one org cannot meet ≥5 orgs');
  const cells = await call('/api/v1/market/cells?cycleId=Q1-2027&lens=record&aggregate=base');
  assert.ok(cells.body.every(c => c.suppressed && c.p50 == null), 'suppressed cells expose no stats');
  assert.equal((await call('/api/v1/cycles/Q1-2027/publish', { method: 'POST', admin: true })).status, 400);
  const meta = await call('/api/v1/meta');
  assert.equal(meta.body.openCycle, 'Q2-2027');
  assert.ok(meta.body.recordCounts.published > 0);
  // gates still work against the last unsuppressed cells
  const r = await call('/api/v1/submissions/individual', { method: 'POST', body: {
    description: SC_DESC, cpsCode: 'CPS-DAS.EN.SCPC.P4', answers: [5, 5, 5, 5, 2, 5], baseAnnual: 150000, country: 'UAE', tier: 'T3' } });
  assert.equal(r.body.status, 'accepted');
});

test('publication rules: ≥5 orgs & ≥10 incumbents publish; dominance cap suppresses', async () => {
  const row = (n) => ({ title: 'Senior Smart Contract Engineer', description: SC_DESC, level_system: 'cps', level: 'P4', base_annual: 140000 + n * 1000, country: 'UAE' });
  for (let o = 0; o < 5; o++)
    await call('/api/v1/submissions/org', { method: 'POST', body: { organization: { name: 'Org ' + o }, rows: [row(o), row(o + 5)] } });
  const p = await call('/api/v1/cycles/Q2-2027/publish', { method: 'POST', admin: true });
  assert.ok(p.body.published > 0);
  const cell = (await call('/api/v1/market/cells?cycleId=Q2-2027&lens=record&aggregate=base&level=P4&code=')).body[0];
  assert.equal(cell.suppressed, false);
  assert.equal(cell.nCompanies, 5);
  assert.equal(cell.nIncumbents, 10);
  // dominance: 5 orgs but one holds > 25%
  for (let o = 0; o < 5; o++)
    await call('/api/v1/submissions/org', { method: 'POST', body: { organization: { name: 'D' + o }, rows: o === 0 ? Array.from({ length: 8 }, (_, i) => row(i)) : [row(o), row(o + 1)] } });
  await call('/api/v1/cycles/Q3-2027/publish', { method: 'POST', admin: true });
  const dom = (await call('/api/v1/market/cells?cycleId=Q3-2027&lens=record&aggregate=base&level=P4&code=')).body[0];
  assert.equal(dom.suppressed, true);
  assert.match(dom.suppressionReason, /dominance/);
});

test('survey registration: validation + admin listing', async () => {
  assert.equal((await call('/api/v1/survey/registrations', { method: 'POST', body: { first_name: 'A' } })).status, 400);
  const ok = await call('/api/v1/survey/registrations', { method: 'POST', body: { first_name: 'Ana', last_name: 'B', job_title: 'Head of Reward',
    email: 'ana@example.com', organization: 'X', country: 'UAE', industry: 'Fintech', headcount: '50 – 149', consent: true } });
  assert.equal(ok.status, 201);
  const list = await call('/api/v1/survey/registrations', { admin: true });
  assert.equal(list.body.length, 1);
});

test('erasure keeps aggregates, drops identity', async () => {
  const r = await call(`/api/v1/records/${individualId}/subject`, { method: 'DELETE', admin: true });
  assert.equal(r.body.erased, true);
  const led = db.prepare('SELECT subject_pii, evidence_ref FROM trust_ledger WHERE record_id=?').get(individualId);
  assert.equal(led.subject_pii, null);
  assert.equal(led.evidence_ref, null);
});
