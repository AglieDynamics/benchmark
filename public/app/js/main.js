import { state, api, esc, toastErr } from './ui.js';
import overview from './views/overview.js';
import catalog from './views/catalog.js';
import slot from './views/slot.js';
import workbench from './views/workbench.js';
import report from './views/report.js';
import market from './views/market.js';
import rosetta from './views/rosetta.js';
import admin from './views/admin.js';

const VIEWS = { '': overview, catalog, slot, workbench, report, market, rosetta, admin };
const el = document.getElementById('view');

export async function refreshMeta() {
  state.meta = await api('/meta');
  document.getElementById('footMeta').textContent =
    `catalog v${state.meta.catalogVersion} · ${state.meta.jobs} jobs · open cycle ${state.meta.openCycle} · matcher ${state.meta.matcherVersion}`;
  const n = state.meta.recordCounts.pending || 0;
  const b = document.getElementById('queueBadge');
  b.textContent = n; b.hidden = !n;
}

let current = 0;
async function route() {
  const [name, ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  const view = VIEWS[name] || overview;
  const token = ++current;
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('active', a.dataset.v === (name || 'overview')));
  document.getElementById('tabs').classList.remove('open');
  el.innerHTML = '<div class="loading">Loading…</div>';
  try {
    await view(el, rest.map(decodeURIComponent), () => token === current);
  } catch (e) {
    if (token !== current) return;
    el.innerHTML = `<div class="card empty">Something went wrong: ${esc(e.message)}</div>`;
    toastErr(e);
  }
  if (token === current) { window.scrollTo(0, 0); el.focus({ preventScroll: true }); }
}

async function boot() {
  document.getElementById('burger').onclick = () => document.getElementById('tabs').classList.toggle('open');
  const [levels, questions] = await Promise.all([api('/catalog/levels'), api('/catalog/questions'), refreshMeta()]);
  state.levels = levels;
  state.levelIndex = Object.fromEntries(levels.map(l => [l.id, l]));
  state.questions = questions;
  addEventListener('hashchange', route);
  route();
}
boot().catch(e => { el.innerHTML = `<div class="card empty">Could not reach the API: ${esc(e.message)}</div>`; });
