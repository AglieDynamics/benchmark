/**
 * CPS Interop — data exchange between the Benchmark Module, the
 * CryptoPayScale platform dashboard, and ICT-format benchmark workbooks.
 *
 * Three interfaces:
 *  1. PLATFORM  — the compbench Summary Dashboard model (career levels
 *     Analyst…Principal, components Basic Salary / Bonus / Bonus % / TCC,
 *     firm & incumbent weighting, target percentile).
 *  2. ICT       — the "Benchmark Feedback Report" workbook family
 *     (market rows keyed by Hay Group Reference Level; aggregate codes
 *     ANBS1/ANBS2/ANTC/TDC…; monthly AED conventions).
 *  3. MODULE    — this module's native records and published cells.
 *
 * Zero dependencies. Pair with src/cps-engine.js.
 */

/* ===================== 1. PLATFORM LEVEL MAPPING ======================== */
/* The dashboard's public career-level axis, mapped 1-to-1 from the CPS grid.
 * Source of truth for the mapping: Module_Design.pdf §3 display mapping. */

export const PLATFORM_LEVELS = ['Support', 'Analyst', 'Associate', 'Manager', 'Senior Manager', 'Principal', 'Executive'];

const CPS_TO_PLATFORM = Object.freeze({
  S1: 'Support', S2: 'Support', S3: 'Support', S4: 'Support', S5: 'Support',
  P1: 'Analyst', P2: 'Analyst',
  P3: 'Associate',
  P4: 'Manager', M1: 'Manager', M2: 'Manager', M3: 'Manager',
  P5: 'Senior Manager', M4: 'Senior Manager', M5: 'Senior Manager',
  P6: 'Principal', P7: 'Principal', M6: 'Principal',
  E1: 'Executive', E2: 'Executive', E3: 'Executive',
  T1: 'Analyst', T2: 'Analyst', T3: 'Associate', T4: 'Manager',
  T5: 'Senior Manager', T6: 'Principal', T7: 'Principal',
});

export const toPlatformLevel = cps => CPS_TO_PLATFORM[cps] || null;

/* Platform components ↔ module aggregates */
export const PLATFORM_COMPONENTS = Object.freeze({
  'Basic Salary': 'base',
  'TCC': 'tcc',
  'TDC': 'tdc',          // not on the current dashboard; forward-compatible
});

/**
 * Export module cells → Summary Dashboard payload.
 * cells: { [cpsLevelId]: { base|tcc|tdc: {p10,p25,p50,p75,p90,avg,nco,ninc} } }
 * levels: module career grid. firmCells optional: your-firm medians per level.
 */
export function exportPlatformDashboard({ cells, levels, aggregate = 'base', lens = 'record',
  targetPercentile = 50, country = null, cycleId, catalogVersion = '1.0', firmPay = null }) {
  const sublevels = levels
    .filter(l => cells[l.id]?.[aggregate])
    .sort((a, b) => a.spine - b.spine)
    .map(l => {
      const s = cells[l.id][aggregate];
      return {
        sublevel: l.id,                       // dashboard x-axis tick
        careerLevel: toPlatformLevel(l.id),   // dashboard career-level chip
        spine: l.spine,
        market: { min: s.p10, p25: s.p25, median: s.p50, p75: s.p75, max: s.p90, average: s.avg },
        samples: { firms: s.nco ?? 0, incumbents: s.ninc },
        yourFirmMedian: firmPay?.[l.id] ?? null,
      };
    });
  const totalInc = sublevels.reduce((a, b) => a + b.samples.incumbents, 0);
  const firms = Math.max(0, ...sublevels.map(x => x.samples.firms));
  // overall competitiveness: incumbent-weighted firm median ÷ market P50
  let num = 0, den = 0;
  for (const s of sublevels) if (s.yourFirmMedian != null) { num += s.yourFirmMedian * s.samples.incumbents; den += s.market.median * s.samples.incumbents; }
  return {
    schema: 'cps.platform.summary-dashboard/1',
    cycleId, catalogVersion, lens, country,
    component: Object.keys(PLATFORM_COMPONENTS).find(k => PLATFORM_COMPONENTS[k] === aggregate) || aggregate,
    weighting: 'firm',
    targetPercentile,
    participatingFirms: firms,
    marketIncumbents: totalInc,
    careerLevels: PLATFORM_LEVELS.filter(cl => sublevels.some(s => s.careerLevel === cl)),
    sublevels,
    overallCompRatio: den ? +(num / den).toFixed(2) : null,
  };
}

