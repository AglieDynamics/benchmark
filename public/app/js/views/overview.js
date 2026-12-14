import { state, html, h, fmt } from '../ui.js';

export default async function overview(el) {
  const m = state.meta;
  const c = m.recordCounts;
  const published = m.cycles.filter(x => x.status === 'published');
  el.innerHTML = html`
  <section class="hero">
    <div class="eyebrow" style="color:var(--cyan)">Benchmark Collection &amp; Job Slotting</div>
    <h1>Two doors in. One benchmark out.</h1>
    <p>Organizations upload payroll in bulk; individuals slot one job in five steps. Every record resolves to one CPS code,
      passes the two-test gate (content match ≥75% + six-factor leveling), and joins the published cut only at cycle publication.</p>
    <div class="flex">
      <a class="btn btn-p" href="#/slot">Slot a job →</a>
      <a class="btn btn-ghost" href="#/workbench">Upload organization data</a>
      <a class="btn btn-ghost" href="#/report">See a benchmark report</a>
    </div>
  </section>

  <div class="grid4" style="margin-top:20px">
    <div class="kpi"><div class="big">${m.jobs}</div><div class="lbl">Benchmark jobs · catalog v${m.catalogVersion}</div></div>
    <div class="kpi"><div class="big">${Object.keys(m.modules).length}</div><div class="lbl">Job modules</div></div>
    <div class="kpi"><div class="big">${state.levels.length}</div><div class="lbl">Career levels (E/M/P/S)</div></div>
    <div class="kpi"><div class="big">${m.openCycle}</div><div class="lbl">Open collection cycle</div></div>
  </div>

  <div class="grid2" style="margin-top:18px">
    <a class="card door" href="#/workbench">
      <div class="k">Door 1 · Organizations · T1</div>
      <h3>Org workbench</h3>
      <p class="note">Paste or upload a CSV/XLSX in any leveling methodology — Radford, Hay, Mercer IPE, WTW GGS, gradar or CPS.
        The engine slots every row, converts declared levels through the Rosetta Stone and checks they agree.</p>
    </a>
    <a class="card door" href="#/slot">
      <div class="k">Door 2 · Individuals · T2 / T3</div>
      <h3>Slot a job in five steps</h3>
      <p class="note">Describe the role (title is irrelevant), pick the catalog job covering ≥75% of it, answer six leveling factors,
        add pay, then verify with a payslip (T2) or attest (T3, Market Pulse only).</p>
    </a>
  </div>

  <div class="grid3" style="margin-top:18px">
    <div class="card">
      <h3>Pipeline · ${m.openCycle}</h3>
      <table class="t"><tbody>
        <tr><td>Accepted (awaiting publication)</td><td class="num"><b>${fmt(c.accepted || 0)}</b></td></tr>
        <tr><td>In review queue</td><td class="num"><b>${fmt(c.pending || 0)}</b></td></tr>
        <tr><td>Quarantined</td><td class="num"><b>${fmt(c.quarantined || 0)}</b></td></tr>
        <tr><td>Published (all cycles)</td><td class="num"><b>${fmt(c.published || 0)}</b></td></tr>
      </tbody></table>
    </div>
    <div class="card">
      <h3>Published cycles</h3>
      ${published.length ? h`<table class="t"><tbody>${published.map(p => h`<tr><td><b>${p.id}</b> ${p.synthetic ? h`<span class="pill y">synthetic demo</span>` : ''}</td><td class="note">aged to ${p.agedTo}</td></tr>`)}</tbody></table>`
        : h`<p class="note">None yet.</p>`}
      <p class="note" style="margin-top:10px"><a href="#/market">Market values →</a></p>
    </div>
    <div class="card">
      <h3>The rules, briefly</h3>
      <ul class="note" style="padding-left:18px">
        <li>≥75% auto · 60–74% review · &lt;60% leveling-first</li>
        <li>Level agreement within 2 spine steps</li>
        <li>Record lens ≥5 orgs &amp; ≥10 incumbents, 25% dominance cap</li>
        <li>Pulse lens ≥15 individuals; never blended</li>
        <li>Quarantine, never silent deletion</li>
      </ul>
    </div>
  </div>`;
}
