/* Smoke tests for cps-engine.js — run: node src/cps-engine.test.js (from package root) */
import { readFileSync } from 'node:fs';
import { createEngine } from './cps-engine.js';

const load = p => JSON.parse(readFileSync(new URL('../data/' + p, import.meta.url)));
const cat = load('catalog.v1.0.json'), lv = load('levels.v1.0.json'),
      rs = load('rosetta.v1.0.json'), q = load('leveling-questions.v1.0.json'),
      mkt = load('demo-market.json');

const engine = createEngine({ catalog: cat.jobs, levels: lv.levels, rosetta: rs.readAcross, systems: rs.systems, questions: q.factors });

let pass = 0, fail = 0;
const t = (name, cond) => { cond ? pass++ : (fail++, console.error('FAIL:', name)); };

// 1. Matcher: correct job, correct band
const m = engine.match('I design and build smart contracts in Solidity for our DeFi lending protocol, own gas optimization and upgradeability architecture, lead remediation of audit findings and mentor two junior engineers.', 'Senior Smart Contract Engineer');
t('match top is DAS smart-contract P4', m[0].job.code === 'CPS-DAS.EN.SCPC.P4');
t('match top band auto (≥75)', m[0].band === 'auto');
t('unrelated job scores low', engine.match('I bake sourdough bread daily')[0].pct < 60);

// 2. Telecom precision
const m2 = engine.match('I tune radio coverage and capacity parameters, run frequency and PCI planning for 4G and 5G layers, analyse network KPIs and hunt interference after cluster drive tests.');
t('telecom text → TEL RF job', m2[0].job.code.startsWith('CPS-TEL.NE.RFPO'));

// 3. Leveling
t('career IC answers → P3', engine.deriveLevel([3,5,5,3,2,3]) === 'P3');
t('senior IC answers → P4', engine.deriveLevel([5,5,5,5,2,5]) === 'P4');
t('manager answers → M-stream', engine.deriveLevel([3,3,5,3,6,5]).startsWith('M'));
t('exec answers → E1', engine.deriveLevel([7,7,7,7,8,7]) === 'E1');

// 4. Rosetta
t('GGS 13 → M2 or P4 spine-13', ['M2','P4'].includes(engine.rosettaToCps('ggs', 13)));
t('Hay 17 → M3', engine.rosettaToCps('hay', 17) === 'M3');
t('IPE 53–59 resolves', engine.rosettaToCps('ipe', '53–59') != null);
t('native cps passthrough', engine.rosettaToCps('cps', 'P3') === 'P3');

// 5. Distance & gates
t('levelDistance P4..M3 small', engine.levelDistance('P4', 'M3') <= 2);
const cells = mkt.cells;
const ok = engine.runGates({ lvl: 'P3', base: cells.P3.base.p50, tier: 'T2', levelCheck: 0 }, cells);
t('median record accepted', ok.status === 'accepted');
const bad = engine.runGates({ lvl: 'P1', base: cells.P1.base.p50 * 8, tier: 'T3', levelCheck: 0 }, cells);
t('8x median quarantined', bad.status === 'quarantined');

// 6. Percentiles
const s = cells.P4.base;
t('P50 pay → P50 position', engine.positionOf(s.p50, s).p === 50);
t('sub-P10 flagged', engine.positionOf(s.p10 * 0.5, s).pctile === '<P10');
t('compa ratio', Math.abs(engine.compaRatio(s.p50, s.p50) - 1) < 1e-9);

// 7. Curves
const curve = engine.curvePoints(Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, v.base])));
t('curve ascends', curve[curve.length - 1].p50 > curve[0].p50);
t('interpolation inside range', (() => { const v = engine.interpolate(curve, 12.5, 'p50'); return v > curve[0].p50 && v < curve[curve.length - 1].p50; })());

// 8. CSV
t('csv quoted comma', engine.parseCSV('a,"b, c",d\n1,2,3').length === 2 && engine.parseCSV('a,"b, c",d')[0][1] === 'b, c');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