/** Import a platform dashboard payload back into module cells. */
export function importPlatformDashboard(payload) {
  if (payload.schema !== 'cps.platform.summary-dashboard/1')
    throw new Error('Unknown platform schema: ' + payload.schema);
  const aggregate = PLATFORM_COMPONENTS[payload.component] || payload.component;
  const cells = {};
  for (const s of payload.sublevels) {
    (cells[s.sublevel] ||= {})[aggregate] = {
      p10: s.market.min, p25: s.market.p25, p50: s.market.median,
      p75: s.market.p75, p90: s.market.max, avg: s.market.average,
      nco: s.samples.firms, ninc: s.samples.incumbents,
    };
  }
  return { aggregate, lens: payload.lens, cycleId: payload.cycleId, catalogVersion: payload.catalogVersion, cells };
}

/* ========================= 2. ICT WORKBOOK FORMAT ======================== */
/* The ICT family keys everything by Hay Group Reference Level and uses
 * aggregate codes with monthly/annual conventions (divideBy=12 ⇒ the sheet
 * displays monthly). Conversion to CPS runs through the Rosetta 'hay' column. */

export const ICT_AGGREGATES = Object.freeze({
  ANBS1: { module: 'base', monthly: true,  name: 'Basic Salary - Monthly' },
  ANBS2: { module: 'base', monthly: false, name: 'Base Salary' },
  FaC:   { module: 'base', monthly: true,  name: 'Fixed Annual Cash - Monthly' },
  ANTC:  { module: 'tcc',  monthly: false, name: 'Total Cash' },
  TE:    { module: 'tcc',  monthly: true,  name: 'Total Earnings - Monthly' },
  TDC:   { module: 'tdc',  monthly: false, name: 'Total Direct Compensation' },
});

const annualize = (v, monthly) => monthly ? v * 12 : v;

/**
 * Import ICT-format incumbents (Company data sheet rows).
 * Each row: { jobTitle, hayRefLevel, basicSalaryMonthly?|basicSalaryAnnual?,
 *             currency, country }
 * fxToUSD: rate for currency→USD normalization (records keep original too).
 * Returns module records (unslotted content-wise: ICT has no descriptions,
 * so the slot comes from the declared Hay level via Rosetta; content match
 * is a post-import enrichment step — flagged in `needs`).
 */
const MGMT_TITLE = /\b(chief|head|director|manager|vp|vice.?president|president|supervisor|officer)\b/i;
const CSUITE_TITLE = /\b(chief\s+\w+(\s+\w+)?\s+officer|ceo|cfo|coo|cto|cio|president)\b/i;
const CEO_TITLE = /\b(chief\s+executive|ceo|president\b(?!.*vice))\b/i;

/**
 * Resolve a Hay reference level to CPS with stream awareness: several Hay
 * values are legitimately ambiguous (e.g. 21 = M5 and P7 share a spine
 * point). The title decides the stream; read-across stays ±1 indicative.
 */
export function hayToCps(engine, hayRefLevel, titleHint = '') {
  const exact = engine.rosettaRows.filter(r => String(r.hay) === String(hayRefLevel));
  if (exact.length === 1) return exact[0].cps;
  if (exact.length > 1) {
    const wantM = MGMT_TITLE.test(titleHint);
    const pick = exact.find(r => (r.cps[0] === 'M') === wantM) || exact[0];
    return pick.cps;
  }
  return engine.rosettaToCps('hay', hayRefLevel); // nearest-numeric fallback
}

export function importIctIncumbents(rows, engine, { fxToUSD = null, cycleId, tier = 'T1', executiveOverride = true } = {}) {
  const records = [], issues = [];
  for (const [i, r] of rows.entries()) {
    let lvl = hayToCps(engine, r.hayRefLevel, r.jobTitle);
    if (!lvl) { issues.push({ row: i, issue: `Hay ref level ${r.hayRefLevel} outside read-across` }); continue; }
    // ICT in-house Hay scales often top out below the global anchor (this
    // file's CEO sits at Hay 23 → M6 on the read-across). C-suite titles are
    // bumped to the E-stream and FLAGGED for review, never silently trusted.
    let levelFlag = null;
    if (executiveOverride && CSUITE_TITLE.test(r.jobTitle) && !lvl.startsWith('E')) {
      lvl = CEO_TITLE.test(r.jobTitle) ? 'E3' : 'E2';
      levelFlag = 'exec-override';
    }
    const baseLocal = r.basicSalaryAnnual ?? annualize(r.basicSalaryMonthly ?? 0, true);
    if (!(baseLocal > 0)) { issues.push({ row: i, issue: 'no pay figure' }); continue; }
    const rec = {
      title: r.jobTitle, lvl, tier,
      declaredSystem: 'hay', declaredLevel: r.hayRefLevel,
      currency: r.currency || 'AED', country: r.country || 'AE',
      baseLocal, base: fxToUSD ? Math.round(baseLocal * fxToUSD) : null,
      cycleId,
      needs: ['content-match',
        ...(fxToUSD ? [] : ['fx-normalization']),
        ...(levelFlag ? ['level-review'] : [])],
    };
    records.push(rec);
  }
  return { records, issues };
}

