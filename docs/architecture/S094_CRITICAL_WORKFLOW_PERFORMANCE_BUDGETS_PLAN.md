---
status: current
owner: platform
last_verified: 2026-12-23
source_of_truth: true
related_docs:
  - docs/SPRINT_BACKLOG.md
  - docs/TRADEOS_BIBLE.md
  - docs/REPOSITORY_GOVERNANCE.md
  - docs/architecture/S076_SLO_INSTRUMENTATION.md
related_code:
  - app/backend/slo.ts
  - app/backend/health.ts
  - app/tests/slo.test.ts
---

# S094 — Critical Workflow Performance Budgets Plan

## Outcome

S094 turns the S076 SLO registry into verified performance budgets for the
certified contractor journeys (S052–S060) and the Costbook cold/concurrent
paths: representative synthetic fixtures, percentile budgets, failure
thresholds, and named regression ownership, proven by retained staging
evidence. It measures and gates; it does not redesign journeys, add a
vendor, or capture real customer workload.

This promotion is governance-only. It authorizes no implementation, schema,
provider, or environment change by itself; implementation auto-starts from a
fresh worktree of merged main once the promotion PR merges (Dec 20 auto-start
rule).

## Readiness reconciliation (2026-12-23)

- Dependencies S052, S053, S054, S055, S056, S057, S058, S059, S060, and
  S076 are all DONE (retained runs cited in each sprint's backlog Evidence;
  S076 run 51287476172 on staging `7fb64911` was the last to land). S094 is
  the lowest-numbered `PLANNED` sprint with all dependencies DONE after S081
  reached DONE in this governance PR: S046 depends on BLOCKED S039/S045;
  S050 on IN_REVIEW S048; S070 on IN_REVIEW S061/S063; S078–S080, S082,
  S085, S088, S090, and S091 are BLOCKED; S083/S084/S086/S087 depend on
  BLOCKED or PLANNED predecessors; S089 is PARTLY DONE with its remainder
  awaiting Billy's scoping call, so it is not promotable; S097 and S102 are
  also dependency-eligible but higher-numbered, so under the sole-READY
  invariant they remain PLANNED (S097 next behind S094). Prior governance
  records named S097 as next behind S081 — that eligibility scan overlooked
  S094, whose final dependency (S076) reached DONE on 2026-12-23; this
  promotion corrects the order rather than skipping a lower-numbered
  eligible sprint.
- Live overlap rechecked 2026-12-23 on main `c7020093`: the sole open PR is
  #1572 (CodeRabbit post-merge doc touching only `docs/CURRENT_STATE.md`,
  disjoint scope); no S094 or governance remote branch and no live S094
  lane exist.
- Overlap classification `NEW_WORK_REQUIRED`. Existing seams on main:
  - S076 journey registry: `SLO_JOURNEYS` in `app/backend/slo.ts` — seven
    named authenticated journeys, each with a 30-day availability target,
    derived error-budget rate, p95 latency budget, dependency signals, and
    a named owner; `evaluateJourney` is the pure threshold evaluation
    (`warning` at ≥50% error-budget consumption or a p95 breach,
    `exhausted` at ≥100%, `no_data` with zero samples), covered by
    `app/tests/slo.test.ts`.
  - Signal emission: allowlisted `slo.journey_completed` structured logs on
    response finish plus the additive `/ready` `slo` summary (journey
    thresholds/owners and database/schema dependency status only).
  - Athena-only offline gate: `npm run athena:perf` checks Athena context
    budgets against recorded fixtures; it covers no contractor journey,
    rendered surface, or Costbook path.
  - No representative-fixture measurement of the certified journeys exists:
    nothing samples cold vs warm or concurrent Costbook search, no rendered
    (web) loading budget is defined or measured, no failure threshold is
    wired to a regression gate, and budget regression ownership beyond the
    S076 review trigger is unnamed. That is the S094 gap.

## Bounded contract

- Budgets are defined per named S076 journey plus the Costbook
  cold/concurrent search paths, as percentile budgets (p50/p95) with an
  explicit sample floor; a budget with too few samples reports `no_data`,
  never a pass. Existing S076 p95 values are the starting budgets — S094
  verifies or tightens them with measured evidence; it does not silently
  loosen a budget to make a run pass.
- Measurement uses representative synthetic fixtures only (synthetic TEST
  Org on staging, exact SHA correlation, `BETA_RC_DEPLOYMENT_SHA` matched),
  in a bounded `s094` Beta Evidence scenario: authenticated journey
  sampling, Costbook cold (first-hit) and concurrent search sampling, and
  rendered loading checks at the certified viewports where a surface is in
  scope. Cold and warm samples are reported separately; percentiles are
  nearest-rank over the recorded sample set, with raw sample counts
  retained in the report.
