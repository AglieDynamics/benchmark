/**
 * CPS Benchmark Engine — core business logic, framework-agnostic.
 * CryptoPayScale.io · Benchmark Collection & Job Slotting Module.
 *
 * Methodology: Aon Radford McLagan-aligned (content-based matching at the
 * 75% rule; factor-defined career grid), open to other methodologies via
 * the Rosetta Stone read-across.
 *
 * Zero dependencies. Runs in Node ≥18 and every modern browser.
 * All functions are pure except createMatcher (builds an index once).
 *
 * Usage:
 *   import { createEngine } from './cps-engine.js';
 *   const engine = createEngine({ catalog, levels, rosetta, questions });
 *   engine.match('senior solidity engineer…');            // content test
 *   engine.deriveLevel([3,5,5,3,2,3]);                    // leveling test
 *   engine.rosettaToCps('hay', 17);                       // crosswalk
 *   engine.runGates(record, marketCells);                 // validation
 *   engine.positionOf(pay, cellStats);                    // percentile offset
 */

/* ================= MATCH BANDS & TIERS (business constants) ============== */

export const MATCH_BANDS = Object.freeze({
  AUTO: 75,     // ≥75% content overlap — Aon good-match rule → auto-confirm
  REVIEW: 60,   // 60–74% — human review queue
});                // <60% — leveling-first resolution

export const TRUST_TIERS = Object.freeze({
  T1: { source: 'organization', lens: ['record', 'pulse'], evidence: 'payroll-grade file under participation agreement' },
  T2: { source: 'individual',   lens: ['record', 'pulse'], evidence: 'payslip / contract / offer letter verified' },
  T3: { source: 'individual',   lens: ['pulse'],           evidence: 'attested; statistical corroboration only' },
});

export const PUBLICATION_RULES = Object.freeze({
  record: { minCompanies: 5, minIncumbents: 10, dominanceCapPct: 25, weighting: ['firm', 'incumbent'] },
  pulse:  { minCompanies: 0, minIncumbents: 15, dominanceCapPct: 0,  weighting: ['incumbent'] },
  levelAgreementMaxSpineSteps: 2,   // matched vs derived/declared level
  plausibility: { minFactorOfP50: 0.3, maxFactorOfP50: 4.0 },
  statistical:  { minFactorOfP10: 0.75, maxFactorOfP90: 1.4 },
});

export function bandOf(pct) {
  return pct >= MATCH_BANDS.AUTO ? 'auto' : pct >= MATCH_BANDS.REVIEW ? 'review' : 'leveling';
}

/* ========================= CONTENT MATCHER (test 1) ====================== */
/* TF-IDF cosine over catalog descriptions, title-agnostic by design.
 * In production this should be swapped for an embedding model behind the
 * same interface; the band thresholds and the calibration contract stay. */

const STOP = new Set(('a an the and or of for to in on with across under by as is are at from their its our this ' +
  'that owns own lead leads senior junior within into over per').split(' '));

