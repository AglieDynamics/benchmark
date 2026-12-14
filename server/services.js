/**
 * Domain services: slotting, collection (both tracks), review, evidence,
 * cycle publication and the ICT feedback report. All business constants
 * come from src/cps-engine.js — nothing here re-decides bands or gates.
 */
import { engine, data, jobByCode, CATALOG_VERSION, MATCHER_VERSION } from './reference.js';
import { uuid, tx, getSetting, setSetting } from './db.js';
import { encryptPii } from './ledger.js';

export class HttpError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}
const bad = (msg, details) => { throw new HttpError(400, msg, details); };
const num = v => (v === '' || v == null || isNaN(+v)) ? null : +v;
const today = () => new Date().toISOString().slice(0, 10);
const { PUBLICATION_RULES } = engine.constants;

/* ============================ market reads ============================ */

const cellOut = r => r && ({
  levelId: r.level_id, cpsCode: r.cps_code || null, aggregate: r.aggregate, lens: r.lens, cycleId: r.cycle_id,
  p10: r.p10, p25: r.p25, p50: r.p50, p75: r.p75, p90: r.p90, avg: r.avg, min: r.min, max: r.max,
  nCompanies: r.n_companies, nIncumbents: r.n_incumbents,
  suppressed: !!r.suppressed, suppressionReason: r.suppression_reason || null,
  rolledUpTo: r.rolled_up_to || null, catalogVersion: r.catalog_version, agedTo: r.aged_to,
  synthetic: !!r.synthetic,
});

export function listCells(db, { cycleId, lens, aggregate, level, country, code }) {
  if (!cycleId || !lens || !aggregate) bad('cycleId, lens and aggregate are required');
  let sql = 'SELECT * FROM published_cells WHERE cycle_id=? AND lens=? AND aggregate=?';
  const args = [cycleId, lens, aggregate];
  if (level) { sql += ' AND level_id=?'; args.push(level); }
  sql += ' AND country=?'; args.push(country || '');
  if (code !== undefined) { sql += ' AND cps_code=?'; args.push(code || ''); }
  const levelOrder = Object.fromEntries(engine.levels.map((l, i) => [l.id, i]));
  return db.prepare(sql).all(...args).map(cellOut)
    .sort((a, b) => levelOrder[a.levelId] - levelOrder[b.levelId] || (a.cpsCode || '').localeCompare(b.cpsCode || ''));
}

/**
 * Cells the gates validate against: per level, the most recent published,
 * unsuppressed Record-lens level-wide cut (falls back to earlier cycles so a
 * thin new cycle never mass-quarantines the next one).
 * Shape matches engine.runGates: cells[lvl].base = {p10..p90}.
 */
export function gateCells(db) {
  const rows = db.prepare(`SELECT pc.* FROM published_cells pc JOIN cycles c ON c.id = pc.cycle_id
    WHERE pc.lens='record' AND pc.cps_code='' AND pc.country='' AND pc.suppressed=0
    ORDER BY c.published_at DESC`).all();
  const cells = {};
  for (const r of rows) {
    cells[r.level_id] ||= {};
    cells[r.level_id][r.aggregate] ||= { p10: r.p10, p25: r.p25, p50: r.p50, p75: r.p75, p90: r.p90, cycleId: r.cycle_id };
  }
  return cells;
}

/* ============================== slotting ============================== */

/** Score of a specific catalog job for a description (full ranking). */
function scoreFor(description, titleHint, code) {
  const all = engine.match(description, titleHint, engine.catalog.length);
  const hit = all.find(x => x.job.code === code);
  return { hit, top: all.slice(0, 3) };
}
const candOut = x => ({ code: x.job.code, title: x.job.title, lvl: x.job.lvl, pct: x.pct, band: x.band });

export function match(description, titleHint = '', topN = 5) {
  if (typeof description !== 'string' || description.trim().length < 30)
    bad('description must be at least 30 characters — the description is the match basis, not the title');
  return engine.match(description, titleHint || '', Math.min(Math.max(+topN || 5, 1), 25));
}

export function deriveLevel(answers) {
  const opts = data.questions.factors;
  if (!Array.isArray(answers) || answers.length !== 6) bad('answers must be 6 option values in questionnaire order');
  answers.forEach((a, i) => {
    if (!opts[i].opts.some(o => o[1] === a)) bad(`answer ${i + 1} (${a}) is not a valid option for "${opts[i].f}"`);
  });
  const level = engine.deriveLevel(answers);
  return { level, spine: engine.levelIndex[level].spine };
}

