/* Organization track — bulk slotting workbench (T1). */
import { state, api, html, h, header, fmt, bandPill, statusPill, gatesHtml, toast, toastErr, loadXlsx, download, toCsv } from '../ui.js';
import { parseCSV } from '/lib/cps-engine.js';
import { refreshMeta } from '../main.js';

const ORG = { name: '', country: 'UAE', sector: 'Web3 / Digital Assets', sizeBand: '50 – 149', text: '', rows: [], result: null, committed: [] };
const SYS_LABEL = { cps: 'CPS', radford: 'Radford', tcm: 'TCM', ipe: 'IPE', ggs: 'GGS', hay: 'Hay', gradar: 'gradar' };

export default async function workbench(el) { render(el); }

function render(el) {
  el.innerHTML = header('Organization track · T1', 'Bulk slotting workbench',
    'Paste or upload your roster in any leveling methodology. Every row is content-matched to the catalog, its declared level converted through the Rosetta Stone, and the two checked for agreement. Rows at ≥75% confirm automatically; for the rest, accept the engine match or pick an alternative. Accepted rows commit as T1 payroll-grade data.')
    + html`
    <div class="grid2">
      <div class="card">
        <h3>1 · Organization</h3>
        <div class="fgrid">
          <div><label class="f" for="on">Organization name</label><input class="input" id="on" value="${ORG.name}" placeholder="e.g. Gulf Digital Capital LLC"></div>
          <div><label class="f" for="oc">HQ country</label><input class="input" id="oc" value="${ORG.country}"></div>
          <div><label class="f" for="os">Sector</label><input class="input" id="os" value="${ORG.sector}"></div>
          <div><label class="f" for="oz">Headcount</label><select class="input" id="oz">${['1 – 49', '50 – 149', '150 – 499', '500 – 1,999', '2,000+'].map(s => h`<option ${s === ORG.sizeBand ? 'selected' : ''}>${s}</option>`)}</select></div>
        </div>
        <p class="note" style="margin-top:14px">Columns: <span class="mono">title, description, level_system, level, base_annual, bonus_target_pct, equity_annual, country</span>.
          Optional: <span class="mono">currency, fx_to_usd, periodicity</span> (monthly → ×12). Non-USD rows without an FX rate are held back, never guessed.</p>
        <div class="flex" style="margin-top:10px">
          <a class="btn btn-sm" href="/downloads/org-upload-template.csv" download>Template CSV</a>
          <button class="btn btn-sm" id="demo">Load 8 demo rows</button>
        </div>
      </div>
      <div class="card">
        <h3>2 · Data</h3>
        <div class="field"><input class="input" type="file" id="file" accept=".csv,.xlsx,.txt"></div>
        <div class="field"><textarea class="input mono" id="paste" style="min-height:150px;font-size:12px" placeholder="…or paste CSV here">${ORG.text}</textarea></div>
        <div class="flex" style="margin-top:10px"><span class="spacer"></span><button class="btn btn-p" id="parse">Slot rows →</button></div>
      </div>
    </div>
    <div id="results"></div>`;
  const $ = id => el.querySelector('#' + id);
  const saveOrg = () => Object.assign(ORG, { name: $('on').value.trim(), country: $('oc').value.trim(), sector: $('os').value.trim(), sizeBand: $('oz').value });
  $('demo').onclick = async () => { $('paste').value = await (await fetch('/downloads/demo-org-upload.csv')).text(); if (!$('on').value) $('on').value = 'Gulf Digital Capital LLC'; };
  $('file').onchange = async () => {
    const f = $('file').files[0]; if (!f) return;
    try {
      if (/\.xlsx$/i.test(f.name)) {
        const X = await loadXlsx();
        if (!X) return toast('<b>XLSX support needs a network connection</b> — save the sheet as CSV instead.');
        const wb = X.read(await f.arrayBuffer());
        $('paste').value = X.utils.sheet_to_csv(wb.Sheets[wb.SheetNames[0]]);
      } else $('paste').value = await f.text();
    } catch (e) { toastErr(e); }
  };
  $('parse').onclick = async () => {
    saveOrg(); ORG.text = $('paste').value.trim();
    if (!ORG.text) return toast('<b>Nothing to slot</b> — paste or upload rows first.');
    const rows = parseCSV(ORG.text);
    const head = rows[0].map(x => x.trim().toLowerCase());
    if (!head.includes('description')) return toast('<b>Missing a description column</b> — the description is the match basis.');
    ORG.rows = rows.slice(1).map((r, i) => {
      const o = Object.fromEntries(head.map((k, j) => [k, (r[j] ?? '').trim()]));
      return { i: i + 1, src: o, pick: null, accepted: false };
    });
    try {
      const out = await api('/slotting/match-batch', { method: 'POST', body: { items: ORG.rows.map(r => r.src) } });
      out.forEach((m, i) => Object.assign(ORG.rows[i], m));
      ORG.result = null;
      renderResults(el);
    } catch (e) { toastErr(e); }
  };
  if (ORG.rows.length) renderResults(el);
}

