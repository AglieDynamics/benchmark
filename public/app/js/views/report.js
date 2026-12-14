/* Benchmark feedback report (ICT format): KPIs, curves chart, simulation, table, XLSX/CSV export. */
import { state, api, html, h, header, fmt, fmtK, download, toCsv, loadXlsx, toast, toastErr } from '../ui.js';

const AGG = { base: 'Base Salary', tcc: 'Total Cash Compensation', tdc: 'Total Direct Compensation' };
const R = { source: 'demo', lens: 'record', aggregate: 'base', cycleId: null, rm: 0, rs: 0, data: null };

export default async function report(el, [src]) {
  const published = state.meta.cycles.filter(c => c.status === 'published');
  R.cycleId ||= (published.filter(c => c.liveCells).at(-1) || published.at(-1))?.id;
  if (src === 'mine') R.source = 'mine';
  const company = await api('/demo/company');
  const mine = state.myIncumbents;
  el.innerHTML = header('Benchmark report', 'Benchmark feedback report',
    'Your incumbents against the published market cut: compa-ratios, market position on the percentile curves, and a what-if simulation. Positions interpolate between the cell’s P10–P90 marks.')
    + html`
    <div class="card"><div class="fgrid">
      <div><label class="f" for="src">Incumbents</label><select class="input" id="src">
        <option value="demo" ${R.source === 'demo' ? 'selected' : ''}>Demo — ${company.name} (${company.incumbents.length})</option>
        <option value="mine" ${R.source === 'mine' ? 'selected' : ''} ${mine.length ? '' : 'disabled'}>My last workbench upload (${mine.length})</option></select></div>
      <div><label class="f" for="cyc">Cycle</label><select class="input" id="cyc">${published.map(c => h`<option value="${c.id}" ${c.id === R.cycleId ? 'selected' : ''}>${c.id}${c.liveCells ? '' : ' — all cells suppressed'}</option>`)}</select></div>
      <div><label class="f" for="lens">Lens</label><select class="input" id="lens">
        <option value="record" ${R.lens === 'record' ? 'selected' : ''}>Benchmark of Record (T1+T2)</option>
        <option value="pulse" ${R.lens === 'pulse' ? 'selected' : ''}>Market Pulse (T2+T3)</option></select></div>
      <div><label class="f" for="agg">Aggregate</label><select class="input" id="agg">${Object.entries(AGG).map(([k, v]) => h`<option value="${k}" ${k === R.aggregate ? 'selected' : ''}>${v}</option>`)}</select></div>
    </div>
    <div class="grid2" style="margin-top:14px">
      <div><label class="f" for="rm">Simulate: raise market by <b id="rmv">${R.rm}%</b></label><input type="range" id="rm" min="-10" max="25" step="0.5" value="${R.rm}"></div>
      <div><label class="f" for="rs">Simulate: raise salaries by <b id="rsv">${R.rs}%</b></label><input type="range" id="rs" min="-10" max="25" step="0.5" value="${R.rs}"></div>
    </div></div>
    <div id="out"><div class="loading">Computing…</div></div>`;
  const $ = id => el.querySelector('#' + id);
  const incumbents = () => (R.source === 'mine' ? mine : company.incumbents).map(i => ({
    name: i.name, title: i.title, dept: i.dept, cpsCode: i.cpsCode, levelId: i.levelId || i.lvl,
    pay: R.aggregate === 'base' ? i.base : R.aggregate === 'tcc' ? i.base + (i.bonus || 0) : i.base + (i.bonus || 0) + (i.equity || 0) }));
  let pending;
  const run = async () => {
    try {
      R.data = await api('/reports/feedback', { method: 'POST', body: { cycleId: R.cycleId, lens: R.lens, aggregate: R.aggregate,
        raiseMarketPct: R.rm, raiseSalariesPct: R.rs, incumbents: incumbents() } });
      renderOut($('out'), R.source === 'mine' ? mine[0]?.org || 'My organization' : company.name);
    } catch (e) { $('out').innerHTML = html`<div class="card empty">${e.message}</div>`; }
  };
  const deb = () => { clearTimeout(pending); pending = setTimeout(run, 120); };
  $('src').onchange = () => { R.source = $('src').value; run(); };
  $('cyc').onchange = () => { R.cycleId = $('cyc').value; run(); };
  $('lens').onchange = () => { R.lens = $('lens').value; run(); };
  $('agg').onchange = () => { R.aggregate = $('agg').value; run(); };
  $('rm').oninput = () => { R.rm = +$('rm').value; $('rmv').textContent = R.rm + '%'; deb(); };
  $('rs').oninput = () => { R.rs = +$('rs').value; $('rsv').textContent = R.rs + '%'; deb(); };
  await run();
}

