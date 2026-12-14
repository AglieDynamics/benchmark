/* Compatibility & round-trip tests — run: node interop/cps-interop.test.js
 * Uses REAL fixtures extracted from the ICT "Benchmark Feedback Report"
 * workbook (International Capital Trading, AED/monthly, Hay-leveled). */
import { readFileSync } from 'node:fs';
import { createEngine } from '../src/cps-engine.js';
import * as X from './cps-interop.js';

const load = p => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const cat = load('../data/catalog.v1.0.json'), lv = load('../data/levels.v1.0.json'),
      rs = load('../data/rosetta.v1.0.json'), q = load('../data/leveling-questions.v1.0.json'),
      mkt = load('../data/demo-market.json'),
      ictInc = load('fixtures/ict-incumbents.json'), ictRoster = load('fixtures/ict-roster.json');

const engine = createEngine({ catalog: cat.jobs, levels: lv.levels, rosetta: rs.readAcross, systems: rs.systems, questions: q.factors });

let pass = 0, fail = 0;
const t = (name, cond, detail = '') => { cond ? pass++ : (fail++, console.error('FAIL:', name, detail)); };

/* ---------- A. Platform compatibility (Summary Dashboard model) ---------- */
// A1: mapping totality — every CPS level maps to exactly one platform career level
t('A1 every level → platform label', lv.levels.every(l => X.toPlatformLevel(l.id)));
// A2: every catalog job's level maps (so no job can fall off the dashboard axis)
t('A2 every catalog job maps', cat.jobs.every(j => X.toPlatformLevel(j.lvl)));
// A3: export shape carries the dashboard's fields
const firmPay = { P3: mkt.cells.P3.base.p50 * 0.95, P4: mkt.cells.P4.base.p50 * 1.1 };
const dash = X.exportPlatformDashboard({ cells: mkt.cells, levels: lv.levels, aggregate: 'base', lens: 'record', cycleId: 'Q1-2027', firmPay });
t('A3 dashboard export: all 21 sublevels', dash.sublevels.length === 21);
t('A3 career levels ordered subset', dash.careerLevels.every(c => X.PLATFORM_LEVELS.includes(c)));
t('A3 overall comp ratio computed', dash.overallCompRatio > 0.8 && dash.overallCompRatio < 1.3);
t('A3 market incumbents total > 0', dash.marketIncumbents > 0);
// A4: round-trip platform → module cells, lossless on stats
const back = X.importPlatformDashboard(dash);
t('A4 platform round-trip lossless', lv.levels.every(l => {
  const a = mkt.cells[l.id].base, b = back.cells[l.id]?.base;
  return b && ['p10','p25','p50','p75','p90','avg'].every(k => a[k] === b[k]) && a.ninc === b.ninc;
}));
// A5: TCC component name maps
const dashT = X.exportPlatformDashboard({ cells: mkt.cells, levels: lv.levels, aggregate: 'tcc', cycleId: 'Q1-2027' });
t('A5 TCC component label', dashT.component === 'TCC' && X.importPlatformDashboard(dashT).aggregate === 'tcc');

