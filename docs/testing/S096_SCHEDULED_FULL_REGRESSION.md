# S096 — Scheduled full-regression evidence

Workflow: `.github/workflows/nightly-full-regression.yml`. Contract
module: `scripts/s096-regression.mjs` (unit-tested in
`scripts/__tests__/nightly-full-regression.test.mjs`, wired into
`npm run pr:test`; `npm run s096:check` validates the workflow text
against the contract, `npm run s096:test` runs the tests).

## Cadence and release-candidate trigger

- Nightly cron `47 7 * * *` UTC, plus `workflow_dispatch`.
- Release-candidate evidence is the same workflow dispatched with
  `trigger_reason=release-candidate` and `expected_sha` pinned to the
  exact candidate head. The `identity` job fails closed when an RC
  run omits `expected_sha` or it differs from `github.sha`, so a
  stale candidate can never pass as the current run. A plain nightly
  dispatch may also pin `expected_sha`; a mismatch fails the same way.

## Evidence jobs

| Job | Evidence |
| --- | --- |
| `identity` | Workflow contract check + trigger/SHA identity guard |
| `app-unit` | Full app unit suite (`cd app && npm test`) |
| `app-integration` | PostgreSQL integration/RLS suite (`npm run test:integration`) |
| `migration` | S072 migration manifest + schema contract, S073 RLS matrix |
| `browser` | A11y static check, Playwright target guards, Playwright test list |
| `web` | Full web unit suite (`cd web && npm test`) |

Every job is timeout-bounded. The workflow is read-only
(`contents: read`), references no secrets, targets no environment,
and performs no production mutation, deploy, send, or payment. A
failure is a signal for the normal PR queue, never an auto-repair.

## Redacted diagnostics and stale-artifact guard

Each evidence job tees its log, redacts it with
`s096-regression.mjs --redact` (URL credentials, authorization
headers, credential assignments, GitHub/API/JWT token shapes, email
addresses), writes a manifest (`--manifest`: sprint, job,
conclusion, full SHA, run id/attempt, trigger, timestamp, flaky
owner, `productionMutation: false`), verifies it against this run
(`--check-manifest`), and uploads only the redacted log + manifest
as `nightly-<job>-<run_id>-<run_attempt>`, retained 14 days. Raw
logs are never uploaded. A manifest whose SHA, run id, or attempt
differs from the expected run is a stale artifact and fails
`assessManifest` — retained evidence from an earlier run cannot
stand in for a fresh one.

## Flaky ownership

A failure that passes on rerun is owned by the lane that last
touched the failing suite; the owner rule for each job is recorded
in `FLAKY_OWNERS` and travels in every manifest. The owning lane
files a tracked issue with the run link. Rerun-until-green without
recording the flake is not a pass.

## Post-hoc certification (merged = DONE)

Per Billy's 2026-12-30 merged=DONE rule, S096 is DONE on merge of
its implementation; the first retained nightly/RC run at the merged
head is post-hoc certification, recorded in the sprint entry when it
lands. No budget, sample floor, or assertion was loosened.