function renderOut(host, orgName) {
  const d = R.data, k = d.kpis;
  const flagPill = f => f === 'below_p25' ? h`<span class="pill r">below P25</span>` : f === 'above_p75' ? h`<span class="pill b">above P75</span>`
    : f === 'no_market' ? h`<span class="pill n">no market</span>` : h`<span class="pill g">in range</span>`;
  host.innerHTML = html`
    ${d.meta.synthetic ? h`<div class="banner warn" style="margin-top:16px">Cycle ${d.meta.cycleId} is a <b>synthetic demo market</b> for illustration — replace with real cycle cuts in production.</div>` : ''}
    ${k.priced === 0 ? h`<div class="banner warn" style="margin-top:12px">No published market cells match these incumbents in <b>${d.meta.cycleId}</b> — every cell was suppressed at publication (minimum sample or dominance rule). Pick an earlier cycle.</div>` : ''}
    ${R.lens === 'pulse' ? h`<div class="banner info" style="margin-top:12px"><b>Market Pulse</b> — individual-sourced (T2+T3), P25/P50/P75 only, never blended with the Benchmark of Record.</div>` : ''}
    <div class="grid4" style="margin-top:16px">
      <div class="kpi"><div class="big">${k.medianCompa?.toFixed(2) ?? '—'}</div><div class="lbl">Median compa-ratio (pay ÷ P50)</div></div>
      <div class="kpi"><div class="big">${k.belowP25}</div><div class="lbl">Incumbents below P25</div></div>
      <div class="kpi"><div class="big">${k.aboveP75}</div><div class="lbl">Incumbents above P75</div></div>
      <div class="kpi"><div class="big">${fmtK(k.costToP50)}</div><div class="lbl">Cost to lift all to P50 (USD)</div></div>
    </div>
    <div class="card chart" style="margin-top:16px;position:relative">
      <div class="flex"><h3 style="margin:0">External competitiveness — ${orgName}</h3><span class="spacer"></span>
        <span class="note mono">${AGG[R.aggregate]} · ${R.lens} lens · market ×${(1 + R.rm / 100).toFixed(3)} · salaries ×${(1 + R.rs / 100).toFixed(3)}</span></div>
      <div id="chart"></div><div class="tip" id="tip"></div>
      <div class="legend"><span><i style="background:#d9dee7"></i>P10–P90</span><span><i style="background:#a9bddc"></i>P25–P75</span>
        <span><i style="background:#2e5c9a;height:3px"></i>Median (P50)</span><span><i style="background:#2e8b57;border-radius:50%"></i>At/above P50</span>
        <span><i style="background:#e0a93b;border-radius:50%"></i>P25–P50</span><span><i style="background:#c0392b;border-radius:50%"></i>Below P25</span></div>
    </div>
    <div class="card" style="margin-top:16px">
      <div class="flex" style="margin-bottom:10px"><h3 style="margin:0">Incumbent detail</h3><span class="spacer"></span>
        <button class="btn btn-sm" id="csv">Export CSV</button><button class="btn btn-sm btn-p" id="xlsx">Export XLSX</button></div>
      <div class="scroll" style="max-height:560px"><table class="t"><thead><tr><th>Incumbent</th><th>Level</th><th class="num">Pay</th><th class="num">P25</th><th class="num">P50</th><th class="num">P75</th><th class="num">Compa</th><th>Position</th><th>Cell</th><th>Flag</th></tr></thead>
      <tbody>${d.rows.map(r => h`<tr><td><b>${r.name}</b><div class="note">${r.title || ''}${r.dept ? ' · ' + r.dept : ''}</div></td>
        <td><span class="pill b">${r.levelId}</span>${r.cpsCode ? h`<div class="note mono">${r.cpsCode}</div>` : ''}</td>
        <td class="num"><b>${fmt(r.pay)}</b></td><td class="num">${fmt(r.p25)}</td><td class="num">${fmt(r.p50)}</td><td class="num">${fmt(r.p75)}</td>
        <td class="num">${r.compaP50?.toFixed(2) ?? '—'}</td><td>${r.position || '—'}</td>
        <td class="note">${r.cellSample ? h`${r.cellSample.companies} org · ${r.cellSample.incumbents} inc${r.cellSample.rolledUpTo ? h` <span class="pill y">rolled up · ${r.cellSample.rolledUpTo}</span>` : ''}` : '—'}</td>
        <td>${flagPill(r.flag)}</td></tr>`)}</tbody></table></div>
      <p class="note" style="margin-top:10px">Catalog v${d.meta.catalogVersion} · cash aged to ${d.meta.agedTo} · ${d.meta.attribution}.</p>
    </div>`;
  drawChart(host.querySelector('#chart'), host.querySelector('#tip'), d);
  const table = [['Incumbent', 'Title', 'CPS code', 'Level', 'Pay', 'P10', 'P25', 'P50', 'P75', 'P90', 'Compa-ratio', 'Position', 'Flag', 'Cell orgs', 'Cell incumbents'],
    ...d.rows.map(r => [r.name, r.title || '', r.cpsCode || '', r.levelId, r.pay, r.p10 ?? '', r.p25 ?? '', r.p50 ?? '', r.p75 ?? '', r.p90 ?? '', r.compaP50 ?? '', r.position ?? '', r.flag, r.cellSample?.companies ?? '', r.cellSample?.incumbents ?? ''])];
  const fname = `CPS_Benchmark_${d.meta.cycleId}_${R.lens}_${R.aggregate}`;
  host.querySelector('#csv').onclick = () => download(fname + '.csv', toCsv(table));
  host.querySelector('#xlsx').onclick = async () => {
    const X = await loadXlsx();
    if (!X) { toast('<b>XLSX needs a network connection</b> — exported CSV instead.'); return download(fname + '.csv', toCsv(table)); }
    try {
      const wb = X.utils.book_new();
      X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([
        ['CryptoPayScale — Benchmark Feedback Report'], ['Organization', orgName], ['Cycle', d.meta.cycleId], ['Lens', R.lens === 'record' ? 'Benchmark of Record (T1+T2)' : 'Market Pulse (T2+T3)'],
        ['Aggregate', AGG[R.aggregate]], ['Market raise %', R.rm], ['Salary raise %', R.rs], ['Catalog version', d.meta.catalogVersion], ['Aged to', d.meta.agedTo],
        ['Synthetic market', d.meta.synthetic ? 'yes' : 'no'], [], ['Median compa-ratio', k.medianCompa], ['Below P25', k.belowP25], ['Above P75', k.aboveP75], ['Cost to P50 (USD)', k.costToP50],
        [], [d.meta.attribution]]), 'Summary');
      X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(table), 'Incumbents');
      X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet([['Spine', 'P10', 'P25', 'P50', 'P75', 'P90'], ...d.curve.map(c => [c.sp, c.p10, c.p25, c.p50, c.p75, c.p90].map(v => Math.round(v)))]), 'Market curve');
      X.writeFile(wb, fname + '.xlsx');
    } catch (e) { toastErr(e); }
  };
}

