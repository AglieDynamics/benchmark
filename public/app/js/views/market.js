import { state, api, html, h, header, fmt, download, toCsv } from '../ui.js';

const M = { cycleId: null, lens: 'record', aggregate: 'base', view: 'level' };
const AGG = { base: 'Base Salary', tcc: 'Total Cash', tdc: 'Total Direct Comp.' };

export default async function market(el, _, alive) {
  const published = state.meta.cycles.filter(c => c.status === 'published');
  M.cycleId ||= (published.filter(c => c.liveCells).at(-1) || published.at(-1))?.id;
  el.innerHTML = header('Published cuts', 'Market values by CPS level',
    'The only market data the app ever reads: published cells, stored with their sample counts and suppression decisions at publication time. Thin cells roll up one taxonomy layer, labelled — never interpolated.')
    + html`<div class="card"><div class="fgrid">
      <div><label class="f" for="cyc">Cycle</label><select class="input" id="cyc">${published.map(c => h`<option value="${c.id}" ${c.id === M.cycleId ? 'selected' : ''}>${c.id}${c.liveCells ? '' : ' — all suppressed'}</option>`)}</select></div>
      <div><label class="f" for="lens">Lens</label><select class="input" id="lens"><option value="record">Benchmark of Record (T1+T2)</option><option value="pulse" ${M.lens === 'pulse' ? 'selected' : ''}>Market Pulse (T2+T3)</option></select></div>
      <div><label class="f" for="agg">Aggregate</label><select class="input" id="agg">${Object.entries(AGG).map(([k, v]) => h`<option value="${k}" ${k === M.aggregate ? 'selected' : ''}>${v}</option>`)}</select></div>
      <div><label class="f" for="vw">Cut</label><select class="input" id="vw"><option value="level">Level-wide</option><option value="code" ${M.view === 'code' ? 'selected' : ''}>By CPS code</option></select></div>
    </div></div><div id="out" style="margin-top:16px"></div>`;
  const $ = id => el.querySelector('#' + id);
  const run = async () => {
    const cells = (await api(`/market/cells?cycleId=${M.cycleId}&lens=${M.lens}&aggregate=${M.aggregate}${M.view === 'code' ? '' : '&code='}`))
      .filter(c => M.view === 'code' ? c.cpsCode : !c.cpsCode);
    if (!alive()) return;
    const cyc = state.meta.cycles.find(c => c.id === M.cycleId);
    $('out').innerHTML = html`
      ${cyc?.synthetic ? h`<div class="banner warn" style="margin-bottom:12px">${M.cycleId} is a <b>synthetic demo market</b> (development fixture) — not observed data.</div>` : ''}
      <div class="card"><div class="flex" style="margin-bottom:10px"><span class="note">${cells.length} cells · ${AGG[M.aggregate]} · USD annual · aged to ${cells[0]?.agedTo || '—'}</span><span class="spacer"></span>
        <button class="btn btn-sm" id="csv" ${cells.length ? '' : 'disabled'}>Export CSV</button></div>
      ${cells.length ? h`<div class="scroll" style="max-height:70vh"><table class="t"><thead><tr><th>Level</th>${M.view === 'code' ? h`<th>CPS code</th>` : ''}<th class="num">P10</th><th class="num">P25</th><th class="num">P50</th><th class="num">P75</th><th class="num">P90</th><th class="num">Avg</th><th class="num">Orgs</th><th class="num">Incumbents</th><th>Status</th></tr></thead>
        <tbody>${cells.map(c => h`<tr><td><span class="pill b">${c.levelId}</span> <span class="note">${state.levelIndex[c.levelId]?.name || ''}</span></td>
          ${M.view === 'code' ? h`<td class="mono note">${c.cpsCode}</td>` : ''}
          <td class="num">${fmt(c.p10)}</td><td class="num">${fmt(c.p25)}</td><td class="num"><b>${fmt(c.p50)}</b></td><td class="num">${fmt(c.p75)}</td><td class="num">${fmt(c.p90)}</td><td class="num">${fmt(c.avg)}</td>
          <td class="num">${c.nCompanies}</td><td class="num">${c.nIncumbents}</td>
          <td>${c.suppressed ? h`<span class="pill r" title="${c.suppressionReason || ''}">suppressed</span>` : c.rolledUpTo ? h`<span class="pill y">rolled up · ${c.rolledUpTo}</span>` : h`<span class="pill g">published</span>`}</td></tr>`)}</tbody></table></div>`
        : h`<div class="empty">No cells for this cut${M.view === 'code' ? ' — code-level cells exist only for cycles published from collected records' : ''}.</div>`}
      </div>`;
    $('csv')?.addEventListener('click', () => download(`CPS_market_${M.cycleId}_${M.lens}_${M.aggregate}.csv`, toCsv([
      ['level', 'cps_code', 'p10', 'p25', 'p50', 'p75', 'p90', 'avg', 'n_companies', 'n_incumbents', 'suppressed', 'rolled_up_to', 'catalog_version', 'aged_to'],
      ...cells.map(c => [c.levelId, c.cpsCode || '', c.p10, c.p25, c.p50, c.p75, c.p90, c.avg, c.nCompanies, c.nIncumbents, c.suppressed, c.rolledUpTo || '', c.catalogVersion, c.agedTo])])));
  };
  [['cyc', 'cycleId'], ['lens', 'lens'], ['agg', 'aggregate'], ['vw', 'view']].forEach(([id, k]) => $(id).onchange = () => { M[k] = $(id).value; run(); });
  await run();
}
