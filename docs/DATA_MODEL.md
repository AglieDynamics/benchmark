# CPS Benchmark Module — Data Model

Three stores, separated exactly as the Ranges Designer separates provider
data: **raw submissions → normalized records → published cuts**. Postgres DDL
below is a starting point; adjust naming to house style. JSON seed data in
`/data` maps 1-to-1 onto the reference tables.

```
┌────────────┐   ┌──────────────┐   ┌──────────────┐
│ catalog_*  │←──│ submissions  │──→│ records      │──→ aggregation ──→ published_cells
│ (versioned)│   │ (raw, immut.)│   │ (normalized) │        │
└────────────┘   └──────┬───────┘   └──────┬───────┘   trust ledger (evidence, decisions)
                        │  gates           │ provenance
```

## Reference tables (seeded from /data)

```sql
CREATE TABLE catalog_versions (
  id            text PRIMARY KEY,            -- '1.0'
  released_at   date NOT NULL,
  notes         text
);

CREATE TABLE levels (                        -- data/levels.v1.0.json
  id            text PRIMARY KEY,            -- 'P4'
  stream        char(1) NOT NULL CHECK (stream IN ('E','M','P','T','S')),
  name          text NOT NULL,
  spine         int  NOT NULL                -- GGS-aligned spine grade
);

CREATE TABLE catalog_jobs (                  -- data/catalog.v1.0.json .jobs[]
  code            text NOT NULL,             -- 'CPS-TEL.NE.RFPO.P4'
  catalog_version text NOT NULL REFERENCES catalog_versions(id),
  title           text NOT NULL,
  module          text NOT NULL,             -- 'TEL'
  function        text NOT NULL,             -- display name
  area            text NOT NULL,
  level_id        text NOT NULL REFERENCES levels(id),
  description     text NOT NULL,             -- the match basis
  PRIMARY KEY (code, catalog_version)
);

CREATE TABLE rosetta (                       -- data/rosetta.v1.0.json .readAcross[]
  cps_level  text PRIMARY KEY REFERENCES levels(id),
  radford    text, tcm text, ipe text, ggs text, hay text, gradar text
  -- a new methodology = a new column keyed to the spine
);
```

## Collection

```sql
CREATE TABLE participants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('organization','individual')),
  name        text NOT NULL,                 -- org name; individuals pseudonymised
  country     text,
  sector      text,
  size_band   text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE submissions (                   -- RAW, immutable
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id uuid NOT NULL REFERENCES participants(id),
  cycle_id      text NOT NULL,               -- 'Q1-2027'
  channel       text NOT NULL CHECK (channel IN ('workbench','api','wizard')),
  payload       jsonb NOT NULL,              -- exactly as received
  received_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE records (                       -- NORMALIZED, one per incumbent/row
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id   uuid NOT NULL REFERENCES submissions(id),
  -- slot
  cps_code        text NOT NULL,
  catalog_version text NOT NULL DEFAULT '1.0',
  level_id        text NOT NULL REFERENCES levels(id),
  match_pct       int,                       -- content-test score
  match_band      text CHECK (match_band IN ('auto','review','leveling')),
  matcher_version text,
  derived_level   text REFERENCES levels(id),-- leveling-test output (wizard)
  declared_system text,                      -- 'ggs', 'hay', … (workbench)
  declared_level  text,
  level_distance  int,                       -- spine steps, matched vs derived/declared
  reviewer_id     uuid,                      -- set when a human resolved the slot
  -- pay (annualised; aging applied at aggregation)
  currency        text NOT NULL DEFAULT 'USD',
  fx_date         date,
  effective_date  date NOT NULL,
  base_annual     numeric NOT NULL CHECK (base_annual > 0),
  bonus_target_pct numeric,
  bonus_actual    numeric,
  equity_annual   numeric,                   -- incl. token value; valuation date pinned
  token_pay_pct   numeric,                   -- stablecoin/token share of pay
  -- context
  country         text NOT NULL,
  city_tier       text, remote_status text, sector text, size_band text,
  -- provenance
  trust_tier      text NOT NULL CHECK (trust_tier IN ('T1','T2','T3')),
  status          text NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','accepted','quarantined','published','erased')),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE gate_results (
  record_id  uuid NOT NULL REFERENCES records(id),
  gate       text NOT NULL,                  -- 'Schema','Plausibility',…
  ok         boolean NOT NULL,
  detail     jsonb,
  run_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (record_id, gate, run_at)
);
```

## Trust ledger (PII isolated here — field-level encryption, GDPR erasure)

```sql
CREATE TABLE trust_ledger (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_id    uuid NOT NULL REFERENCES records(id),
  subject_pii  bytea,                        -- encrypted identity blob (T2/T3)
  evidence_ref text,                         -- object-store key: payslip/contract
  verified_by  uuid, verified_at timestamptz,
  decision_log jsonb NOT NULL DEFAULT '[]'   -- immutable append: every slot/gate decision
);
-- Erasure: delete trust_ledger row + set records.status='erased';
-- aggregates survive because records are pseudonymised.
```

## Publication

```sql
CREATE TABLE published_cells (               -- demo shape: data/demo-market.json
  cycle_id        text NOT NULL,
  lens            text NOT NULL CHECK (lens IN ('record','pulse')),
  catalog_version text NOT NULL,
  aged_to         date NOT NULL,
  -- cell key (demo uses level only; production adds the rest)
  level_id        text NOT NULL REFERENCES levels(id),
  cps_code        text,                      -- NULL = level-wide cut
  country         text, sector text, size_band text,
  aggregate       text NOT NULL CHECK (aggregate IN ('base','tcc','tdc')),
  -- stats
  p10 numeric, p25 numeric, p50 numeric, p75 numeric, p90 numeric, avg numeric,
  n_companies   int NOT NULL DEFAULT 0,
  n_incumbents  int NOT NULL,
  suppressed    boolean NOT NULL DEFAULT false,
  rolled_up_to  text,                        -- taxonomy layer served instead, if suppressed
  published_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (cycle_id, lens, aggregate, level_id,
               COALESCE(cps_code,''), COALESCE(country,''), COALESCE(sector,''), COALESCE(size_band,''))
);
```

## Invariants the app must enforce

1. `records.status = 'published'` only via cycle publication, never directly.
2. A record with `level_distance > 2` cannot reach `accepted` without `reviewer_id`.
3. `lens='record'` cells require T1/T2 source records only; `pulse` cells T2/T3.
4. Suppression (minimum samples, dominance cap) computed at publication time
   and stored on the cell — the API serves what is stored, it never re-decides.
5. Raw `submissions.payload` is immutable; corrections create new records.
```
