/* Individual track — five steps: describe → match → level → pay → verify & submit. */
import { state, api, html, h, header, fmt, bandPill, gatesHtml, statusPill, toast, toastErr } from '../ui.js';
import { refreshMeta } from '../main.js';

const COUNTRIES = ['UAE', 'Saudi Arabia', 'Qatar', 'Bahrain', 'Kuwait', 'Oman', 'Egypt', 'United Kingdom', 'Germany', 'Switzerland',
  'Netherlands', 'France', 'Portugal', 'Estonia', 'United States', 'Canada', 'Singapore', 'Hong Kong', 'India', 'Australia', 'Other'];

const W = { step: 1, title: '', desc: '', matches: [], pick: null, answers: Array(6).fill(null), derived: null,
  base: '', bonus: '', equity: '', token: '', country: 'UAE', remote: 'onsite', tier: 'T2', email: '', result: null, file: null };

export default async function slot(el) {
  render(el);
}

function steps() {
  const names = ['Describe', 'Match', 'Level', 'Pay', 'Verify'];
  return h`<div class="steps">${names.map((n, i) => h`<span class="${W.step === i + 1 ? 'on' : W.step > i + 1 ? 'done' : ''}">${i + 1} · ${n}</span>`)}</div>`;
}

function render(el) {
  const body = [s1, s2, s3, s4, s5, done][W.step - 1](el);
  el.innerHTML = header('Individual track', 'Slot a job in five steps',
    'Describe what you actually do — the title is a hint, never the test. We find the catalog job that covers ≥75% of your role, verify the level with six factors, then benchmark your pay.')
    + (W.step <= 5 ? steps().s : '') + body.html;
  body.bind?.();
}

/* ---- step 1: describe ---- */
function s1(el) {
  return { html: html`<div class="card">
    <div class="field"><label class="f" for="t">Your job title (optional hint)</label><input class="input" id="t" value="${W.title}" placeholder="e.g. Blockchain Developer"></div>
    <div class="field"><label class="f" for="d">What you do — responsibilities, scope, who you work with (min. 30 characters)</label>
      <textarea class="input" id="d" placeholder="I design and build smart contracts in Solidity for our DeFi lending protocol, own gas optimization and upgradeability, lead remediation of audit findings and mentor two junior engineers.">${W.desc}</textarea>
      <div class="note" id="len"></div></div>
    <div class="flex" style="margin-top:16px"><span class="spacer"></span><button class="btn btn-p" id="go">Find my match →</button></div></div>`,
    bind() {
      const d = el.querySelector('#d'), len = el.querySelector('#len');
      const upd = () => { len.textContent = `${d.value.trim().length} characters`; };
      d.oninput = upd; upd();
      el.querySelector('#go').onclick = async () => {
        W.title = el.querySelector('#t').value.trim(); W.desc = d.value.trim();
        if (W.desc.length < 30) return toast('<b>Add more detail</b> — at least 30 characters describing the work.');
        try {
          W.matches = await api('/slotting/match', { method: 'POST', body: { description: W.desc, titleHint: W.title, topN: 5 } });
          W.pick = null;   // the user picks the job that covers ≥75% of their role (MVP behaviour)
          W.step = 2; render(el);
        } catch (e) { toastErr(e); }
      };
    } };
}

