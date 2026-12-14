# Benchmark Module → CryptoPayScale platform ("Send to platform")

One button in the Benchmark Module (**Admin → Cycles & platform → Send to platform**)
pushes a **published** cycle's aggregated market cells to the platform at
`www.cryptopayscale.io/app` (Vercel). This document is the contract and the guide for
the platform side.

## What crosses, what never does

| Sent | Never sent |
|---|---|
| Published, unsuppressed level cells (P10–P90, average, firm & incumbent counts) | Individual records, pay of any person |
| Both lenses, kept separate (`record`, `pulse`) | Employer / participant names |
| Base, TCC, TDC | Suppressed cells (thin samples, dominance) |
| Cycle id, catalog version, aged-to date, `synthetic` flag | Identity, evidence documents |

This keeps the platform inside the publication rules (BUSINESS_RULES §5) and the
antitrust safe harbour (§8): the platform only ever sees what is already published.

## Transport

```
POST {PLATFORM_INGEST_URL}            e.g. https://www.cryptopayscale.io/api/cps/ingest
Content-Type:     application/json
X-CPS-Signature:  t=<unix seconds>,v1=<hex HMAC-SHA256(PLATFORM_SHARED_SECRET, "<t>.<raw body>")>
X-CPS-Delivery:   <uuid, unique per attempt>
Idempotency-Key:  <cycleId>:<content hash>   (same content → same key)
```

Platform responds **2xx** to accept. Anything else (or no answer in 15 s) is logged as
`failed` in the module with the status and the first 500 chars of the response, and can be
re-sent with the same button. Re-sending a cycle must **replace** that cycle on the platform.

The receiver must:
1. read the **raw** body (verify before parsing — re-serialised JSON will not match),
2. reject signatures older than 5 minutes (replay),
3. compare with a constant-time check,
4. upsert by `cycleId` (+ lens + component).

`tools/platform-receiver.example.js` has `verifyCpsSignature()` and `validateBundle()` ready to copy.

## Payload — `cps.platform.cycle-bundle/1`

```jsonc
{
  "schema": "cps.platform.cycle-bundle/1",
  "source": "cps-benchmark-module",
  "cycleId": "Q1-2027", "catalogVersion": "1.0", "agedTo": "2027-03-31",
  "publishedAt": "…", "sentAt": "…",
  "synthetic": false,                 // true only for the demo market — show a "test data" badge or ignore
  "currency": "USD", "periodicity": "annual",
  "suppressedCellsOmitted": 3,
  "dashboards": [                     // one per lens × component; never blend lenses
    {
      "schema": "cps.platform.summary-dashboard/1",
      "cycleId": "Q1-2027", "lens": "record", "component": "Basic Salary",   // or "TCC", "TDC"
      "weighting": "firm", "targetPercentile": 50,
      "participatingFirms": 18, "marketIncumbents": 2410,
      "careerLevels": ["Support", "Analyst", "Associate", "Manager", "Senior Manager", "Principal", "Executive"],
      "sublevels": [
        { "sublevel": "P4", "careerLevel": "Manager", "spine": 13,
          "market": { "min": 128000, "p25": 160100, "median": 193400, "p75": 231600, "max": 270500, "average": 196000 },
          "samples": { "firms": 17, "incumbents": 324 }, "yourFirmMedian": null }
      ],
      "overallCompRatio": null
    }
  ]
}
```

`market.min`/`max` carry P10/P90 (the dashboard's min–max band). Pulse dashboards
have `min`/`max` = `null` (Pulse publishes P25/P50/P75 only). Each dashboard
round-trips through `importPlatformDashboard()` in `interop/cps-interop.js`.

## Platform side on Vercel — the endpoint

`api/cps/ingest.js` (Vercel Function, web-standard handler; works in a Vite/SPA project
with an `/api` folder, or adapt the body to a Next.js `app/api/cps/ingest/route.js`):

```js
import { verifyCpsSignature, validateBundle } from '../../lib/cps-receiver.js'; // copied from tools/platform-receiver.example.js

export async function POST(request) {
  const raw = await request.text();                                   // RAW body first
  if (!verifyCpsSignature(process.env.PLATFORM_SHARED_SECRET, request.headers.get('x-cps-signature'), raw))
    return new Response('bad signature', { status: 401 });
  const bundle = JSON.parse(raw);
  const err = validateBundle(bundle);
  if (err) return new Response(err, { status: 422 });

  await saveBundle(bundle);   // ← the platform's store: upsert per (cycleId, lens, component)
  return Response.json({ ok: true, cycleId: bundle.cycleId, dashboards: bundle.dashboards.length });
}
```

`saveBundle` depends on where the platform keeps data — pick what it already uses:

| Platform store | Suggested `saveBundle` |
|---|---|
| Postgres (Neon / Vercel Postgres / Supabase) | table `cps_market_dashboards(cycle_id, lens, component, payload jsonb, synthetic, received_at, PRIMARY KEY(cycle_id, lens, component))`, `INSERT … ON CONFLICT DO UPDATE` |
| Vercel Blob | one object per cycle: `cps/<cycleId>.json`, overwrite on re-send |
| Redis / KV | key `cps:<cycleId>:<lens>:<component>` → JSON |

The dashboards then read the latest non-synthetic cycle (or let users pick a cycle).

## Configuration

| Where | Variable | Value |
|---|---|---|
| Benchmark Module (Render → Environment) | `PLATFORM_INGEST_URL` | `https://www.cryptopayscale.io/api/cps/ingest` |
| Benchmark Module | `PLATFORM_SHARED_SECRET` | generated by the Render blueprint (or any long random string) |
| Platform (Vercel → Settings → Environment Variables) | `PLATFORM_SHARED_SECRET` | **the same value** |

Until both are set the button stays disabled and **Admin → Cycles → JSON** downloads the
exact bundle for manual testing.

## Test locally

```bash
PLATFORM_SHARED_SECRET=dev node tools/platform-receiver.example.js        # stand-in platform on :4000
PLATFORM_INGEST_URL=http://localhost:4000/api/cps/ingest PLATFORM_SHARED_SECRET=dev npm start
# Admin → Cycles & platform → Send to platform → file appears in var/platform-inbox/
```
`npm test` covers signing, replay rejection, synthetic guard, failure logging, suppression and
the importer round-trip (test/platform.test.js).