/**
 * Export module cells → ICT 'Market values' rows for one aggregate.
 * Columns follow the sheet: Reference level | 90th | 75th | 50th | 25th |
 * 10th | Average | No. of incumbents | No. of companies
 */
export function exportIctMarketValues(cells, engine, { aggregate = 'base', ictCode = 'ANBS2' } = {}) {
  const meta = ICT_AGGREGATES[ictCode];
  if (!meta || meta.module !== aggregate)
    throw new Error(`ICT code ${ictCode} does not carry module aggregate '${aggregate}'`);
  const div = meta.monthly ? 12 : 1;
  const rows = [];
  for (const l of engine.levels) {
    const s = cells[l.id]?.[aggregate]; if (!s) continue;
    const hay = engine.rosettaFromCps(l.id)?.hay; if (hay == null) continue;
    rows.push({
      hayRefLevel: hay, cpsLevel: l.id,
      p90: Math.round(s.p90 / div), p75: Math.round(s.p75 / div), p50: Math.round(s.p50 / div),
      p25: Math.round(s.p25 / div), p10: Math.round(s.p10 / div),
      average: Math.round(s.avg / div), incumbents: s.ninc, companies: s.nco ?? 0,
    });
  }
  return { ictCode, aggregateName: meta.name, monthly: meta.monthly, rows: rows.sort((a, b) => a.hayRefLevel - b.hayRefLevel) };
}

/** Import ICT 'Market values' rows back into module cells (inverse of export). */
export function importIctMarketValues(payload, engine) {
  const meta = ICT_AGGREGATES[payload.ictCode];
  if (!meta) throw new Error('Unknown ICT aggregate code: ' + payload.ictCode);
  const mul = meta.monthly ? 12 : 1;
  const cells = {}, issues = [];
  for (const r of payload.rows) {
    const lvl = r.cpsLevel || engine.rosettaToCps('hay', r.hayRefLevel);
    if (!lvl) { issues.push({ hayRefLevel: r.hayRefLevel, issue: 'no CPS mapping' }); continue; }
    if (!r.cpsLevel) {
      const shared = engine.rosettaRows.filter(x => String(x.hay) === String(r.hayRefLevel));
      if (shared.length > 1) issues.push({ hayRefLevel: r.hayRefLevel, issue: `Hay level shared by ${shared.map(x => x.cps).join('/')} — assigned ${lvl}; supply a CPS Level column for fidelity` });
      if (cells[lvl]?.[meta.module]) { issues.push({ hayRefLevel: r.hayRefLevel, issue: `collision on ${lvl}; row skipped` }); continue; }
    }
    (cells[lvl] ||= {})[meta.module] = {
      p10: r.p10 * mul, p25: r.p25 * mul, p50: r.p50 * mul, p75: r.p75 * mul, p90: r.p90 * mul,
      avg: r.average * mul, nco: r.companies, ninc: r.incumbents,
    };
  }
  return { aggregate: meta.module, cells, issues };
}

/* ===================== 3. MODULE RECORD CSV ROUND-TRIP =================== */

export const RECORD_CSV_HEADER = 'title,description,level_system,level,base_annual,bonus_target_pct,equity_annual,country';

export function exportRecordsCsv(records) {
  const esc = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const lines = [RECORD_CSV_HEADER];
  for (const r of records) {
    lines.push([r.title, r.description || '', r.declaredSystem || 'cps', r.declaredLevel ?? r.lvl,
      r.base ?? r.baseLocal, r.bonusTargetPct ?? '', r.equity ?? '', r.country || ''].map(esc).join(','));
  }
  return lines.join('\n');
}

export function importRecordsCsv(csvText, engine) {
  const rows = engine.parseCSV(csvText);
  const head = rows[0].map(h => h.trim().toLowerCase());
  const ix = n => head.indexOf(n);
  const records = [], issues = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const sys = (r[ix('level_system')] || 'cps').trim().toLowerCase();
    const lvl = engine.rosettaToCps(sys, (r[ix('level')] || '').trim());
    if (!lvl) { issues.push({ row: i, issue: `level '${r[ix('level')]}' (${sys}) unmapped` }); continue; }
    records.push({
      title: r[ix('title')], description: r[ix('description')] || '',
      declaredSystem: sys, declaredLevel: r[ix('level')], lvl,
      base: +r[ix('base_annual')] || 0, bonusTargetPct: +r[ix('bonus_target_pct')] || 0,
      equity: +r[ix('equity_annual')] || 0, country: r[ix('country')] || '',
    });
  }
  return { records, issues };
}
