/**
 * Persistence — SQLite via Node's built-in node:sqlite (Node ≥ 22.13).
 * Schema follows docs/DATA_MODEL.md (Postgres DDL adapted to SQLite):
 * reference tables → submissions (raw, immutable) → records (normalized)
 * → gate_results / trust_ledger → published_cells.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { data } from './reference.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS catalog_versions (
  id TEXT PRIMARY KEY, released_at TEXT NOT NULL, notes TEXT);

CREATE TABLE IF NOT EXISTS levels (
  id TEXT PRIMARY KEY,
  stream TEXT NOT NULL CHECK (stream IN ('E','M','P','T','S')),
  name TEXT NOT NULL, spine INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS catalog_jobs (
  code TEXT NOT NULL,
  catalog_version TEXT NOT NULL REFERENCES catalog_versions(id),
  title TEXT NOT NULL, module TEXT NOT NULL, function TEXT NOT NULL, area TEXT NOT NULL,
  level_id TEXT NOT NULL REFERENCES levels(id),
  description TEXT NOT NULL,
  PRIMARY KEY (code, catalog_version));

CREATE TABLE IF NOT EXISTS rosetta (
  cps_level TEXT PRIMARY KEY REFERENCES levels(id),
  radford TEXT, tcm TEXT, ipe TEXT, ggs TEXT, hay TEXT, gradar TEXT);

CREATE TABLE IF NOT EXISTS cycles (
  id TEXT PRIMARY KEY,                 -- 'Q1-2027'
  aged_to TEXT NOT NULL,               -- common date all cash is aged to
  status TEXT NOT NULL CHECK (status IN ('open','published')),
  synthetic INTEGER NOT NULL DEFAULT 0,
  published_at TEXT);

CREATE TABLE IF NOT EXISTS participants (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('organization','individual')),
  name TEXT NOT NULL, country TEXT, sector TEXT, size_band TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  participant_id TEXT NOT NULL REFERENCES participants(id),
  cycle_id TEXT NOT NULL REFERENCES cycles(id),
  channel TEXT NOT NULL CHECK (channel IN ('workbench','api','wizard')),
  payload TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE TRIGGER IF NOT EXISTS submissions_immutable BEFORE UPDATE ON submissions
  BEGIN SELECT RAISE(ABORT, 'submissions are immutable'); END;

CREATE TABLE IF NOT EXISTS records (
  id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL REFERENCES submissions(id),
  participant_id TEXT NOT NULL REFERENCES participants(id),
  cycle_id TEXT NOT NULL REFERENCES cycles(id),
  title TEXT,
  cps_code TEXT NOT NULL,
  catalog_version TEXT NOT NULL DEFAULT '1.0',
  level_id TEXT NOT NULL REFERENCES levels(id),
  match_pct INTEGER,
  match_band TEXT CHECK (match_band IN ('auto','review','leveling')),
  matcher_version TEXT,
  candidates TEXT,                     -- JSON top-3 alternatives (review evidence)
  derived_level TEXT REFERENCES levels(id),
  declared_system TEXT, declared_level TEXT,
  level_distance INTEGER,
  flags TEXT NOT NULL DEFAULT '[]',    -- JSON: e.g. ["level-review"]
  reviewer_id TEXT, review_note TEXT, reviewed_at TEXT,
  currency TEXT NOT NULL DEFAULT 'USD',
  fx_date TEXT,
  effective_date TEXT NOT NULL,
  base_annual REAL NOT NULL CHECK (base_annual > 0),
  bonus_target_pct REAL, bonus_actual REAL, equity_annual REAL, token_pay_pct REAL,
  country TEXT NOT NULL,
  city_tier TEXT, remote_status TEXT, sector TEXT, size_band TEXT,
  trust_tier TEXT NOT NULL CHECK (trust_tier IN ('T1','T2','T3')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','accepted','quarantined','published','erased')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));
CREATE INDEX IF NOT EXISTS records_status ON records(status, cycle_id);

CREATE TABLE IF NOT EXISTS gate_results (
  record_id TEXT NOT NULL REFERENCES records(id),
  gate TEXT NOT NULL, ok INTEGER NOT NULL, detail TEXT,
  run_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (record_id, gate, run_at));

CREATE TABLE IF NOT EXISTS trust_ledger (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL UNIQUE REFERENCES records(id),
  subject_pii BLOB,                    -- AES-256-GCM encrypted identity blob
  evidence_ref TEXT,                   -- storage key of payslip/contract
  evidence_status TEXT CHECK (evidence_status IN ('queued','verified','rejected')),
  verified_by TEXT, verified_at TEXT,
  decision_log TEXT NOT NULL DEFAULT '[]');

CREATE TABLE IF NOT EXISTS published_cells (
  cycle_id TEXT NOT NULL,
  lens TEXT NOT NULL CHECK (lens IN ('record','pulse')),
  catalog_version TEXT NOT NULL,
  aged_to TEXT NOT NULL,
  level_id TEXT NOT NULL REFERENCES levels(id),
  cps_code TEXT NOT NULL DEFAULT '',   -- '' = level-wide cut
  country TEXT NOT NULL DEFAULT '', sector TEXT NOT NULL DEFAULT '', size_band TEXT NOT NULL DEFAULT '',
  aggregate TEXT NOT NULL CHECK (aggregate IN ('base','tcc','tdc')),
  p10 REAL, p25 REAL, p50 REAL, p75 REAL, p90 REAL, avg REAL, min REAL, max REAL,
  n_companies INTEGER NOT NULL DEFAULT 0,
  n_incumbents INTEGER NOT NULL,
  suppressed INTEGER NOT NULL DEFAULT 0,
  suppression_reason TEXT,
  rolled_up_to TEXT,
  synthetic INTEGER NOT NULL DEFAULT 0,
  published_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (cycle_id, lens, aggregate, level_id, cps_code, country, sector, size_band));

CREATE TABLE IF NOT EXISTS survey_registrations (
  id TEXT PRIMARY KEY,
  first_name TEXT NOT NULL, last_name TEXT NOT NULL, job_title TEXT NOT NULL,
  email TEXT NOT NULL, organization TEXT NOT NULL, country TEXT NOT NULL,
  industry TEXT NOT NULL, headcount TEXT NOT NULL, cycle TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')));

CREATE TABLE IF NOT EXISTS access_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  actor TEXT, action TEXT NOT NULL, target TEXT);
`;

export const uuid = () => randomUUID();

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  seed(db);
  return db;
}

/** Run fn inside a transaction. */
export function tx(db, fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

export const getSetting = (db, k) => db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value ?? null;
export const setSetting = (db, k, v) =>
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));

