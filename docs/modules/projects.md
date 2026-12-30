---
status: current
owner: platform
last_verified: 2026-09-28
source_of_truth: false
related_code:
  - app/backend/routes/projects.routes.ts
  - app/modules/project-tasks
  - app/modules/project-intake
  - web/src/app/(app)/projects
  - web/src/components/projects
---

# Projects

## Purpose

Own the project workspace, project detail route, files, site visits, project tasks, and project-linked job coordination that tie the commercial and field workflows together. `projects.routes.ts` exports only `projectsRouter`; the legacy unmounted `customersRouter` and its controller were deleted 2026-12-27 — customers are owned by the CRM module.

## Source code locations

- `app/backend/routes/projects.routes.ts`
- `app/modules/project-tasks/*`
- `app/modules/project-intake/*`
- `web/src/app/(app)/projects/**`
- `web/src/components/projects/**`

## Core models

- `Project`
- `ProjectFile`
- `SiteVisit`
- `ProjectTask`

Operational relationship:

- projects are the workspace hub
- jobs remain separate first-class execution records linked to projects, customers, and service addresses

## Routes

- `GET|POST /api/v1/projects`
- `GET /api/v1/projects/tasks`
- `GET /api/v1/projects/site-visits`
- `GET|PATCH /api/v1/projects/:id`
- `PATCH /api/v1/projects/:id/status`
- project site-visit, file, and task sub-routes under `/api/v1/projects/:id/*`

Task route details:

- `GET /api/v1/projects/tasks` returns an org-scoped task list with project/customer/job context for dashboard and operational queue surfaces; it reuses `app/modules/project-tasks/service.ts` and the existing request auth + org/RLS middleware path rather than creating a dashboard-only task store; optional `dueFrom`/`dueTo` bounds return only tasks due inside that inclusive window (#1396 Dispatch week calendar), undated tasks excluded
- `GET /api/v1/projects/:id/tasks` remains the per-project task list for the project workspace
- `GET /api/v1/projects/site-visits` returns the org-scoped scheduled site visits with project/customer/job context for calendar surfaces (#1401 Dispatch week calendar); it reuses the existing request auth + org/RLS middleware path, returns only visits with a `scheduledAt`, and optional inclusive `scheduledFrom`/`scheduledTo` bounds limit it to a window, bounded by `limit` (1..100)
- nested task update/delete routes require the task's persisted `projectId` to match the route `:id`; a replacement `jobId` on task update must resolve to an active job in the authenticated organization and that same project, otherwise the request returns 404 before mutation

## Permissions

See [RBAC_MATRIX.md](../RBAC_MATRIX.md).

## Lifecycle and statuses

See [WORKFLOW_LIFECYCLES.md](../WORKFLOW_LIFECYCLES.md). Project responses are normalized to the canonical seven-state vocabulary. Existing legacy values remain accepted on reads through `legacyProjectStatusMap`, while new project status mutations and proposal-driven project side effects persist canonical values only.

Proposal workflow side effects are deliberately mapped to the project lifecycle: draft creation, duplication, decline, send, and resend use `estimating`; acceptance uses `awarded`. This preserves the existing lifecycle meaning without continuing to create new `proposal_*` or `accepted` project-status rows.

## Frontend surfaces

- `/projects`
- `/projects/new`
- `/projects/[id]`
- `/projects/[id]/intake`

The default Project detail route has a bounded Project-backed Lead presentation for the two approved pre-estimate states:

- **New Lead** — no Estimate/Site Visit and no downstream Proposal/Contract/Job.
- **Ready to Estimate** — a captured Site Visit exists (a future schedule-only visit does not count), no Estimate exists, and no downstream Proposal/Contract/Job exists.

These states do not create a separate Lead model. Lead qualification lives on the Project itself (local unpushed slice, 2026-12-26, branch `feat/leads-qualification-local`): additive nullable `budget_amount` / `timeline` / `source` / `qualified_at` columns (migration `20261226010000_add_project_lead_qualification`), an editable Opportunity card, a **Qualify Lead** action (`POST /api/v1/projects/:id/qualify`, `crm.write`, server-stamped `qualifiedAt`, idempotent, status untouched, `project.lead_qualified` activity), a Qualified step in Lead progress, Message (`sms:`) / Respond (`mailto:`) actions from saved contact facts, and an Athena rail of deterministic suggestions + recorded facts derived from saved data with no model call. The Estimate handoff checklist (scope, qualified, budget/timeline/source, captured visit, open questions) renders on the Lead overview and intake; estimate creation returns a `leadContext` carry-over (opportunity facts, scope, latest captured visit) and the estimate workspace renders it as estimator context — never auto-converted priced lines. Lead facts are internal: customer-portal project reads select an allowlist excluding them. Once an Estimate exists, normal Project workspace presentation resumes.

**In-app project messaging (local unpushed prep, 2026-12-26, dark):** one append-only thread per Project in `project_messages` (migration `20261226020000_add_project_messages`, forced RLS) between staff (`GET|POST /api/v1/projects/:id/messages`, `crm.read`/`crm.write`) and the linked customer through the portal (`GET|POST /api/v1/customer-portal/projects/:id/messages`, own-Project only). Everything 404s / renders nothing while `PROJECT_MESSAGING_ENABLED` is not `true` on the tier. Staff send requires a linked customer (409 otherwise); bodies are 1–2000 chars; listing stamps the other side's messages read and reports the unread count; the newest 100 messages return with a `truncated` disclosure. Rows are append-only (no DELETE policy; a trigger allows only read-stamp updates) and activity events (`project.message_sent` / `project.message_received`) never carry the body. **No email/SMS dispatch exists yet** — the thread is visible only in the Lead/Project workspace and the customer's portal, and the UI says so. Enablement gates: a notification channel, CRM unread surfacing, staging RLS/browser proof, and Billy's word before any real-customer thread goes live. The `sms:` Message / `mailto:` Respond actions remain the live contact paths while messaging is dark.

A future Site Visit can be scheduled and rescheduled from intake or the Project Site Visits tab in the organization timezone; scheduling alone does not advance the lead or fabricate intake analysis, and capture completes the scheduled record.

`/projects/[id]/intake` is the field capture surface for the current Site Visit contract. Photos, measurements, and notes are the primary mobile inputs; secondary timing/location/transcript/customer/material/safety/verification fields are progressively disclosed. Saving continues through the existing Site Visit action and intake-analysis backend path. That path derives trade, project type, and category from the scope text via `classifyScope` (`app/modules/project-intake/classifier.ts`); since the AM-003 fix (Dec 2, 2026) a near-tie breaks by lead work — when the keyword-count winner leads the first-mentioned trade by at most one hit, the scope's own ordering decides, so "Install new windows and repair roof flashing." resolves to Windows, not Roofing; a clear winner (margin > 1) still wins outright. Since the Dec 9, 2026 walkthrough fix, a scope carrying a punch-list signal ("punch list", "final cleanup", "detail cleaning", "touch-up") across at least two trades classifies as `Punch List / Final Cleanup` with no single trade — a room name alone ("bathroom", "kitchen", "garage") never counts as a second trade, only work the scope actually names does — the Crowell Condo #3 scope previously crowned "Bathroom Remodel" (staging) / "Painting" (current main), which then biased the whole suggestion pipeline toward one trade's records; a single-trade scope mentioning a touch-up still resolves to that trade. Confidence for a punch-list detection is scored for the detection itself (`calculatePunchListConfidence`, same penalty weights as the trade path), not the no-trade fallback of 5; missing information and follow-up questions likewise use punch-list fields (items enumerated, per-item quantities, owner-supplied materials, exclusions, site access) instead of the unrecognized-trade "project type" question.

The supported handoff after a captured Site Visit is **Create Estimate** through the existing Project-linked Estimate action. The UI does not claim Site Visit context is automatically transformed into priced line items; the visit remains attached to the Project for estimator review.

Customer-context Project creation reuses the existing Customer and ServiceAddress reads rather than introducing a Project→ServiceAddress relation. When `/projects/new?customerId=...` resolves an authorized Customer, the form shows that existing CRM identity, offers its active saved ServiceAddress rows, and copies the selected formatted address into the existing `Project.siteAddress` string on create. Normal creation opens the newly created Project workspace immediately; the explicit **Create & start estimate** action reuses the existing `intent=estimate` path and Estimate Engine create route. Context-free Project creation and the existing Job create intent remain supported.

Project workspace surfaces also expose the current job and field-coordination workflow for the linked project.

The project workspace has a Closeout tab (S069): the closeout record for the project with its readiness checklist (completed jobs, signed contract, final invoice, accepted proposal, open punch count), the punch list with create/resolve/verify/reopen actions, warranty records, mark-ready and record-handoff actions, and a link to the rendered closeout document. The tab loads closeout data only and degrades independently when no closeout exists yet.

## Tests

- `app/tests/projects.controller.test.ts`
- `app/tests/project-tasks.service.test.ts`
- `app/tests/projectIntake.controller.test.ts`
- `app/tests/project-intake.service.test.ts`
- `app/tests/project-messages.service.test.ts` (dark-flag, staff/portal scoping, read stamps, migration contract; live RLS case in `app/tests/rls.integration.ts`)

## Known limitations

- project lifecycle persistence still includes historical compatibility values that normalize into canonical display states; S007 prevents new proposal workflow writes from adding those aliases

## Deferred work

- deeper closeout and warranty workflows — implemented by S069 (Closeout tab, punch/closeout/warranty models, portal handoff); the remaining closeout work is certification evidence (browser-evidence workflow dispatch from `main`) and the founder decisions recorded in the S069 evidence doc

## Last verified date

2026-09-28

## Today contextual task saves

Today/Needs You/Work task dialogs use `PATCH /api/v1/projects/:id/tasks/:taskId/status`, a status-only guarded route sharing the existing project-task mutation and transactional activity history. It requires status plus revision, rejects unrelated fields, and fails closed with 404 on older backends; the client never falls back. Controls follow existing `crm.write`, with no new technician access. The optional `expectedUpdatedAt` request precondition is enforced in the database update predicate; a stale or concurrently changed task returns 409 without a saved mutation/activity event. Every update advances the revision, including same-millisecond edits. Existing clients can omit the precondition for backward compatibility. Today requires a valid source revision and sends only status plus that revision; successful confirmed saves refresh the operational queues. Offline, rejected and unconfirmed saves are not treated as resolutions. No schema or RLS changes.

## Assigned-job task visibility (Today follow-up, 2026-10-27)

`GET /api/v1/projects/assigned-job-tasks?limit=50` returns open shared tasks
attached to the authenticated user's actively assigned, non-archived, nonterminal
Jobs. The controller derives organization and user identity from authentication;
unknown query keys and limits outside 1–50 are rejected. The service additionally
filters Project and Job tenant ownership and active (not removed or declined)
JobAssignments, under the existing forced RLS session. This projects the same
tasks already exposed by an authorized Job detail read; it grants no writes.

Technician Today uses this endpoint rather than the organization task queue.
Shared tasks appear in Work, with blocked/overdue tasks in Needs You and due-day
counts using stored calendar dates. Free-text `assignedTo` remains display-only,
not personal authorization. Field rows open `/field?job=…`; the existing Field
workspace now displays Job DTO tasks and directs progress reports to Job notes.
Task status edits retain existing office permissions. Results at the 50-row cap
are explicitly partial; a task-source failure leaves job scheduling usable and
task counts unknown. No schema, RLS policy or mutation authority changed.

## Personal field-task ownership and status updates (2026-10-27)

Implementation on `feat/field-task-ownership` adds nullable
`ProjectTask.assignedUserId` (user FK, no name-based backfill). Shared job tasks
remain readable. The ownership and lifecycle contract — role eligibility, RLS
rules, 404/409 outcomes, and Job status rules — lives in the
[RBAC matrix](../RBAC_MATRIX.md#personal-field-task-ownership-and-status-updates-2026-10-27)
and [workflow lifecycles](../WORKFLOW_LIFECYCLES.md#personal-field-task-ownership-and-status-updates-2026-10-27).
Projects-specific: the scoped `GET /api/v1/projects/:id/task-assignees`
returns only permitted active-member choices (with additive membership `role`,
also reused by the Dispatch crew picker) and a server-derived capability,
and the Project Tasks assignment form drives explicit assignment through the
existing guarded generic PATCH.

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


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): UUID path parameters on these routes are rejected with the central Zod `400 Validation failed` before the controller runs, instead of reaching Prisma's UUID columns and returning a generic `500`. Well-formed UUIDs, authorization, and tenant scoping are unchanged.

## Prisma 7 migration — held draft, no behavior change (2026-12-30)

Draft PR #1773 (`status:do-not-merge`, not merged, deployed, or enabled)
prepares Prisma 6.19.3 → 7.10.1: the generated client moves to
`app/generated/prisma`, the datasource URL moves to
`app/prisma.config.ts`, and every client is built through
`app/db/createPrismaClient.ts` with a `max: 1` pg-adapter pool (Prisma 7
ignores `connection_limit`). For the subject of this document there is no
API, schema-model, migration, RLS-policy, permission, workflow, or
behavior change — only the client import/construction path. Merge stays
gated on CI, Render-staging proof, and Billy's batch decision; production
runtime proof is impossible until Vercel serving returns (Jan 23, 2027).
Until it merges, `main` remains on Prisma 6.19.3 and this document's
shipped-behavior claims are unchanged.
