import { state, api, html, h, header, esc } from '../ui.js';

export default async function catalog(el, [code], alive) {
  if (code) return detail(el, code, alive);
  const jobs = await api('/catalog/jobs');
  if (!alive()) return;
  const mods = state.meta.modules;
  const fns = [...new Set(jobs.map(j => j.fn))].sort();
  el.innerHTML = html`
    ${{ __raw: true, s: header('Catalog v' + state.meta.catalogVersion, 'The catalog',
      `${jobs.length} benchmark jobs. Code format CPS-MMM.FF.AAFF.LL — Module · Function · Area+Focus · Stream-Level. Descriptions are the match basis; titles are only labels.`) }}
    <div class="card">
      <div class="fgrid">
        <div><label class="f" for="q">Search</label><input class="input" id="q" placeholder="title, code, keyword…"></div>
        <div><label class="f" for="mod">Module</label><select class="input" id="mod"><option value="">All modules</option>
          ${Object.entries(mods).map(([k, v]) => h`<option value="${k}">${k} — ${v}</option>`)}</select></div>
        <div><label class="f" for="fn">Function</label><select class="input" id="fn"><option value="">All functions</option>
          ${fns.map(f => h`<option>${f}</option>`)}</select></div>
        <div><label class="f" for="st">Stream</label><select class="input" id="st"><option value="">All streams</option>
          <option value="E">Executive</option><option value="M">Management</option><option value="P">Professional</option><option value="S">Support</option></select></div>
      </div>
      <div class="flex" style="margin-top:12px"><span class="note" id="count"></span><span class="spacer"></span>
        <a class="btn btn-sm" href="/downloads/CPS_Job_Catalog_v1.0.xlsx">Download catalog (XLSX)</a></div>
    </div>
    <div class="card" style="margin-top:16px"><div class="scroll" style="max-height:70vh">
      <table class="t"><thead><tr><th>Code</th><th>Title</th><th>Function · Area</th><th>Level</th></tr></thead><tbody id="rows"></tbody></table>
    </div></div>`;
  const $ = id => el.querySelector('#' + id);
  const render = () => {
    const q = $('q').value.toLowerCase().trim(), m = $('mod').value, f = $('fn').value, s = $('st').value;
    const list = jobs.filter(j => (!m || j.mod === m) && (!f || j.fn === f) && (!s || j.lvl[0] === s) &&
      (!q || `${j.code} ${j.title} ${j.area} ${j.desc}`.toLowerCase().includes(q)));
    $('count').textContent = `${list.length} of ${jobs.length} jobs`;
    $('rows').innerHTML = list.slice(0, 600).map(j => html`<tr>
      <td><a class="code" href="#/catalog/${encodeURIComponent(j.code)}">${j.code}</a></td>
      <td><b>${j.title}</b><div class="note">${j.desc.slice(0, 140)}${j.desc.length > 140 ? '…' : ''}</div></td>
      <td class="note">${j.fn}<br>${j.area}</td>
      <td><span class="pill b">${j.lvl}</span></td></tr>`).join('') || '<tr><td colspan="4" class="empty">No jobs match.</td></tr>';
  };
  ['q', 'mod', 'fn', 'st'].forEach(id => $(id).addEventListener('input', render));
  render();
}

async function detail(el, code, alive) {
  const j = await api('/catalog/jobs/' + encodeURIComponent(code));
  if (!alive()) return;
  const lvl = state.levelIndex[j.lvl];
  el.innerHTML = html`
    <p><a href="#/catalog">← Catalog</a></p>
    <div class="head" style="margin-top:10px"><div class="eyebrow">${state.meta.modules[j.mod] || j.mod} · ${j.fn}</div>
      <h1 class="h-title">${j.title}</h1><p class="h-sub"><span class="code">${j.code}</span> · ${j.area}</p></div>
    <div class="grid2">
      <div class="card"><h3>Job description (match basis)</h3><p>${j.desc}</p>
        <p class="note" style="margin-top:12px">Level <b>${j.lvl}</b> — ${lvl?.name} · spine ${lvl?.spine}</p>
        <div class="flex" style="margin-top:16px"><a class="btn btn-p" href="#/slot">Slot my job →</a>
          <a class="btn" href="#/market">Market values for ${j.lvl}</a></div></div>
      <div class="card"><h3>Career family</h3>
        <table class="t"><tbody>${j.family.map(f => h`<tr><td><span class="pill ${f.code === j.code ? 'b' : 'n'}">${f.lvl}</span></td>
          <td>${f.code === j.code ? h`<b>${f.title}</b>` : h`<a href="#/catalog/${encodeURIComponent(f.code)}">${f.title}</a>`}</td>
          <td class="note mono">${f.code}</td></tr>`)}</tbody></table></div>
    </div>`;
  void esc;
}
