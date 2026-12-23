# S076 — SLO and error-budget instrumentation evidence contract

Scenario: `s076` in `.github/workflows/beta-evidence.yml`, capture module
`app/scripts/beta-evidence/s076-slo-evidence.mjs`, pure contract
`app/scripts/beta-evidence/lib/s076-slo.mjs` (unit-tested in
`lib/s076-slo.test.mjs`, including a drift guard against
`app/backend/slo.ts`). Canonical capture runs unchanged; the bounded
module runs after the tenant-isolation probe. S076 flips to DONE only on
a retained `mode=full` PASS at the exact staging SHA containing this
scenario and the SLO instrumentation (`docs/architecture/S076_SLO_INSTRUMENTATION.md`),
weighed together with the observability gap below.

## Fixtures (no new secrets)

- Smoke owner (synthetic TEST Org when `use_test_org=true`), pinned
  `smoke_org_id`. No technician or foreign-tenant fixture is used by this
  module; the canonical capture/isolation stages keep their existing
  fixture requirements (`BETA_RC_FOREIGN_PROJECT_ID` or
  `BETA_RC_FOREIGN_CUSTOMER_ID`, `BETA_RC_SUPABASE_PROJECT_REF`).
- Staging target only: the `/ready` `slo` summary and the unauthenticated
  probes are read from the canonical staging API origin pinned by the
  runtime-correlation contract. A preview target fails closed rather than
  guessing an API host.
- Exact SHA correlation is forced for `s076`.
- The module creates no records and retains no probe response bodies
  (journey/route/status only), so no customer data enters the report.

## Assertions (all must pass; skip is never pass)

1. Resolved target is the canonical staging web alias; owner identity
   verified via authenticated Settings (owner role + pinned TEST Org).
2. API `GET /ready` reports `status: "ready"` and an `slo` summary with
   exactly `{ journeys, dependencies }`. The seven named journeys
   (`today-and-projects`, `customers`, `estimates`,
   `proposals-contracts`, `invoices-payments`, `jobs-schedule`,
   `account-settings`) match the registry table exactly: name, owner
   (Billy Showalter (founder)), availability target, error-budget rate,
   30-day window, p95 latency budget, dependencies
   `["database", "schema"]`, and no extra keys.
3. Dependency signals are exact: `database` ok with a finite
   non-negative probe latency, `schema` ok without one, both carrying
   the named owner and threshold action, no extra keys.
4. Threshold configuration is internally consistent on the deployed
   values: each error-budget rate equals `1 - availabilityTarget`, the
   window is the 30-day rolling window, and every p95 budget is positive.
5. Leakage-negative: the serialized `slo` summary contains no
   UUID-shaped or email-shaped value, no URL or query-string marker, no
   project-ref/credential-shaped key or value, and none of the
   run-specific values (org id/label, owner email, probe query marker).
6. One authenticated read probe per named journey through the shipped
   web proxy (`/api/proxy/projects`, `customers`, `estimates`,
   `proposals`, `invoices`, `jobs`, `settings`) returns 200 — each
   request reaches the API behind `requireAuth` with the auth context
   the emission guard keys on. One probe carries a run-specific query
   marker, which must appear nowhere in the summary or report.
7. An authenticated probe for a nonexistent project UUID is denied
   403/404 (the `client_error` population: emitted, never budget-burning).
8. Unauthenticated direct API probes (`GET /api/v1/projects`,
   `/api/v1/customers`, no credentials) are refused 401 — the emission
   guard's no-emission input, proven at the API surface where the guard
   lives rather than at the web proxy.

Report: `s076-slo-report.json` (retained `slo` subtree, probe
journey/route/status rows, expected signal keys, observability gap). No
storage state persisted, no credentials recorded, no scenario screenshots
(SLO instrumentation has no UI surface; canonical four-width capture
still runs and must pass).

## Observability gap (exact, never asserted around)

`slo.journey_completed` signals are structured server log lines
(allowlisted keys: `journey`, `timestamp`, `method`, `statusCode`,
`statusClass`, `outcome`, `durationMs`, `latencyP95BudgetMs`,
`latencyBreached`) and `evaluateJourney` threshold evaluation runs
server-side over those signals. Neither is exposed over HTTP or to the
evidence runner, and this scenario adds no product surface to expose
them. The retained report therefore records
`signalEmission: "not-http-observable"` and
`thresholdEvaluation: "not-http-observable"` verbatim, and the validator
fails a report that drops or softens that record. This run proves the
deployed registry/threshold/dependency surface and the
authenticated/unauthenticated probe inputs at the exact SHA; signal
shape, emission guarding (authenticated-only, 5xx-during-auth), and
evaluation semantics (window, warning/exhausted thresholds) at the same
SHA are proven by `app/tests/slo.test.ts`. A PASS here must not be read
as direct observation of emitted log lines.

## Dispatch

After the SLO implementation merges and staging promotes to a SHA
containing this scenario (deployment guard respected):

```bash
gh workflow run beta-evidence.yml --repo 404TradeOS-LLC/TradeOS --ref main \
  -f mode=full -f scenario=s076 -f target_environment=staging \
  -f rc_base_url=<staging web URL> -f expected_sha=<staging SHA> \
  -f smoke_tenant_label='TEST Org — Delete Me' \
  -f smoke_org_id=d86d0874-6ba3-4b06-94b6-bd0ae99fe532 \
  -f use_test_org=true -f require_sha_correlation=true
```

Required fixture secret names (existing only): `TEST_STAGING_EMAIL`,
`TEST_STAGING_PASSWORD`, `BETA_RC_SUPABASE_PROJECT_REF`, and
`BETA_RC_FOREIGN_PROJECT_ID` or `BETA_RC_FOREIGN_CUSTOMER_ID` (canonical
isolation stage). Dispatch sequentially with other scenarios (shared
TEST Org mutations from canonical capture).
