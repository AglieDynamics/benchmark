/**
 * HTTP layer: static site + SPA + /api/v1 (docs/API_SPEC.yaml). Zero deps.
 *
 *  /                 marketing landing (public/site/index.html)
 *  /survey           survey invitation + registration (posts to the API)
 *  /app/…            the Benchmark Module web app (SPA)
 *  /mvp              the original single-file reference MVP (kept for parity)
 *  /api/v1/…         backend
 */
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { join, extname, normalize, resolve } from 'node:path';
import { timingSafeEqual, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { engine, data, jobByCode } from './reference.js';
import { uuid } from './db.js';
import * as S from './services.js';
import { createPlatformClient } from './platform.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };

/* Fixed public paths → files (cleanUrls behaviour of the original Vercel site). */
const STATIC = {
  '/': 'public/site/index.html', '/index.html': 'public/site/index.html',
  '/survey': 'public/site/survey.html', '/survey.html': 'public/site/survey.html',
  '/mvp': 'public/site/mvp.html', '/mvp.html': 'public/site/mvp.html',
  '/og-image.png': 'public/site/og-image.png', '/favicon.ico': 'public/app/logo.png', '/og-image.jpg': 'public/site/og-image.jpg',
  '/robots.txt': 'public/site/robots.txt', '/sitemap.xml': 'public/site/sitemap.xml',
  '/downloads/CPS_Job_Catalog_v1.0.xlsx': 'public/site/CPS_Job_Catalog_v1.0.xlsx',
  '/downloads/org-upload-template.csv': 'data/org-upload-template.csv',
  '/downloads/demo-org-upload.csv': 'data/demo-org-upload.csv',
  '/api/v1/openapi.yaml': 'docs/API_SPEC.yaml',
  '/lib/cps-engine.js': 'src/cps-engine.js',
  '/lib/cps-interop.js': 'interop/cps-interop.js',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

export function createApp({ db, adminToken, evidenceDir, log = () => {}, platform: platformCfg = {} }) {
  const platform = createPlatformClient(db, platformCfg);
  const tokenHash = createHash('sha256').update(adminToken).digest();
  const isAdmin = req => {
    const m = /^Bearer\s+(.+)$/.exec(req.headers.authorization || '');
    return !!m && timingSafeEqual(createHash('sha256').update(m[1]).digest(), tokenHash);
  };
  const requireAdmin = (req, action, target) => {
    if (!isAdmin(req)) throw new S.HttpError(401, 'admin token required');
    db.prepare('INSERT INTO access_log (actor, action, target) VALUES (?,?,?)').run('admin', action, target || null);
    return 'admin';
  };

  /* --------------------------- routes --------------------------- */
  const routes = [];
  const on = (method, path, fn) => {
    const keys = [];
    const re = new RegExp('^' + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
    routes.push({ method, re, keys, fn });
  };

  on('GET', '/health', () => ({ ok: true, catalogVersion: data.catalog.catalogVersion }));
  on('GET', '/meta', () => S.meta(db));

  // catalog
  on('GET', '/catalog/jobs', ({ q }) => {
    const term = (q.q || '').toLowerCase().trim();
    const v = q.version || data.catalog.catalogVersion;
    if (v !== data.catalog.catalogVersion) throw new S.HttpError(404, `catalog version ${v} not available`);
    return engine.catalog.filter(j =>
      (!q.module || j.mod === q.module) && (!q.function || j.fn === q.function) &&
      (!q.stream || j.lvl[0] === q.stream) && (!q.level || j.lvl === q.level) &&
      (!term || `${j.code} ${j.title} ${j.fn} ${j.area} ${j.desc}`.toLowerCase().includes(term)));
  });
  on('GET', '/catalog/jobs/:code', ({ p }) => {
    const j = jobByCode[decodeURIComponent(p.code)];
    if (!j) throw new S.HttpError(404, 'job not found');
    const family = j.code.replace(/\.[A-Z]\d$/, '.');
    return { ...j, family: engine.catalog.filter(x => x.code.startsWith(family)).map(x => ({ code: x.code, title: x.title, lvl: x.lvl })) };
  });
  on('GET', '/catalog/levels', () => engine.levels);
  on('GET', '/catalog/questions', () => data.questions.factors);
  on('GET', '/catalog/modules', () => data.catalog.modules);

  // slotting
  on('POST', '/slotting/match', ({ body }) => S.match(body.description, body.titleHint, body.topN));
  on('POST', '/slotting/match-batch', ({ body }) => {
    if (!Array.isArray(body.items) || body.items.length > 5000) throw new S.HttpError(400, 'items[] required (max 5000)');
    return body.items.map(it => {
      const desc = String(it.description || '');
      if (desc.trim().length < 30) return { error: 'description under 30 characters' };
      const sys = String(it.level_system || 'cps').toLowerCase();
      const declared = it.level ? engine.rosettaToCps(sys, String(it.level).trim()) : null;
      const matches = engine.match(desc, it.title || '', 3);
      return { declared, matches, levelDistance: declared ? engine.levelDistance(matches[0].job.lvl, declared) : null };
    });
  });
  on('POST', '/slotting/level', ({ body }) => S.deriveLevel(body.answers));

  // collection
  on('POST', '/submissions/individual', ({ body }) => [201, S.submitIndividual(db, body)]);
  on('POST', '/submissions/org', ({ body }) => [201, S.submitOrg(db, body)]);
  on('POST', '/submissions/:id/evidence', async ({ p, raw, req }) => {
    if (!raw?.length) throw new S.HttpError(400, 'file body required');
    const okType = /^(application\/pdf|image\/(png|jpeg)|multipart\/form-data)/.test(req.headers['content-type'] || '');
    if (!okType) throw new S.HttpError(415, 'evidence must be PDF, PNG or JPEG');
    const ref = `evidence/${uuid()}`;
    await mkdir(evidenceDir, { recursive: true });
    await writeFile(join(evidenceDir, ref.split('/')[1]), raw);
    return [202, S.attachEvidence(db, p.id, ref)];
  });

  // review & admin
  on('GET', '/review-queue', ({ req }) => (requireAdmin(req, 'read-review-queue'), S.reviewQueue(db)));
  on('POST', '/review-queue/:id/resolve', ({ req, p, body }) => S.resolveReview(db, p.id, body, requireAdmin(req, 'resolve', p.id)));
  on('GET', '/records', ({ req, q }) => (requireAdmin(req, 'list-records'), S.listRecords(db, q)));
  on('GET', '/records/:id', ({ req, p }) => (requireAdmin(req, 'read-record', p.id), S.getRecord(db, p.id)));
  on('POST', '/records/:id/evidence/verify', ({ req, p, body }) => S.verifyEvidence(db, p.id, body, requireAdmin(req, 'verify-evidence', p.id)));
  on('DELETE', '/records/:id/subject', ({ req, p }) => S.eraseSubject(db, p.id, requireAdmin(req, 'erase', p.id)));
  on('GET', '/cycles', () => S.meta(db).cycles);
  on('POST', '/cycles/:id/publish', ({ req, p }) => S.publishCycle(db, p.id, requireAdmin(req, 'publish', p.id)));
  on('GET', '/admin/check', ({ req }) => (requireAdmin(req, 'login'), { ok: true }));
  on('GET', '/admin/access-log', ({ req }) => (requireAdmin(req, 'read-access-log'),
    db.prepare('SELECT * FROM access_log ORDER BY id DESC LIMIT 200').all()));

  // platform integration (Send to platform) — published aggregates only
  on('GET', '/platform/status', ({ req }) => (requireAdmin(req, 'platform-status'), platform.status()));
  on('GET', '/platform/export/:cycleId', ({ req, p }) => (requireAdmin(req, 'platform-export', p.cycleId), platform.buildBundle(p.cycleId)));
  on('POST', '/platform/sync/:cycleId', ({ req, p, body }) =>
    platform.send(p.cycleId, { actor: requireAdmin(req, 'platform-sync', p.cycleId), allowSynthetic: body.allowSynthetic === true }));

  // market & reports
  on('GET', '/market/cells', ({ q }) => S.listCells(db, q));
  on('POST', '/reports/feedback', ({ body }) => S.feedbackReport(db, body));
  on('GET', '/demo/company', () => data.company);

  // rosetta
  on('GET', '/rosetta/convert', ({ q }) => {
    if (!q.system || q.level == null) throw new S.HttpError(400, 'system and level are required');
    if (!data.rosetta.systems[q.system]) throw new S.HttpError(400, `unknown system '${q.system}'`);
    const cps = engine.rosettaToCps(q.system, q.level);
    if (!cps) throw new S.HttpError(404, `no CPS level for ${q.system} '${q.level}'`);
    return { cpsLevel: cps, spine: engine.levelIndex[cps].spine, name: engine.levelIndex[cps].name,
      readAcross: engine.rosettaFromCps(cps), indicative: '±1 level', attribution: data.rosetta.source };
  });
  on('GET', '/rosetta/table', () => ({ systems: data.rosetta.systems, rows: data.rosetta.readAcross, attribution: data.rosetta.source }));

  // survey registrations (public site form)
  on('POST', '/survey/registrations', ({ body }) => [201, S.registerSurvey(db, body)]);
  on('GET', '/survey/registrations', ({ req }) => (requireAdmin(req, 'read-registrations'),
    db.prepare('SELECT * FROM survey_registrations ORDER BY created_at DESC').all()));

  /* --------------------------- handler --------------------------- */
  const send = (res, status, body, headers = {}) => {
    const isBuf = Buffer.isBuffer(body);
    const payload = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(status, { ...SECURITY_HEADERS,
      'Content-Type': isBuf || typeof body === 'string' ? headers['Content-Type'] || 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
      ...headers });
    res.end(payload);
  };

  const readBody = req => new Promise((ok, fail) => {
    const chunks = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > 10 * 1024 * 1024) { fail(new S.HttpError(413, 'payload too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', fail);
  });

  async function serveFile(res, rel, cache = 'no-cache') {
    const abs = resolve(ROOT, rel);
    if (!abs.startsWith(ROOT)) return false;
    try {
      const st = await stat(abs); if (!st.isFile()) return false;
      send(res, 200, await readFile(abs), { 'Content-Type': MIME[extname(abs)] || 'application/octet-stream', 'Cache-Control': cache });
      return true;
    } catch { return false; }
  }

  return createServer(async (req, res) => {
    const t0 = Date.now();
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    try {
      if (path.startsWith('/api/v1/') && path !== '/api/v1/openapi.yaml') {
        const sub = path.slice(7);
        const route = routes.find(r => r.method === req.method && r.re.test(sub));
        if (!route) {
          const any = routes.some(r => r.re.test(sub));
          throw new S.HttpError(any ? 405 : 404, any ? 'method not allowed' : 'not found');
        }
        const m = route.re.exec(sub);
        const p = Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
        let body = {}, raw = null;
        if (req.method === 'POST' || req.method === 'PUT') {
          raw = await readBody(req);
          if ((req.headers['content-type'] || '').startsWith('application/json')) {
            try { body = raw.length ? JSON.parse(raw) : {}; } catch { throw new S.HttpError(400, 'invalid JSON'); }
          }
        }
        let out = await route.fn({ req, p, q: Object.fromEntries(url.searchParams), body, raw });
        let status = 200;
        if (Array.isArray(out) && typeof out[0] === 'number' && out.length === 2) [status, out] = out;
        send(res, status, out, { 'Cache-Control': 'no-store' });
      } else if (STATIC[path]) {
        await serveFile(res, STATIC[path]) || send(res, 404, 'Not found');
      } else if (path === '/app' ) {
        send(res, 301, '', { Location: '/app/' });
      } else if (path.startsWith('/app/')) {
        const rel = normalize(path.slice(5)).replace(/^(\.\.[/\\])+/, '');
        const served = rel && rel !== '.' && extname(rel) ? await serveFile(res, join('public/app', rel)) : false;
        if (!served) {
          if (extname(rel)) send(res, 404, 'Not found');
          else await serveFile(res, 'public/app/index.html');
        }
      } else if (/^\/data\/[\w.-]+\.(json|csv)$/.test(path)) {
        await serveFile(res, path.slice(1), 'public, max-age=3600') || send(res, 404, 'Not found');
      } else {
        send(res, 404, 'Not found');
      }
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) console.error(e);
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'internal error' : e.message, ...(e.details ? { details: e.details } : {}) });
    } finally {
      log(`${req.method} ${path} ${res.statusCode} ${Date.now() - t0}ms`);
    }
  });
}