/* ============================ record creation ========================= */

const C_SUITE = /\b(chief\s+\w+(\s+\w+)?\s+officer|ceo|cfo|cto|coo|cio|ciso|cmo|cpo|cro)\b/i;

/**
 * Run the gates and decide status. Business rule (§2): a level gap > 2 spine
 * steps FLAGS for review, it never rejects; a review/leveling band parks in
 * the review queue; any other failed gate quarantines (never deletes).
 */
function decide(rec, cells) {
  const { gates } = engine.runGates(rec, cells);
  const hard = gates.filter(g => g.n !== 'Level agreement' && !g.ok);
  const levelGap = gates.some(g => g.n === 'Level agreement' && !g.ok);
  let status = 'accepted';
  if (hard.length) status = 'quarantined';
  else if (rec.band !== 'auto' || levelGap || rec.flags.includes('level-review')) status = 'pending';
  return { gates, status };
}

function insertRecord(db, sub, r, cells) {
  const job = jobByCode[r.cpsCode];
  const levelCheck = r.compareLevel ? engine.levelDistance(job.lvl, r.compareLevel) : null;
  const flags = [...(r.flags || [])];
  if (levelCheck != null && levelCheck > PUBLICATION_RULES.levelAgreementMaxSpineSteps) flags.push('level-gap');
  const { gates, status } = decide({ lvl: job.lvl, base: r.base, tier: r.tier, levelCheck, band: r.band, flags }, cells);
  const id = uuid();
  db.prepare(`INSERT INTO records (id, submission_id, participant_id, cycle_id, title, cps_code, catalog_version, level_id,
      match_pct, match_band, matcher_version, candidates, derived_level, declared_system, declared_level, level_distance, flags,
      currency, fx_date, effective_date, base_annual, bonus_target_pct, bonus_actual, equity_annual, token_pay_pct,
      country, remote_status, sector, size_band, trust_tier, status)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(...[
    id, sub.id, sub.participantId, sub.cycleId, r.title || null, r.cpsCode, CATALOG_VERSION, job.lvl,
    r.pct, r.band, MATCHER_VERSION, JSON.stringify(r.candidates || []), r.derivedLevel || null,
    r.declaredSystem || null, r.declaredLevel == null ? null : String(r.declaredLevel), levelCheck, JSON.stringify(flags),
    'USD', r.fxDate || null, r.effectiveDate || today(), r.base, r.bonusTargetPct, r.bonusActual, r.equity, r.tokenPayPct,
    r.country, r.remoteStatus || null, r.sector || null, r.sizeBand || null, r.tier, status].map(v => v === undefined ? null : v));
  const insG = db.prepare('INSERT INTO gate_results (record_id, gate, ok, detail) VALUES (?,?,?,?)');
  for (const g of gates) insG.run(id, g.n, g.ok ? 1 : 0, null);
  db.prepare('INSERT INTO trust_ledger (id, record_id, subject_pii, decision_log) VALUES (?,?,?,?)').run(
    uuid(), id, r.pii ? encryptPii(r.pii) : null,
    JSON.stringify([{ at: new Date().toISOString(), by: 'engine', action: 'slotted', cpsCode: r.cpsCode, matchPct: r.pct,
      band: r.band, matcher: MATCHER_VERSION, catalogVersion: CATALOG_VERSION, levelCheck, status }]));
  return { id, submissionId: sub.id, cpsCode: r.cpsCode, title: job.title, levelId: job.lvl, matchPct: r.pct, band: r.band,
    derivedLevel: r.derivedLevel || r.compareLevel || null, levelDistance: levelCheck, tier: r.tier, flags, gates, status,
    candidates: r.candidates || [] };
}

function createSubmission(db, { participant, cycleId, channel, payload }) {
  const pid = uuid();
  db.prepare('INSERT INTO participants (id, kind, name, country, sector, size_band) VALUES (?,?,?,?,?,?)').run(
    pid, participant.kind, participant.name, participant.country || null, participant.sector || null, participant.sizeBand || null);
  const id = uuid();
  db.prepare('INSERT INTO submissions (id, participant_id, cycle_id, channel, payload) VALUES (?,?,?,?,?)').run(
    id, pid, cycleId, channel, JSON.stringify(payload));
  return { id, participantId: pid, cycleId };
}

function openCycle(db, requested) {
  const id = requested || getSetting(db, 'open_cycle');
  const c = db.prepare('SELECT * FROM cycles WHERE id=?').get(id);
  if (!c) bad(`unknown cycle '${id}'`);
  if (c.status !== 'open') bad(`cycle ${id} is ${c.status} — records join only open cycles`);
  return id;
}

/** Individual wizard (T2/T3). The server re-scores; client scores are never trusted. */
export function submitIndividual(db, b) {
  if (!jobByCode[b.cpsCode]) bad(`unknown cpsCode '${b.cpsCode}'`);
  if (!['T2', 'T3'].includes(b.tier)) bad('tier must be T2 or T3');
  const base = num(b.baseAnnual);
  if (!(base > 0)) bad('baseAnnual must be a positive annual USD figure');
  if (!b.country) bad('country is required');
  match(b.description);                                     // validates description
  const { level: derivedLevel } = deriveLevel(b.answers);
  const { hit, top } = scoreFor(b.description, b.titleHint, b.cpsCode);
  const cycleId = openCycle(db, b.cycleId);
  const cells = gateCells(db);
  return tx(db, () => {
    const sub = createSubmission(db, {
      participant: { kind: 'individual', name: 'pseudonym-' + uuid().slice(0, 8), country: b.country, sector: b.sector },
      cycleId, channel: 'wizard',
      payload: { ...b, email: undefined, name: undefined },  // identity never enters the benchmark store
    });
    return insertRecord(db, sub, {
      title: b.titleHint, cpsCode: b.cpsCode, pct: hit.pct, band: hit.band, candidates: top.map(candOut),
      derivedLevel, compareLevel: derivedLevel, base,
      bonusActual: num(b.bonusActual), equity: num(b.equityAnnual), tokenPayPct: num(b.tokenPayPct),
      country: b.country, remoteStatus: b.remoteStatus, sector: b.sector, tier: b.tier,
      effectiveDate: b.effectiveDate, pii: (b.email || b.name) ? { email: b.email || null, name: b.name || null } : null,
    }, cells);
  });
}

/**
 * Organization bulk submission (T1). Each row: content test → declared level
 * via Rosetta → level agreement → FX/periodicity guard → gates.
 * Rows that cannot resolve to a CPS code are NOT data: reported, not stored.
 */
export function submitOrg(db, b) {
  if (!Array.isArray(b.rows) || !b.rows.length) bad('rows[] is required');
  if (b.rows.length > 5000) bad('max 5000 rows per submission');
  const org = b.organization || {};
  const cycleId = openCycle(db, b.cycleId);
  const cells = gateCells(db);
  return tx(db, () => {
    const sub = createSubmission(db, {
      participant: { kind: 'organization', name: org.name || 'Unnamed organization', country: org.country, sector: org.sector, sizeBand: org.sizeBand },
      cycleId, channel: b.channel === 'api' ? 'api' : 'workbench', payload: b,
    });
    const results = [], unresolved = [];
    b.rows.forEach((row, i) => {
      const n = i + 1;
      const desc = String(row.description || '').trim();
      if (desc.length < 30) return unresolved.push({ row: n, title: row.title, reason: 'description missing or under 30 characters — cannot content-match' });
      if (!row.country) return unresolved.push({ row: n, title: row.title, reason: 'country missing' });
      // FX / periodicity guard: nothing un-normalised reaches the gates.
      let base = num(row.base_annual);
      const cur = String(row.currency || 'USD').toUpperCase();
      if (base != null && String(row.periodicity || 'annual').toLowerCase() === 'monthly') base *= 12;
      if (cur !== 'USD') {
        const fx = num(row.fx_to_usd);
        if (!fx) return unresolved.push({ row: n, title: row.title, reason: `currency ${cur} without fx_to_usd — fx-normalization required` });
        base = base * fx;
      }
      if (!(base > 0)) return unresolved.push({ row: n, title: row.title, reason: 'base_annual must be positive' });
      const sys = String(row.level_system || 'cps').trim().toLowerCase();
      const declared = row.level ? engine.rosettaToCps(sys, String(row.level).trim()) : null;
      const flags = [];
      if (row.level && !declared) flags.push('level-unmapped');
      let compare = declared;
      if (C_SUITE.test(row.title || '') && declared && engine.levelIndex[declared].stream !== 'E') {
        compare = /chief executive|\bceo\b/i.test(row.title) ? 'E3' : 'E2';   // exec override, never silently trusted
        flags.push('level-review');
      }
      const top = engine.match(desc, row.title || '', engine.catalog.length);
      let chosen = top[0];
      if (row.cpsCode) {                       // participant picked an alternative
        chosen = top.find(x => x.job.code === row.cpsCode);
        if (!chosen) return unresolved.push({ row: n, title: row.title, reason: `unknown cpsCode '${row.cpsCode}'` });
      }
      const r = insertRecord(db, sub, {
        title: row.title, cpsCode: chosen.job.code, pct: chosen.pct, band: chosen.band,
        candidates: top.slice(0, 3).map(candOut), compareLevel: compare, declaredSystem: sys, declaredLevel: row.level,
        base: Math.round(base), bonusTargetPct: num(row.bonus_target_pct),
        bonusActual: num(row.bonus_target_pct) != null ? Math.round(base * num(row.bonus_target_pct) / 100) : null,
        equity: num(row.equity_annual) != null ? num(row.equity_annual) * (cur !== 'USD' ? num(row.fx_to_usd) : 1) : null,
        tokenPayPct: num(row.token_pay_pct), country: row.country, sector: org.sector, sizeBand: org.sizeBand,
        tier: 'T1', effectiveDate: row.effective_date, fxDate: cur !== 'USD' ? (row.fx_date || today()) : null, flags,
      }, cells);
      results.push({ row: n, ...r });
    });
    const count = s => results.filter(r => r.status === s).length;
    return { submissionId: sub.id, cycleId, accepted: count('accepted'), review: count('pending'),
      quarantined: count('quarantined'), unresolved, results };
  });
}

/* ============================ review & ledger ========================= */

const recordOut = (db, r) => r && ({
  id: r.id, submissionId: r.submission_id, cycleId: r.cycle_id, title: r.title, cpsCode: r.cps_code,
  jobTitle: jobByCode[r.cps_code]?.title, levelId: r.level_id, matchPct: r.match_pct, band: r.match_band,
  derivedLevel: r.derived_level, declaredSystem: r.declared_system, declaredLevel: r.declared_level,
  levelDistance: r.level_distance, flags: JSON.parse(r.flags || '[]'), candidates: JSON.parse(r.candidates || '[]'),
  baseAnnual: r.base_annual, bonusActual: r.bonus_actual, equityAnnual: r.equity_annual, country: r.country,
  tier: r.trust_tier, status: r.status, reviewerId: r.reviewer_id, reviewNote: r.review_note, createdAt: r.created_at,
  source: db.prepare('SELECT kind, name FROM participants WHERE id=?').get(r.participant_id),
  gates: db.prepare('SELECT gate n, ok FROM gate_results WHERE record_id=? ORDER BY run_at DESC, rowid').all(r.id)
    .filter((g, i, a) => a.findIndex(x => x.n === g.n) === i).map(g => ({ n: g.n, ok: !!g.ok })),
  evidenceStatus: db.prepare('SELECT evidence_status s FROM trust_ledger WHERE record_id=?').get(r.id)?.s || null,
});

export function listRecords(db, { status, cycleId, limit = 500 } = {}) {
  let sql = 'SELECT * FROM records WHERE 1=1'; const a = [];
  if (status) { sql += ' AND status=?'; a.push(status); }
  if (cycleId) { sql += ' AND cycle_id=?'; a.push(cycleId); }
  sql += ' ORDER BY created_at DESC LIMIT ?'; a.push(Math.min(+limit || 500, 5000));
  return db.prepare(sql).all(...a).map(r => recordOut(db, r));
}

export function getRecord(db, id) {
  const r = db.prepare('SELECT * FROM records WHERE id=?').get(id);
  if (!r) throw new HttpError(404, 'record not found');
  const led = db.prepare('SELECT evidence_ref, evidence_status, verified_by, verified_at, decision_log, subject_pii IS NOT NULL has_pii FROM trust_ledger WHERE record_id=?').get(id);
  return { ...recordOut(db, r), ledger: led && { evidenceRef: led.evidence_ref, evidenceStatus: led.evidence_status,
    verifiedBy: led.verified_by, verifiedAt: led.verified_at, hasIdentity: !!led.has_pii, decisionLog: JSON.parse(led.decision_log) } };
}

export const reviewQueue = db => listRecords(db, { status: 'pending' });

function appendDecision(db, recordId, entry) {
  const row = db.prepare('SELECT decision_log FROM trust_ledger WHERE record_id=?').get(recordId);
  const log = JSON.parse(row?.decision_log || '[]');
  log.push({ at: new Date().toISOString(), ...entry });
  db.prepare('UPDATE trust_ledger SET decision_log=? WHERE record_id=?').run(JSON.stringify(log), recordId);
}

/**
 * Reviewer confirms the slot, re-slots to an alternative, or rejects.
 * Re-slotting re-runs the gates on the new level; a confirmed level gap is
 * accepted only because a reviewer is now on the record (invariant 2).
 */
export function resolveReview(db, id, { cpsCode, note, action = 'accept' }, reviewer) {
  const r = db.prepare('SELECT * FROM records WHERE id=?').get(id);
  if (!r) throw new HttpError(404, 'record not found');
  if (!['pending', 'quarantined'].includes(r.status)) bad(`record is ${r.status}; only pending or quarantined records can be resolved`);
  return tx(db, () => {
    if (action === 'reject') {
      db.prepare("UPDATE records SET status='quarantined', reviewer_id=?, review_note=?, reviewed_at=? WHERE id=?")
        .run(reviewer, note || 'rejected by reviewer', new Date().toISOString(), id);
      appendDecision(db, id, { by: reviewer, action: 'rejected', note });
      return getRecord(db, id);
    }
    const code = cpsCode || r.cps_code;
    const job = jobByCode[code];
    if (!job) bad(`unknown cpsCode '${code}'`);
    const compare = r.derived_level || (r.declared_level && r.declared_system ? engine.rosettaToCps(r.declared_system, r.declared_level) : null);
    const levelCheck = compare ? engine.levelDistance(job.lvl, compare) : null;
    const { gates } = engine.runGates({ lvl: job.lvl, base: r.base_annual, tier: r.trust_tier, levelCheck }, gateCells(db));
    const hardFail = gates.some(g => g.n !== 'Level agreement' && !g.ok);
    // A reviewer may release a quarantined record (named override), recorded in the ledger.
    const status = hardFail && r.status !== 'quarantined' ? 'quarantined' : 'accepted';
    db.prepare(`UPDATE records SET cps_code=?, level_id=?, level_distance=?, status=?, reviewer_id=?, review_note=?, reviewed_at=? WHERE id=?`)
      .run(code, job.lvl, levelCheck, status, reviewer, note || null, new Date().toISOString(), id);
    const insG = db.prepare('INSERT INTO gate_results (record_id, gate, ok, detail) VALUES (?,?,?,?)');
    for (const g of gates) insG.run(id, g.n, g.ok ? 1 : 0, JSON.stringify({ rerun: 'review' }));
    appendDecision(db, id, { by: reviewer, action: code === r.cps_code ? 'confirmed' : 're-slotted', from: r.cps_code, cpsCode: code,
      levelCheck, status, override: r.status === 'quarantined' ? 'released-from-quarantine' : undefined, note });
    return getRecord(db, id);
  });
}

export function attachEvidence(db, idOrSubmission, ref) {
  const r = db.prepare('SELECT id, trust_tier FROM records WHERE id=? OR submission_id=? LIMIT 1').get(idOrSubmission, idOrSubmission);
  if (!r) throw new HttpError(404, 'record or submission not found');
  if (r.trust_tier !== 'T2') bad('evidence applies to T2 (verified individual) records only');
  db.prepare("UPDATE trust_ledger SET evidence_ref=?, evidence_status='queued' WHERE record_id=?").run(ref, r.id);
  appendDecision(db, r.id, { by: 'participant', action: 'evidence-uploaded', ref });
  return { recordId: r.id, evidenceStatus: 'queued' };
}

export function verifyEvidence(db, id, { decision, note }, reviewer) {
  if (!['verified', 'rejected'].includes(decision)) bad("decision must be 'verified' or 'rejected'");
  const led = db.prepare('SELECT evidence_ref FROM trust_ledger WHERE record_id=?').get(id);
  if (!led?.evidence_ref) bad('no evidence uploaded for this record');
  db.prepare('UPDATE trust_ledger SET evidence_status=?, verified_by=?, verified_at=? WHERE record_id=?')
    .run(decision, reviewer, new Date().toISOString(), id);
  appendDecision(db, id, { by: reviewer, action: 'evidence-' + decision, note });
  return getRecord(db, id);
}

/** GDPR erasure: drop the ledger row's identity + evidence; the pseudonymised record survives as 'erased'. */
export function eraseSubject(db, id, reviewer) {
  const r = db.prepare('SELECT status FROM records WHERE id=?').get(id);
  if (!r) throw new HttpError(404, 'record not found');
  db.prepare("UPDATE trust_ledger SET subject_pii=NULL, evidence_ref=NULL WHERE record_id=?").run(id);
  if (r.status !== 'published') db.prepare("UPDATE records SET status='erased' WHERE id=?").run(id);
  appendDecision(db, id, { by: reviewer, action: 'erased' });
  return { id, erased: true, aggregatesRetained: r.status === 'published' };
}

/* ============================ publication ============================ */

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = (sorted.length - 1) * p, lo = Math.floor(idx), hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function stats(items, lens) {
  const v = items.map(x => x.value).sort((a, b) => a - b);
  const orgCounts = {};
  for (const x of items) if (x.org) orgCounts[x.org] = (orgCounts[x.org] || 0) + 1;
  const nco = Object.keys(orgCounts).length, ninc = items.length;
  const shares = nco ? Object.values(orgCounts).map(c => c / ninc) : null;
  const R = x => x == null ? null : Math.round(x);
  const s = { nco, ninc, p25: R(percentile(v, .25)), p50: R(percentile(v, .5)), p75: R(percentile(v, .75)),
    avg: R(v.reduce((a, b) => a + b, 0) / (v.length || 1)) };
  if (lens === 'record') Object.assign(s, { p10: R(percentile(v, .1)), p90: R(percentile(v, .9)), min: R(v[0]), max: R(v[v.length - 1]) });
  else Object.assign(s, { p10: null, p90: null, min: null, max: null });  // Pulse: P25/P50/P75 only
  const ok = engine.cellPublishable(s, lens, lens === 'record' ? shares : null);
  let reason = null;
  if (!ok) {
    const r = PUBLICATION_RULES[lens];
    reason = lens === 'record' && (nco < r.minCompanies || ninc < r.minIncumbents) ? `sample ${nco} orgs / ${ninc} inc. < ${r.minCompanies}/${r.minIncumbents}`
      : lens === 'pulse' ? `sample ${ninc} < ${r.minIncumbents}` : `dominance > ${r.dominanceCapPct}%`;
  }
  return { ...s, ok, reason };
}

const prefixes = code => {                       // CPS-MMM.FF.AAFF.LL
  const [, mmm, ff, aaff] = code.match(/^CPS-([A-Z]+)\.([A-Z]+)\.([A-Z]+)\./) || [];
  return { area: `CPS-${mmm}.${ff}.${(aaff || '').slice(0, 2)}`, fn: `CPS-${mmm}.${ff}.` };
};

/**
 * Publish an open cycle: age cash to the common date, aggregate per lens
 * (never blended), apply minimum-sample and dominance rules, roll thin code
 * cells up Focus→Area→Function→Level (labelled), store the result, mark
 * records published, and open the next cycle.
 */
export function publishCycle(db, cycleId, actor) {
  const cyc = db.prepare('SELECT * FROM cycles WHERE id=?').get(cycleId);
  if (!cyc) throw new HttpError(404, 'cycle not found');
  if (cyc.status !== 'open') bad(`cycle ${cycleId} is already ${cyc.status}`);
  const rate = +getSetting(db, 'aging_rate_annual') || 0;
  const recs = db.prepare(`SELECT r.*, p.kind pkind, l.evidence_status ev FROM records r
    JOIN participants p ON p.id=r.participant_id LEFT JOIN trust_ledger l ON l.record_id=r.id
    WHERE r.cycle_id=? AND r.status='accepted'`).all(cycleId);
  const aged = r => {
    const yrs = (new Date(cyc.aged_to) - new Date(r.effective_date)) / (365.25 * 864e5);
    const f = Math.pow(1 + rate, yrs);
    const base = r.base_annual * f, bonus = (r.bonus_actual || 0) * f, eq = (r.equity_annual || 0) * f;
    return { base, tcc: base + bonus, tdc: base + bonus + eq };
  };
  // Effective tier: an unverified T2 has not earned Record status yet → Pulse only.
  const tierOf = r => r.trust_tier === 'T2' && r.ev !== 'verified' ? 'T3' : r.trust_tier;
  const lensTiers = { record: ['T1', 'T2'], pulse: ['T2', 'T3'] };
  const ins = db.prepare(`INSERT OR REPLACE INTO published_cells (cycle_id,lens,catalog_version,aged_to,level_id,cps_code,aggregate,
    p10,p25,p50,p75,p90,avg,min,max,n_companies,n_incumbents,suppressed,suppression_reason,rolled_up_to)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const summary = { cycleId, records: recs.length, cells: 0, published: 0, suppressed: 0, rolledUp: 0 };
  return tx(db, () => {
    for (const lens of ['record', 'pulse']) {
      const pool = recs.filter(r => lensTiers[lens].includes(tierOf(r)))
        .map(r => ({ r, a: aged(r), org: r.pkind === 'organization' ? r.participant_id : null }));
      for (const agg of ['base', 'tcc', 'tdc']) {
        const item = x => ({ value: x.a[agg], org: x.org });
        const write = (lvl, code, s, rolled) => {
          summary.cells++; s.ok ? summary.published++ : summary.suppressed++; if (rolled && s.ok) summary.rolledUp++;
          ins.run(cycleId, lens, CATALOG_VERSION, cyc.aged_to, lvl, code, agg,
            s.ok ? s.p10 : null, s.ok ? s.p25 : null, s.ok ? s.p50 : null, s.ok ? s.p75 : null, s.ok ? s.p90 : null,
            s.ok ? s.avg : null, s.ok ? s.min : null, s.ok ? s.max : null, s.nco, s.ninc, s.ok ? 0 : 1, s.reason, rolled);
        };
        for (const l of engine.levels) {
          const atLevel = pool.filter(x => x.r.level_id === l.id);
          if (!atLevel.length) continue;
          write(l.id, '', stats(atLevel.map(item), lens), null);
          for (const code of [...new Set(atLevel.map(x => x.r.cps_code))]) {
            const p = prefixes(code);
            const layers = [['focus', x => x.r.cps_code === code], ['area', x => x.r.cps_code.startsWith(p.area)],
              ['function', x => x.r.cps_code.startsWith(p.fn)], ['level', () => true]];
            let s, used;
            for (const [name, f] of layers) { s = stats(atLevel.filter(f).map(item), lens); used = name; if (s.ok) break; }
            write(l.id, code, s, used === 'focus' ? null : used);
          }
        }
      }
    }
    db.prepare("UPDATE records SET status='published' WHERE cycle_id=? AND status='accepted'").run(cycleId);
    db.prepare("UPDATE cycles SET status='published', published_at=? WHERE id=?").run(new Date().toISOString(), cycleId);
    const m = cycleId.match(/^Q([1-4])-(\d{4})$/);
    const next = m ? (m[1] === '4' ? `Q1-${+m[2] + 1}` : `Q${+m[1] + 1}-${m[2]}`) : cycleId + '-next';
    const qEnd = { 1: '03-31', 2: '06-30', 3: '09-30', 4: '12-31' };
    const nm = next.match(/^Q([1-4])-(\d{4})$/);
    db.prepare('INSERT OR IGNORE INTO cycles (id, aged_to, status) VALUES (?,?,?)').run(next, nm ? `${nm[2]}-${qEnd[nm[1]]}` : cyc.aged_to, 'open');
    setSetting(db, 'open_cycle', next);
    db.prepare('INSERT INTO access_log (actor, action, target) VALUES (?,?,?)').run(actor, 'publish-cycle', cycleId);
    return { ...summary, nextOpenCycle: next };
  });
}

/* ========================== feedback report ========================== */

/** Position against available marks (Pulse cells carry only P25/P50/P75). */
function position(pay, s) {
  if (s.p10 != null && s.p90 != null) return engine.positionOf(pay, s);
  if (pay < s.p25) return { pctile: '<P25', p: 24 };
  if (pay >= s.p75) return { pctile: '≥P75', p: 76 };
  const [lo, hi, a, b] = pay < s.p50 ? [25, 50, s.p25, s.p50] : [50, 75, s.p50, s.p75];
  const p = Math.round(lo + (pay - a) / (b - a) * (hi - lo));
  return { pctile: 'P' + p, p };
}

export function feedbackReport(db, b) {
  const { cycleId, lens = 'record', aggregate = 'base' } = b;
  if (!Array.isArray(b.incumbents) || !b.incumbents.length) bad('incumbents[] is required');
  const rm = 1 + (num(b.raiseMarketPct) || 0) / 100, rs = 1 + (num(b.raiseSalariesPct) || 0) / 100;
  const all = listCells(db, { cycleId, lens, aggregate });
  if (!all.length) bad(`no published cells for ${cycleId} / ${lens} / ${aggregate}`);
  const lvlCell = Object.fromEntries(all.filter(c => !c.cpsCode && !c.suppressed).map(c => [c.levelId, c]));
  const codeCell = Object.fromEntries(all.filter(c => c.cpsCode && !c.suppressed).map(c => [c.cpsCode, c]));
  const scale = c => c && Object.fromEntries(['p10', 'p25', 'p50', 'p75', 'p90'].map(k => [k, c[k] == null ? null : c[k] * rm]));
  const rows = b.incumbents.map(inc => {
    const levelId = inc.levelId || jobByCode[inc.cpsCode]?.lvl;
    const pay = (num(inc.pay) || 0) * rs;
    const cell = (inc.cpsCode && codeCell[inc.cpsCode]) || lvlCell[levelId];
    if (!cell) return { name: inc.name, title: inc.title, levelId, pay, flag: 'no_market', position: null };
    const s = scale(cell);
    const pos = position(pay, s);
    return { name: inc.name, title: inc.title, dept: inc.dept, cpsCode: inc.cpsCode || null, levelId, spine: engine.levelIndex[levelId]?.spine,
      pay: Math.round(pay), p10: s.p10 && Math.round(s.p10), p25: Math.round(s.p25), p50: Math.round(s.p50), p75: Math.round(s.p75),
      p90: s.p90 && Math.round(s.p90), compaP50: +(pay / s.p50).toFixed(3), position: pos.pctile, positionPct: pos.p,
      cellSample: { companies: cell.nCompanies, incumbents: cell.nIncumbents, rolledUp: !!cell.rolledUpTo, rolledUpTo: cell.rolledUpTo, codeCell: !!cell.cpsCode },
      flag: pay < s.p25 ? 'below_p25' : pay > s.p75 ? 'above_p75' : 'in_range' };
  });
  const priced = rows.filter(r => r.flag !== 'no_market');
  const compas = priced.map(r => r.compaP50).sort((a, b) => a - b);
  const curveCells = Object.fromEntries(Object.entries(lvlCell).filter(([, c]) => c.p10 != null).map(([k, c]) => [k, scale(c)]));
  return {
    meta: { cycleId, lens, aggregate, raiseMarketPct: (rm - 1) * 100, raiseSalariesPct: (rs - 1) * 100,
      catalogVersion: all[0].catalogVersion, agedTo: all[0].agedTo, synthetic: all.some(c => c.synthetic),
      attribution: data.rosetta.source },
    kpis: { incumbents: rows.length, priced: priced.length, medianCompa: compas.length ? +percentile(compas, .5).toFixed(3) : null,
      belowP25: priced.filter(r => r.flag === 'below_p25').length, aboveP75: priced.filter(r => r.flag === 'above_p75').length,
      costToP50: Math.round(priced.reduce((a, r) => a + Math.max(0, r.p50 - r.pay), 0)) },
    rows,
    curve: Object.keys(curveCells).length ? engine.curvePoints(curveCells) : [],
  };
}

/* ============================ survey & meta ========================== */

export function registerSurvey(db, b) {
  const req = ['first_name', 'last_name', 'job_title', 'email', 'organization', 'country', 'industry', 'headcount'];
  const missing = req.filter(k => !String(b[k] || '').trim());
  if (missing.length) bad('missing required fields', { missing });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)) bad('email is not valid');
  if (!b.consent) bad('consent is required');
  const id = uuid();
  db.prepare(`INSERT INTO survey_registrations (id, first_name, last_name, job_title, email, organization, country, industry, headcount, cycle)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id, ...req.map(k => String(b[k]).trim().slice(0, 200)), String(b.cycle || '').slice(0, 100));
  return { id, received: true };
}

export function meta(db) {
  const cycles = db.prepare('SELECT id, aged_to agedTo, status, synthetic, published_at publishedAt, (SELECT COUNT(*) FROM published_cells pc WHERE pc.cycle_id=cycles.id AND pc.suppressed=0) liveCells FROM cycles ORDER BY aged_to').all()
    .map(c => ({ ...c, synthetic: !!c.synthetic }));
  const counts = Object.fromEntries(db.prepare('SELECT status, COUNT(*) n FROM records GROUP BY status').all().map(r => [r.status, r.n]));
  return {
    catalogVersion: CATALOG_VERSION, matcherVersion: MATCHER_VERSION, jobs: engine.catalog.length,
    modules: data.catalog.modules, openCycle: getSetting(db, 'open_cycle'), cycles, recordCounts: counts,
    constants: engine.constants, rosettaSystems: data.rosetta.systems, attribution: data.rosetta.source,
  };
}
