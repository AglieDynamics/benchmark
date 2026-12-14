# CPS Benchmark Module — Business Rules

Authoritative rules for the web app. The constants live in `src/cps-engine.js`
(`MATCH_BANDS`, `TRUST_TIERS`, `PUBLICATION_RULES`) — change them there, not in UI code.
Full rationale: `docs/Module_Design.pdf`. End-user flows: `docs/User_Manual.pdf`.

## 1. The CPS code — one code per record

`CPS-MMM.FF.AAFF.LL` = Module · Function · Area+Focus · Stream-Level
(e.g. `CPS-TEL.NE.RFPO.P4`). A submission that cannot resolve to a CPS code is
**not yet data** — it parks in a resolution queue, never in the benchmark store.
Every published figure pins the **catalog version** it was computed on
(current: `1.0`, 502 jobs) so any historical cut can be reproduced exactly.

## 2. The two-test slotting gate

Every record passes **both** tests before acceptance:

**Test 1 — content match** (`createMatcher`): role description scored against
catalog descriptions, title-agnostic. Bands:

| Score | Band | Behaviour |
|---|---|---|
| ≥ 75% | `auto` | Auto-confirm, match rationale stored (Aon good-match rule) |
| 60–74% | `review` | Human review queue; top-3 candidates shown side by side |
| < 60% | `leveling` | Reverse flow: leveling questionnaire + function picker first, then re-score |

The MVP matcher is TF-IDF cosine. In production, swap in an embedding model
**behind the same interface and bands**; calibrate so that known-good matches
score ≥ 75. Store `matchPct`, engine version and (for review items) the
reviewer decision on the record — that is the audit evidence.

**Test 2 — leveling verification** (`deriveLevel`): six factors
(knowledge, complexity, discretion & impact, collaboration, supervision,
experience → `data/leveling-questions.v1.0.json`). The derived level must
agree with the slotted job's level within **2 spine steps**
(`levelDistance`); a wider gap flags the record for review — it does not
reject it.

## 3. Trust tiers & provenance

| Tier | Who | Evidence | May feed |
|---|---|---|---|
| T1 | Organization | Payroll-grade file under participation agreement | Record + Pulse |
| T2 | Individual | Document verified (payslip/contract/offer) + identity | Record + Pulse |
| T3 | Individual | Attested only; statistical corroboration against T1/T2 | Pulse only |

Provenance (tier, evidence refs, match evidence, effective date, catalog
version) travels with the record forever. T3 corroboration screens arm only
after T1/T2 baselines exist in a geography.

## 4. Validation pipeline (seven gates)

Intake → Schema → Plausibility → Statistical → Cross-source corroboration →
Trust-tier assignment → Benchmark store. Implemented in `runGates()`:

- **Schema**: level present, base > 0 (extend with country/currency checks).
- **Plausibility**: base within **0.3×–4×** of cell P50 (catches monthly-as-annual, wrong currency).
- **Statistical**: base within **0.75×P10 – 1.4×P90** of the cell. Failures
  **quarantine** (named gate + resolution path), never silently delete — a
  flagged outlier in a thin Web3 cell is sometimes tomorrow's market.
- **Level agreement**: ≤ 2 spine steps (see §2).
- Records join published cuts **only at cycle publication**, never mid-cycle.

## 5. Publication rules (two lenses, never blended)

| Rule | Benchmark of Record (T1+T2) | Market Pulse (T2+T3) |
|---|---|---|
| Minimum sample | ≥ 5 orgs AND ≥ 10 incumbents | ≥ 15 individuals |
| Dominance cap | No org > 25% of a cell, else suppress/widen | Employer never published |
| Weighting | Firm- and incumbent-weighted | Incumbent only |
| Statistics | Min–max, P25/P50/P75, median | P25/P50/P75 only |
| Labelling | Default everywhere | Always badged "Market Pulse" |

Thin cells **roll up** one taxonomy layer (Focus→Area→Function), labelled —
never interpolate and present as observed. Lens divergence in a cell is a
*finding* (market moving faster than the last cycle), surface it, don't average it.
All cash figures are **aged to the cycle's common date** before aggregation;
currency and FX date recorded per record.

## 6. Report mathematics (ICT format)

- **Compa-ratio** = pay ÷ cell P50.
- **Market position** = percentile the pay equals, linear interpolation
  between the cell's P10/P25/P50/P75/P90 marks (`positionOf`). `<P10` and `≥P90` capped.
- **Curves** = per-spine averages of cell stats, piecewise-linear between
  spine points (`curvePoints` + `interpolate`).
- **Simulation**: "raise market by x%" scales curve values; "raise salaries
  by y%" scales pay; position is computed as raised-pay vs raised-market.
- Flags: `below P25`, `in range`, `above P75`. KPI "cost to lift to P50" =
  Σ max(0, P50 − pay).

## 7. Rosetta Stone (methodology interop)

CPS is Aon-aligned natively. Declared levels in Radford / Aon Hewitt TCM /
Mercer IPE / WTW GGS / Korn Ferry Hay / gradar convert via
`rosettaToCps(system, level)` — exact label match first, nearest-numeric
fallback. Read-across is **indicative at ±1 level**: it routes data into the
right cell, it does not replace evaluation. A new methodology = one new column
keyed to the spine in `data/rosetta.v1.0.json` + an entry in `systems`.
Attribution required in UI/exports: *"Derived from Rosetta Stone QPM Edition
v2015.1 (CC BY, gradar/QPM), re-anchored to the CPS spine."*

## 8. Privacy & access (production requirements)

- Identity + evidence documents live in the Trust Ledger: field-level
  encryption, GDPR erasure path. Benchmark store holds **pseudonymised**
  records only, so aggregates survive lawful erasure.
- RBAC: employee-level pay → reward specialists; aggregates → leadership.
- Antitrust safe harbor: aggregated/anonymised publication, historical
  effective dates only, no forward-looking pay intentions between
  competitors, access logged.

## 9. Known MVP limitations (do differently in production)

- Demo market (`data/demo-market.json`) is **synthetic** — replace with real cycle cuts.
- TF-IDF matcher → embedding service (same interface/bands, see §2).
- `localStorage` store → real DB (see `DATA_MODEL.md`).
- T2 evidence upload is a stub — build verification workflow + storage.
- Demo market has one cell per level; production cells are
  (code × country × sector × size), with roll-up logic per §5.