/* ---- step 2: match ---- */
function s2(el) {
  const top = W.matches[0];
  const low = top.band === 'leveling';
  return { html: html`
    ${low ? h`<div class="banner warn" style="margin-bottom:14px"><b>No strong content match (&lt;60%).</b> Leveling-first: answer the six factors next, then pick the closest job from the list or
      <a href="#" id="back1">add more detail</a> and re-score.</div>` : ''}
    <p class="note" style="margin-bottom:12px">Top candidates by description similarity. Pick the one that covers ≥75% of your job — title is irrelevant.</p>
    ${W.matches.map(m => h`<div class="match ${W.pick === m.job.code ? 'sel' : ''}" data-code="${m.job.code}" tabindex="0">
      <div class="top"><b>${m.job.title}</b><span class="code">${m.job.code}</span><span class="pct">${m.pct}%</span></div>
      <div class="flex note" style="margin-top:4px">${m.job.mod} · ${m.job.fn} · ${m.job.area}<span class="spacer"></span>${bandPill(m.band)}</div>
      <div class="bar"><i style="width:${m.pct}%"></i></div>
      <div class="note">${m.job.desc}</div>
      ${W.pick === m.job.code ? h`<p class="note" style="margin-top:8px;color:var(--ink)"><b>The 75% question:</b> does this describe at least three-quarters of your actual job?</p>` : ''}</div>`)}
    <div class="flex" style="margin-top:16px"><button class="btn" id="back">← Back</button><span class="spacer"></span>
      <button class="btn btn-p" id="go" ${W.pick ? '' : 'disabled'}>Confirm match → leveling check</button></div>`,
    bind() {
      el.querySelectorAll('.match').forEach(c => {
        const pick = () => { W.pick = c.dataset.code; render(el); };
        c.onclick = pick; c.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
      });
      el.querySelector('#back').onclick = () => { W.step = 1; render(el); };
      el.querySelector('#back1')?.addEventListener('click', e => { e.preventDefault(); W.step = 1; render(el); });
      el.querySelector('#go').onclick = () => { W.step = 3; render(el); };
    } };
}

/* ---- step 3: leveling questionnaire ---- */
function s3(el) {
  const job = W.matches.find(m => m.job.code === W.pick)?.job;
  return { html: html`<div class="card">
    <p class="note">Six factors place your role on the career grid. Your derived level must agree with
      ${job ? h`<span class="code">${job.code}</span> (level <b>${job.lvl}</b>)` : 'the slotted job'} within two spine steps — a wider gap goes to human review, it is not rejected.</p>
    ${state.questions.map((q, i) => h`<fieldset style="border:0;margin-top:18px"><legend><b>${i + 1}. ${q.f}</b></legend>
      ${q.opts.map(([label, v]) => h`<label class="opt"><input type="radio" name="q${i}" value="${v}" ${W.answers[i] === v ? 'checked' : ''}>${label}</label>`)}</fieldset>`)}
    <div class="flex" style="margin-top:18px"><button class="btn" id="back">← Back</button><span class="note" id="lv"></span><span class="spacer"></span>
      <button class="btn btn-p" id="go">Continue → pay</button></div></div>`,
    bind() {
      const lv = el.querySelector('#lv');
      const upd = async () => {
        if (W.answers.some(a => a == null)) { lv.textContent = `${W.answers.filter(a => a != null).length}/6 answered`; return; }
        const r = await api('/slotting/level', { method: 'POST', body: { answers: W.answers } });
        W.derived = r.level;
        const dist = job ? Math.abs(state.levelIndex[job.lvl].spine - r.spine) : 0;
        lv.innerHTML = html`Derived level <b>${r.level}</b> (spine ${r.spine}) · ${dist <= 2 ? h`<span class="pill g">agrees (${dist} steps)</span>` : h`<span class="pill r">${dist} steps — review</span>`}`;
      };
      el.querySelectorAll('input[type=radio]').forEach(r => r.onchange = () => { W.answers[+r.name.slice(1)] = +r.value; upd().catch(toastErr); });
      upd().catch(toastErr);
      el.querySelector('#back').onclick = () => { W.step = 2; render(el); };
      el.querySelector('#go').onclick = () => {
        if (W.answers.some(a => a == null)) return toast('<b>Answer all six factors</b> to continue.');
        W.step = 4; render(el);
      };
    } };
}

