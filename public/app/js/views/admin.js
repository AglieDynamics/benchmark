/* Admin console: review queue, quarantine, records pipeline, evidence, cycle publication, survey registrations. */
import { state, api, html, h, header, fmt, bandPill, statusPill, gatesHtml, toast, toastErr, download, toCsv } from '../ui.js';
import { refreshMeta } from '../main.js';

const A = { tab: 'queue' };

export default async function admin(el) {
  if (!state.adminToken) return login(el);
  try { await api('/admin/check', { admin: true }); } catch { state.adminToken = ''; return login(el); }
  render(el);
}

function login(el) {
  el.innerHTML = header('Restricted', 'Admin console', 'Reviewer and administrator access: review queue, quarantine, evidence verification and cycle publication. Every action is written to the access log.')
    + `<form class="card" style="max-width:520px" id="loginForm" autocomplete="on">
      <input type="text" name="username" value="admin" autocomplete="username" hidden>
      <label class="f" for="tok">Admin token</label>
      <div class="flex" style="flex-wrap:nowrap"><input class="input" id="tok" name="password" type="password" autocomplete="current-password" spellcheck="false" autocapitalize="off" required>
        <button class="btn" type="button" id="show" aria-label="Show token">Show</button></div>
      <div id="err" class="banner warn" style="margin-top:12px" hidden></div>
      <div class="flex" style="margin-top:14px"><span class="note">The value of <span class="mono">ADMIN_TOKEN</span> in your host’s environment settings (Render → Environment).</span>
        <span class="spacer"></span><button class="btn btn-p" id="go" type="submit">Sign in</button></div></form>`;
  const tok = el.querySelector('#tok'), err = el.querySelector('#err'), btn = el.querySelector('#go');
  const fail = msg => { err.innerHTML = msg; err.hidden = false; };
  el.querySelector('#show').onclick = e => {
    const hidden = tok.type === 'password';
    tok.type = hidden ? 'text' : 'password'; e.target.textContent = hidden ? 'Hide' : 'Show';
  };
  const go = async ev => {
    ev?.preventDefault();
    // tolerate copy-paste artefacts: whitespace, quotes, a pasted "ADMIN_TOKEN=" or "Bearer " prefix
    const value = tok.value.trim().replace(/^ADMIN_TOKEN\s*=\s*/i, '').replace(/^Bearer\s+/i, '').replace(/^["'`]|["'`]$/g, '').trim();
    if (!value) return fail('Enter the admin token.');
    err.hidden = true; btn.disabled = true; btn.textContent = 'Checking…';
    state.adminToken = value;
    try { await api('/admin/check', { admin: true }); render(el); }
    catch (e) {
      state.adminToken = '';
      fail(e.status === 401
        ? '<b>Token not accepted.</b> It must match <span class="mono">ADMIN_TOKEN</span> exactly — copy it from Render → your service → Environment (click the eye icon).'
        : `<b>Could not reach the server</b> (${e.status || 'network error'}). Check the service is running, then try again.`);
      btn.disabled = false; btn.textContent = 'Sign in'; tok.select();
    }
  };
  el.querySelector('#loginForm').onsubmit = go;
  tok.focus();
}

async function render(el) {
  const tabs = [['queue', 'Review queue'], ['quarantine', 'Quarantine'], ['records', 'All records'], ['cycles', 'Cycles & platform'], ['survey', 'Survey registrations'], ['log', 'Access log']];
  el.innerHTML = header('Restricted', 'Admin console', '')
    + html`<div class="subtabs">${tabs.map(([k, l]) => h`<button data-t="${k}" class="${A.tab === k ? 'on' : ''}">${l}</button>`)}
      <span class="spacer"></span><button class="btn btn-sm" id="out">Sign out</button></div><div id="pane"><div class="loading">Loading…</div></div>`;
  el.querySelectorAll('.subtabs button[data-t]').forEach(b => b.onclick = () => { A.tab = b.dataset.t; render(el); });
  el.querySelector('#out').onclick = () => { state.adminToken = ''; login(el); };
  const pane = el.querySelector('#pane');
  try {
    await ({ queue: () => queue(pane, el, 'pending'), quarantine: () => queue(pane, el, 'quarantined'), records, cycles: () => cycles(pane, el), survey, log })[A.tab](pane);
  } catch (e) { pane.innerHTML = html`<div class="card empty">${e.message}</div>`; }
}

async function queue(pane, el, status) {
  const recs = await api('/records?status=' + status, { admin: true });
  if (!recs.length) { pane.innerHTML = `<div class="card empty">${status === 'pending' ? 'Review queue is empty.' : 'Nothing in quarantine.'}</div>`; return; }
  pane.innerHTML = html`<p class="note" style="margin-bottom:12px">${status === 'pending'
    ? 'Records in the 60–74% band, leveling-first, or with level flags. Confirm the slot, re-slot to an alternative, or reject.'
    : 'Records that failed a plausibility/statistical gate. Release (named override, logged) or keep quarantined.'}</p>
    ${recs.map(r => h`<div class="card" style="margin-bottom:14px" data-id="${r.id}">
      <div class="flex"><b>${r.title || r.jobTitle}</b><span class="note">${r.source?.kind === 'organization' ? r.source.name : 'Individual'} · ${r.tier} · ${r.country} · ${r.cycleId}</span>
        <span class="spacer"></span>${statusPill(r.status)}</div>
      <div class="flex" style="margin-top:8px">${bandPill(r.band)} <span class="note">Base ${fmt(r.baseAnnual)} USD</span>
        ${r.derivedLevel ? h`<span class="note">· derived ${r.derivedLevel}</span>` : ''}
        ${r.declaredLevel ? h`<span class="note">· declared ${r.declaredSystem} ${r.declaredLevel}</span>` : ''}
        ${r.levelDistance != null ? h`<span class="pill ${r.levelDistance <= 2 ? 'g' : 'r'}">${r.levelDistance} spine steps</span>` : ''}
        ${r.flags.map(f => h`<span class="pill y">${f}</span>`)}</div>
      <div style="margin-top:8px">${gatesHtml(r.gates)}</div>
      <div class="grid3" style="margin-top:12px">${(r.candidates.length ? r.candidates : [{ code: r.cpsCode, title: r.jobTitle, lvl: r.levelId, pct: r.matchPct, band: r.band }]).map(c => h`
        <label class="opt" style="margin:0"><input type="radio" name="c-${r.id}" value="${c.code}" ${c.code === r.cpsCode ? 'checked' : ''}>
          <b>${c.title}</b> <span class="pill b">${c.lvl}</span><div class="note mono">${c.code} · ${c.pct}%</div></label>`)}</div>
      <div class="flex" style="margin-top:12px"><input class="input" style="flex:1;min-width:200px" placeholder="Reviewer note (stored in the trust ledger)" data-note>
        <button class="btn btn-danger" data-act="reject">${status === 'quarantined' ? 'Keep quarantined' : 'Reject'}</button>
        <button class="btn btn-p" data-act="accept">${status === 'quarantined' ? 'Release & accept' : 'Confirm slot'}</button></div>
    </div>`)}`;
  pane.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => {
    const card = b.closest('[data-id]'), id = card.dataset.id;
    const action = b.dataset.act;
    if (status === 'quarantined' && action === 'reject') return toast('Kept in quarantine.');
    try {
      const r = await api(`/review-queue/${id}/resolve`, { method: 'POST', admin: true, body: {
        action, cpsCode: card.querySelector(`input[name="c-${id}"]:checked`)?.value, note: card.querySelector('[data-note]').value.trim() || undefined } });
      toast(html`<b>${r.cpsCode}</b> → ${r.status}`);
      await refreshMeta(); render(el);
    } catch (e) { toastErr(e); }
  });
}

async function records(pane) {
  const recs = await api('/records', { admin: true });
  pane.innerHTML = html`<div class="card"><div class="flex" style="margin-bottom:10px"><span class="note">${recs.length} most recent records</span><span class="spacer"></span><button class="btn btn-sm" id="csv">Export CSV</button></div>
    <div class="scroll" style="max-height:70vh"><table class="t"><thead><tr><th>Created</th><th>Title / slot</th><th>Source</th><th>Tier</th><th class="num">Base</th><th>Gates</th><th>Evidence</th><th>Status</th><th></th></tr></thead>
    <tbody>${recs.map(r => h`<tr data-id="${r.id}"><td class="note">${r.createdAt.slice(0, 16).replace('T', ' ')}<br>${r.cycleId}</td>
      <td><b>${r.title || r.jobTitle}</b><div><span class="code">${r.cpsCode}</span> ${r.matchPct}%</div></td>
      <td class="note">${r.source?.kind === 'organization' ? r.source.name : 'individual'}</td><td>${r.tier}</td><td class="num">${fmt(r.baseAnnual)}</td>
      <td>${gatesHtml(r.gates)}</td>
      <td>${r.evidenceStatus ? h`<span class="pill ${r.evidenceStatus === 'verified' ? 'g' : r.evidenceStatus === 'rejected' ? 'r' : 'y'}">${r.evidenceStatus}</span>
        ${r.evidenceStatus === 'queued' ? h`<div style="margin-top:4px"><button class="btn btn-sm" data-ev="verified">Verify</button> <button class="btn btn-sm btn-danger" data-ev="rejected">Reject</button></div>` : ''}` : '—'}</td>
      <td>${statusPill(r.status)}</td>
      <td>${r.status !== 'erased' ? h`<button class="btn btn-sm btn-danger" data-erase>Erase subject</button>` : ''}</td></tr>`)}</tbody></table></div></div>`;
  pane.querySelector('#csv').onclick = () => download('cps-records.csv', toCsv([['id', 'created', 'cycle', 'title', 'cps_code', 'level', 'match_pct', 'band', 'tier', 'base_annual', 'country', 'status'],
    ...recs.map(r => [r.id, r.createdAt, r.cycleId, r.title || '', r.cpsCode, r.levelId, r.matchPct, r.band, r.tier, r.baseAnnual, r.country, r.status])]));
  pane.querySelectorAll('[data-ev]').forEach(b => b.onclick = async () => {
    try { await api(`/records/${b.closest('tr').dataset.id}/evidence/verify`, { method: 'POST', admin: true, body: { decision: b.dataset.ev } }); toast('Evidence ' + b.dataset.ev); records(pane); }
    catch (e) { toastErr(e); }
  });
  pane.querySelectorAll('[data-erase]').forEach(b => b.onclick = async () => {
    if (!confirm('Erase this subject’s identity and evidence (GDPR)? The pseudonymised record remains for aggregates. This cannot be undone.')) return;
    try { await api(`/records/${b.closest('tr').dataset.id}/subject`, { method: 'DELETE', admin: true }); toast('Subject erased.'); records(pane); }
    catch (e) { toastErr(e); }
  });
}

async function cycles(pane, el) {
  await refreshMeta();
  const m = state.meta, c = m.recordCounts;
  const ps = await api('/platform/status', { admin: true });
  const last = id => ps.syncs.find(x => x.cycleId === id);
  pane.innerHTML = html`
  <div class="card" style="margin-bottom:18px">
    <div class="flex"><h3 style="margin:0">CryptoPayScale platform</h3>
      ${ps.configured ? h`<span class="pill g">connected · ${ps.ingestHost}</span>` : h`<span class="pill n">not connected</span>`}
      <span class="spacer"></span><a class="btn btn-sm" href="https://www.cryptopayscale.io/app" target="_blank" rel="noopener">Open the platform ↗</a></div>
    <p class="note" style="margin-top:8px">“Send to platform” pushes a published cycle’s <b>aggregated market cells</b> (both lenses, base / TCC / TDC) to the platform as a signed bundle.
      Individual records, employer names and suppressed cells never leave the module. Re-sending a cycle replaces it on the platform.</p>
    ${ps.configured ? '' : h`<div class="banner info" style="margin-top:10px">To connect, set <span class="mono">PLATFORM_INGEST_URL</span> and <span class="mono">PLATFORM_SHARED_SECRET</span>
      in the server environment (Render → Environment). Until then you can download a cycle’s bundle as JSON.</div>`}
  </div>
  <div class="grid2">
    <div class="card"><h3>Open cycle · ${m.openCycle}</h3>
      <p class="note">Publishing ages accepted records to the cycle date, aggregates each lens separately, applies the minimum-sample and 25% dominance rules,
        rolls thin code cells up Focus → Area → Function → Level, marks records published and opens the next cycle. Pending and quarantined records stay out.</p>
      <table class="t" style="margin-top:12px"><tbody><tr><td>Accepted, ready to publish</td><td class="num"><b>${c.accepted || 0}</b></td></tr>
        <tr><td>Still in review</td><td class="num">${c.pending || 0}</td></tr><tr><td>Quarantined</td><td class="num">${c.quarantined || 0}</td></tr></tbody></table>
      <div class="flex" style="margin-top:14px"><span class="spacer"></span><button class="btn btn-p" id="pub">Publish ${m.openCycle} →</button></div>
      <div id="pubres"></div></div>
    <div class="card"><h3>All cycles</h3><div class="scroll"><table class="t"><thead><tr><th>Cycle</th><th>Status</th><th>Platform</th><th></th></tr></thead>
      <tbody>${m.cycles.map(x => { const l = last(x.id); return h`<tr data-cycle="${x.id}" data-synthetic="${x.synthetic ? 1 : 0}">
        <td><b>${x.id}</b> ${x.synthetic ? h`<span class="pill y">synthetic</span>` : ''}<div class="note">aged to ${x.agedTo}</div></td>
        <td><span class="pill ${x.status === 'open' ? 'y' : 'g'}">${x.status}</span><div class="note">${x.publishedAt?.slice(0, 16).replace('T', ' ') || ''}</div></td>
        <td>${l ? h`<span class="pill ${l.status === 'sent' ? 'g' : 'r'}" title="${l.detail || ''}">${l.status}</span><div class="note">${l.at.slice(0, 16).replace('T', ' ')}</div>` : h`<span class="note">—</span>`}</td>
        <td style="white-space:nowrap">${x.status === 'published' ? h`<button class="btn btn-sm btn-p" data-send ${ps.configured && x.liveCells ? '' : 'disabled'}>Send to platform</button>
          <button class="btn btn-sm" data-json ${x.liveCells ? '' : 'disabled'}>JSON</button>` : ''}</td></tr>`; })}</tbody></table></div>
      ${ps.syncs.length ? h`<details style="margin-top:12px"><summary class="note">Send history (${ps.syncs.length})</summary><table class="t"><tbody>${ps.syncs.map(x => h`<tr>
        <td class="note">${x.at.slice(0, 16).replace('T', ' ')}</td><td><b>${x.cycleId}</b></td><td><span class="pill ${x.status === 'sent' ? 'g' : 'r'}">${x.status}</span></td>
        <td class="note">${x.dashboards} dashboards · ${x.detail || ''}</td></tr>`)}</tbody></table></details>` : ''}</div></div>`;
  pane.querySelectorAll('[data-send]').forEach(b => b.onclick = async () => {
    const tr = b.closest('tr'), id = tr.dataset.cycle, synthetic = tr.dataset.synthetic === '1';
    if (!confirm(synthetic
      ? `${id} is the SYNTHETIC demo market. Send it to the platform as test data (it is flagged synthetic in the bundle)?`
      : `Send the published market cells of ${id} to the CryptoPayScale platform? If the platform already has ${id}, it is replaced.`)) return;
    b.disabled = true; b.textContent = 'Sending…';
    try {
      const r = await api(`/platform/sync/${id}`, { method: 'POST', admin: true, body: { allowSynthetic: synthetic } });
      toast(r.status === 'sent' ? html`<b>${id} sent to the platform</b> — ${r.dashboards} dashboards delivered.` : html`<b>Send failed</b> — ${r.detail}`, 7000);
    } catch (e) { toastErr(e); }
    render(el);
  });
  pane.querySelectorAll('[data-json]').forEach(b => b.onclick = async () => {
    const id = b.closest('tr').dataset.cycle;
    try { download(`cps-platform-bundle-${id}.json`, JSON.stringify(await api(`/platform/export/${id}`, { admin: true }), null, 1), 'application/json'); }
    catch (e) { toastErr(e); }
  });
  pane.querySelector('#pub').onclick = async () => {
    if (!confirm(`Publish ${m.openCycle}? Records join the published cut and the cycle closes. This cannot be undone.`)) return;
    try {
      const r = await api(`/cycles/${m.openCycle}/publish`, { method: 'POST', admin: true });
      toast(html`<b>${r.cycleId} published</b> — ${r.published} cells live, ${r.suppressed} suppressed. Next open: ${r.nextOpenCycle}.`, 7000);
      await refreshMeta(); render(el);
    } catch (e) { toastErr(e); }
  };
}

async function survey(pane) {
  const rows = await api('/survey/registrations', { admin: true });
  pane.innerHTML = html`<div class="card"><div class="flex" style="margin-bottom:10px"><span class="note">${rows.length} registrations from the survey page</span><span class="spacer"></span>
    <button class="btn btn-sm" id="csv" ${rows.length ? '' : 'disabled'}>Export CSV</button></div>
    ${rows.length ? h`<div class="scroll"><table class="t"><thead><tr><th>Received</th><th>Name</th><th>Title</th><th>Email</th><th>Organization</th><th>Country</th><th>Industry</th><th>Headcount</th><th>Cycle</th></tr></thead>
    <tbody>${rows.map(r => h`<tr><td class="note">${r.created_at.slice(0, 16).replace('T', ' ')}</td><td>${r.first_name} ${r.last_name}</td><td>${r.job_title}</td><td>${r.email}</td><td>${r.organization}</td><td>${r.country}</td><td>${r.industry}</td><td>${r.headcount}</td><td class="note">${r.cycle}</td></tr>`)}</tbody></table></div>`
      : h`<div class="empty">No registrations yet.</div>`}</div>`;
  pane.querySelector('#csv').onclick = () => download('survey-registrations.csv', toCsv([Object.keys(rows[0]), ...rows.map(Object.values)]));
}

async function log(pane) {
  const rows = await api('/admin/access-log', { admin: true });
  pane.innerHTML = html`<div class="card"><div class="scroll" style="max-height:70vh"><table class="t"><thead><tr><th>At</th><th>Actor</th><th>Action</th><th>Target</th></tr></thead>
    <tbody>${rows.map(r => h`<tr><td class="note">${r.at.replace('T', ' ').slice(0, 19)}</td><td>${r.actor}</td><td>${r.action}</td><td class="mono note">${r.target || ''}</td></tr>`)}</tbody></table></div></div>`;
}
