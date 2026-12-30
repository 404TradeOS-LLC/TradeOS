# S098 — Multi-role multi-viewport contractor evidence

Scenario: `s098` in `.github/workflows/beta-evidence.yml`, capture
module `app/scripts/beta-evidence/s098-multi-role-evidence.mjs`,
pure contract `app/scripts/beta-evidence/lib/s098-multi-role.mjs`
(unit-tested in `lib/s098-multi-role.test.mjs`, wired into
`npm run pr:test`). Canonical capture and tenant isolation run
unchanged; the bounded module runs after the isolation probe and
`validate-artifacts.mjs` gates the report (exact SHA correlation,
run-id freshness, every check, required screenshots, full matrix
assessment).

## Matrix (one correlated run)

| Role | Viewports | Surface |
| --- | --- | --- |
| owner | 1440, 768 | seeded project workspace |
| admin | 1440, 1024 | seeded project workspace |
| dispatcher (office) | 1440, 768 | seeded project workspace |
| technician | 768, 390 | seeded project workspace |
| customer | 1440, 390 | customer portal project |

The owner seeds one synthetic customer/project/job in the pinned
TEST Org (staging only, `use_test_org=true`); every staff role then
reads that same project (business assertion at the API plus the
project name rendered), and the customer redeems a portal magic
link for the same project. Each cell retains a responsive
screenshot (`beta-<viewport>-09x-s098-<role>.png`, truth + responsive
gates via `captureSurface`) and its console/network failure lists —
a pass cell must have both empty. Foreign-owner denial on the
seeded project/job and unauthenticated 401 are proven in the same
run, and the serialized report is credential-scanned before PASS.

## Fixtures and the dispatcher gap

Existing fixtures only: smoke owner, S052 admin (owner-or-admin per
Billy's 2026-12-18 decision; actual role recorded), S056
technician, foreign owner. No dispatcher fixture is provisioned in
the TEST Org today, so without
`BETA_RC_S098_DISPATCHER_EMAIL`/`_PASSWORD` secrets the dispatcher
cells are recorded verbatim as the exact
`dispatcher-fixture-not-provisioned` gap (S077/S081/S102 precedent)
— never substituted with another role. Provisioning a dispatcher
member of the TEST Org and placing those two secrets retires the
gap automatically; the scenario then requires role `dispatcher`
exactly and the validator requires its screenshots.

## Post-hoc certification (merged = DONE)

Per Billy's 2026-12-30 merged=DONE rule, S098 is DONE on merge of
its implementation (status flip in the governance follow-up citing
the merged PR); the retained staging `s098` run at the exact SHA —
and dispatcher-fixture provisioning if Billy wants that leg
exercised — are post-hoc certification. No send, payment,
livemode, or production mutation is involved.