/** A row needs an explicit decision unless its engine match is ≥75% and untouched (MVP behaviour). */
function needsDecision(r) {
  return !r.error && (r.pick != null || r.matches[0].band !== 'auto');
}
/** Rows that commit: auto-confirmed ≥75%, or explicitly accepted by the participant. */
function ready() {
  return ORG.rows.filter(r => !r.error && (!needsDecision(r) || r.accepted));
}

function renderResults(el) {
  const host = el.querySelector('#results');
  if (ORG.result) return renderCommitted(host, el);
  const rows = ORG.rows;
  const chosen = r => r.matches?.find(m => m.job.code === (r.pick || r.matches[0].job.code));
  const cnt = b => rows.filter(r => r.matches && chosen(r).band === b).length;
  host.innerHTML = html`
    <div class="grid4" style="margin-top:18px">
      <div class="kpi"><div class="big">${rows.length}</div><div class="lbl">Rows parsed</div></div>
      <div class="kpi"><div class="big">${cnt('auto')}</div><div class="lbl">Auto-confirm ≥75%</div></div>
      <div class="kpi"><div class="big">${cnt('review')}</div><div class="lbl">Review 60–74%</div></div>
      <div class="kpi"><div class="big">${cnt('leveling') + rows.filter(r => r.error).length}</div><div class="lbl">Leveling-first / unresolved</div></div>
    </div>
    <div class="card" style="margin-top:14px"><div class="scroll" style="max-height:640px"><table class="t">
      <thead><tr><th>#</th><th>Internal title</th><th>Declared level</th><th>Engine slot</th><th>Score</th><th>Level agreement</th><th class="num">Base</th><th>Decision</th></tr></thead>
      <tbody>${rows.map((r, idx) => {
        if (r.error) return h`<tr><td>${r.i}</td><td><b>${r.src.title}</b></td><td colspan="6"><span class="pill r">unresolved</span> <span class="note">${r.error} — not data until fixed</span></td></tr>`;
        const c = chosen(r);
        const dist = r.declared ? Math.abs(state.levelIndex[c.job.lvl].spine - state.levelIndex[r.declared].spine) : null;
        return h`<tr>
          <td>${r.i}</td>
          <td><b>${r.src.title}</b><div class="note" style="max-width:300px">${(r.src.description || '').slice(0, 120)}…</div></td>
          <td>${r.src.level ? h`<span class="pill n">${SYS_LABEL[(r.src.level_system || 'cps').toLowerCase()] || r.src.level_system}</span> ${r.src.level}` : '—'}
            ${r.declared ? h` → <span class="pill b">${r.declared}</span>` : r.src.level ? h` <span class="pill r">unmapped</span>` : ''}</td>
          <td><span class="code">${c.job.code}</span><div class="note">${c.job.title}</div>
            ${needsDecision(r) ? h`<div>${r.matches.filter(m => m.job.code !== c.job.code).map(m =>
              h`<button class="btn btn-sm" style="margin:4px 4px 0 0" data-row="${idx}" data-alt="${m.job.code}">${m.job.title} · ${m.pct}%</button>`)}</div>` : ''}</td>
          <td><b>${c.pct}%</b><br>${bandPill(c.band)}</td>
          <td>${dist == null ? h`<span class="pill n">n/a</span>` : dist <= 2 ? h`<span class="pill g">${dist} steps</span>` : h`<span class="pill r">${dist} steps · review</span>`}</td>
          <td class="num">${fmt(+r.src.base_annual)} ${r.src.currency && r.src.currency.toUpperCase() !== 'USD' ? r.src.currency : ''}</td>
          <td>${!needsDecision(r) ? h`<span class="pill g">confirmed</span>`
            : h`<button class="btn btn-sm ${r.accepted ? '' : 'btn-p'}" data-accept="${idx}">${r.accepted ? '✓ accepted' : 'Accept match'}</button>`}</td></tr>`;
      })}</tbody></table></div>
      <div class="flex" style="margin-top:14px">
        <span class="note">Review items: accept the engine match or pick an alternative. Everything accepted commits as <b>T1 payroll-grade</b>;
          accepted rows under 75% still pass through the CPS analyst review queue.</span>
        <span class="spacer"></span>
        <button class="btn btn-p" id="commit" ${ready().length ? '' : 'disabled'}>Commit ${ready().length} records as T1 →</button>
      </div></div>`;
  host.querySelectorAll('button[data-alt]').forEach(b => b.onclick = () => {
    const r = ORG.rows[+b.dataset.row]; r.pick = b.dataset.alt; r.accepted = true; renderResults(el);
  });
  host.querySelectorAll('button[data-accept]').forEach(b => b.onclick = () => {
    const r = ORG.rows[+b.dataset.accept]; r.accepted = !r.accepted; renderResults(el);
  });
  host.querySelector('#commit').onclick = async e => {
    if (!ORG.name) return toast('<b>Add the organization name</b> first (section 1).');
    e.target.disabled = true;
    try {
      const send = ready();
      ORG.result = await api('/submissions/org', { method: 'POST', body: {
        organization: { name: ORG.name, country: ORG.country, sector: ORG.sector, sizeBand: ORG.sizeBand },
        rows: send.map(r => ({ ...r.src, cpsCode: r.pick || undefined })) } });
      ORG.committed = send;
      ORG.rows = ORG.rows.filter(r => !send.includes(r));   // undecided rows stay in the workbench (MVP behaviour)
      // keep this org's roster for the benchmark report
      state.myIncumbents = ORG.result.results.map(x => {
        const src = ORG.committed[x.row - 1]?.src || {};
        return { name: src.title, title: src.title, cpsCode: x.cpsCode, levelId: x.levelId, base: +src.base_annual || 0,
          bonus: Math.round((+src.base_annual || 0) * (+src.bonus_target_pct || 0) / 100), equity: +src.equity_annual || 0, org: ORG.name };
      });
      refreshMeta().catch(() => {});
      toast(html`<b>${ORG.result.results.length} records committed as T1</b> — ${ORG.result.accepted} accepted, ${ORG.result.review} in review, ${ORG.result.quarantined} quarantined.`);
      renderResults(el);
    } catch (err) { toastErr(err); e.target.disabled = false; }
  };
}

