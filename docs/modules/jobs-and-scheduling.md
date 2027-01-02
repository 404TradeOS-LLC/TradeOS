---
status: current
owner: platform
last_verified: 2026-08-24
source_of_truth: false
related_code:
  - app/modules/jobs
  - app/modules/jobs/lifecycle.ts
  - app/backend/routes/jobs.routes.ts
  - app/prisma/schema.prisma
  - web/src/app/(app)/projects/[id]/page.tsx
  - web/src/app/(app)/dispatch/page.tsx
  - web/src/components/dispatch
  - app/modules/athena-tools/dispatcher
  - app/modules/athena-tools/field
  - app/modules/athena-events/transactionalContext.ts
  - app/modules/athena-events/transactionalPublishers.ts
---

# Jobs and Scheduling

## Purpose

Own first-class field-execution jobs, technician assignments, scheduling and rescheduling, dispatcher coordination, dispatch transitions, schedule conflict detection, and ready-for-invoice signaling.

## Source code locations

- `app/modules/jobs/*`
- `app/backend/routes/jobs.routes.ts`

## Core models

- `Job`
- `JobAssignment`
- `JobEquipment`

## Routes

- `/api/v1/jobs`
- `/api/v1/jobs/dispatch-summary`
- `/api/v1/jobs/:jobId/*`
- `/api/v1/schedule`
- `/api/v1/schedule/conflicts`

`GET /api/v1/jobs` list totals are unchanged, but a partial first page now derives `total` from the returned rows instead of issuing a separate count query (S094); full first pages and later pages still count. `GET /api/v1/jobs/dispatch-summary` is a read-only, count()-only aggregate (never `findMany`) of org-wide dispatch-attention metrics: active/unscheduled/scheduled-today/overdue/needs-attention job counts, plus the organization-timezone-aware `today`/`this week` UTC boundaries the frontend uses to build its own `scheduledFrom`/`scheduledTo` filters (never computed client-side). It requires authentication but no elevated role — the existing `jobs_select_policy` RLS policy already narrows every count to only the caller's assigned jobs for non-manager roles, and the response's `scope` field labels that narrowing honestly rather than presenting a role-scoped count as an org-wide total. `GET /api/v1/jobs` also gained an `unassigned` boolean filter and now returns additive `project`/`customer`/`assignedTechnicians`/`isOverdue`/`isUnassigned`/`needsAttention` fields per job. `unassigned`/`needsAttention` are parsed strictly (only the literal query strings `"true"`/`"false"`; anything else fails validation) rather than via a naive truthy-string coercion, since `unassigned=false` is a real, distinct "assigned-only" request, not the same as the filter being omitted. `GET /api/v1/jobs` also gained a `needsAttention` boolean filter, expressed server-side by the same shared OR clause `getDispatchSummary`'s own `needsAttention` count uses (`app/modules/jobs/service.ts`'s `buildNeedsAttentionWhere`), so the work-queue list and the summary count can never define "needs attention" differently. The job detail payload (`GET /api/v1/jobs/:jobId`, and every other `JobDTO` response) also carries `assignedTechnicians` in the same active-assignment shape as the list serializer, alongside the full `assignments` records; web `FieldJobDetail` declares the field required and the job Athena route reads it to decide access (DES-4 D1).