function tokens(s) {
  return (s || '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/)
    .filter(w => w.length > 2 && !STOP.has(w));
}
function termFreq(s) { const m = {}; for (const w of tokens(s)) m[w] = (m[w] || 0) + 1; return m; }

export function createMatcher(catalog) {
  const df = {};
  const docText = j => `${j.title} ${j.title} ${j.area} ${j.fn} ${j.desc}`;
  for (const j of catalog) for (const w of Object.keys(termFreq(docText(j)))) df[w] = (df[w] || 0) + 1;
  const N = catalog.length;
  const vec = s => {
    const t = termFreq(s); const v = {}; let n = 0;
    for (const w in t) { const idf = Math.log(1 + N / (df[w] || 1)); v[w] = t[w] * idf; n += v[w] * v[w]; }
    return { v, n: Math.sqrt(n) || 1 };
  };
  const docVecs = catalog.map(j => vec(docText(j)));

  /**
   * @param {string} description  role description (the match basis)
   * @param {string} [titleHint]  optional title; a hint, never the test
   * @param {number} [topN=5]
   * @returns {{job: object, pct: number, band: 'auto'|'review'|'leveling'}[]}
   */
  return function match(description, titleHint = '', topN = 5) {
    const q = vec((titleHint ? titleHint + ' ' + titleHint + ' ' : '') + description);
    const scored = catalog.map((job, i) => {
      let dot = 0; const dv = docVecs[i];
      for (const w in q.v) if (dv.v[w]) dot += q.v[w] * dv.v[w];
      return { job, raw: dot / (q.n * dv.n) };
    }).sort((a, b) => b.raw - a.raw);
    const top = scored[0]?.raw || 1e-6;
    // Calibration: top cosine shaped so strong matches land 75–97.
    return scored.slice(0, topN).map(x => {
      const pct = Math.round(Math.min(97,
        100 * Math.pow(x.raw / Math.max(top, 0.15), 0.6) * Math.min(1, x.raw / 0.34)));
      return { job: x.job, pct, band: bandOf(pct) };
    });
  };
}

/* ====================== LEVELING QUESTIONNAIRE (test 2) ================== */
/* Six factors: knowledge, complexity, discretion & impact, collaboration,
 * supervision, experience. Answers are the chosen option values, in order.
 * Supervision (index 4) routes between IC / management / executive streams;
 * the summed score places the level on the stream. */

export function deriveLevel(answers) {
  if (!Array.isArray(answers) || answers.length !== 6 || answers.some(a => a == null))
    throw new Error('deriveLevel expects 6 answered factors');
  const sup = answers[4];
  const score = answers.reduce((a, b) => a + b, 0);            // range 6..43
  if (sup >= 8 || score >= 38) return 'E1';
  if (sup >= 6) return score >= 34 ? 'M6' : score >= 30 ? 'M5' : score >= 26 ? 'M4' : 'M3';
  if (sup >= 4) return score >= 26 ? 'M3' : score >= 22 ? 'M2' : 'M1';
  if (score >= 32) return 'P6';
  if (score >= 28) return 'P5';
  if (score >= 23) return 'P4';
  if (score >= 18) return 'P3';
  if (score >= 13) return 'P2';
  return (answers[0] <= 1 && answers[1] <= 1) ? 'S2' : 'P1';
}

/* ============================ ROSETTA STONE ============================== */

export function createRosetta(rosettaRows, systems, levelIndex) {
  /**
   * Convert a level expressed in any registered methodology to a CPS level.
   * Exact (case/space-insensitive) match first; nearest numeric otherwise.
   * @returns {string|null} CPS level id, e.g. 'M3'
   */
  function toCps(system, level) {
    const sys = (system || 'cps').toLowerCase();
    if (sys === 'cps') return levelIndex[level] ? level : null;
    const key = systems[sys]?.key; if (!key) return null;
    const lv = String(level).trim().toLowerCase();
    let best = null, bd = Infinity;
    for (const r of rosettaRows) {
      const v = String(r[key]).toLowerCase();
      if (v === lv || v.replace(/\s/g, '') === lv.replace(/\s/g, '')) return r.cps;
      if (!isNaN(+lv) && !isNaN(+v)) { const d = Math.abs(+v - +lv); if (d < bd) { bd = d; best = r.cps; } }
    }
    return best;
  }
  /** Full read-across row for a CPS level. */
  const fromCps = cps => rosettaRows.find(r => r.cps === cps) || null;
  return { toCps, fromCps };
}

/** Methodology-true distance between two CPS levels = spine distance. */
export function levelDistance(a, b, levelIndex) {
  const A = levelIndex[a], B = levelIndex[b];
  if (!A || !B) return Infinity;
  return Math.abs(A.spine - B.spine);
}

/* ========================== VALIDATION GATES ============================= */
/**
 * Run the seven-gate pipeline on a record.
 * @param {object} rec    {lvl, base, tier, levelCheck?}  levelCheck = spine
 *                        distance matched-vs-derived/declared (null = n/a)
 * @param {object} cells  market cells: cells[lvl].base = {p10,p25,p50,p75,p90}
 * @returns {{gates: {n:string, ok:boolean}[], status: 'accepted'|'quarantined'}}
 */
export function runGates(rec, cells) {
  const g = [];
  g.push({ n: 'Schema', ok: Boolean(rec.lvl && rec.base > 0) });
  const m = cells[rec.lvl]?.base;
  const P = PUBLICATION_RULES;
  g.push({ n: 'Plausibility', ok: !!m && rec.base > m.p50 * P.plausibility.minFactorOfP50 && rec.base < m.p50 * P.plausibility.maxFactorOfP50 });
  g.push({ n: 'Statistical',  ok: !!m && rec.base > m.p10 * P.statistical.minFactorOfP10 && rec.base < m.p90 * P.statistical.maxFactorOfP90 });
  if (rec.levelCheck != null) g.push({ n: 'Level agreement', ok: rec.levelCheck <= P.levelAgreementMaxSpineSteps });
  g.push({ n: 'Trust tier', ok: Boolean(TRUST_TIERS[rec.tier]) });
  return { gates: g, status: g.every(x => x.ok) ? 'accepted' : 'quarantined' };
}

/** May this cell publish on this lens? (dominance check needs raw per-org counts) */
export function cellPublishable(stats, lens, orgShares = null) {
  const r = PUBLICATION_RULES[lens];
  if (!r) return false;
  if (lens === 'record' && (stats.nco < r.minCompanies || stats.ninc < r.minIncumbents)) return false;
  if (lens === 'pulse' && stats.ninc < r.minIncumbents) return false;
  if (lens === 'record' && orgShares && Math.max(...orgShares) * 100 > r.dominanceCapPct) return false;
  return true;
}

/* ===================== PERCENTILE & CURVE MATHEMATICS ==================== */
/* The ICT feedback-report logic: piecewise-linear interpolation of market
 * percentile curves along the spine; a pay figure's "market position" is the
 * percentile it equals, interpolated between the cell's P10..P90 marks. */

export function positionOf(pay, s) {
  const marks = [['P10', s.p10], ['P25', s.p25], ['P50', s.p50], ['P75', s.p75], ['P90', s.p90]];
  if (pay < s.p10) return { pctile: '<P10', p: 9 };
  if (pay >= s.p90) return { pctile: '≥P90', p: 91 };
  for (let i = 0; i < marks.length - 1; i++) {
    if (pay >= marks[i][1] && pay < marks[i + 1][1]) {
      const t = (pay - marks[i][1]) / (marks[i + 1][1] - marks[i][1]);
      const lo = +marks[i][0].slice(1), hi = +marks[i + 1][0].slice(1);
      const p = Math.round(lo + t * (hi - lo));
      return { pctile: 'P' + p, p };
    }
  }
  return { pctile: 'P50', p: 50 };
}

export const compaRatio = (pay, p50) => p50 > 0 ? pay / p50 : null;

/** Average cells sharing a spine point → ordered curve for charting. */
export function curvePoints(levels, cellsForAgg) {
  const bySpine = {};
  for (const l of levels) {
    const s = cellsForAgg[l.id]; if (!s) continue;
    (bySpine[l.spine] ||= []).push(s);
  }
  return Object.keys(bySpine).map(Number).sort((a, b) => a - b).map(sp => {
    const arr = bySpine[sp], avg = k => arr.reduce((a, b) => a + b[k], 0) / arr.length;
    return { sp, p10: avg('p10'), p25: avg('p25'), p50: avg('p50'), p75: avg('p75'), p90: avg('p90') };
  });
}

export function interpolate(curve, sp, key) {
  if (sp <= curve[0].sp) return curve[0][key];
  if (sp >= curve[curve.length - 1].sp) return curve[curve.length - 1][key];
  for (let i = 0; i < curve.length - 1; i++) {
    const a = curve[i], b = curve[i + 1];
    if (sp >= a.sp && sp <= b.sp) { const t = (sp - a.sp) / (b.sp - a.sp); return a[key] + t * (b[key] - a[key]); }
  }
}

/* ============================ CSV PARSING ================================ */

export function parseCSV(text) {
  const rows = []; let cur = [], val = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { val += '"'; i++; } else q = false; } else val += c; }
    else if (c === '"') q = true;
    else if (c === ',') { cur.push(val); val = ''; }
    else if (c === '\n' || c === '\r') {
      if (val !== '' || cur.length) { cur.push(val); rows.push(cur); cur = []; val = ''; }
      if (c === '\r' && text[i + 1] === '\n') i++;
    } else val += c;
  }
  if (val !== '' || cur.length) { cur.push(val); rows.push(cur); }
  return rows.filter(r => r.some(x => x.trim() !== ''));
}

/* ============================== FACADE =================================== */

export function createEngine({ catalog, levels, rosetta, systems, questions }) {
  const levelIndex = Object.fromEntries(levels.map(l => [l.id, l]));
  const match = createMatcher(catalog);
  const ros = createRosetta(rosetta, systems, levelIndex);
  return {
    catalog, levels, levelIndex, questions,
    rosettaRows: rosetta, systems,
    match,
    deriveLevel,
    levelDistance: (a, b) => levelDistance(a, b, levelIndex),
    rosettaToCps: ros.toCps,
    rosettaFromCps: ros.fromCps,
    runGates: (rec, cells) => runGates(rec, cells),
    positionOf, compaRatio, bandOf, cellPublishable,
    curvePoints: cells => curvePoints(levels, cells),
    interpolate, parseCSV,
    constants: { MATCH_BANDS, TRUST_TIERS, PUBLICATION_RULES },
  };
}
export default createEngine;
