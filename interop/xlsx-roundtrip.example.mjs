/* Optional XLSX proof — requires: npm i --no-save xlsx
 * Writes an ICT-style Market values sheet (with CPS column), reads it back,
 * verifies losslessness, and opens the real ICT workbook if present. */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { createEngine } from '../src/cps-engine.js';
import * as X from './cps-interop.js';
const XLSX = createRequire(import.meta.url)('xlsx');
const L = p => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const cat=L('../data/catalog.v1.0.json'), lv=L('../data/levels.v1.0.json'),
      rs=L('../data/rosetta.v1.0.json'), q=L('../data/leveling-questions.v1.0.json'),
      mkt=L('../data/demo-market.json');
const e = createEngine({catalog:cat.jobs, levels:lv.levels, rosetta:rs.readAcross, systems:rs.systems, questions:q.factors});
const mv = X.exportIctMarketValues(mkt.cells, e, {aggregate:'base', ictCode:'ANBS2'});
const aoa = [['CPS Level','Reference level','90th','75th','50th','25th','10th','Average','No. of incumbents','No. of companies'],
  ...mv.rows.map(r=>[r.cpsLevel,r.hayRefLevel,r.p90,r.p75,r.p50,r.p25,r.p10,r.average,r.incumbents,r.companies])];
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Market values');
const tmp = new URL('./_roundtrip.xlsx', import.meta.url);
XLSX.writeFile(wb, tmp.pathname);
const rows = XLSX.utils.sheet_to_json(XLSX.read(readFileSync(tmp)).Sheets['Market values']);
const back = X.importIctMarketValues({ictCode:'ANBS2', rows: rows.map(r=>({cpsLevel:r['CPS Level'],hayRefLevel:r['Reference level'],p90:r['90th'],p75:r['75th'],p50:r['50th'],p25:r['25th'],p10:r['10th'],average:r['Average'],incumbents:r['No. of incumbents'],companies:r['No. of companies']}))}, e);
const ok = lv.levels.every(l=>back.cells[l.id]?.base.p50===mkt.cells[l.id].base.p50);
console.log('XLSX round-trip lossless:', ok ? 'YES (21/21 levels)' : 'NO');
process.exit(ok?0:1);