function renderCommitted(host, el) {
  const R = ORG.result;
  host.innerHTML = html`
    <div class="grid4" style="margin-top:18px">
      <div class="kpi"><div class="big">${R.accepted}</div><div class="lbl">Accepted → publish at cycle close</div></div>
      <div class="kpi"><div class="big">${R.review}</div><div class="lbl">In review queue</div></div>
      <div class="kpi"><div class="big">${R.quarantined}</div><div class="lbl">Quarantined (named gate)</div></div>
      <div class="kpi"><div class="big">${R.unresolved.length}</div><div class="lbl">Unresolved — not data</div></div>
    </div>
    <div class="card" style="margin-top:14px"><div class="scroll"><table class="t">
      <thead><tr><th>#</th><th>Title</th><th>Slot</th><th>Match</th><th>Gates</th><th>Status</th></tr></thead>
      <tbody>${R.results.map(r => h`<tr><td>${r.row}</td><td><b>${ORG.committed[r.row - 1]?.src.title}</b>
          ${r.flags.length ? h`<div>${r.flags.map(f => h`<span class="pill y">${f}</span> `)}</div>` : ''}</td>
        <td><span class="code">${r.cpsCode}</span><div class="note">${r.title}</div></td><td>${r.matchPct}%</td>
        <td>${gatesHtml(r.gates)}</td><td>${statusPill(r.status)}</td></tr>`)}
        ${R.unresolved.map(u => h`<tr><td>${u.row}</td><td><b>${u.title}</b></td><td colspan="3" class="note">${u.reason}</td><td><span class="pill r">unresolved</span></td></tr>`)}
      </tbody></table></div>
      <div class="flex" style="margin-top:14px">
        <button class="btn" id="csv">Export results CSV</button><span class="spacer"></span>
        ${ORG.rows.length ? h`<button class="btn" id="rest">Back to ${ORG.rows.length} undecided row(s)</button>` : ''}
        <button class="btn" id="new">New upload</button><a class="btn btn-p" href="#/report/mine">Benchmark these incumbents →</a>
      </div></div>`;
  host.querySelector('#new').onclick = () => { ORG.rows = []; ORG.result = null; ORG.text = ''; render(el); };
  const rest = host.querySelector('#rest');
  if (rest) rest.onclick = () => { ORG.result = null; renderResults(el); };
  host.querySelector('#csv').onclick = () => download(`cps-slotting-${R.submissionId.slice(0, 8)}.csv`, toCsv([
    ['row', 'record_id', 'cps_code', 'job_title', 'level', 'match_pct', 'band', 'level_distance', 'flags', 'status'],
    ...R.results.map(r => [r.row, r.id, r.cpsCode, r.title, r.levelId, r.matchPct, r.band, r.levelDistance ?? '', r.flags.join('|'), r.status]),
    ...R.unresolved.map(u => [u.row, '', '', u.title, '', '', '', '', u.reason, 'unresolved'])]));
}