/* ---- step 4: pay ---- */
function s4(el) {
  return { html: html`<div class="card">
    <p class="note" style="margin-bottom:14px">Annual figures in <b>USD</b>. Equity includes token grants at their annualised value.</p>
    <div class="fgrid">
      <div><label class="f" for="base">Base salary (annual) *</label><input class="input" id="base" type="number" min="0" value="${W.base}"></div>
      <div><label class="f" for="bonus">Bonus (last actual)</label><input class="input" id="bonus" type="number" min="0" value="${W.bonus}"></div>
      <div><label class="f" for="equity">Equity / tokens (annualised)</label><input class="input" id="equity" type="number" min="0" value="${W.equity}"></div>
      <div><label class="f" for="token">Paid in stablecoin/token (% of cash)</label><input class="input" id="token" type="number" min="0" max="100" value="${W.token}"></div>
      <div><label class="f" for="country">Country *</label><select class="input" id="country">${COUNTRIES.map(c => h`<option ${c === W.country ? 'selected' : ''}>${c}</option>`)}</select></div>
      <div><label class="f" for="remote">Work model</label><select class="input" id="remote">
        ${[['onsite', 'On-site'], ['hybrid', 'Hybrid'], ['remote', 'Fully remote']].map(([v, l]) => h`<option value="${v}" ${v === W.remote ? 'selected' : ''}>${l}</option>`)}</select></div>
    </div>
    <div class="flex" style="margin-top:18px"><button class="btn" id="back">← Back</button><span class="spacer"></span><button class="btn btn-p" id="go">Continue → verify</button></div></div>`,
    bind() {
      const save = () => ['base', 'bonus', 'equity', 'token', 'country', 'remote'].forEach(k => W[k] = el.querySelector('#' + k).value);
      el.querySelector('#back').onclick = () => { save(); W.step = 3; render(el); };
      el.querySelector('#go').onclick = () => {
        save();
        if (!(+W.base > 0)) return toast('<b>Base salary is required</b> — annual, USD.');
        W.step = 5; render(el);
      };
    } };
}

/* ---- step 5: verify & submit ---- */
function s5(el) {
  return { html: html`<div class="card">
    <div class="grid2">
      <label class="opt"><input type="radio" name="tier" value="T2" ${W.tier === 'T2' ? 'checked' : ''}><b>Verify me (T2)</b>
        <div class="note">Upload a payslip, contract or offer letter (PDF/PNG/JPEG). Once verified, your record counts toward the Benchmark of Record.</div></label>
      <label class="opt"><input type="radio" name="tier" value="T3" ${W.tier === 'T3' ? 'checked' : ''}><b>Attest only (T3)</b>
        <div class="note">No documents. Feeds the Market Pulse lens only, after statistical corroboration.</div></label>
    </div>
    <div id="t2" style="margin-top:14px" ${W.tier === 'T2' ? '' : 'hidden'}>
      <div class="fgrid">
        <div><label class="f" for="file">Evidence document</label><input class="input" id="file" type="file" accept=".pdf,.png,.jpg,.jpeg"></div>
        <div><label class="f" for="email">Email for verification (encrypted in the trust ledger)</label><input class="input" id="email" type="email" value="${W.email}"></div>
      </div>
    </div>
    <p class="note" style="margin-top:14px">Identity and documents live only in the encrypted trust ledger. The benchmark store keeps a pseudonymised record;
      data is published only in aggregate, never below minimum sample sizes.</p>
    <div class="flex" style="margin-top:18px"><button class="btn" id="back">← Back</button><span class="spacer"></span><button class="btn btn-p" id="go">Submit to ${state.meta.openCycle} →</button></div></div>`,
    bind() {
      el.querySelectorAll('input[name=tier]').forEach(r => r.onchange = () => { W.tier = r.value; el.querySelector('#t2').hidden = W.tier !== 'T2'; });
      el.querySelector('#back').onclick = () => { W.step = 4; render(el); };
      el.querySelector('#go').onclick = async e => {
        e.target.disabled = true;
        try {
          W.email = el.querySelector('#email').value.trim();
          const file = el.querySelector('#file').files[0];
          const res = await api('/submissions/individual', { method: 'POST', body: {
            titleHint: W.title, description: W.desc, cpsCode: W.pick, answers: W.answers,
            baseAnnual: +W.base, bonusActual: W.bonus ? +W.bonus : null, equityAnnual: W.equity ? +W.equity : null,
            tokenPayPct: W.token ? +W.token : null, country: W.country, remoteStatus: W.remote, tier: W.tier,
            email: W.tier === 'T2' ? W.email || undefined : undefined } });
          if (W.tier === 'T2' && file) {
            await api(`/submissions/${res.submissionId}/evidence`, { method: 'POST', raw: file, contentType: file.type || 'application/pdf' });
            res.evidence = 'queued';
          }
          W.result = res; W.step = 6;
          refreshMeta().catch(() => {});
          render(el);
        } catch (err) { toastErr(err); e.target.disabled = false; }
      };
    } };
}

