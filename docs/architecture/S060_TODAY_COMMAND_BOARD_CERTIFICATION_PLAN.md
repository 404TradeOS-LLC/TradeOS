---
status: ready
owner: platform
last_verified: 2026-12-22
source_of_truth: true
related_docs:
  - docs/SPRINT_BACKLOG.md
  - docs/TRADEOS_BIBLE.md
  - docs/REPOSITORY_GOVERNANCE.md
---

# S060 — Today Command Board Live-Data Certification Plan

## Outcome

Certify the implemented Today command board against the same live
sources that own customer, estimate, Job, task, activity, invoice, and
payment state, with retained authenticated browser evidence on staging
synthetics. Proof work only: no new Today model, status, role/permission,
auth/RLS policy, schema/migration, or production change; no real
customer, invoice, or payment action.

## Readiness

Dependencies S051, S052, S056, and S058 are DONE (S058 retained run
50906718544, staging `977d6053`). S055, S066, S067, and S069 reached
DONE in the same governance PR that promotes S060 (retained runs
50990812058, 50986259447, 50997208519, and 50998709424); S060 was
sequenced behind S055 under the one-READY invariant, not blocked on a
dependency. S065 is also dependency-eligible but higher-numbered and
remains PLANNED behind S060. Promoted READY 2026-12-22; auto-start
applies. Implementation is not part of the promotion PR. S060 is the
release-certification prerequisite for S061 (Today page structural
completion, implementation merged as PR #585).

Live overlap rechecked 2026-12-22: open PRs are only #1537/#1538
(CodeQL autofix, do-not-merge holds) — none owns Today command board
certification; no S060 branch or lane worktree exists. Autonomy
classification for the promotion: `NEW_WORK_REQUIRED`.

## Scope

The Today surface on main is `TodayExperience`
(`web/src/components/dashboard/today-experience.tsx`), rendered by
`web/src/app/(app)/dashboard/page.tsx` from `loadTodayData()`
(`web/src/lib/today-data.ts`), with truthful partial/unavailable states
(S061 implementation reconciliation). S060
certifies that what Today shows is the same truth the source records
hold: counts, labels, amounts, and destinations agree with customer,
estimate/proposal, Job/schedule, task, activity, invoice, and payment
state; a source mutation is reflected on refresh without stale counts;
empty states are truthful and actionable; and a single source failure
degrades only its region truthfully where the existing contract
supports independent failure — no fabricated zeros and no whole-board
crash. Where independent-failure behavior does not exist in the
shipped contract, the gap is recorded exact rather than asserted
around; building new degradation policy is its own sprint and founder
decision. Role visibility and tenant isolation hold: foreign-tenant
records are never counted, labelled, or linked from Today.

## Scenario contract (bounded `s060` Beta Evidence)

Reuse TEST Org + foreign-tenant fixtures and exact SHA correlation; no
new secret names. Seed source records through existing contracts, then
prove: Today counts and destinations agree with those source records
at 1440/1024/768/390; each board entry navigates to the canonical
source record; refresh after a source mutation (for example a task
completed or an invoice state change on synthetics) reflects the new
truth; empty/zero states render truthfully for a scope with no seeded
work; independent source failure degrades truthfully per the shipped
contract or is recorded as an exact gap; technician/role visibility
matches existing permissions; cross-tenant records are absent from
counts and destinations. Reproduced stale-count, dead-end, or
mislabelled-state defects are repaired inside existing contracts, not
asserted around. Synthetic staging only.

## Validation

Beta Evidence contract tests; focused Today/dashboard tests for any
reproduced-defect repair; exact-head CI; staging promotion nine-file
delta exact when the deployment guard allows; retained full `s060`
run PASS before DONE. Evidence-script defects repaired via PRs;
product defects fixed inside existing contracts or reported exact.