/* ---------- B. ICT workbook compatibility (real fixtures) ---------- */
// B1: every Hay reference level in the REAL 120-person ICT roster maps to CPS
const unmappedRoster = ictRoster.rows.filter(r => !engine.rosettaToCps('hay', r.hayRefLevel));
t('B1 all 120 roster Hay levels map', unmappedRoster.length === 0, JSON.stringify(unmappedRoster.slice(0,3)));
// B2: import the 13 paid incumbents — all convert, monthly→annual applied
const imp = X.importIctIncumbents(ictInc.incumbents, engine, { cycleId: 'Q1-2027' });
t('B2 all paid incumbents import', imp.records.length === ictInc.incumbents.length && imp.issues.length === 0, JSON.stringify(imp.issues));
t('B2 monthly annualized ×12', imp.records.every((r, i) => r.baseLocal === ictInc.incumbents[i].basicSalaryMonthly * 12));
t('B2 CEO (Hay 23) → E3 via exec override + flagged', (() => {
  const ceo = imp.records.find(r => /chief executive/i.test(r.title));
  return ceo && ceo.lvl === 'E3' && ceo.needs.includes('level-review');
})());
// B2b: ambiguous Hay 21 resolves by stream — managerial title → M5, IC title → P7
t('B2b Hay 21 + director title → M5', X.hayToCps(engine, 21, 'Executive Director, Projects') === 'M5');
t('B2b Hay 21 + expert title → P7', X.hayToCps(engine, 21, 'Distinguished Research Scientist') === 'P7');
// B2c: non-C-suite managers are NOT bumped (override is surgical)
t('B2c Construction Director (Hay 19) stays M-stream, not E', (() => {
  const d = imp.records.find(r => /construction director/i.test(r.title));
  return !d || (d.lvl.startsWith('M') && !d.needs.includes('level-review'));
})());
// B3: un-normalized currency must be flagged, not gated — AED through USD gates would corrupt
t('B3 FX flagged when no rate given', imp.records.every(r => r.needs.includes('fx-normalization') && r.base === null));
const imp2 = X.importIctIncumbents(ictInc.incumbents, engine, { cycleId: 'Q1-2027', fxToUSD: 0.2723 });
t('B3 FX applied when rate given', imp2.records.every(r => r.base > 0 && !r.needs.includes('fx-normalization')));
// B4: FX-normalized imports survive the module gates sensibly (no mass quarantine)
const gated = imp2.records.map(r => engine.runGates(r, mkt.cells));
const accepted = gated.filter(g => g.status === 'accepted').length;
t('B4 majority of real records pass gates', accepted >= Math.floor(imp2.records.length * 0.6), `${accepted}/${imp2.records.length} accepted`);
// B5: cells → ICT Market values → back, lossless (annual code, no rounding loss)
const mv = X.exportIctMarketValues(mkt.cells, engine, { aggregate: 'base', ictCode: 'ANBS2' });
t('B5 ICT export keyed by Hay level, ascending', mv.rows.every((r, i, a) => !i || r.hayRefLevel >= a[i-1].hayRefLevel));
const mvBack = X.importIctMarketValues(mv, engine);
t('B5 ICT round-trip (annual) lossless', Object.keys(mvBack.cells).every(l => {
  const a = mkt.cells[l].base, b = mvBack.cells[l].base;
  return ['p10','p25','p50','p75','p90'].every(k => a[k] === b[k]);
}), '');
// B6: monthly code round-trip bounded by rounding (≤ 12 units per figure)
const mvM = X.exportIctMarketValues(mkt.cells, engine, { aggregate: 'base', ictCode: 'ANBS1' });
const mvMBack = X.importIctMarketValues(mvM, engine);
t('B6 ICT monthly round-trip within rounding', Object.keys(mvMBack.cells).every(l =>
  Math.abs(mvMBack.cells[l].base.p50 - mkt.cells[l].base.p50) <= 12));
// B7: aggregate code misuse is rejected
t('B7 wrong ICT code rejected', (() => { try { X.exportIctMarketValues(mkt.cells, engine, { aggregate: 'tcc', ictCode: 'ANBS2' }); return false; } catch { return true; } })());

/* ---------- C. Module CSV round-trip (workbench format) ---------- */
const demoCsv = readFileSync(new URL('../data/demo-org-upload.csv', import.meta.url), 'utf8');
const c1 = X.importRecordsCsv(demoCsv, engine);
t('C1 demo CSV imports fully', c1.records.length === 8 && c1.issues.length === 0, JSON.stringify(c1.issues));
t('C1 mixed methodologies resolved', c1.records.every(r => engine.levelIndex[r.lvl]));
const csv2 = X.exportRecordsCsv(c1.records);
const c2 = X.importRecordsCsv(csv2, engine);
t('C2 CSV round-trip stable', c2.records.length === c1.records.length &&
  c2.records.every((r, i) => r.lvl === c1.records[i].lvl && r.base === c1.records[i].base));
// C3: quoted commas survive
t('C3 quoted description survives', c2.records.some(r => r.description.includes(',')));

/* ---------- D. Cross-interface consistency ---------- */
// The same cell must read identically through every interface
const l = 'P4', cell = mkt.cells[l].base;
const viaPlatform = X.importPlatformDashboard(X.exportPlatformDashboard({ cells: mkt.cells, levels: lv.levels, aggregate: 'base', cycleId: 'x' })).cells[l].base;
const viaIct = X.importIctMarketValues(X.exportIctMarketValues(mkt.cells, engine, { aggregate: 'base', ictCode: 'ANBS2' }), engine).cells[l].base;
t('D1 P4 cell identical via platform & ICT paths', viaPlatform.p50 === cell.p50 && viaIct.p50 === cell.p50);
// Position math unchanged after a round-trip
t('D2 percentile position invariant', engine.positionOf(cell.p75, viaIct).pctile === engine.positionOf(cell.p75, cell).pctile);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