/* ------------------------------ seed ---------------------------------- */
const DEMO_CYCLE = 'Q4-2026';
const OPEN_CYCLE = 'Q1-2027';

function seed(db) {
  if (db.prepare('SELECT COUNT(*) n FROM catalog_versions').get().n) return;
  const { catalog, levels, rosetta, market } = data;
  tx(db, () => {
    db.prepare('INSERT INTO catalog_versions VALUES (?,?,?)').run(catalog.catalogVersion, '2026-12-01', `${catalog.jobs.length} jobs`);
    const insL = db.prepare('INSERT INTO levels VALUES (?,?,?,?)');
    for (const l of levels.levels) insL.run(l.id, l.stream, l.name, l.spine);
    const insJ = db.prepare('INSERT INTO catalog_jobs VALUES (?,?,?,?,?,?,?,?)');
    for (const j of catalog.jobs) insJ.run(j.code, catalog.catalogVersion, j.title, j.mod, j.fn, j.area, j.lvl, j.desc);
    const insR = db.prepare('INSERT INTO rosetta VALUES (?,?,?,?,?,?,?)');
    for (const r of rosetta.readAcross) insR.run(r.cps, String(r.rad), String(r.tcm), String(r.ipe), String(r.ggs), String(r.hay), String(r.gradar));

    // Reference cycle: the synthetic demo market, published on both lenses.
    db.prepare('INSERT INTO cycles VALUES (?,?,?,?,?)').run(DEMO_CYCLE, catalog.agedTo, 'published', 1, new Date().toISOString());
    db.prepare('INSERT INTO cycles VALUES (?,?,?,?,NULL)').run(OPEN_CYCLE, '2027-03-31', 'open', 0);
    const insC = db.prepare(`INSERT INTO published_cells
      (cycle_id,lens,catalog_version,aged_to,level_id,aggregate,p10,p25,p50,p75,p90,avg,n_companies,n_incumbents,synthetic)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`);
    for (const [lvl, aggs] of Object.entries(market.cells)) {
      for (const [agg, m] of Object.entries(aggs)) {
        insC.run(DEMO_CYCLE, 'record', catalog.catalogVersion, catalog.agedTo, lvl, agg, m.p10, m.p25, m.p50, m.p75, m.p90, m.avg, m.nco, m.ninc);
        // Pulse lens (demo only): individual-sourced, runs ~4.5% ahead — same shaping as the reference MVP.
        const f = 1.045, R = Math.round;
        insC.run(DEMO_CYCLE, 'pulse', catalog.catalogVersion, catalog.agedTo, lvl, agg,
          R(m.p10 * f), R(m.p25 * f), R(m.p50 * f), R(m.p75 * f * 1.01), R(m.p90 * f * 1.02), R(m.avg * f),
          0, Math.max(15, R(m.ninc * 0.35)));
      }
    }
    setSetting(db, 'open_cycle', OPEN_CYCLE);
    setSetting(db, 'reference_cycle', DEMO_CYCLE);
    setSetting(db, 'aging_rate_annual', '0.04');
  });
}
