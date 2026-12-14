import { state, api, html, h, header, toastErr } from '../ui.js';

export default async function rosetta(el, _, alive) {
  const t = await api('/rosetta/table');
  if (!alive()) return;
  const sys = Object.entries(t.systems).filter(([k]) => k !== 'cps');
  el.innerHTML = header('Methodology interop', 'The Rosetta Stone',
    'CPS is Aon-aligned natively. Levels declared in Radford, Aon Hewitt TCM, Mercer IPE, WTW GGS, Korn Ferry Hay or gradar convert to the CPS spine — exact label first, nearest numeric otherwise. Read-across is indicative at ±1 level: it routes data to the right cell; it does not replace job evaluation.')
    + html`
    <div class="card"><h3>Convert a level</h3><div class="fgrid">
      <div><label class="f" for="sys">Methodology</label><select class="input" id="sys">${sys.map(([k, v]) => h`<option value="${k}" ${k === 'hay' ? 'selected' : ''}>${v.label}</option>`)}</select></div>
      <div><label class="f" for="lvl">Level</label><input class="input" id="lvl" placeholder="e.g. 17" value="17"></div>
      <div style="align-self:end"><button class="btn btn-p" id="go">Convert →</button></div>
    </div><div id="res" style="margin-top:14px"></div></div>
    <div class="card" style="margin-top:16px"><h3>Full read-across</h3><div class="scroll"><table class="t">
      <thead><tr><th>CPS</th><th>Spine</th>${sys.map(([, v]) => h`<th>${v.label}</th>`)}</tr></thead>
      <tbody>${t.rows.map(r => h`<tr><td><span class="pill b">${r.cps}</span> <span class="note">${state.levelIndex[r.cps]?.name}</span></td><td>${state.levelIndex[r.cps]?.spine}</td>
        ${sys.map(([, v]) => h`<td class="mono note">${r[v.key]}</td>`)}</tr>`)}</tbody></table></div>
      <p class="note" style="margin-top:10px">Derived from ${t.attribution}.</p></div>`;
  const go = async () => {
    try {
      const r = await api(`/rosetta/convert?system=${el.querySelector('#sys').value}&level=${encodeURIComponent(el.querySelector('#lvl').value)}`);
      el.querySelector('#res').innerHTML = html`<div class="flex"><span class="note">→ CPS level</span><span class="pill b" style="font-size:14px">${r.cpsLevel}</span>
        <b>${r.name}</b><span class="note">spine ${r.spine} · indicative ${r.indicative}</span></div>`;
    } catch (e) { el.querySelector('#res').innerHTML = html`<span class="pill r">${e.message}</span>`; if (e.status !== 404) toastErr(e); }
  };
  el.querySelector('#go').onclick = go;
  el.querySelector('#lvl').onkeydown = e => e.key === 'Enter' && go();
  go();
}
