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
  document.getElementById('sideCycle').textContent = state.meta.openCycle;
  document.getElementById('sideCatalog').textContent = 'v' + state.meta.catalogVersion + ' · ' + state.meta.jobs + ' jobs';
}

const side = document.getElementById('side'), scrim = document.getElementById('scrim');
const setMenu = open => { side.classList.toggle('open', open); scrim.classList.toggle('show', open); document.body.classList.toggle('menu-open', open); };

let current = 0;
async function route() {
  const [name, ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  const view = VIEWS[name] || overview;
  const token = ++current;
  document.querySelectorAll('#tabs a').forEach(a => {
    const on = a.dataset.v === (VIEWS[name] ? name || 'overview' : 'overview');
    a.classList.toggle('active', on);
    on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  });
  setMenu(false);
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
  document.getElementById('burger').onclick = () => setMenu(true);
  document.getElementById('sideClose').onclick = () => setMenu(false);
  scrim.onclick = () => setMenu(false);
  addEventListener('keydown', e => { if (e.key === 'Escape') setMenu(false); });
  const [levels, questions] = await Promise.all([api('/catalog/levels'), api('/catalog/questions'), refreshMeta()]);
  state.levels = levels;
  state.levelIndex = Object.fromEntries(levels.map(l => [l.id, l]));
  state.questions = questions;
  addEventListener('hashchange', route);
  route();
}
boot().catch(e => { el.innerHTML = `<div class="card empty">Could not reach the API: ${esc(e.message)}</div>`; });