- Failure thresholds are explicit: a p95 breach of a journey budget, a
  Costbook cold/concurrent breach, or a rendered-loading breach fails the
  scenario (never a warning-only pass), and the retained report names the
  breaching budget, the measured percentile, the sample count, and the
  named regression owner. A breach found in implementation is repaired or
  recorded as a named gap with same-SHA proof per the S068/S069/S077/S081
  precedent — budgets are never weakened to hide it.
- Regression ownership is recorded in the budget registry itself (owner per
  budget, threshold action = review in the hourly PR-queue/incident
  process, file or prioritize a repair PR, record the verdict; no paging,
  no notification to real people — the S076 threshold-action contract is
  preserved).
- No schema/migration is expected: budgets live in code beside the S076
  registry and evidence lives in the retained scenario report. If
  implementation finds a genuine need for persistence, it stops for its own
  ADR-009 record rather than expanding silently.

## Founder-decision boundary

NO for the bounded slice above (decided by Forge recommendation under the
Dec 7 rule: synthetic fixtures only, existing S076 budgets as the starting
point, no vendor/spend, no paging, no production workload capture). Stop for
founder review (YES) before: loosening any existing S076 latency budget,
capturing or replaying real customer workload, adding an observability or
load-testing vendor or any spend, paging/notifying real people on breach,
running load against production, or changing journey behavior to chase a
budget in a way that alters product semantics.

## Forbidden in S094

Production load generation or production data as fixtures; real-customer
workload capture/replay; new vendor, spend, or secret creation/rotation/
placement; paging or alerting real people; silently loosening budgets or
sample floors to pass; weakening S076 signal allowlisting (no raw paths,
ids, query strings, headers, or bodies in any perf signal/report);
unrelated journey redesign or S095+ scope.

## Evidence required before DONE

Retained full non-production `s094` Beta Evidence run PASSED on staging at
the exact promoted SHA (`expected_sha` equal to the staging SHA,
`BETA_RC_DEPLOYMENT_SHA` matched, synthetic TEST Org): per-journey p50/p95
against budget with sample counts, Costbook cold and concurrent p50/p95
against budget, rendered loading results where in scope, threshold-failure
semantics proven (a forced breach fixture fails closed), leakage-negative
checks on the report, and named regression ownership present for every
budget. Unseedable/unobservable legs are gap-exact with same-SHA test proof,
never asserted around.

## Implementation (2026-12-23, local commit; evidence pending)

Implemented on branch `feat/s094-critical-workflow-performance-budgets`
(local only at first commit — deployment guard; push/PR/staging promotion/
evidence dispatch follow once guard capacity returns):

- Budget registry `PERFORMANCE_BUDGETS` in `app/backend/slo.ts`, published
  on `/ready` as `slo.performanceBudgets`: one p50/p95 budget per S076
  journey (p95 is the S076 value by construction, p50 = half the p95,
  sample floor 20), Costbook search cold first-hit (p50 2000 ms / p95
  4000 ms, floor 10 distinct terms), warm (1500/3000, floor 20),
  concurrent 10-in-flight (1500/3000, floor 30), and rendered Today
  loading at 1440/390 (2500/5000, floor 5 loads each). Every budget names
  its regression owner (Billy Showalter, founder — the S076 owner) and an
  explicit failure threshold; below the sample floor the verdict is
  `no_data`, never a pass. Pure evaluation (`nearestRankPercentile`,
  `evaluatePerformanceBudget`) is shared by unit tests and mirrored in
  the evidence lib.
- Bounded `s094` Beta Evidence scenario
  (`app/scripts/beta-evidence/s094-performance-evidence.mjs` + pure
  contract `lib/s094-performance.mjs`), registered in the runner, capture,
  artifact validator, and `beta-evidence.yml` (smoke-org pin only, exact
  SHA correlation). It samples journeys/Costbook/rendered surfaces on the
  synthetic TEST Org, retains raw samples and counts, proves forced
  breach fails closed and below-floor is `no_data`, and records the
  instance-cold leg gap-exact (`costbook-instance-cold-not-seedable`):
  cold is measured first-hit per distinct term because true serverless
  instance cold start cannot be seeded from the runner.
- No schema/migration, vendor, spend, paging, or production load. S094
  stays `READY` until the retained staging evidence run passes at the
  exact promoted SHA.

## Required implementation validation

Focused registry/scenario tests (percentile math, sample-floor `no_data`,
breach failure, cold/warm separation, leakage-negative); `(cd app && npm
test && npm run lint && npm run build)`; `(cd web && npm test && npm run
lint && npm run build)` if web surfaces change; `npm run docs:check -- --base
origin/main`; `npm run pr:test`; `npm run docs:test`; `git diff --check`;
`node scripts/sprint-state-check.mjs`.