The Dispatch week board is a calendar (#1396): `GET /api/v1/jobs` schedule-range filters use overlap semantics, so multi-day jobs that start before the visible week but run into it are returned, and the board repeats each job on every organization-local day it occupies (clipped at the range boundaries with continuation labels, e.g. "Multi-day · Day 2 of 3 · continues into next week"). Dated project tasks due inside the week render alongside jobs, visually distinguished as tasks, via the org task feed's `dueFrom`/`dueTo` window. Site visits scheduled inside the week also render on the calendar (#1401, after #1394 added `scheduledAt`): the org-wide scheduled-visits read (`GET /api/v1/projects/site-visits`, inclusive `scheduledFrom`/`scheduledTo` window) feeds the same board, visits are visually distinguished from jobs and tasks, and clicking one reaches its project (and job, when linked).

Current supported operational scope:

- job creation and update
- technician assignment and reassignment
- scheduling and rescheduling
- schedule-conflict review
- dispatcher-coordinated job-state progression within current RBAC limits
- field-work coordination through completion and invoice readiness

## Permissions

See [RBAC_MATRIX.md](../RBAC_MATRIX.md).

Important job-specific rules:

- manager roles are `owner`, `admin`, and `dispatcher`
- technician field access is scoped to active assignments
- assignment accept/decline enforces the field-worker role boundary (`technician`/`owner`/`admin`/`dispatcher`); other roles fail with 403
- crew-assignment eligibility (assignable roles, office-only roles, membership and duplicate-assignment conflicts) follows the canonical policy in [RBAC_MATRIX.md](../RBAC_MATRIX.md) and [WORKFLOW_LIFECYCLES.md](../WORKFLOW_LIFECYCLES.md) — not restated here
- the Dispatch "Assign crew" control is a member picker over the existing `GET /api/v1/projects/:id/task-assignees` members list (additive `role` field, already-assigned members excluded, list refetched on every panel open); the raw member-ID input remains only as a fallback when the crew list cannot load
- schedule conflict overrides are owner/admin only
- dispatcher workflows are in scope today; only advanced optimization and route-planning features remain deferred

## Scheduling conflict rules

The existing schedule, reschedule, and assignment paths enforce technician
availability within the authenticated organization. A candidate interval
overlaps an active scheduled job only when the existing start is before the
candidate end and the existing end is after the candidate start. The intervals
are therefore half-open: adjacent appointments with equal end/start times are
allowed. The current job is excluded during rescheduling, and archived jobs plus
removed or declined assignments do not create conflicts.

`GET /api/v1/schedule/conflicts` provides a conflict preview for a technician and
time window. Mutation paths reject conflicts with `409` unless an owner or admin
supplies an explicit nonempty override reason. Dispatchers retain ordinary
schedule and assignment management but cannot override; technicians retain only
their existing field-scoped access. Dates must be valid and supplied durations
must be positive integers before any write occurs.

Conflict reads and their subsequent writes use transaction-scoped PostgreSQL
advisory locks keyed by organization and technician. The lock statements use
Prisma `$executeRaw` because `pg_advisory_xact_lock()` returns `void`; treating
that function as a row-producing `$queryRaw` call can fail deserialization.
This closes the race where two concurrent requests could both observe a free interval, while preserving
request authentication, forced RLS, activity attribution, and the existing
schema. No scheduling table, status, role, provider integration, or route
optimization behavior is added.

## Lifecycle and statuses

See [WORKFLOW_LIFECYCLES.md](../WORKFLOW_LIFECYCLES.md). The backend transition
contract is centralized in `app/modules/jobs/lifecycle.ts`: scheduling and
rescheduling remain limited to `unscheduled|scheduled|dispatched`, field work
progresses `scheduled -> dispatched -> traveling -> on_site`, pause/resume is
`on_site <-> paused`, completion is `on_site -> completed`, cancellation is
limited to `scheduled|dispatched|paused`, and owner/admin reopen is
`completed -> unscheduled|scheduled`. Dispatch attention remains derived.

## Optimistic-concurrency guard (expectedUpdatedAt) — 2026-11-11

Transitions (`dispatch`, `startTravel`, `arrive`, `pause`, `resume`,
`complete`, `cancel`), scheduling/rescheduling, and reopen accept an optional
`expectedUpdatedAt` revision token — the job's `updatedAt` as last read by the
caller, following the ProjectTask status-guard pattern. A token that no longer
matches the just-read revision fails with HTTP 409
("This job changed since you opened it. Refresh the source workspace before
saving again.") before any other guard runs, with no write and no activity
event. The write predicate always carries a revision (the token, or the
just-read `updatedAt` when omitted), the write bumps `updatedAt` strictly
forward, and a lost-update (P2025) on the guarded write maps to the same 409.
The controller accepts the token as an ISO string; the Dispatcher Workspace
and field actions send it (`withJobRevision(job.updatedAt, ...)`), including
the ready-for-invoice acknowledgement (DEV-22 — `ready-for-invoice` previously
accepted no token, the one gap).

## Proposal-acceptance follow-ups (DEV-22) — 2026-11-24

(a) `Job.sourceProposalId` is a real foreign key, not just a unique column:
`FOREIGN KEY (source_proposal_id) REFERENCES proposals(id) ON DELETE RESTRICT
ON UPDATE CASCADE` (migration `20261124141015_add_job_source_proposal_fk`,
which also casts the column TEXT → UUID and audits that no job references
another org's proposal before applying). `JobsService.create()` rejects a
cross-org source proposal with the same 404 as a missing one; the FK is the
backstop for dangling references.

(b) The version-1 approval baseline freezes the accepted identity:
`customerId`, `serviceAddressId`, and the structured `serviceAddress` (id,
label, line 1/2, city, state, postal code, country) are recorded in
`acceptedBaselineJson` at conversion. Older baselines keep their recorded
fields and are never rewritten; the web parser (`web/src/lib/job-approved-baseline.ts`)
exposes the frozen fields as `acceptedCustomerId` / `acceptedServiceAddressId` /
`acceptedServiceAddress` (null on pre-freeze baselines). A proposal-derived
job still cannot move to another project or customer (409), but its live
`serviceAddressId` stays editable for field ops — the frozen address is the
baseline's, not the live row's.

(c) Rescheduling a dispatched job reverses its dispatch: the schedule and
reschedule routes accept `confirmDispatchReversal`; without it a dispatched
reschedule fails with 409 `dispatch_reversal_confirmation_required` and no
write. With it, the job returns to `scheduled`, `job.rescheduled` records
`dispatchReversed: true`, and a dedicated `job.dispatch_reversed` activity
event is written in the same transaction. The job must then be explicitly
redispatched — dispatch still requires `scheduled` status and at least one
active assignment. The Dispatcher Workspace shows the reversal warning with a
confirmation checkbox and disables Reschedule until it is checked.

## Emitted activity events

- job scheduling, rescheduling, dispatch, movement through field states, assignment changes, conflict overrides, reopening, and archiving write activity records; a confirmed reschedule of a dispatched job additionally writes `job.dispatch_reversed` in the same transaction
- separately, A12 publishes three canonical A8 business events from Jobs: `JobsService.schedule()` → `JobScheduled`, `addAssignment()` → `TechnicianAssigned`, and `complete()` → `WorkCompleted`. A12.1 makes these three canonical event writes part of the same database transaction as the corresponding business mutation. A required event-persistence failure now aborts and rolls back the enclosing schedule/assignment/completion mutation instead of being logged-and-ignored. The returned optional `athenaEvent?: { type, id }` reference remains additive for Athena tool wrappers. `reschedule()`, `updateAssignment()`, and the other field-state transitions (`startTravel`, `arrive`, `pause`, `resume`, `cancel`, `reopen`) do not publish a canonical event.

## Athena business tools (A12)

Four `app/modules/athena-tools/dispatcher/*` tools (`dispatcher.schedule-job`, `dispatcher.assign-technician`, `dispatcher.optimize-day`, `dispatcher.weather-impact`) and four `app/modules/athena-tools/field/*` tools (`field.job-context`, `field.update-job-status`, `field.add-note`, `field.create-recommendation`) call `JobsService`/`CrmService` directly, never Prisma. `field.update-job-status`'s A4 `permissions` is deliberately empty - `JobsService`'s own `assertFieldWorker`/`assertManager` and technician-assignment checks remain the real authorization boundary for who can transition a job, not an A4 `DomainPermission`. See `docs/athena/roadmap/A12-business-tool-rollout-implementation-plan.md` for the full tool catalog and permission mapping.

## Frontend surfaces

- jobs currently surface through the project workspace and related project detail pages
- a dedicated Dispatcher Workspace now exists at `web/src/app/(app)/dispatch/page.tsx` (`/dispatch`, linked from the authenticated nav): an org-wide, filterable work queue plus the dispatch-attention summary strip above, both consuming only the routes documented here — no new backend module, no fabricated data, no drag-and-drop/GPS/route-optimization/map/notification features
- the Dispatch workspace also includes a read-only diagnostics panel over the existing dispatch summary and `GET /api/v1/intelligence/activity?entityType=job` route. It links unscheduled, overdue, and needs-attention signals back to the existing queue and shows explicit activity empty/error states; it does not persist failed attempts or add alerting/notifications. Activity and counts remain organization-scoped or honestly assigned-only according to the existing backend/RLS contract.
- the workspace defaults to `needsAttention=true` (a "Needs attention" vs. "All jobs" View filter, shareable/refresh-safe via `?view=`) rather than every unarchived job, since surfacing jobs that actually need dispatcher action is the workspace's purpose — the default is a visible, changeable filter-bar control, not a hidden constraint, and every empty state offers a working path back to the unfiltered `?view=all` queue
- schedule times in the work-queue table render in the organization's timezone (or the UTC fallback), matching the summary strip's own caption — not the Next.js server process's local timezone, which the shared `formatDateTime` helper used elsewhere in this app does not account for
- the work queue paginates with Previous/Next controls that preserve every active filter/search param

## Tests

- `app/tests/jobs.service.test.ts`
- `app/tests/jobs.lifecycle.test.ts`
- `app/tests/jobs.controller.test.ts`
- `app/tests/jobs.migration.test.ts`
- `app/tests/dispatchRules.test.ts`
- `app/tests/rls.integration.ts`
- `app/tests/athena-events.transactional-rollback.integration.ts`
- `app/tests/athena-tools.dispatcher.schedule-job.contracts.test.ts`
- `app/tests/athena-tools.dispatcher.assign-technician.contracts.test.ts`
- `app/tests/athena-tools.dispatcher.optimize-day.contracts.test.ts`
- `app/tests/athena-tools.dispatcher.weather-impact.contracts.test.ts`
- `app/tests/athena-tools.field.job-context.contracts.test.ts`
- `app/tests/athena-tools.field.update-job-status.contracts.test.ts`
- `app/tests/athena-tools.field.add-note.contracts.test.ts`
- `app/tests/athena-tools.field.create-recommendation.contracts.test.ts`

## Known limitations

- richer dispatcher board UX remains separate from the core backend engine

## Deferred work

- advanced dispatch optimization and route planning

## S033 implementation contract

The Dispatcher Workspace includes a `Ready-to-invoice handoff` view backed by
`GET /api/v1/jobs?status=completed&readyForInvoice=false`. It exposes completed
jobs whose nullable `readyForInvoiceAt` marker is still empty. Owner, admin, and
dispatcher users can acknowledge a row through
`POST /api/v1/jobs/:jobId/ready-for-invoice`; the completed-only, organization/RLS
scoping, activity attribution, and idempotent repeat behavior remain enforced by
`JobsService`. This marker does not create, send, or post an invoice.

## Last verified date

2026-08-12


## S030 dispatcher verification (active)

The `/dispatch` workspace now exposes the existing organization-scoped assignment, schedule/reschedule, conflict-check, and named lifecycle endpoints through a same-origin authenticated client proxy. Active assignments exclude both removed and declined rows in application predicates and detail/list includes, matching technician visibility policy. Job creation applies the same assignable-crew rule as Dispatch assignment (see the canonical policy linked above — superseding the earlier technician-only requirement); no new status, role, permission, migration, or RLS policy was introduced.

## Identifier validation compatibility

Jobs, assignments, scheduling and field tool IDs retain their previous UUID-shaped parser contract using `z.guid()` after the Zod 4 security upgrade. The stricter new UUID validator is not allowed to reject existing legacy-shaped records solely because of a dependency update. Job assignment checks, manager-only scheduling, field transitions, conflict rules and tenant/RLS boundaries are unchanged. See `docs/architecture/API_VALIDATION_RUNTIME_UPGRADE.md` for dependency versions, verification and rollback.

## Personal field-task ownership and status updates (2026-10-27)

Implementation on `feat/field-task-ownership` adds nullable
`ProjectTask.assignedUserId` (user FK, no name-based backfill). Shared job tasks
remain readable. The Jobs-specific route is
`PATCH /api/v1/jobs/:jobId/tasks/:taskId/status`, with a strict payload of
status plus mandatory expectedUpdatedAt; the transaction locks Job/assignment
rows, checks tenant/identity/revision, updates atomically and records activity.
Role eligibility and RLS rules live in the
[RBAC matrix](../RBAC_MATRIX.md#personal-field-task-ownership-and-status-updates-2026-10-27);
404/409 outcomes and Job status rules live in
[workflow lifecycles](../WORKFLOW_LIFECYCLES.md#personal-field-task-ownership-and-status-updates-2026-10-27).

The migration and RLS shape for this feature, including the immutable-column
trigger and the denial of technician create/delete/reassignment, are covered in
the [RBAC matrix](../RBAC_MATRIX.md#personal-field-task-ownership-and-status-updates-2026-10-27).
DB-controlled timestamps retain millisecond revision precision.

Owner/admin/dispatcher may create or revise explicit assignment through the
Project Tasks forms and the existing guarded generic PATCH. The new scoped
`GET /api/v1/projects/:id/task-assignees` returns only permitted active-member
choices and a server-derived capability. Legacy estimator ordinary task writes
are preserved; this new identity-administration capability is not silently
granted. Existing office status/title/note updates do not revalidate historical
assignment eligibility unless identity or Job linkage changes.

Today and Field job details return a server-derived canUpdateStatus flag based
on the actual auth role, not the normalized settings presentation role. Only
explicit nonempty matching identity, revision and capability enable the shared
status editor; older/partial responses fail closed. UI saves use the narrow
Job endpoint and verify record/project/Job/status before showing success.
Assignment changes refresh the source and operational routes. No optimistic
queue dismissal, automatic retry, financial change or production migration.

This is a schema/RLS change requiring governed review and migration rehearsal
before activation. Unit/type/build and hosted PostgreSQL/browser results must
be recorded from the final head; authored tests alone are not certification.

## Accepted-proposal conversion (step 9; PR #810 merged 2026-11-04)

On an accepted proposal, **Create field job from accepted proposal** leads to
the existing service-address selection UI. Its authenticated backend route
`POST /api/v1/jobs/from-proposal/:proposalId` accepts only
`serviceAddressId`. Conversion authorization and denial rules are defined in
[Step 9 proposal-to-job conversion permission](../RBAC_MATRIX.md#step-9-proposal-to-job-conversion-permission);
accepted-to-Job lifecycle boundaries are defined in
[Proposal accepted → unscheduled Job handoff](../WORKFLOW_LIFECYCLES.md#proposal-accepted--unscheduled-job-handoff).
The service verifies project/customer/address consistency, copies the immutable
approval snapshot (including decimal-price strings), and uses a transaction
advisory lock before its existence check. A unique nullable proposal-source
index enforces one Job even under concurrency. Duplicate submissions return the
existing job and do not duplicate activity. A unique-violation race during
creation (P2002) re-reads and returns the existing job instead of failing.
The generic manual job path continues to work. Proposal-derived jobs cannot
change their project, customer, or address through normal Job updates.

The additive `20261028151000_accepted_proposal_job_handoff` migration is part
of the tracked migration set and applies through the normal deploy path;
nonproduction RLS, retry, and browser evidence remain release prerequisites.
Conversion creates the job only; it does not dispatch a crew.

## Approved baseline in Job workspace (PR #810)

The manager-only `/projects/[id]/jobs/[jobId]` handoff page reads `GET /api/v1/jobs/:jobId` under the existing tenant/RLS boundary and verifies the job belongs to the route's project. Its read-only display renders the frozen accepted proposal scope, price, exclusions, assumptions, terms and payment milestones without re-pricing from Costbook. The approved-proposal conversion form opens this page after creating/reusing the Job; standalone Jobs display a truthful no-baseline state. Scheduling and dispatch are still separate.


### Commercial snapshot data minimization (PR #810)

When the estimate behind an accepted proposal carries a saved internal Crew Plan and `ESTIMATE_CREW_PLAN_ENABLED` is on, conversion copies it into the baseline as `internalCrewPlan` (helper count/days and lead/helper allocation) so scheduling starts from the planned crew split; it inherits the baseline's manager-only visibility.

The accepted scope remains the executable Job description. The frozen commercial baseline is carried separately in `acceptedBaselineJson`; see [accepted proposal job snapshot read permissions](../RBAC_MATRIX.md#accepted-proposal-job-snapshot-read-permissions) for the access rule.

## Accepted-scope validation repair — 2026-10-30

Conversion now validates the proposal's recorded scope before creating a new
Job. See [accepted Job scope integrity](../WORKFLOW_LIFECYCLES.md#accepted-job-scope-integrity)
for the lifecycle rule and [API validation](../API_REFERENCE.md#accepted-scope-conversion-validation--2026-10-30)
for failure and retry behavior. No schema change is needed.

## Team & Time Edge security and scale contract (staging parity, 2026-11-09)

The existing `supabase/functions/team-time/index.ts` endpoint authenticates the Supabase
user, verifies active organization membership, and scopes reads and actions to
that organization. A technician may clock in for a Job only while an active
assignment exists: an assignment with `removed_at` or `declined_at` set
is not authority to clock in, even when its database row remains. Bootstrap
uses bounded pages for the organization roster, assigned Job metadata and
member profiles, rather than silently dropping records past the first page.
These are existing staging contracts now proposed for source parity with
`main` and must be validated with role/tenant-denial tests before release.

The Edge Function reads Supabase's JSON dictionaries
`SUPABASE_PUBLISHABLE_KEYS` and `SUPABASE_SECRET_KEYS` by their default
value and retains the legacy-key fallback. Modern secrets are passed as API
keys, not substituted as access JWTs; a valid caller bearer session remains
required for authorization. No key, session or service token is returned in
responses or logged.

**Deployment boundary:** The live `TradeOS Staging` Supabase `team-time`
Edge Function was still active as version 6, last updated 2026-09-24, when
inspected read-only on 2026-11-09. Its deployed source did not match the
repository's staging branch and lacked the `declined_at` predicate. Code
parity or green CI is not evidence the live function has been updated.
Protected staging deploy, version/source correlation, authenticated role
and tenant-denial probes, and separate production approval remain required.

## Job revision propagation — 2026-11-13

Field transition forms retain the loaded Job revision and dispatcher schedule,
reschedule and dispatch actions send the revision from the displayed list row.
Job list summaries now include `updatedAt`. Missing or malformed revisions fail
closed with refresh guidance; stale backend responses remain visible as errors.
This connects the optional Job optimistic-concurrency API to normal UI actions;
no lifecycle, role, tenant or migration semantics are changed.


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): the jobs `:taskId` path parameter (the one param #1427 left unguarded) is now UUID-gated at the router like `:jobId`, `:proposalId`, and `:assignmentId`; malformed values return `400 Validation failed` before the controller. Well-formed IDs are unchanged.

S102 (PR #1604): job arrival fires `on_job_start` billing milestones to due and job completion fires `on_completion` milestones (visibility only, never auto-invoice); triggers resolve the plan through the triggering job's source proposal (or established plan/job link), never project recency, so a second proposal's plan and standalone jobs are untouched; converting an accepted proposal writes a v2 accepted baseline carrying the frozen billing-plan milestones and the billing plan id (frozen absence of terms suppresses live post-send edits; only legacy proposals without a frozen package fall back to live terms), while v1 percent-only baselines are never rewritten. Job lifecycle and scheduling rules are otherwise unchanged.

## Prisma 7 migration — merged, serving staging (2027-01-01)

PR #1773 (merged 2027-01-01, `143f12c82`) moved Prisma 6.19.3 → 7.10.1: the generated client moves to
`app/generated/prisma`, the datasource URL moves to
`app/prisma.config.ts`, and every client is built through
`app/db/createPrismaClient.ts` with a `max: 1` pg-adapter pool (Prisma 7
ignores `connection_limit`). For the subject of this document there is no
API, schema-model, migration, RLS-policy, permission, workflow, or
behavior change — only the client import/construction path. Merged 2027-01-01 (`143f12c82`, PR #1773) after Render-staging
displacement proof; staging serves Prisma 7, production runtime
proof waits for Vercel serving return (Jan 23, 2027). This
document's shipped-behavior claims are otherwise unchanged.
