# S076 — Product SLO and error-budget instrumentation

Status: implementation in review; retained staging evidence (signal emission
+ threshold evaluation + leakage-negative checks at the exact deployed SHA)
is required before S076 can be marked DONE in `docs/SPRINT_BACKLOG.md`.

## Purpose

Make the existing SLO/incident policy measurable for named authenticated
critical journeys, reusing the existing structured-logging surface
(`app/backend/logging.ts`) and readiness surface (`app/backend/health.ts`).
No new external observability vendor or spend, no alerting that pages or
notifies real people, and no behavior change to the journeys measured.

## Signals

- `slo.journey_completed` (structured log, emitted on response finish by
  `requestLogger` via `app/backend/slo.ts`): allowlisted fields only —
  `journey`, `method`, `statusCode`, `statusClass`, `outcome`
  (`success` / `client_error` / `server_error`), `durationMs`,
  `latencyP95BudgetMs`, `latencyBreached`. Raw paths, query strings,
  resource/org/user ids, headers, bodies, and error text are never read
  into a signal, so customer data and secrets cannot leak through one.
  The logger's redaction is defense in depth, not the primary control.
- Dependency signals (`database`, `schema`): status and probe latency,
  derived from the existing `/ready` checks and published additively in
  the readiness payload under `slo.dependencies`, alongside the journey
  registry summary under `slo.journeys` (thresholds and owners only — no
  project ref, no runtime state). Existing `/ready` consumers are
  unaffected.
- Unauthenticated surfaces (`/health`, `/ready`, webhooks, customer
  portal, cron) are not journeys and emit no journey signal.

## Named journeys, thresholds, owners

The registry in `app/backend/slo.ts` (`SLO_JOURNEYS`) is the source of
truth. Journeys: `today-and-projects`, `customers`, `estimates`,
`proposals-contracts`, `invoices-payments`, `jobs-schedule`,
`account-settings`. Each carries a 30-day rolling availability target
(99%–99.5%), the derived error-budget rate, a p95 latency budget, its
dependency signals, and a named accountable owner (Billy Showalter,
founder).

Availability counts server errors (5xx) only; client errors (4xx) are
emitted for error-mix visibility but do not burn the error budget.
`evaluateJourney` in `app/backend/slo.ts` is the pure, deterministic
threshold evaluation: `warning` at ≥50% error-budget consumption or a p95
latency breach, `exhausted` at ≥100%, `no_data` with zero samples.

## Threshold action

Thresholds are actionable review triggers, not paging rules: the named
owner reviews the breaching journey in the hourly PR-queue/incident
process, files or prioritizes a repair PR, and records the verdict. No
page or notification is sent to any real person. Introducing paging, a
new vendor/spend, or customer-data-bearing telemetry requires founder
review first (S076 founder-decision boundary).

## Evidence required before DONE

Retained staging evidence at the exact promoted SHA proving: (1) journey
signal emission for an authenticated critical journey, (2) threshold
evaluation (`evaluateJourney` semantics against emitted/seeded signals
and the `/ready` `slo` summary), and (3) leakage-negative checks (no
customer data, ids, query strings, or secrets in signals or the readiness
`slo` summary). Unit coverage: `app/tests/slo.test.ts`.
