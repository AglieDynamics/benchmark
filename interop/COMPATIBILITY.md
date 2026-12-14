# Compatibility & Interop Test Report

Date: 2026-12-13 · Engine: src/cps-engine.js · Interop: interop/cps-interop.js
Suites: `node src/cps-engine.test.js` (21 ✓) · `node interop/cps-interop.test.js` (28 ✓)
XLSX round-trips verified with SheetJS (`npm i xlsx`, optional dev dep).

## Verdict

The module is compatible with the rest of the app on all three interfaces,
with export/import proven by round-trip tests — including against the **real
ICT workbook** (International Capital Trading, 120 incumbents, Hay-leveled,
AED monthly). Three genuine issues were found during testing; all three are
now handled in code and documented below.

## Interfaces tested

| Interface | Direction | Mechanism | Result |
|---|---|---|---|
| Platform Summary Dashboard (compbench) | export + import | `exportPlatformDashboard` / `importPlatformDashboard` (`cps.platform.summary-dashboard/1` JSON) | Lossless round-trip; all 21 sublevels; career-level mapping total (every CPS level & all 502 jobs map to Analyst…Principal axis); overall comp-ratio reproduces the dashboard's 1.08-style figure |
| ICT benchmark workbooks | import | `importIctIncumbents` (Hay ref level → CPS via Rosetta, monthly→annual ×12) | All 120 real roster levels (Hay 7–23) map; 13 paid incumbents import clean; majority pass module gates after FX |
| ICT benchmark workbooks | export + re-import | `exportIctMarketValues` / `importIctMarketValues` (ANBS1/ANBS2/ANTC/TDC codes) | Annual codes lossless; monthly codes within ×12 rounding; XLSX hop lossless with CPS column |
| Workbench CSV | export + import | `exportRecordsCsv` / `importRecordsCsv` | Stable round-trip incl. quoted commas and mixed level systems |
| Own exports | re-import | SheetJS read of `exports/CPS_Job_Catalog_v1.0.xlsx` | 502/502 rows re-import |

Cross-interface consistency: the same market cell read via the platform path
and the ICT path is bit-identical, and percentile positions are invariant.

## Issues found & resolutions

1. **ICT's in-house Hay scale tops out below the global anchor.** Their CEO
   sits at Hay 23, which the read-across maps to M6 (Senior Director).
   *Resolution:* C-suite titles get an executive override (CEO→E3, other
   chiefs→E2) **and a `level-review` flag** — bumped, never silently trusted.
   Non-C-suite directors are deliberately not touched (tested).

2. **Five Hay values are shared by two CPS levels** (S3/P1, S4/P2, S5/P3,
   P4/M2, P7/M5 — stream pairs on one spine point). A purely Hay-keyed sheet
   cannot distinguish them.
   *Resolution:* `hayToCps()` disambiguates by title stream (managerial →
   M-stream); our ICT exports always carry an explicit **CPS Level column**
   (harmless to ICT consumers, lossless on re-import); imports of third-party
   files without that column keep deterministic assignment and **report each
   ambiguity and collision in `issues[]`** instead of overwriting.

3. **Currency/periodicity mismatch.** ICT files are AED **monthly**; module
   stores are USD **annual**. Running un-normalized figures through the gates
   would mass-quarantine or, worse, corrupt cells.
   *Resolution:* importer annualizes ×12 always; without an `fxToUSD` rate it
   sets `base: null` and flags `fx-normalization` so records cannot enter
   gates un-normalized (tested both paths).

## Known limits (by design)

- Rosetta read-across remains **indicative at ±1 level** — interop routes
  data; it does not re-evaluate jobs. Flags route edge cases to human review.
- ICT import carries no role descriptions, so content-match enrichment is a
  post-import step (`needs: ['content-match']` on every imported record).
- Platform export targets the Summary Dashboard's current model (career
  levels, Basic Salary/TCC components, firm/incumbent counts, target
  percentile). Bonus-% is derivable (`tcc/base − 1`) but not emitted yet.

## How to re-run

```bash
node src/cps-engine.test.js        # 21 tests, zero deps
node interop/cps-interop.test.js   # 28 tests, zero deps, real ICT fixtures
npm i --no-save xlsx && node interop/xlsx-roundtrip.example.mjs   # optional XLSX proof
```
