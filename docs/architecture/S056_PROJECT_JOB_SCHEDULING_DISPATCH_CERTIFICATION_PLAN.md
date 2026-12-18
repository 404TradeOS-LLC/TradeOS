---
status: ready
owner: platform
last_verified: 2026-12-18
source_of_truth: true
related_docs:
  - docs/SPRINT_BACKLOG.md
  - docs/TRADEOS_BIBLE.md
  - docs/REPOSITORY_GOVERNANCE.md
  - docs/architecture/S052_CUSTOMER_PROJECT_CERTIFICATION_PLAN.md
related_code:
  - app/modules/jobs/service.ts
  - app/modules/jobs/dispatchRules.ts
  - app/modules/jobs/lifecycle.ts
  - app/backend/routes/jobs.routes.ts
  - web/src/app/(app)/dispatch/page.tsx
  - web/src/app/(app)/field/page.tsx
---

# S056 — Project-to-Job Scheduling and Dispatch Certification Plan

## Outcome

S056 must certify the project-to-job scheduling workflow already implemented
on current `main`: project job creation, service-address handling, technician
assignment, conflict preview, schedule/reschedule, and dispatch, as one
tenant-safe workflow. Certification means retained authenticated browser
evidence plus current-head service/contract evidence — not a new scheduling
model.

This sprint is proof work over an implemented contract. It does **not**
authorize a new calendar/scheduling model, a migration, or a new dispatch
policy.

## Readiness reconciliation

- Dependencies: S052 only. S052 is DONE as of 2026-12-18: the retained full
  non-production `s052` Beta Evidence run 50249491463 passed on staging
  (admin + inactive-membership denial, tenant isolation, capture at
  1440/1024/768/390, artifact validation, credential scan), closing the
  evidence gate that held S052 `IN_REVIEW` since PR #637 merged. S056 is the
  lowest-numbered `PLANNED` sprint whose `Dependencies:` are all `DONE`
  (S046 depends on BLOCKED S039/S045; S050 on `IN_REVIEW` S048; S054 on
  `IN_REVIEW` S053/S059).
- Current `main` at readiness start is
  `355dcd3e` (fix(s052): accept owner-or-admin in role evidence, #1466,
  merged 2026-12-18). Staging serves `426350f4`, which contains `main`.
- Live GitHub overlap rechecked 2026-12-18: the sole open PR is draft #1452
  (forge-agent GitHub Connect for Preview issue reads, disjoint scope, left
  draft pending its authenticated Preview proof). No remote branch implements
  S056; no live S056 lane exists. Autonomy classification:
  `NEW_WORK_REQUIRED` for this governance-only promotion.
- The scheduling/dispatch contract is implemented on current `main`: `Job`
  (`jobs`, required `serviceAddressId`, nullable `scheduledStart`/
  `scheduledEnd`) and `JobAssignment` in `app/prisma/schema.prisma`;
  `app/modules/jobs/` (`service.ts`, `dispatchRules.ts`, `lifecycle.ts`);
  routes in `app/backend/routes/jobs.routes.ts` (`PUT /:jobId/schedule`,
  `POST /:jobId/reschedule`, assignment CRUD plus accept/decline, and the
  schedule router's list + `GET /conflicts`); the web Dispatch workspace
  (`web/src/app/(app)/dispatch/page.tsx`) and Field workspace
  (`web/src/app/(app)/field/page.tsx`) consume those contracts. S029–S034
  (scheduling baseline, dispatcher workspace, conflict rules, field workflow,
  ready-to-invoice, dispatch observability) and S067 (scheduling calendar and
  visit continuity, `IN_REVIEW`, implementation merged as PR #644) already
  landed the underlying behavior; S056 certifies it end to end, it does not
  rebuild it.
- What S056 still must prove: job creation from a project with the correct
  service address; assignment of a technician and the assignment accept/
  decline path; deterministic conflict preview (an overlapping assignment is
  reported the same way every time, and scheduling into a conflict fails or
  warns exactly as the implemented contract says); schedule and reschedule
  persistence across reload; dispatch visibility (the scheduled job appears
  in Dispatch and in the assigned technician's Field view, and only there);
  owner/dispatcher versus technician permission boundaries; and cross-tenant
  denial for every read and mutation in the workflow.

## Authoritative scope discovery

The implementation must derive the certification set from current code, not
memory:

1. Start with `app/modules/jobs/`, the jobs/schedule controllers and routes,
   and the Dispatch/Field web surfaces. Trace every route the workflow
   exposes and every table it reads or writes.
2. Trace the conflict contract (`dispatchRules.ts` and the schedule
   `/conflicts` endpoint) through overlapping, adjacent, and
   reschedule-into-conflict cases, including every 4xx path and the
   permission gate on each mutation.
3. Trace assignment state (assign, accept, decline, remove) and what each
   state makes visible in Dispatch versus Field.
4. Reuse the existing Beta Evidence harness (`app/scripts/beta-evidence/`,
   scenarios `canonical`/`s052`/`s053`/`beta_pdf`): add a bounded `s056`
   scenario the same way `s052` was added, rather than building a second
   evidence system. Exact deployment SHA correlation and the production
   refusal in the S071 identity contract apply unchanged.

## Readiness contract

S056 certifies the existing job scheduling/dispatch contract only. It may add
non-production evidence tooling, focused scheduling/dispatch contract tests,
additive disposable-PostgreSQL evidence where a current-head gap is found,
reproduced-defect repair inside the existing contract, and required owner
documentation. No new scheduling/calendar persistence model, no schema or
migration, no new job status or lifecycle transition, no new role or
permission, no auth/RBAC/RLS policy change, no route optimization, GPS
tracking, notification system, or external-calendar sync, no production
mutation, and no real-customer data. If passing evidence requires any of
those, record the exact blocker and stop for founder review.

## Acceptance

Owner/dispatcher and technician boundaries, deterministic conflicts, refresh
behavior, and tenant denials pass at desktop and mobile handoff viewports
(1440/768/390 retained; 1024 may remain as extra canonical coverage), with
one retained full non-production `s056` evidence run before `DONE`.

## Required validation

Focused Beta Evidence contract tests; jobs service/dispatch-rules unit tests;
assignment and schedule permission/parent-scope tests; tenant-isolation
negative evidence; `npm run pr:test`; `npm run docs:test`;
`npm run docs:check -- --base origin/main`; applicable app/web lint, unit,
build, and integration lanes; exact-head branch/review checks; and the
retained evidence run above. Never disable or delete tests to make CI green;
no lockfile changes in authored commits.
