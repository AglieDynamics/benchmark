# CryptoPayScale — Website + Benchmark Module web app

The production build of the `CryptoPayScale_Complete_Export` package: the marketing
site, the survey, and the **Benchmark Collection & Job Slotting** module as a real
web app with a database, the API from `docs/API_SPEC.yaml`, and an admin console.

No dependencies: Node ≥ 22.13 (uses the built-in `node:sqlite`). Nothing to install.

```bash
npm start            # http://localhost:3000
npm test             # 21 engine + 28 interop + 21 API & platform-integration tests
```

| URL | What |
|---|---|
| `/` | Landing page (from `1-website/index.html`) — nav now links to the app |
| `/survey` | Survey invitation; the registration form now **saves to the database** (was `mailto:`) |
| `/app/` | The Benchmark Module web app (below) |
| `/mvp` | The original single-file MVP, kept as the behavioural reference |
| `/api/v1/…` | REST API · spec at `/api/v1/openapi.yaml` |

## The app (`/app/`)

- **Overview**: the two collection tracks, pipeline counts, published cycles.
- **Job Catalog**: all 502 jobs with search, filters, job detail and career family, plus the XLSX download.
- **Slot a Job** (individual, T2/T3): five steps. Describe the role, pick a match, answer the six-factor leveling questions, enter pay, then verify (upload a payslip) or attest. The server re-scores the match itself and never trusts the client's score. The result shows the gates and your market position.
- **Org Workbench** (organization, T1): paste or upload CSV/XLSX in any methodology (Radford, Hay, IPE, GGS, gradar, CPS). Each row gets slotted, its level converted through Rosetta and checked for agreement. You can re-slot review rows to an alternative before committing. Non-USD rows without an FX rate are held back, never guessed.
- **Benchmark Report** (ICT format): KPIs, percentile-curve chart with incumbents, market and salary simulation sliders, the incumbent table, and CSV/XLSX export. Runs on the demo company or your last workbench upload.
- **Market Values**: published cells by level or by CPS code, with sample counts and suppressed or rolled-up labels.
- **Rosetta Stone**: level converter plus the full read-across table, with attribution.
- **Admin** (token): review queue with the top 3 candidates side by side, quarantine release, all records, T2 evidence verification, GDPR erasure, **cycle publication**, survey registrations, access log.

## Send to platform

**Admin → Cycles & platform → Send to platform** pushes a published cycle's aggregated market cells
(never individual records) to the CryptoPayScale platform at www.cryptopayscale.io/app as a signed bundle.
Set `PLATFORM_INGEST_URL` + `PLATFORM_SHARED_SECRET`; the platform-side contract, a ready Vercel endpoint and
local testing are in [docs/PLATFORM_INTEGRATION.md](docs/PLATFORM_INTEGRATION.md).

## How the business rules are enforced (server-side)

`src/cps-engine.js` is the single source of truth. The server imports it, and the browser loads the same file from `/lib/cps-engine.js`.

- **Two-test gate.** Match ≥75% is accepted automatically. 60–74% and leveling-first records go to the review queue. A level gap of more than 2 spine steps flags the record for review and never rejects it. A failed plausibility or statistical gate quarantines the record with the gate named. Nothing is ever deleted.
- **Records join cuts only at publication.** Publishing a cycle ages cash to the cycle date and aggregates each lens separately (they are never blended). It then applies ≥5 orgs & ≥10 incumbents for Record and ≥15 for Pulse, plus the 25% dominance cap. Thin code cells roll up Focus → Area → Function → Level, with a label. Finally it stores the result, marks the records published, and opens the next cycle. The API serves only what was stored at that moment.
- **Trust tiers.** A T2 record counts toward the Record lens only after an admin verifies its evidence. Until then it feeds Pulse only. T3 records feed Pulse only.
- **Privacy.** Identity (email) is stored only in `trust_ledger.subject_pii`, encrypted with AES-256-GCM using `LEDGER_KEY`. Raw submissions are stored without identity and are immutable (enforced by a DB trigger). Erasure drops identity and evidence, while the aggregates survive. Every admin action goes into `access_log`.
- **Pinned catalog version.** Every record and every published cell carries `catalog_version`.

## Data

- On first start the database is seeded from `data/`: catalog, levels and Rosetta.
- `data/demo-market.json` becomes cycle **Q4-2026**, flagged *synthetic* in the UI and API. Its Pulse lens uses the same shaping the MVP used.
- Collection opens on **Q1-2027**.
- New cycles start with thin samples, so their cells are suppressed. That is correct behaviour. Reports and market views default to the newest cycle that has publishable cells.

## Configuration

| Env | Default (dev) | Production |
|---|---|---|
| `PORT` | 3000 | |
| `ADMIN_TOKEN` | `dev-admin` | **required** |
| `LEDGER_KEY` | `dev-ledger-key` | **required**: keep it secret and stable, or the encrypted identities become unreadable |
| `DATA_DIR` | `./var` | a persistent volume (SQLite DB + evidence files) |
| `DB_PATH` | `$DATA_DIR/cps.sqlite` | |
| `PLATFORM_INGEST_URL` | unset (button disabled) | platform endpoint, see docs/PLATFORM_INTEGRATION.md |
| `PLATFORM_SHARED_SECRET` | unset | same value on the platform |

## Deploying

The app is a long-running Node server with a SQLite file, so it needs a host with
a persistent disk (Fly.io, Railway, Render, a VM, or Docker):

```bash
docker build -t cryptopayscale .
docker run -p 3000:3000 -v cps-data:/data -e ADMIN_TOKEN=… -e LEDGER_KEY=… cryptopayscale
```

The original static site (`1-website/`) can still go to Vercel as before, but its
survey form then falls back to an error message. Point the form's `action` at
this server's `/api/v1/survey/registrations`, or host everything here.

## Still to do for production (from BUSINESS_RULES §9)

- Replace the synthetic demo market with real cycle cuts. Cells are currently keyed by level and CPS code; country, sector and size columns exist but are not yet populated.
- Swap the TF-IDF matcher for an embedding model behind the same `match()` interface and the same bands.
- Admin auth is a single shared token. Move to real user accounts and RBAC (reward specialists vs leadership) before onboarding reviewers.
- Evidence files are stored on local disk. Move them to object storage with malware scanning.
- Move to Postgres when you need multiple instances. The schema follows `docs/DATA_MODEL.md`, so the port is mechanical.