function drawChart(host, tip, d) {
  const curve = d.curve;
  if (!curve.length) { host.innerHTML = '<p class="empty">No percentile curve available for this lens/aggregate (Pulse cells carry no P10/P90).</p>'; return; }
  const W = 1200, H = 440, m = { l: 64, r: 20, t: 16, b: 46 };
  const rows = d.rows.filter(r => r.flag !== 'no_market');
  const sps = curve.map(c => c.sp);
  const x0 = Math.min(...sps), x1 = Math.max(...sps);
  const ymax = Math.max(...curve.map(c => c.p90), ...rows.map(r => r.pay)) * 1.05;
  const X = sp => m.l + (sp - x0) / (x1 - x0) * (W - m.l - m.r);
  const Y = v => H - m.b - v / ymax * (H - m.t - m.b);
  const line = k => curve.map((c, i) => `${i ? 'L' : 'M'}${X(c.sp).toFixed(1)},${Y(c[k]).toFixed(1)}`).join('');
  const band = (a, b) => line(a) + curve.slice().reverse().map(c => `L${X(c.sp).toFixed(1)},${Y(c[b]).toFixed(1)}`).join('') + 'Z';
  const step = Math.pow(10, Math.floor(Math.log10(ymax / 5))); const tick = [1, 2, 5, 10].map(f => f * step).find(t => ymax / t <= 8);
  const yt = []; for (let v = 0; v <= ymax; v += tick) yt.push(v);
  const labels = {}; state.levels.forEach(l => (labels[l.spine] ||= []).push(l.id));
  const color = r => r.pay >= r.p50 ? '#2e8b57' : r.pay >= r.p25 ? '#e0a93b' : '#c0392b';
  // jitter incumbents sharing a spine
  const seen = {};
  const pts = rows.map(r => { const n = seen[r.spine] = (seen[r.spine] || 0) + 1; return { r, x: X(r.spine) + ((n % 2 ? 1 : -1) * Math.floor(n / 2) * 7), y: Y(r.pay) }; });
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Incumbent pay versus market percentile curves">
    ${yt.map(v => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#EDF1F7"/><text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end" font-size="11" fill="#5B6B85">${fmtK(v)}</text>`).join('')}
    ${sps.map(sp => `<line x1="${X(sp)}" x2="${X(sp)}" y1="${m.t}" y2="${H - m.b}" stroke="#F3F6FA"/><text x="${X(sp)}" y="${H - m.b + 16}" text-anchor="middle" font-size="11" fill="#5B6B85">${(labels[sp] || []).join('/')}</text><text x="${X(sp)}" y="${H - m.b + 30}" text-anchor="middle" font-size="9" fill="#9FB0C9">${sp}</text>`).join('')}
    <path d="${band('p90', 'p10')}" fill="#d9dee7" opacity=".8"/>
    <path d="${band('p75', 'p25')}" fill="#a9bddc" opacity=".75"/>
    <path d="${line('p50')}" fill="none" stroke="#2e5c9a" stroke-width="2.5"/>
    ${pts.map((p, i) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="6" fill="${color(p.r)}" stroke="#fff" stroke-width="2" data-i="${i}" style="cursor:pointer"/>`).join('')}
    <text x="${m.l}" y="${H - 4}" font-size="10" fill="#5B6B85" letter-spacing="1">CPS LEVEL (SPINE) →</text>
  </svg>`;
  host.querySelectorAll('circle').forEach(c => {
    c.onmouseenter = () => {
      const p = pts[+c.dataset.i], r = p.r, box = host.getBoundingClientRect(), sx = box.width / W;
      tip.innerHTML = html`<b>${r.name}</b> · ${r.levelId}<br>Pay ${fmt(r.pay)} · P50 ${fmt(r.p50)}<br>Compa ${r.compaP50.toFixed(2)} · ${r.position}`;
      tip.style.left = (host.offsetLeft + p.x * sx) + 'px'; tip.style.top = (host.offsetTop + p.y * sx) + 'px'; tip.style.opacity = 1;
    };
    c.onmouseleave = () => { tip.style.opacity = 0; };
  });
}
