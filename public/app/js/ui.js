/* Shared client helpers: API client, escaping, formatting, toast, session state. */

export const state = {
  meta: null,
  levels: [],
  levelIndex: {},
  questions: [],
  get adminToken() { return sessionStorage.getItem('cps.admin') || ''; },
  set adminToken(v) { v ? sessionStorage.setItem('cps.admin', v) : sessionStorage.removeItem('cps.admin'); },
  // incumbents the org committed this session → feed the report
  get myIncumbents() { try { return JSON.parse(localStorage.getItem('cps.myIncumbents') || '[]'); } catch { return []; } },
  set myIncumbents(v) { localStorage.setItem('cps.myIncumbents', JSON.stringify(v)); },
};

export async function api(path, { method = 'GET', body, admin = false, raw, contentType } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (raw) headers['Content-Type'] = contentType || 'application/octet-stream';
  if (admin && state.adminToken) headers.Authorization = 'Bearer ' + state.adminToken;
  const res = await fetch('/api/v1' + path, { method, headers, body: raw || (body !== undefined ? JSON.stringify(body) : undefined) });
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (!res.ok) {
    const err = new Error(data?.error || res.statusText);
    err.status = res.status; err.details = data?.details;
    throw err;
  }
  return data;
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ESC[c]);

/** Tagged template that escapes interpolations unless wrapped with raw(). */
export function html(strings, ...vals) {
  return strings.reduce((out, s, i) => {
    if (i === 0) return s;
    const v = vals[i - 1];
    const str = v && v.__raw ? v.s : Array.isArray(v) ? v.map(x => (x && x.__raw ? x.s : esc(x))).join('') : esc(v);
    return out + str + s;
  }, '');
}
export const raw = s => ({ __raw: true, s: String(s) });
export const h = (strings, ...vals) => raw(html(strings, ...vals));

export const fmt = n => n == null || isNaN(n) ? '—' : Math.round(n).toLocaleString('en-US');
export const fmtK = n => n == null ? '—' : n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(Math.round(n));
export const pct = n => n == null ? '—' : (n * 100).toFixed(0) + '%';

export function bandPill(band) {
  return band === 'auto' ? h`<span class="pill g">≥75% · good match</span>`
    : band === 'review' ? h`<span class="pill y">60–74% · review</span>`
    : h`<span class="pill r">&lt;60% · leveling-first</span>`;
}
export function statusPill(s) {
  const c = { accepted: 'g', published: 'b', pending: 'y', quarantined: 'r', erased: 'n' }[s] || 'n';
  return h`<span class="pill ${c}">${s === 'pending' ? 'review queue' : s}</span>`;
}
export const gatesHtml = gates => h`<div class="gates">${gates.map(g => h`<span class="gate ${g.ok ? 'ok' : 'no'}">${g.ok ? '✓' : '✕'} ${g.n}</span>`)}</div>`;

let toastTimer;
export function toast(msgHtml, ms = 4200) {
  const t = document.getElementById('toast');
  t.innerHTML = msgHtml;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
export const toastErr = e => toast(html`<b>Error</b> — ${e.message}${e.details ? ' · ' + JSON.stringify(e.details) : ''}`, 6000);

export function header(eyebrow, title, sub) {
  return html`<div class="head"><div class="eyebrow">${eyebrow}</div><h1 class="h-title">${title}</h1>${sub ? h`<p class="h-sub">${sub}</p>` : ''}</div>`;
}

export function download(filename, content, type = 'text/csv;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function toCsv(rows) {
  const e = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return rows.map(r => r.map(e).join(',')).join('\n');
}

/** Lazy-load SheetJS for XLSX export/import; resolves null if offline. */
let xlsxP;
export function loadXlsx() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  xlsxP ||= new Promise(ok => {
    const s = document.createElement('script');
    s.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
    s.onload = () => ok(window.XLSX); s.onerror = () => { xlsxP = null; ok(null); };
    document.head.append(s);
  });
  return xlsxP;
}

export const levelOptions = (sel, filter = () => true) =>
  state.levels.filter(filter).map(l => h`<option value="${l.id}" ${l.id === sel ? 'selected' : ''}>${l.id} — ${l.name}</option>`);