/* ---- result ---- */
function done(el) {
  const r = W.result;
  const lens = r.tier === 'T3' ? 'pulse' : 'record';
  const pay = (+W.base || 0) + (+W.bonus || 0);
  const pub = state.meta.cycles.filter(c => c.status === 'published');
  const cycle = (pub.filter(c => c.liveCells).at(-1) || pub.at(-1))?.id;
  const out = { html: html`
    <div class="card">
      <div class="flex"><h3 style="margin:0">Submitted to ${state.meta.openCycle}</h3>${statusPill(r.status)}</div>
      <div class="grid4" style="margin-top:14px">
        <div class="kpi"><div class="big" style="font-size:18px">${r.cpsCode}</div><div class="lbl">${r.title}</div></div>
        <div class="kpi"><div class="big">${r.matchPct}%</div><div class="lbl">Content match (server-scored)</div></div>
        <div class="kpi"><div class="big">${r.derivedLevel}</div><div class="lbl">Derived level · ${r.levelDistance} spine steps from ${r.levelId}</div></div>
        <div class="kpi"><div class="big">${r.tier}</div><div class="lbl">${r.tier === 'T2' ? (r.evidence ? 'Evidence queued for verification' : 'Upload evidence to reach Record status') : 'Market Pulse only'}</div></div>
      </div>
      <div style="margin-top:14px">${gatesHtml(r.gates)}</div>
      <p class="note" style="margin-top:10px">${r.status === 'accepted' ? 'Your record passed every gate and joins the published cut at cycle publication.'
        : r.status === 'pending' ? 'Your record is in the human review queue (match band or level agreement) — a reviewer confirms the slot.'
        : 'A plausibility/statistical gate flagged the figure. The record is quarantined with the named gate — not deleted — and a reviewer will look at it.'}</p>
    </div>
    <div class="card" style="margin-top:16px" id="pos"><div class="loading">Positioning against the market…</div></div>
    <div class="flex" style="margin-top:16px"><button class="btn btn-p" id="again">Slot another job</button></div>`,
    async bind() {
      el.querySelector('#again').onclick = () => { Object.assign(W, { step: 1, title: '', desc: '', matches: [], pick: null, answers: Array(6).fill(null), base: '', bonus: '', equity: '', token: '', result: null }); render(el); };
      try {
        const rep = await api('/reports/feedback', { method: 'POST', body: { cycleId: cycle, lens, aggregate: 'tcc', incumbents: [{ name: 'You', cpsCode: r.cpsCode, levelId: r.levelId, pay }] } });
        const row = rep.rows[0];
        el.querySelector('#pos').innerHTML = row.flag === 'no_market' ? '<p class="note">No published market cell for this level yet.</p>' : html`
          <h3>Your total cash vs the ${lens === 'record' ? 'Benchmark of Record' : 'Market Pulse'} · ${cycle}</h3>
          ${rep.meta.synthetic ? h`<div class="banner warn" style="margin-bottom:12px">Reference cycle ${cycle} is a synthetic demo market — figures illustrate the method.</div>` : ''}
          <div class="grid4">
            <div class="kpi"><div class="big">${fmt(row.pay)}</div><div class="lbl">Your total cash (USD)</div></div>
            <div class="kpi"><div class="big">${fmt(row.p50)}</div><div class="lbl">Market P50 · ${row.levelId}</div></div>
            <div class="kpi"><div class="big">${row.position}</div><div class="lbl">Market position</div></div>
            <div class="kpi"><div class="big">${row.compaP50.toFixed(2)}</div><div class="lbl">Compa-ratio (pay ÷ P50)</div></div>
          </div>
          <p class="note" style="margin-top:10px">P25 ${fmt(row.p25)} · P50 ${fmt(row.p50)} · P75 ${fmt(row.p75)} · cell sample ${row.cellSample.incumbents} incumbents</p>`;
      } catch (e) { el.querySelector('#pos').innerHTML = html`<p class="note">${e.message}</p>`; }
    } };
  return out;
}
