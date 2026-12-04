---
status: draft
owner: platform
last_verified: 2026-12-04
source_of_truth: false
---

# Athena scheduling design (Family C)

## 1. Problem and approved flow

Three scheduling capabilities are missing from Athena, and two of them are
open beta feature gaps, not defects:

- **Fix-list item 15:** there is no organization-wide site-visit schedule.
  Visits live inside each project only; a contractor cannot see all upcoming
  visits in one place, so visits get missed or double-booked across jobs.
- **Fix-list item 16:** there are no crew groups. Today / Dispatch shows
  assigned people from scheduled Jobs only; there is no crew-group entity or
  aggregation, so crew planning stays manual.
- **Dispatcher gap:** there is no dedicated reschedule action. The existing
  `schedule-job` tool schedules *or* reschedules through
  `JobsService.schedule()`, so a move of an already-scheduled job is
  indistinguishable from a first-time schedule — no required reason, no
  dispatch-reversal confirmation, no optimistic-concurrency token, and it
  publishes a `JobScheduled` event for a job that was already scheduled.
  The `weatherImpact` tool can surface weather that should move a job, but
  there is no auditable move action to pair it with.

**Approved flow** — the contractor (or Athena, on the contractor's behalf)
schedules a site visit, assigns a crew to a job, or moves a scheduled job,
and each action goes through the same deterministic path as the existing
dispatcher tools: Zod-validated input, A4 role permission, delegation to the
owning application service (which owns conflict detection, status rules, and
event publishing), a deterministic error on any violation, and an
`org-record` result the chat renderer can cite. Nothing is invented: no
time, no assignment, and no crew is ever guessed into existence.

**Scope of this design.** Three new tools in a new directory
`app/modules/athena-tools/scheduling/`, each delegating to an application
service that owns the state transition. This design also decides the two
data-model questions the program plan left open (site-visit scheduling
fields, crew-group tables) so the implementation lane does not have to
re-litigate them. It does **not** design the org-wide schedule UI or the
crew-management UI — those are product surfaces that read the services
specified here; the tools are the Athena surface.

**Risk classification (approval-gap rule).** All three tools are
**low-risk** under the established classification: reversible through a
compensating action, no money movement, no invoice/payment/customer-financial
record touched, no email or message sent. No tool in this design is
medium- or high-risk, so **no founder review is required for registration
on risk grounds**. This is stated explicitly because the program plan
requires it. The human gates that do exist are the A4 role permissions, the
conflict-override rule (owner/admin only, with a reason), and the
dispatch-reversal confirmation (§4, §7).

## 2. Ground truth: what exists today

Verified against main `42f9adb6` for this design. Every claim below names
its source so the implementation lane can re-verify it.

| Fact | Source |
| --- | --- |
| `SiteVisit` has **no scheduled time and no status**. It is a record of a completed visit: `transcript`, `notes`, `detailsJson`, `measurementsJson`, `confidenceScore`, `intakeResultJson`, `projectId`, optional `jobId`. | `app/prisma/schema.prisma`, `model SiteVisit` (`site_visits`) |
| Creating a visit requires `crm.write` and records a `site_visit.created` activity event. There is no schedule/reschedule/cancel path for visits. | `app/backend/controllers/projects.controller.ts` (~line 340) |
| Project overview counts read the `siteVisits` array from the project payload; a visit is not a job (`jobs: 0` after only a visit is correct). | Fix-list item 12 (#1228, merged) |
| `Job` carries `scheduledStart` / `scheduledEnd`, arrival windows, `estimatedDurationMinutes`, `actualStart` / `actualEnd`. | `app/prisma/schema.prisma`, `model Job` (`jobs`) |
| `JobAssignment` is per-user: `userId`, `assignmentRole`, `isLead`, `assignedById`, `acceptedAt` / `declinedAt` / `removedAt`. There is **no crew-group entity** anywhere in the schema. | `app/prisma/schema.prisma`, `model JobAssignment` (`job_assignments`) |
| `JobsService.schedule()` and `JobsService.reschedule()` both call the private `applySchedule(jobId, input, isReschedule)`. `schedule()` publishes a `JobScheduled` canonical event; `reschedule()` does not — it records a `job.rescheduled` job event instead. | `app/modules/jobs/service.ts:588-604` |
| `applySchedule` refuses archived jobs, completed jobs (must be reopened), cancelled jobs (must be reopened), and any status outside `JOB_ACTION_RULES.schedule.allowedFrom` = `unscheduled`, `scheduled`, `dispatched`. Rescheduling a `dispatched` job reverses its dispatch and requires `confirmDispatchReversal`, else 409 with code `dispatch_reversal_confirmation_required`. | `app/modules/jobs/service.ts:1052-1100`, `app/modules/jobs/lifecycle.ts:22-33` |
| `validateScheduleRange` requires start < end and a same-day-compatible arrival window. It does **not** reject a window in the past. | `app/modules/jobs/service.ts:1705-1737` |
| Conflict detection locks technician schedules, collects overlaps across the technician's active jobs, and `assertConflictsAllowed` refuses unless the actor's role is in `OVERRIDE_ROLES` = `owner`, `admin` **and** `overrideConflict` is set with an `overrideReason`. A conflict override is recorded as a `job.schedule_conflict_overridden` job event. | `app/modules/jobs/service.ts:59`, `:430`, `:664`, `:764`, `:1096` |
| `addAssignment` requires an active technician, reactivates a declined assignment instead of duplicating it, and publishes `TechnicianAssigned`. Removing an assignment is the compensating action. | `app/modules/jobs/service.ts:645-770` |
| `team_time_*` tables (`team_time_profiles`, `team_time_shifts`, `team_time_events`) exist only as raw-SQL migrations with forced RLS. **No application service in `app/` or `web/` reads or writes them** (only tests reference them). They are time-tracking tables, not scheduling tables. | `app/prisma/migrations/20261030004500_team_time_foundation/migration.sql`; grep over `app/`, `web/` |
| `dispatch.manage` is held by owner, admin, dispatcher, and legacy estimator (mapped to dispatcher). Technicians hold only `crm.read`, `billing.read`, `notes.write`, `activity.read`, `costbook.read` — no mutating permission except `notes.write`. | `app/domain/contracts.ts` (`rolePermissions`) |
| Tool definition contract: `risk: "low" | "medium" | "high"`, `confirmationPolicy: "never" | "contextual" | "always"`, `idempotency: "required" | "optional" | "not_supported"`, `compensationPolicy: "none" | "compensating_action" | "service_transaction" | "draft_only"`. | `app/modules/athena-tool-registry/types.ts:16-19` |
| Evidence kinds: `org-record`, `knowledge-reference`, `reviewed-registry`, `org-memory`, `user-supplied`, `owner-stated`, `derived`. No new kind exists for scheduling. | `app/modules/athena-kernel/types.ts:124-131` |
| The tool registry (`app/modules/athena-tools/registry.ts`) is **coordinator-owned** (program plan §5). No lane edits it without the coordinator's say-so. | Program plan §5 |

**Consequences that shape this design.** A site-visit scheduler cannot reuse
an existing scheduled-visit row — there is none — so §3 decides the
data-model extension. A crew-group assigner cannot reuse an existing group
entity — there is none — so §3 decides the tables. A reschedule tool must
not duplicate `schedule-job`: the two tools delegate to two different
service methods with different events, preconditions, and audit trails
(§3.3, §7).

## 3. Tool surface

**Decision: three new tools, one new directory
`app/modules/athena-tools/scheduling/`, each a thin `defineTool` wrapper
delegating entirely to an application service — the exact pattern of the
five existing dispatcher tools. No tool performs Prisma access, conflict
detection, or status-transition logic of its own.**

| Tool | Id | Delegates to | Kind |
| --- | --- | --- | --- |
| Schedule site visit | `tradeos.athena.tools.scheduling.schedule-site-visit` | New `SiteVisitsService.schedule()` (`app/modules/site-visits/service.ts`, new module) | State-changing |
| Assign crew | `tradeos.athena.tools.scheduling.assign-crew` | New `CrewGroupsService.assignCrewToJob()` (`app/modules/crew-groups/service.ts`, new module), which calls `JobsService.addAssignment` per member inside one transaction | State-changing |
| Reschedule job | `tradeos.athena.tools.scheduling.reschedule-job` | Existing `JobsService.reschedule()` | State-changing |

Common tool-definition values (all three): `version: "1.0.0"`,
`owner: "athena-tools-scheduling"`, `risk: "low"`,
`confirmationPolicy: "contextual"`, `timeoutMs: 10_000`,
`idempotency: "optional"`, `compensationPolicy: "compensating_action"`.
`resourceScope` is set per tool below. All three take their actor from the
execution context (`execution.orgId`, `execution.actor`, `execution.role`)
exactly as the dispatcher tools do, and build the service actor with
`getRolePermissions(execution.role)` — never a caller-supplied role.

### 3.1 `schedule-site-visit` — org-wide site-visit scheduler (fix-list item 15)

**What it does.** Creates a *scheduled* site visit: a `SiteVisit` row in
status `scheduled` with a window, an optional assignee, and an optional job
link. It is the write half of the org-wide schedule; the read half is the
service query `listOrgSchedule` (§8), which the future schedule view reads.
The tool does not create a Job — a visit is a project-intake artifact, and
creating a job requires a customer, a service address, and a job type the
visit does not have.

**Data-model decision (decided here, not left open).** Extend the existing
`site_visits` row — do not create a second table.

| Decision | Rationale |
| --- | --- |
| Add nullable `scheduledStart`, `scheduledEnd` (`timestamptz`), `status` (`scheduled` \| `completed` \| `cancelled`, default `scheduled` for rows created by this tool), `assigneeId` (nullable FK to users), `idempotencyKey` (nullable) to `site_visits` via migration in the implementation PR. Backfill existing rows to `status = 'completed'`, `scheduled* = NULL` — every existing row is a completed visit. | A visit is one entity with a lifecycle. A second table would split the record, fork the project-counts path (#1228 proved the counts read the `siteVisits` array), and force every visit reader to union two sources. |
| A scheduled visit does **not** count in the project's completed-visits count until its status becomes `completed`. The org-wide schedule query counts `status = 'scheduled'` rows. | Preserves the #1228 invariant (a visit counts once it exists as a record) while keeping the schedule view honest: a visit booked for Tuesday is not a visit that happened. |
| Capturing a visit against a scheduled row (the existing create/update flow with a `scheduledVisitId`) marks that row `completed` and fills in the intake fields, instead of creating a second row. | One visit, one row, from booking to completion. The implementation PR states the exact endpoint change; the tool itself never completes a visit. |
| Cancel is a status flip to `cancelled` (row kept for audit), not a delete. | A cancelled visit must stay visible in history; deleting it would erase the double-booking evidence. |

Rejected alternative: a separate `site_visit_schedules` table. Rejected
because it duplicates the visit identity, splits RLS policy across two
tables for one concept, and makes "the visit" ambiguous in every reader.
The extension is a migration, so the implementation PR is in the PR-only /
human-decision category for schema changes and carries the ADR-009 record
citing the 2026-11-21 blanket authorization (§11).

**Zod input schema:**

```ts
scheduleSiteVisitInputSchema = z.object({
  projectId: z.guid(),
  scheduledStart: z.string().datetime(),
  scheduledEnd: z.string().datetime(),
  assigneeId: z.guid().optional(),          // technician going; omit for an unstaffed booking
  jobId: z.guid().optional(),               // link to an existing job on the same project
  notes: z.string().max(500).optional(),    // shown on the schedule; same 500-char bound as team_time note
  idempotencyKey: z.string().max(128).optional(),
});
```

**Service rules (owned by `SiteVisitsService.schedule()`, not the tool):**

- 404 when the project is missing or in another org (never leak existence
  across tenants — same rule as `assertJobContext`); 404 when `jobId` names
  a job on another project or in another org; 404 when `assigneeId` is not
  an active technician in the org.
- 400 when `scheduledEnd <= scheduledStart` (mirrors
  `validateScheduleRange`).
- **Past window: refuse.** A window whose end is already past is refused
  with a deterministic 409 (`cannot schedule a visit in the past`). This is
  a new rule for a new service — there is no legacy behavior to preserve,
  unlike jobs (§3.3).
- **Double-booking: refuse with conflicts named.** When `assigneeId` is set,
  the service checks the assignee's overlap across scheduled visits
  (`site_visits`, `status = 'scheduled'`) **and** active jobs (the same
  overlap definition `JobsService.collectConflicts` uses, over
  `ACTIVE_SCHEDULE_STATUSES`). An overlap is a 409 naming each conflicting
  visit/job, its window, and the fix. Owner/admin may override with
  `overrideConflict: true` + `overrideReason` (mirroring
  `assertConflictsAllowed` / `OVERRIDE_ROLES`); the override is recorded as
  a `site_visit.schedule_conflict_overridden` activity event. A non-owner
  override attempt is refused, never silently honored.
- Same-project overlap with no shared assignee is **allowed**: two people
  can visit one project together. The conflict is about a person's time,
  not a project's.
- On success the service records a `site_visit.scheduled` activity event
  (mirroring `site_visit.created`) and publishes a canonical
  `SiteVisitScheduled` Athena event via the same publisher pattern
  `JobsService` uses, with idempotency key
  `site-visit:{visitId}:scheduled:{scheduledStart}:v1`. The tool wraps the
  service's own event ref with `eventRef()` and never fabricates one.
- Idempotency: a repeat call with the same client `idempotencyKey` for the
  same project returns the existing scheduled visit instead of creating a
  second row (uniqueness on `(orgId, projectId, idempotencyKey)` where the
  key is set, following the `JobExpense.idempotencyKey` pattern). Without a
  client key, each call creates a row — the planner must pass a key when it
  retries.

**Output data:** the scheduled visit (`siteVisitId`, `projectId`, `jobId`,
`assigneeId`, `scheduledStart`, `scheduledEnd`, `status: "scheduled"`),
plus `conflicts: []` on success. **Compensating action:** cancel (status
flip) or reschedule the visit to another window.

### 3.2 `assign-crew` — crew-group assignment (fix-list item 16)

**What it does.** Assigns a crew — a named group of technicians, or an
ad-hoc set passed in the call — to a job, atomically: one transaction, one
`job.crew_assigned` event, one lead. It composes the existing
single-technician primitive; it does not replace it.

**Data-model decision (decided here).** New tables — Option A. The program
plan allowed this lane to decide or to record it as open; this design
decides, because the requirement ("crew groups with their assigned jobs",
viewable on Today/Dispatch) needs a persistent, nameable entity and the
alternatives fail that requirement.

| Option | Verdict | Rationale |
| --- | --- | --- |
| **A. New tables `crew_groups` + `crew_group_members`** (`orgId`, `name`, `leadUserId`, `isActive`; members: `crewGroupId`, `userId`, `joinedAt`, `removedAt`; `job_crew_assignments`: `jobId`, `crewGroupId`, `assignedById`, `assignedAt`, `removedAt`) — all org-scoped, forced RLS, following the `job_assignments` / closeout-workspace pattern (direct `orgId`, forced RLS). | **Chosen** | A group is a real entity: it has a name the dispatcher recognizes, a lead, membership history, and a job assignment that can be listed, removed, and audited as one thing. Only a table gives Today/Dispatch a "crew groups with their assigned jobs" aggregation to render. |
| B. A `crewGroupId` / label column on `job_assignments`. | Rejected | A label is not a group: no name, no lead, no membership outside a job, no way to list "all crews" or assign the same crew twice. It also mutates the existing assignment table's meaning for every reader. |
| C. No persistence — the tool just loops `addAssignment` over an ad-hoc id list. | Rejected as the *group* concept | It assigns people, not a crew. There would be nothing to show on Today/Dispatch as a group and nothing to re-assign next week. Ad-hoc sets are still supported (below) as a *call shape*, not as the group model. |

The migration lands in the implementation PR (PR-only category, ADR-009
record, §11). Group creation and membership management are service methods
(`createCrewGroup`, `addCrewMember`, `removeCrewMember`) specified here so
the product UI can build on them; they are **not** a fourth Athena tool in
v1 (§12 open decision).

**Zod input schema:**

```ts
assignCrewInputSchema = z.object({
  jobId: z.guid(),
  crewGroupId: z.guid().optional(),
  technicianIds: z.array(z.guid()).min(1).max(12).optional(),
  leadUserId: z.guid().optional(),          // must be a member of the crew; omit to keep the job's existing lead or take the first member
  overrideConflict: z.boolean().optional(),
  overrideReason: z.string().min(1).max(500).optional(),
}).refine(
  (v) => (v.crewGroupId ? !v.technicianIds : !!v.technicianIds),
  { message: "Provide exactly one of crewGroupId or technicianIds" },
);
```

Max 12 members: a crew larger than 12 is a dispatch error, not a crew —
the bound keeps the atomic transaction and the conflict check bounded, and
a larger gang is assigned as two crews. The bound is a design constant the
implementation PR may adjust only with a stated reason.

**Service rules (owned by `CrewGroupsService.assignCrewToJob()`):**

- Exactly one of `crewGroupId` / `technicianIds`. A `crewGroupId` resolves
  to the group's active members (removed members excluded); an empty group
  is a 409 ("crew group has no active members").
- 404 when the job is missing or in another org; 404 when the group is
  missing, inactive, or in another org; 404 when any `technicianId` is not
  an active technician in the org. Membership is resolved inside the same
  transaction as the assignment, so a member removed mid-call cannot slip
  in.
- **Atomicity: all or nothing.** Each member is assigned via the existing
  `JobsService.addAssignment` semantics (conflict check, active-technician
  validation, declined-assignment reactivation) inside one transaction.
  One member conflicted, one member invalid, or one member already
  declined-and-reactivated — the whole call still succeeds or fails as one
  unit; a failure assigns nobody. There is no partial crew.
- **Already assigned is a no-op success, not an error.** A member with an
  active assignment to the job (same role) is skipped, not duplicated —
  the call is idempotent over the job's current crew. A member whose
  assignment was declined is reactivated, matching existing
  `addAssignment` behavior.
- **Lead rule.** At most one lead per job. If `leadUserId` names a member
  and the job already has a *different* lead, the call is refused with a
  409 naming the existing lead — the tool never silently demotes a lead.
  If `leadUserId` is omitted and the job has no lead, the first member
  becomes lead; if the job already has a lead, no new lead is set.
- **Crew already assigned: refuse, don't duplicate.** If the same
  `crewGroupId` already has an active `job_crew_assignments` row for the
  job, the call is refused with a 409 ("crew already assigned to this
  job") — the fix is to remove the crew assignment first or assign
  individuals. This is the crew-level equivalent of the already-assigned
  no-op, kept strict because a second crew-assignment row would double
  the aggregation on Today/Dispatch.
- **Conflict rule (per member, same as §3.1).** A member overlapping an
  active job in the job's window is a conflict; the whole call refuses
  with a 409 naming each conflicted member and their conflicting job.
  Owner/admin override with `overrideConflict` + `overrideReason` applies
  to the whole crew at once and is recorded once as
  `job.schedule_conflict_overridden` with the crew in metadata.
- On success the service records one `job.crew_assigned` job event (crew
  id or ad-hoc member list, per-member assignment ids) and publishes one
  canonical `CrewAssigned` Athena event, idempotency key
  `job:{jobId}:crew-assigned:{crewGroupId | ad-hoc-hash}:v1`. The tool
  wraps the service's event ref only.
- A crew assignment does **not** change the job's schedule, status, or
  existing individual assignments. It adds members; it never removes
  anyone. Removal is a separate service call (`removeCrewFromJob`), the
  compensating action.

**Output data:** the job id, the crew group id (or `null` for ad-hoc), the
per-member assignment rows created / skipped / reactivated, and the lead.
**Compensating action:** `removeCrewFromJob` (removes the crew's
assignments in one transaction) or per-member `removeAssignment`.

### 3.3 `reschedule-job` — move a scheduled job (pairs with `weatherImpact`)

**What it does.** Moves an already-scheduled job to a new window, with a
required reason, through the existing `JobsService.reschedule()`. It is the
tool the planner routes to when the job already has a window — including
when `weatherImpact` says the weather should move it. It does not call any
weather provider and does not re-read weather itself: `weatherImpact` stays
the read surface, this tool is the move.

**Why a separate tool instead of extending `schedule-job` (decided here).**
`schedule-job` delegates to `JobsService.schedule()`, which publishes a
`JobScheduled` event and accepts an unscheduled job. `reschedule-job`
delegates to `JobsService.reschedule()`, which records a `job.rescheduled`
job event, publishes no `JobScheduled` event, enforces the
dispatch-reversal confirmation, and supports the optimistic-concurrency
token. One tool per service method keeps the event stream honest (a move is
not a first schedule), keeps the preconditions distinct, and lets the
planner's intent ("schedule this" vs "move this") route deterministically.
Changing `schedule-job` to do both jobs would either break its existing
contract or silently reschedule through the wrong event. The known wart is
recorded, not hidden: `schedule-job` today also reschedules (its
description says so) — this design does not change its behavior, and the
planner should prefer `reschedule-job` for moves (§7).

**Zod input schema** (window fields identical to `scheduleJob`, plus the
three move-specific fields):

```ts
rescheduleJobInputSchema = z.object({
  jobId: z.guid(),
  scheduledStart: z.string().datetime(),
  scheduledEnd: z.string().datetime(),
  arrivalWindowStart: z.string().datetime().optional(),
  arrivalWindowEnd: z.string().datetime().optional(),
  estimatedDurationMinutes: z.number().int().positive().optional(),
  reason: z.string().min(1).max(500),               // required: why the job moves; recorded in the job event
  confirmDispatchReversal: z.boolean().optional(),  // required by the service when the job is dispatched
  overrideConflict: z.boolean().optional(),
  overrideReason: z.string().min(1).max(500).optional(),
  expectedUpdatedAt: z.string().datetime().optional(), // optimistic-concurrency token: the job's updatedAt as last read
});
```

**Service rules — all inherited from `JobsService.reschedule()` /
`applySchedule`, none invented by the tool:**

- **Precondition: the job must already have a window.** A job with no
  `scheduledStart` / `scheduledEnd` (status `unscheduled`) is refused with
  a 409 ("job has no schedule to move — use schedule-job"). The service
  does not enforce this today — `applySchedule` accepts any allowed-from
  status — so the implementation adds this one precondition check in the
  tool's execute path or, preferably, in a thin service wrapper that calls
  `reschedule()` after asserting the existing window. The check lives in
  exactly one place and the implementation PR names it.
- **Statuses:** allowed from `unscheduled` (refused by the precondition
  above), `scheduled`, `dispatched` — the `JOB_ACTION_RULES.schedule`
  set. Refused with a deterministic 409 otherwise, with the reason the
  service already gives:
  - `completed` → "must be reopened before rescheduling";
  - `cancelled` → "must be reopened before rescheduling";
  - `traveling` / `on_site` / `paused` → not in `allowedFrom`, so
    **rescheduling past a job start is refused**: a job already in
    progress cannot be moved; it must be completed, paused-and-cancelled,
    or otherwise closed first. The refusal names the current status and
    the fix. This is the eval case the program plan calls out (§10).
  - `archived` → refused.
- **Dispatch reversal:** rescheduling a `dispatched` job returns the job to
  `scheduled` and requires `confirmDispatchReversal: true`; without it the
  service refuses with 409 code `dispatch_reversal_confirmation_required`.
  The tool surfaces that code unchanged — the planner must ask the
  contractor to confirm, not re-try silently. A routine schedule edit can
  never silently un-dispatch field work.
- **Conflicts:** the job's currently assigned technicians are re-checked
  against the new window (`collectConflicts`, excluding the job itself);
  a conflict is a 409 naming the technician and the conflicting job,
  overridable only by owner/admin with `overrideConflict` + `overrideReason`.
- **Past window: inherits the service behavior (no check).** Unlike
  §3.1, a move into the past is permitted by `applySchedule` and this tool
  does not add a past check — a past move is treated as a record
  correction, and the required `reason` makes it auditable. The asymmetry
  with §3.1 is deliberate (new service, new rule vs. shared service, shared
  behavior) and is recorded as an open founder decision in §12: a stricter
  past-window rule for reschedule would change `applySchedule` and therefore
  `schedule-job` too, and must not be snuck in through this tool.
- **Optimistic concurrency:** when `expectedUpdatedAt` is supplied, the
  service refuses (revision error) if the job changed since the caller read
  it. A retry after a successful move must re-read the job (via
  `activeJobs` / `jobContext`) for a fresh token — retrying with the stale
  token refuses again, by design. When omitted, no revision check runs.
- On success the service records `job.rescheduled` (previous window,
  new window, reason, `dispatchReversed` flag) and, when a dispatch was
  reversed, `job.dispatch_reversed`. No `JobScheduled` event is published.
  The tool returns the job DTO plus `previousScheduledStart` /
  `previousScheduledEnd` in its data, so the compensating action — moving
  the job back — is constructible from the result alone.

**Output data:** the rescheduled job DTO, the previous window, the reason,
and whether the dispatch was reversed. **Compensating action:** a second
`reschedule-job` call restoring the previous window (with its own reason).

## 4. Authorization (A4)

**Decision: role permissions follow the owning service's existing gate, not
a new permission. No new `DomainPermission` is introduced in v1.**

| Tool | Tool `permissions` | Roles that hold it | Who is refused |
| --- | --- | --- | --- |
| `schedule-site-visit` | `["crm.write"]` | owner, admin, dispatcher, estimator (legacy → dispatcher) | technician, viewer |
| `assign-crew` | `["dispatch.manage"]` | owner, admin, dispatcher, estimator (legacy → dispatcher) | technician, viewer |
| `reschedule-job` | `["dispatch.manage"]` | owner, admin, dispatcher, estimator (legacy → dispatcher) | technician, viewer |

Reasoning, per tool:

- **`schedule-site-visit` takes `crm.write`, not `dispatch.manage`.**
  The existing HTTP path that creates a visit requires `crm.write`
  (`projects.controller.ts`), and a visit is a project-intake artifact, not
  a dispatch record. Giving the tool `dispatch.manage` would widen who can
  create visits beyond the HTTP path; giving it `crm.write` keeps the tool
  and the endpoint in agreement. The consequence is intentional: a
  technician cannot book visits through Athena, exactly as they cannot
  through the API.
- **`assign-crew` and `reschedule-job` take `dispatch.manage`**, matching
  `assign-technician` and `schedule-job`. A technician holds no mutating
  permission except `notes.write` (A4), so technicians are refused at the
  tool boundary before any service call — the same posture as the existing
  dispatcher tools. The service's own `assertManager` check remains as
  defense in depth; the tool never relies on the service to enforce what
  the registry already refused.
- **Conflict override is owner/admin only**, enforced by the service
  (`OVERRIDE_ROLES`), not by the tool: a dispatcher who passes
  `overrideConflict: true` is refused by the service, and the tool surfaces
  that refusal. The tool must not pre-filter overrides — the service is the
  single authority, so the override rule cannot drift between the tool and
  the HTTP path.
- **Dispatch reversal is a confirmation, not a permission.** Any
  `dispatch.manage` holder may reschedule a dispatched job, but only with
  `confirmDispatchReversal: true` — the confirmation is the human gate,
  and the tool's `confirmationPolicy: "contextual"` is what surfaces it to
  the contractor. A dispatched job is never silently un-dispatched by an
  Athena call.

**No tool sends, deletes, or pays.** None of the three tools sends email or
messages, deletes data, or touches invoices, payments, or customer financial
records — the same boundary as the existing 22 tools. Cancellation of a
visit is a status flip, not a delete.

## 5. Evidence kinds and Truth Protocol treatment

**Decision: scheduled / assigned / rescheduled state is `org-record`
evidence. No new evidence kind, no new claim state, no decision-table
change. The Truth Protocol's D1/D2 price rules do not apply — there are no
amounts here — but its grounding rules do.**

| State | Evidence kind | Claim kind | What the chat renderer may assert |
| --- | --- | --- | --- |
| A scheduled visit (window, project, assignee) | `org-record` — the `site_visits` row, provider `tradeos.athena.tools.scheduling` | `date` | "Site visit scheduled for <window> at <project>" — only while `status = 'scheduled'` and only with the window from the row. |
| A crew assignment (members, lead, job) | `org-record` — the `job_assignments` rows + `job_crew_assignments` row | — (relational fact, not a measurement/date/amount claim) | "Crew <name> assigned to job <number>" — with the member list from the rows. |
| A rescheduled job (new window, previous window, reason) | `org-record` — the `jobs` row + the `job.rescheduled` job event | `date` | "Job moved to <new window> (was <old window>)" — the previous window is cited from the event, never from memory. |

Rules the implementation must honor:

- **No claim without a row.** A tool result asserts only what the service
  just wrote and returned. A failed call (409, 404, 400) asserts nothing —
  the failure names the conflict or the missing record instead. The tool
  never renders a scheduled time it did not persist.
- **Supersession.** A reschedule supersedes the prior scheduled-time claim:
  after `job.rescheduled`, the old window must never be asserted as the
  job's schedule. The same holds for a visit rescheduled or cancelled, and
  for a crew removed from a job. The superseding event (`job.rescheduled`,
  `site_visit.rescheduled`, `job.crew_removed`) is the audit record; the
  chat renderer reads current state, not the superseded claim.
- **A scheduled date that has passed is "missed", not "upcoming".** The
  org-wide schedule query (§8) separates upcoming from missed visits. A
  tool result or chat answer must not assert a past-due scheduled visit as
  still upcoming — the row's status is the truth, and a missed visit stays
  `scheduled` until a human completes, reschedules, or cancels it. Whether
  a missed visit auto-transitions is an open product decision (§12); v1
  does not invent the transition.
- **No stale-price analogue.** D1 staleness (90 days materials / 12 months
  labor) governs prices, not calendars. A scheduled window does not go
  stale; it passes. The only time-based rule is the §3.1 past-window
  refusal for new visits.
- **Conflict overrides are labelled, not hidden.** When a schedule was
  created over a conflict by owner/admin override, the result carries the
  override (conflicting job named, reason recorded) as a warning — the same
  shape as `optimizeDay`'s `athena_schedule_conflicts_detected` warning —
  so the contractor sees that the schedule they asked for contains a known
  double-booking.
- **No `owner-stated` / `user-supplied` laundering.** The contractor's words
  ("move it to Tuesday") are the *request*, not the evidence. The evidence
  is the row the service wrote. If the row and the request disagree (the
  service normalized, refused, or overrode), the row wins and the result
  says so.

## 6. Failure modes — deterministic errors, never guesses

**Decision: every failure is a deterministic error naming the record, the
rule, and the fix. The tool never guesses a time, a person, a crew, or a
job, and never silently substitutes one for another.**

| Situation | Result | Fix the error names |
| --- | --- | --- |
| Project / job / group / technician not found, or in another org | 404, same wording as the service (`<Entity> <id> not found`) | Check the id; the id is never corrected to a "closest match". |
| `scheduledEnd <= scheduledStart`; arrival window incompatible with the scheduled date | 400 from `validateScheduleRange` | Correct the window. |
| Visit window entirely in the past (§3.1) | 409, "cannot schedule a visit in the past" | Pick a future window. |
| Assignee double-booked (visit or active job overlap) | 409, each conflicting visit/job named with its window | Pick another time / assignee, or owner/admin override with a reason. |
| Crew member double-booked | 409, each conflicted member + conflicting job named; nobody assigned | Same as above; the override applies to the whole crew. |
| Crew group has no active members | 409 | Add members to the group first. |
| Same crew already assigned to the job | 409, "crew already assigned to this job" | Remove the crew assignment first, or assign individuals. |
| `leadUserId` names a non-member | 400 | Name a member, or omit it. |
| `leadUserId` names a member while another lead exists | 409, existing lead named | Remove/reassign the existing lead first. |
| Both / neither of `crewGroupId` / `technicianIds` | 400, "Provide exactly one of crewGroupId or technicianIds" | Provide exactly one. |
| Job has no window (`reschedule-job` on an unscheduled job) | 409, "job has no schedule to move — use schedule-job" | Call `schedule-job` (first schedule). |
| Job `traveling` / `on_site` / `paused` (reschedule past a job start) | 409, current status named | Complete, cancel, or otherwise close the job first. |
| Job `completed` / `cancelled` | 409, "must be reopened before rescheduling" | Reopen the job first (owner/admin). |
| Job `archived` | 409 | Unarchive first. |
| Job `dispatched` without `confirmDispatchReversal` | 409, code `dispatch_reversal_confirmation_required` | Confirm the reversal explicitly; the planner asks, never retries silently. |
| `expectedUpdatedAt` stale | Revision error (409) | Re-read the job for a fresh token, then retry. |
| Override attempted by dispatcher (not owner/admin) | 409 from the service | Ask an owner/admin, or pick a non-conflicting window. |
| Invalid datetime / non-UUID id / `technicianIds` over 12 | 400 from Zod / service validation | Correct the input. |
| Service / database failure mid-transaction | 500, transaction rolled back, nothing partially assigned or scheduled | Retry with the same idempotency key where one was supplied. |

**What never happens on failure.** No partial crew (the transaction rolls
back), no visit row without a window, no job left half-moved, no event
published for a failed call, no "closest" technician/crew/job substituted,
no past window silently moved forward to "now". A refused call writes
nothing except, where the service already does so, the refusal's audit
record — and a refused `reschedule-job` writes no `job.rescheduled` event.

## 7. Interaction with the existing dispatcher tools — extend, don't replace

**Decision: the three new tools extend the dispatcher family; no existing
tool changes behavior, is deprecated, or is re-implemented.**

| Existing tool | Relationship to the new tools |
| --- | --- |
| `schedule-job` (`JobsService.schedule()`) | **Unchanged.** Still schedules or reschedules. The planner routes first-time scheduling here and moves to `reschedule-job`. Its dual behavior is a known wart (recorded in §3.3), not fixed in this design — changing it would alter a registered tool's contract. |
| `assign-technician` (`JobsService.addAssignment()`) | **Primitive, reused.** `assign-crew` calls `addAssignment` per member inside one transaction. Single-technician assignment stays on this tool; crew assignment never re-implements the conflict check, the active-technician check, or the declined-reactivation rule. |
| `optimize-day` (dispatch summary + `getScheduleConflicts`) | **Consumer, unchanged.** Crew assignments and reschedules flow into the same `job_assignments` / `jobs` rows it already reads, so its conflict surface improves with no code change. A scheduled visit does not appear in `optimize-day` — it is not a job — which is why the org-wide schedule query (§8) is specified separately. |
| `active-jobs` (read-only dispatch view) | **Read surface, unchanged.** The planner re-reads a job here (or via `jobContext`) to obtain a fresh `updatedAt` token before a `reschedule-job` retry (§3.3). |
| `weather-impact` (read-only weather context) | **Motivator, unchanged.** It surfaces weather; it never moves a job. The pairing is planner-level: `weather-impact` says the weather should move a job → the planner calls `reschedule-job` with a `reason` citing the weather. No new weather provider, no weather call inside the reschedule tool, no invented integration. |
| Estimator / field / office / costbook tools | **No interaction.** Scheduling tools neither read estimates nor write field logs. Family E (field logging) time entries sit on `team_time_shifts` (§2); this family does not touch `team_time_*` — crew membership is not time tracking, and the two families stay disjoint. |

**Planner routing rule (for the implementation lane's router notes, not a
code change here).** "Schedule this job" with no existing window →
`schedule-job`. "Move this job" with an existing window → `reschedule-job`.
"Assign Sam" → `assign-technician`. "Assign the crew / the framing crew" →
`assign-crew`. "Book a site visit" → `schedule-site-visit`. When the
planner cannot tell whether a job already has a window, it reads the job
first — it never guesses.

## 8. Components and data shape

**Decision: two new application-service modules, one new tool directory, no
change to the kernel, the eval harness, or the shared formula files. The
registry is coordinator-owned (§2) — the implementation lane delivers the
tool factories and their tests; registration sequencing belongs to the
coordinator (program plan §5).**

| Component | Role in this path |
| --- | --- |
| `app/modules/athena-tools/scheduling/` (new dir) | The three tool factories (`scheduleSiteVisit.tool.ts`, `assignCrew.tool.ts`, `rescheduleJob.tool.ts`), following the dispatcher tools' shape: `defineTool`, Zod input schema, explicit deps, `successResult` with `eventRef` wrapping only the service's own event ref. Lane boundary per program plan §3. |
| `app/modules/site-visits/service.ts` (new module) | `SiteVisitsService`: `schedule()`, `rescheduleVisit()`, `cancelVisit()`, `listOrgSchedule()`. Owns the `site_visits` extension (§3.1), the assignee-overlap check (visits + active jobs), and the `site_visit.scheduled` / `site_visit.rescheduled` activity events + canonical event publishing. |
| `app/modules/crew-groups/service.ts` (new module) | `CrewGroupsService`: `createCrewGroup()`, `addCrewMember()`, `removeCrewMember()`, `assignCrewToJob()`, `removeCrewFromJob()`, `listCrewGroups()`. Owns the three new tables (§3.2) and calls `JobsService.addAssignment` per member inside one transaction. |
| `app/modules/jobs/service.ts` | **Read-only reuse, plus one precondition.** `reschedule()` is called as-is. The `reschedule-job` precondition ("job must already have a window", §3.3) is enforced in exactly one place — a thin wrapper in the scheduling tool's service call or a small method on the jobs service, named in the implementation PR. No change to `applySchedule`, `collectConflicts`, `assertConflictsAllowed`, `validateScheduleRange`, or the lifecycle rules. |
| `app/modules/athena-tools/registry.ts` | **Coordinator-owned — the lane does not edit it.** Registration of the three factories is sequenced by the coordinator after the implementation PR lands (program plan §5). |
| `app/modules/athena-kernel/truthprotocol.ts` | **No change.** No new claim state, no new evidence kind, no decision-table extension. Scheduling state is `org-record` evidence under the existing rules (§5). |
| `app/modules/athena-eval/*` | **Coordinator-owned harness — the lane adds fixtures only** (§10). |
| `app/modules/estimate-engine/formulas.ts` | **No change.** Scheduling uses no formulas. |
| `listOrgSchedule` (service query) | Org-wide schedule read for the future UI: scheduled visits + scheduled jobs in a date range, with upcoming vs missed separated, org-scoped, RLS-enforced. Specified here so the UI lane has a contract; not a registered Athena tool in v1 (§12). |

**Data shape (tool inputs are the Zod schemas in §3; service outputs):**

```ts
ScheduledVisit = {
  siteVisitId: string;
  projectId: string;
  jobId: string | null;
  assigneeId: string | null;
  scheduledStart: string;   // ISO datetime
  scheduledEnd: string;
  status: "scheduled";
};

CrewAssignment = {
  jobId: string;
  crewGroupId: string | null;      // null for an ad-hoc set
  assignments: Array<{
    assignmentId: string;
    userId: string;
    assignmentRole: string;
    isLead: boolean;
    outcome: "created" | "already_assigned" | "reactivated";
  }>;
  leadUserId: string | null;
};

RescheduledJob = {
  job: JobDTO;                     // the rescheduled job, as JobsService returns it
  previousScheduledStart: string | null;
  previousScheduledEnd: string | null;
  reason: string;
  dispatchReversed: boolean;
};
```

**Schema change (implementation PR, not this design).** Two migrations:
(1) `site_visits` extension — `scheduledStart`, `scheduledEnd`,
`status`, `assigneeId`, `idempotencyKey` (+ backfill `status =
'completed'` for existing rows, index on `(org_id, status,
scheduled_start)` for the org-wide query); (2) `crew_groups` +
`crew_group_members` + `job_crew_assignments` — all with direct `orgId`,
forced RLS, and live integration coverage in `app/tests/rls.integration.ts`
(per AGENTS.md: mocked Prisma tests do not prove RLS correctness). Both
migrations are in the PR-only/human-decision category and carry the ADR-009
record citing the 2026-11-21 blanket authorization. No other table changes.

## 9. Limits: what the tools do NOT do

The three tools move, book, and assign. They explicitly do NOT:

- Create jobs, estimates, proposals, invoices, or customers. A scheduled
  visit is not a job, and booking one never creates a job.
- Complete a visit, close out a job, or record time. Visit completion stays
  in the existing intake flow; time logging belongs to Family E on
  `team_time_shifts`.
- Send email, messages, or calendar invites, or touch any external
  calendar. A scheduled visit is a TradeOS record; no invite is sent.
- Reprice, re-estimate, or change any amount. There are no amounts in this
  family.
- Create crew groups through Athena in v1 (§12 open decision) — `assign-crew`
  assigns an existing group or an ad-hoc set; group creation is a service
  method + product UI.
- Change `schedule-job`, `assign-technician`, `optimize-day`,
  `active-jobs`, or `weather-impact` behavior, or the `JOB_ACTION_RULES`
  lifecycle.
- Invent a time, a technician, a crew, or a job. Every id in an input is
  resolved against the org; an unresolvable id is a 404, never a guess.
- Override a conflict without a reason, or let a dispatcher override at
  all. Overrides are owner/admin + reason, recorded as events.
- Auto-transition a missed visit, auto-complete a visit, or auto-notify
  anyone that a visit is upcoming. v1 records state; reminders are a
  follow-up, not this design.
- Provide the org-wide schedule as a registered read tool in v1
  (`listOrgSchedule` is a service query for the UI, §8); the schedule view
  itself is product UI work outside the tools program.

## 10. Verification and acceptance

**Eval (new fixtures in `app/modules/athena-eval/`, run via
`npm run athena:eval` — existing floors intact: retrieval micro-F1 1.0,
estimate accuracy 1.0, aggregate 1.0; floors F1 1.0 / accuracy 0.875 /
aggregate 0.9375).** Scheduling fixtures assert tool outcomes, not model
judgment: each fixture is a fixed tool call against a fixed seeded state
with an exact expected result.

| Fixture | Expected outcome |
| --- | --- |
| Schedule a visit for a project with a free assignee | Created, `status: "scheduled"`, window and assignee as requested, `site_visit.scheduled` event recorded. |
| Schedule a visit with no assignee | Created, `assigneeId: null`, no conflict check. |
| Schedule a visit overlapping the assignee's active job | Refused 409; conflicting job named with its window; no visit row created. |
| Schedule a visit overlapping the assignee's other scheduled visit | Refused 409; conflicting visit named; no row created. |
| Same-project overlap, different assignees | Passes — two people may visit one project together. |
| Visit window entirely in the past | Refused 409 ("cannot schedule a visit in the past"). |
| Visit for a project in another org / job on another project | Refused 404; no existence leaked. |
| Repeat call with the same `idempotencyKey` | Returns the existing scheduled visit; exactly one row exists. |
| Conflict override by owner with a reason | Passes; `site_visit.schedule_conflict_overridden` event recorded with the reason. |
| Conflict override attempted by dispatcher | Refused; override not honored. |
| Assign a crew group to a job, all members free | All members assigned in one transaction; first member lead when the job had none; one `job.crew_assigned` event. |
| Assign a crew with one member double-booked | Refused 409; conflicted member + job named; **nobody** assigned (atomicity). |
| Assign a crew where one member is already assigned | Passes; that member reported `already_assigned`, others `created`; no duplicate row. |
| Assign the same crew group to the same job twice | Refused 409 ("crew already assigned to this job"). |
| Assign a crew with `leadUserId` while another lead exists | Refused 409; existing lead named. |
| Assign an empty crew group | Refused 409 ("crew group has no active members"). |
| Assign an ad-hoc set (`technicianIds`) | Passes; `crewGroupId: null`; members assigned atomically. |
| Assign a crew to a job in another org / with a non-technician member | Refused 404 / 409; nothing assigned. |
| Reschedule a scheduled job to a free window | Passes; `job.rescheduled` event with previous window + reason; no `JobScheduled` event published. |
| Reschedule an unscheduled job | Refused 409 ("job has no schedule to move — use schedule-job"). |
| Reschedule a `traveling` / `on_site` / `paused` job (past a job start) | Refused 409; current status named. |
| Reschedule a `completed` / `cancelled` job | Refused 409 ("must be reopened before rescheduling"). |
| Reschedule a `dispatched` job without `confirmDispatchReversal` | Refused 409, code `dispatch_reversal_confirmation_required`; job stays dispatched. |
| Reschedule a `dispatched` job with confirmation | Passes; job returns to `scheduled`; `job.dispatch_reversed` recorded. |
| Reschedule into a window conflicting with an assigned technician | Refused 409; technician + conflicting job named; job keeps its old window. |
| Reschedule with a stale `expectedUpdatedAt` | Refused (revision error); re-read + retry with a fresh token passes. |
| Reschedule with a missing/blank `reason` | Refused 400 — a move without a reason is not auditable. |

**Unit / integration tests (implementation PR):**

- Tool contract tests via the existing SDK `contractTestKit`: each tool
  refused without its permission, refused for a technician actor, and
  executed with a fake service for the happy path — the same coverage the
  dispatcher tools carry.
- Service tests with fake deps for the tool layer; live-Postgres integration
  for the two migrations (RLS policies on the three new tables + the
  `site_visits` extension, foreign-org 404s, the idempotency uniqueness,
  the atomic crew transaction) in `app/tests/rls.integration.ts`.
- `npm run test:integration` is Docker-blocked in this VM; CI is the
  backstop for the live-Postgres paths, stated in the implementation PR
  body, never presented as passed locally.
- Full validation matrix for the implementation PR: backend `npm test`,
  `npm run lint`, `npm run build`, `npm run athena:eval`, `npm run
  docs:check` — per AGENTS.md, run the smallest sufficient set during
  iteration, then the required complete set before declaring readiness.

**Staging acceptance owed after implementation (before any production use):**

1. A staging visit scheduled through Athena appears in the org-wide
   schedule query for its date and inside its project; the project counts
   still show it as uncompleted until captured.
2. A staging double-booking (assignee with an overlapping job) refuses
   with the conflict named; an owner override with a reason succeeds and
   the override event is visible.
3. A staging crew assigned through Athena shows on the job with all
   members and one lead; `optimize-day` sees the same assignments
   (no second source of truth).
4. A staging job rescheduled through Athena shows the new window, the
   `job.rescheduled` event with the previous window + reason, and no
   duplicate `JobScheduled` event; a dispatched job rescheduled without
   confirmation refuses and stays dispatched.
5. Two-tenant check: a visit/crew/reschedule in one org cannot see or
   touch another org's projects, jobs, groups, or technicians (404, never
   the other org's rows).
6. A refused call creates no row, publishes no event, and assigns nobody
   (crew atomicity verified on staging with a deliberately conflicted
   member).
7. A staging visit booked, then captured through the existing intake flow,
   becomes one completed visit row — not two rows, and the project counts
   move from 0 to 1 exactly once.
8. Production behavior check (read-only): the armed production engine lists
   the three tools with `risk: low` and the stated permissions, and no
   medium/high-risk tool is registered by this family. No production writes
   are made to verify — staging is where state-changing verification happens.

## 11. Sequencing

- **Depends on:** nothing unmerged. `JobsService.reschedule()`,
  `addAssignment`, `collectConflicts`, and the `JOB_ACTION_RULES`
  lifecycle are all on main (`42f9adb6`). The two migrations are new work
  in the implementation PR, not a dependency on another lane.
- **Order:** (1) this design PR (draft, queue owns the merge); (2) after
  the design merges, a separate implementation PR behind the repository's
  release controls, carrying the ADR-009 record for its schema change
  (PR-only category, citing the 2026-11-21 blanket authorization);
  (3) staging acceptance (§10); (4) then production use. No implementation
  code belongs in this design PR.
- **Parallel-safe:** the three sibling design lanes (documents, field,
  office/business) touch different docs and different future directories
  (`documents/`, `field-logging/`, `office/`); this lane touches only
  `docs/athena/roadmap/athena-scheduling-design.md`. The field lane's
  Family E time logging sits on `team_time_shifts`; this family does not
  touch `team_time_*` (§2, §7) — verify disjointness at implementation
  time by re-running the overlap search; if a sibling lane lands first and
  touches a shared file, rebase onto main. The takeoff/calculators design
  (#1284, open draft) and web-search design (#1282, open draft) touch
  neither scheduling nor `docs/athena/roadmap/athena-scheduling-design.md`.
  Shared files (registry, `truthprotocol.ts`, eval harness,
  `formulas.ts`) are coordinator-owned — this design proposes no change to
  any of them.
- **This design closes the design half of fix-list items 15–16.** The
  items themselves close only when the implementation merges *and* staging
  acceptance passes — not when this design merges. Do not mark items 15–16
  done on this design alone.
- **Roll back:** remove the three tool factories from the registry
  (coordinator step) and leave the services and tables in place — the
  tools are the only new Athena surface, and the tables are inert without
  callers. Rolling back the migrations is a separate, founder-gated data
  decision and is not part of a tool rollback. Visits and jobs already
  scheduled keep their state; a rollback never unschedules them silently.

## 12. Risks and open decisions

| Open decision or risk | Recommendation |
| --- | --- |
| Crew-group creation path (§3.2) | v1: groups are created in the product UI via `CrewGroupsService.createCrewGroup()`; Athena only assigns existing groups (or ad-hoc sets). If Billy wants Athena to create groups ("form a framing crew with Sam and Jo"), that is a fourth tool (`create-crew-group`) — **open founder decision**. Forge's recommendation: UI-first in v1; a group is a durable org entity (name, lead, membership) that deserves a management screen before an agent creates it. |
| Past-window rule for `reschedule-job` (§3.3) | v1 inherits the service behavior (no past check; a past move is an auditable record correction). A stricter rule would change shared `applySchedule` and therefore `schedule-job` too. **Open founder decision** — decide before implementation if Billy wants past moves refused. |
| Org-wide schedule as a registered read tool (§8) | v1 specifies `listOrgSchedule` as a service query for the UI, not a registered Athena tool. If Billy wants Athena to answer "what visits are on Tuesday?" directly, register a read-only `list-schedule` tool on top of it — **open founder decision (follow-up, not a blocker)**. |
| Missed-visit transition (§5) | v1: a scheduled visit whose window passed stays `scheduled` until a human completes, reschedules, or cancels it. Auto-transitioning it to `missed` (and whether anything notifies the contractor) is a product decision. **Open founder decision.** |
| `schedule-job` dual behavior (§3.3, §7) | **Decided in this design: unchanged.** Its reschedule-via-schedule behavior is a known wart; the planner prefers `reschedule-job` for moves. Tightening `schedule-job` to refuse already-scheduled jobs would change a registered tool's contract and is a separate decision, not taken here. |
| Crew size bound (§3.2) | Max 12 members per call. A larger gang is assigned as two crews. The bound is a design constant; changing it needs a stated reason in the implementation PR, not a silent edit. |
| `assign-crew` lead demotion (§3.2) | **Decided in this design: never silent.** A different lead can only take over after the existing lead is removed or reassigned first. If Billy wants `leadUserId` to replace the lead in one call, that is a founder word at implementation review. |
| Site-visit assignee vs job assignees (§3.1) | A visit's `assigneeId` is independent of the linked job's `job_assignments`. Booking a visit with Sam does not assign Sam to the job, and vice versa. If Billy wants a visit booking to also staff the linked job, that is a product decision — **open**, not assumed. |
| Approval-gap flag (§1) | **No medium/high-risk tool in this design.** All three are low-risk, reversible, no money movement, no external send. Registration needs no founder review on risk grounds. If the implementation lane raises any tool to medium/high — it must not — registration stops for founder review per the program plan. |
| Migration rehearsal (§8, §11) | The two migrations touch `site_visits` (existing rows, backfill) and add three new tables. A disposable-database rehearsal of the backfill + RLS policies is required in the implementation PR before the staging apply, per the repo's migration practice. |
| Weather-driven reschedule loop (§3.3, §7) | `weatherImpact` has no live provider today (A1/A2 never populate the `weather` context section), so the weather → reschedule pairing is a planner pattern, not a live loop, until a weather provider lands. The reschedule tool does not depend on it — `reason` can cite anything, including the contractor's words. No invented integration. |
