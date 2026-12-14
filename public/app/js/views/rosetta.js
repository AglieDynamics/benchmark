import { state, api, html, h, header } from '../ui.js';

export default async function rosetta(el, _, alive) {
  const t = await api('/rosetta/table');
  if (!alive()) return;
  const sys = Object.entries(t.systems).filter(([k]) => k !== 'cps');
  el.innerHTML = header('Methodology interop', 'The Rosetta Stone',
    'CPS is Aon-aligned natively. Levels declared in Radford, Aon Hewitt TCM, Mercer IPE, WTW GGS, Korn Ferry Hay or gradar convert to the CPS spine — exact label first, nearest numeric otherwise. Read-across is indicative at ±1 level: it routes data to the right cell; it does not replace job evaluation.')
    + html`
    <div class="card"><h3>Convert a level</h3><div class="fgrid">
      <div><label class="f" for="sys">Methodology</label><select class="input" id="sys">${sys.map(([k, v]) => h`<option value="${k}" ${k === 'hay' ? 'selected' : ''}>${v.label}</option>`)}</select></div>
      <div><label class="f" for="lvl">Level — type it, or pick from the list</label>
        <input class="input" id="lvl" list="lvlList" value="17" autocomplete="off" spellcheck="false"><datalist id="lvlList"></datalist></div>
      <div style="align-self:end"><button class="btn btn-p" id="go" type="button">Convert →</button></div>
    </div><div id="res" style="margin-top:14px"></div></div>
    <div class="card" style="margin-top:16px"><h3>Full read-across</h3>
      <p class="note" style="margin-bottom:10px">Click any value to load it into the converter.</p>
      <div class="scroll"><table class="t">
      <thead><tr><th>CPS</th><th>Spine</th>${sys.map(([, v]) => h`<th>${v.label}</th>`)}</tr></thead>
      <tbody>${t.rows.map(r => h`<tr data-cps="${r.cps}"><td><span class="pill b">${r.cps}</span> <span class="note">${state.levelIndex[r.cps]?.name}</span></td><td>${state.levelIndex[r.cps]?.spine}</td>
        ${sys.map(([k, v]) => h`<td class="mono note"><a href="#" data-sys="${k}" data-val="${r[v.key]}">${r[v.key]}</a></td>`)}</tr>`)}</tbody></table></div>
      <p class="note" style="margin-top:10px">Derived from ${t.attribution}.</p></div>`;
  const $sys = el.querySelector('#sys'), $lvl = el.querySelector('#lvl'), $res = el.querySelector('#res');
  const fillList = () => {
    const key = t.systems[$sys.value].key;
    const vals = [...new Set(t.rows.map(r => String(r[key])))];
    el.querySelector('#lvlList').innerHTML = vals.map(v => html`<option value="${v}"></option>`).join('');
    $lvl.placeholder = 'e.g. ' + vals[Math.floor(vals.length / 2)];
  };
  let seq = 0;
  const go = async () => {
    const level = $lvl.value.trim(), my = ++seq;
    if (!level) { $res.innerHTML = '<span class="note">Enter a level.</span>'; return; }
    try {
      const r = await api(`/rosetta/convert?system=${$sys.value}&level=${encodeURIComponent(level)}`);
      if (my !== seq) return;
      const row = r.readAcross;
      $res.innerHTML = html`<div class="result flash">
        <div class="flex"><span class="note">${t.systems[$sys.value].label} <b>${level}</b> →</span>
          <span class="pill b" style="font-size:15px">${r.cpsLevel}</span><b>${r.name}</b>
          <span class="note">spine ${r.spine} · indicative ${r.indicative}</span></div>
        <div class="grid3" style="margin-top:12px;gap:8px">${sys.map(([k, v]) => h`<div class="ra ${k === $sys.value ? 'on' : ''}"><span class="note">${v.label}</span><b class="mono">${row[v.key]}</b></div>`)}</div></div>`;
      el.querySelectorAll('tr[data-cps]').forEach(tr => tr.classList.toggle('hl', tr.dataset.cps === r.cpsLevel));
    } catch (e) {
      if (my !== seq) return;
      $res.innerHTML = html`<span class="pill r">No match</span> <span class="note">${e.message}. Pick a value from the list or the table below.</span>`;
    }
  };
  let timer;
  $lvl.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(go, 250); });
  $lvl.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  $sys.addEventListener('change', () => { fillList(); $lvl.value = ''; $lvl.focus(); $res.innerHTML = '<span class="note">Enter or pick a level.</span>'; });
  el.querySelector('#go').addEventListener('click', async e => {
    clearTimeout(timer); e.target.disabled = true; e.target.textContent = 'Converting…';
    await go();
    e.target.disabled = false; e.target.textContent = 'Convert →';
  });
  el.querySelectorAll('a[data-sys]').forEach(a => a.addEventListener('click', e => {
    e.preventDefault(); $sys.value = a.dataset.sys; fillList(); $lvl.value = a.dataset.val; go();
    $lvl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }));
  fillList();
  go();
}
