---
status: ready
owner: platform
last_verified: 2026-12-20
source_of_truth: true
related_docs:
  - docs/SPRINT_BACKLOG.md
  - docs/TRADEOS_BIBLE.md
  - docs/REPOSITORY_GOVERNANCE.md
  - docs/architecture/S056_PROJECT_JOB_SCHEDULING_DISPATCH_CERTIFICATION_PLAN.md
related_code:
  - app/modules/jobs/service.ts
  - app/modules/jobs/lifecycle.ts
  - app/backend/routes/jobs.routes.ts
  - web/src/app/(app)/field/page.tsx
  - web/src/components/field/field-job-actions.tsx
  - web/src/components/field/field-note-form.tsx
---

# S057 — Mobile Field Execution Certification Plan

## Outcome

S057 must certify the technician's mobile day already implemented on current
`main`: assigned work through travel, arrival, notes, pause/resume where
eligible, completion, and failure recovery. Certification means retained
authenticated browser evidence at 390/768 plus current-head service/contract
evidence — not a new field workflow.

This sprint is proof work over an implemented contract. It does **not**
authorize a new lifecycle, an offline mode, or a new field persistence model.

## Readiness reconciliation

- Dependencies: S056 only. S056 is DONE as of 2026-12-19: the retained full
  non-production `s056` Beta Evidence run 50551630512 passed 20/20 on staging
  `efe08088` (Dispatch/Field visibility at 1440/768/390 included), recorded
  by PR #1491 (main `8b687c23`). S057 is the only `PLANNED` sprint whose
  `Dependencies:` are all `DONE` (exhaustive check 2026-12-20: S046 depends
  on BLOCKED S039/S045; S050 on `IN_REVIEW` S048; S054 on `IN_REVIEW` S053;
  every other `PLANNED` sprint has an `IN_REVIEW`, `PLANNED`, or `BLOCKED`
  dependency).
- Current `main` at readiness start is `8b687c23` (docs(s056): mark DONE on
  retained evidence, #1491, merged 2026-12-19). Staging serves `efe08088`,
  one docs-only commit behind `main`.
- Live GitHub overlap rechecked 2026-12-20: zero open PRs; no remote branch
  implements S057; no live S057 lane exists. Autonomy classification:
  `NEW_WORK_REQUIRED` for this governance-only promotion.
- The field-execution contract is implemented on current `main`: the Job
  lifecycle in `app/modules/jobs/lifecycle.ts` (`dispatched -> traveling ->
  on_site -> paused -> on_site -> completed`, with cancel from
  scheduled/dispatched/paused and owner/admin reopen from completed);
  routes in `app/backend/routes/jobs.routes.ts` (`POST /:jobId/start-travel`,
  `/arrive`, `/pause`, `/resume`, `/complete`, `/cancel`, `/reopen`,
  `GET|POST /:jobId/notes`, `PATCH /:jobId/tasks/:taskId/status`); the
  assignment-scoped Field workspace (`web/src/app/(app)/field/page.tsx`,
  `web/src/components/field/`) consuming `getFieldJob`. S032 (field
  technician daily workflow), S056 (scheduling/dispatch certification,
  DONE), and S066 (mobile field continuity, `IN_REVIEW`, implementation
  merged as PR #634) already landed the underlying behavior; S057 certifies
  it end to end, it does not rebuild it.
- What S057 still must prove: the assigned technician sees only their
  assigned work with readable job context at 390/768; each permitted
  lifecycle action (start travel, arrive, pause, resume, complete) succeeds
  from its eligible state and is refused from ineligible states; field
  notes persist and are attributable; retry-safe error behavior (a repeated
  or stale action fails closed without corrupting state); assignment
  scoping (unassigned and cross-tenant jobs are invisible and
  non-actionable); audit events for each transition; and owner/technician
  role separation.

## Authoritative scope discovery

The implementation must derive the certification set from current code, not
memory:

1. Start with `app/modules/jobs/` (`lifecycle.ts` action rules, `service.ts`
   permission and assignment checks), the jobs controller and routes, and
   the Field web surfaces. Trace every route the technician day exposes and
   every table it reads or writes.
2. Trace each lifecycle action through its eligible and ineligible states,
   including every 4xx path, the permission gate on each mutation, and the
   audit/activity event each transition records.
3. Trace assignment scoping: what an assigned, unassigned, and foreign-tenant
   technician can each see and mutate, in the Field workspace and through
   the API directly.
4. Reuse the existing Beta Evidence harness (`app/scripts/beta-evidence/`,
   scenarios `canonical`/`s052`/`s053`/`s056`/`beta_pdf`): add a bounded
   `s057` scenario the same way `s056` was added, rather than building a
   second evidence system. Exact deployment SHA correlation and the
   production refusal in the S071 identity contract apply unchanged. The
   synthetic technician and foreign-tenant fixtures provisioned for S056
   are the starting point; provision only what is missing, through the
   existing secret-safe path, and never read or record a secret value.

## Readiness contract

S057 certifies the existing mobile field-execution contract only. It may add
non-production evidence tooling, focused field/lifecycle contract tests,
additive disposable-PostgreSQL evidence where a current-head gap is found,
reproduced-defect repair inside the existing contract, and required owner
documentation. No new job status or lifecycle transition, no schema or
migration, no new role or permission, no auth/RBAC/RLS policy change, no
offline cache/sync claim, no GPS tracking, notification system, timekeeping,
inventory, or messaging persistence, no production mutation, and no
real-customer data. If passing evidence requires any of those, record the
exact blocker and stop for founder review.

## Acceptance

390/768 evidence proves permitted lifecycle actions, readable job context,
retry-safe errors, assignment scoping, audit events, and owner/technician
role separation, with one retained full non-production `s057` evidence run
before `DONE` (1440 may remain as extra canonical coverage).

## Required validation

Focused Beta Evidence contract tests; jobs lifecycle/service unit tests;
field action, note, and assignment-scope permission tests;
tenant-isolation negative evidence; `npm run pr:test`; `npm run docs:test`;
`npm run docs:check -- --base origin/main`; applicable app/web lint, unit,
build, and integration lanes; exact-head branch/review checks; and the
retained evidence run above. Never disable or delete tests to make CI green;
no lockfile changes in authored commits.
