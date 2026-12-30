---
status: current
owner: platform
last_verified: 2026-09-28
source_of_truth: false
related_code:
  - app/modules/crm/service.ts
  - app/backend/routes/crm.routes.ts
  - app/prisma/schema.prisma
  - web/src/app/(app)/customers
  - web/src/app/(app)/crm
  - web/src/components/crm/crm-overview.tsx
  - web/src/app/actions/customers.ts
---

# CRM

## Concurrent organization settings saves

Company profile saves acquire the organization row lock before reading shared settings JSON. The organization projection and company settings commit together.

## Purpose

Own customer records, service addresses, customer equipment, service agreements, notes, customer import, company profile data, and the existing invoice-scoped payment-recording entry point used by the project workflow. `crm.routes.ts` mounts customers, notes, import, company, and invoice-payments routers only; the unmounted CRM `jobsRouter` notes pair was deleted 2026-12-27 (mounted job notes live in `jobs.routes.ts`).

## Source code locations

- `app/modules/crm/*`
- `app/backend/routes/crm.routes.ts`
- `web/src/app/(app)/customers/**`
- `web/src/app/actions/customers.ts`

## Core models

- `Customer`
- `ServiceAddress`
- `CustomerEquipment`
- `ServiceAgreement`

## Customer listing and search

`CrmService.listCustomers(orgId, options)` remains tenant-scoped and excludes soft-deleted customers. Callers may provide a trimmed `query` that is applied in PostgreSQL across customer name, email, and phone. With no explicit `limit`/`offset` it returns every matching row — there is no default cap (the old silent `take: 100` hid customers past the first 100 from the directory, its client-side search, and the project pickers; Tier 1 item 5, fixed 2026-12-29). Bounded callers pass an explicit `limit` (max 250) and `offset`; `CrmService.listCustomersPage` additionally returns `{ items, total, limit, offset, hasMore, nextOffset }`, and `GET /api/v1/customers` exposes that total as `X-Total-Count` (plus `X-Limit`/`X-Offset`/`X-Has-More`) over the unchanged bare-array body, so a truncated page is always visible and recoverable, search matches included. Ordering is name then id for stable offset pages. The web `listCustomers` client pages through offsets until the total is collected whenever the caller passes no explicit bound.

## Routes

- `GET|POST /api/v1/customers`
- `GET|PATCH|DELETE /api/v1/customers/:id`
- `POST|PATCH|DELETE /api/v1/customers/:id/service-addresses/*`
- `POST|PATCH|DELETE /api/v1/customers/:id/equipment/*`
- `GET|POST /api/v1/customers/:id/service-agreements`
- `GET|POST /api/v1/notes`
- `POST /api/v1/import/customers`
- `GET|PATCH /api/v1/company`
- `GET|POST /api/v1/invoices/:id/payments` — payment recording remains backend-owned; `POST` reconciles valid recorded payments against the eligible Invoice inside the existing request-scoped transaction, accepts an optional `Idempotency-Key` UUID (one per open record-payment form; replay returns the committed payment, key reuse with different details is `409`), and caps/flips on recorded payments net of succeeded refunds

## Permissions

See [RBAC_MATRIX.md](../RBAC_MATRIX.md).

## Lifecycle and statuses

- customer records support soft delete through `deleted_at`
- equipment assets use a free-form `status` field
- service agreements default to `draft`
- payment reconciliation does not persist `partially_paid` or a new overdue state; a fully covered eligible `sent`, `viewed`, or existing `overdue` Invoice is advanced to persisted `paid` (with `paidAt` and the `invoice.paid` event), while persisted `paid` remains authoritative for follow-up exclusion. A portal view moves `sent` to `viewed` without removing payment eligibility: the contractor detail page, mark-paid, and reconciliation all still accept `viewed`.
- the authenticated invoice detail surface records partial or full payments with amount, date, method, reference, and notes; draft, paid, and voided invoices are rejected `409`, a recorded payment exceeding the remaining balance (net of succeeded refunds, so a refund-reopened balance can be repaid) is rejected `409` under the invoice row lock (concurrent final payments fail closed, no overpayment), a resubmitted form replays its recorded payment via its idempotency key instead of double-recording, and displayed balances never become negative

## Emitted activity events

- notes and related operational actions may feed broader activity surfaces through the intelligence primitives

## Customer creation and service-address workflow

The staff Customer creation flow performs an advisory, same-organization exact normalized name/email check before POSTing a new Customer. Each search term is sent through the authenticated Customer list route with `limit=250`. A rejected search or a full 250-row result is treated as incomplete because an exact match may exist beyond the returned page; creation fails closed and asks staff to retry. Matching never silently merges records or hard-blocks an explicitly confirmed separate Customer. Phone-only matching is not claimed because the bounded substring route does not normalize stored phone formatting reliably.

Customer detail returns active ServiceAddress rows already owned by the CRM service. Staff with `crm.write` can add, edit, and soft-remove those addresses through the existing organization/customer-scoped service methods. Read-only roles can view Customer/project/address information but do not receive Customer/address mutation controls.

The Customer workspace's **New project** handoff preserves the selected Customer identity into the existing Project create form. That form may reuse one of the Customer's active saved ServiceAddress rows only by formatting and copying its address text into `Project.siteAddress`; ServiceAddress stays CRM-owned and no new foreign key or hidden Project relationship is implied.

## Implementation notes

- Fixed a production defect (found via static audit after a matching bug crashed `PATCH /api/v1/settings` in production, see [settings-and-operations.md](settings-and-operations.md)): `addServiceAddress`/`updateServiceAddress` called `prisma.$transaction(...)` directly on the request-scoped `prisma` proxy, which throws inside any real authenticated request because `databaseSession` middleware already runs the request inside a `Prisma.TransactionClient` that has no `$transaction` method. Both now use the existing `runInDatabaseTransaction()` helper, matching the convention already used elsewhere (`jobs`, `athena-events`, `athena-memory`, `costbook`). No route contract, permission, or schema change.

## Frontend surfaces

- `/crm` — first-class relationship/pre-job operating overview derived from Customers, Projects, Project Tasks, Site Visit activity, and Proposal queue state
- `/customers`
- `/customers/new`
- `/customers/[id]` — canonical customer operating workspace composed from the Customer record, active service addresses, bounded linked-Project detail, dispatcher Jobs, and existing document/payment truth; mutations remain permission-aware
- `/projects/[id]/invoices/[invoiceId]` — staff payment-entry form for eligible sent/viewed/overdue invoices

Merged S063 PR #631 extends the existing /crm overview: loaded follow-ups are all displayed up to the existing 50-record API request cap with assignedTo or Unassigned truth; rows link to the Project Tasks tab. Desktop lanes disclose additional loaded Projects after the first five, and mobile lanes expand to list every loaded Project. Awarded Projects link to the canonical Project workspace. The code is on main; browser and permission/refresh certification remains outstanding.

The `/crm` overview does not add a CRM opportunity lifecycle. Lead and Awarded remain canonical Project statuses; Ready to Estimate is derived from a real Site Visit milestone; Proposal Sent is derived from Proposal status; and Follow-ups are existing incomplete Project Tasks.

Pipeline lane assignment is defined once in `web/src/components/crm/crm-pipeline-model.ts` (#1397) and unit-tested against the full status matrix. Only `lead`, `estimating`, and `awarded` Projects occupy a lane, each exactly one, so lane counts reconcile with the Projects list for the same organization read. `active`, `on_hold`, `completed`, and `archived` Projects never enter a lane, even when a stale sent/viewed Proposal exists. Within the pre-job statuses, furthest milestone first: a newest Proposal in `sent`/`viewed` places the Project in Proposal Sent; a captured Site Visit with no Proposal places it in Ready to Estimate; a lead stamped qualified (`qualifiedAt`, Lead qualification slice) with no captured visit places it in the **Qualified** lane (local unpushed slice, 2026-12-26, stacked on `feat/leads-qualification-local`); otherwise it sits in its status lane. Estimating outranks Qualified (estimate work already started), and a qualified lead whose Proposal was declined falls back to Qualified for rework. Qualified cards show the qualified date plus recorded budget/timeline/source. Six lanes render on desktop (`xl:grid-cols-6`) and as expandable sections below that. The derivation reads are capped (50 newest Proposals, 100 newest Site Visit events); when a cap is hit the page discloses partial coverage instead of silently misclassifying older Projects into an earlier lane.

In-card pipeline actions (dark, 2026-12-30; Figma 653:2362/653:2500 TARGET): behind `CRM_PIPELINE_CARD_ACTIONS_ENABLED` (default OFF, never in production — Vercel production env or `TRADEOS_ENVIRONMENT=production` fences it shut), each pipeline card offers its lane's next real lifecycle action with a move preview before commit — Qualify lead (`POST /projects/:id/qualify`), Schedule Site Visit (link into the Project workspace), Start estimating / Mark awarded / Start work (`PATCH /projects/:id/status`), Create estimate (`POST /estimates`), Add follow-up (`POST /projects/:id/tasks`), Open proposal (link). No CRM stage is stored, nothing is sent to a customer, and no money moves; proposal sending/acceptance stays on the proposal surface, and the manual Mark awarded preview discloses that it bypasses proposal acceptance. Presentation requires `crm.write`; every commit re-checks the flag server-side and the backend re-checks permission, tenant scope, and the canonical transition table (a stale card gets a fixed notice, never a forced move). Flag off renders the pipeline exactly as before, with no extra reads. Enablement needs staging proof plus a founder call; pixel acceptance is owed.

The Customer workspace also does not create a new customer-analytics domain. It loads at most the eight most recent linked Project details and discloses failed/bounded Project coverage as partial data. Needs You is derived only from overdue Invoice balances, the existing 14-day stale-unanswered Proposal policy, and blocked Project Tasks. Current work uses canonical Project plus real Job/Proposal/Estimate context. Customer money uses server-returned Invoice `amount`, `paidAmount`, and `balanceDue`, excluding voided Invoices. Upcoming work uses dispatcher Jobs filtered by `customerId` and preserves real assigned-technician names.

Recent customer activity is limited to facts already present in those records (Proposal send/view/response timestamps, recorded Invoice payments, Site Visit captures, and Project file timestamps). In-app project messaging now has a persistence/permission contract (`project_messages`, dark behind `PROJECT_MESSAGING_ENABLED`; see [projects.md](projects.md)) but is not enabled, so no messaging history is synthesized or shown while it is off. The Customer page routes file access back through the authenticated Project Documents workspace rather than exposing raw storage URLs.

Customer-scoped Athena remains deferred while the contractor workspace is not authoritative on current `main`; the Customer page must not link users into the operator observability route by pretending it is the contractor assistant.

## Tests

- `app/tests/crm.service.test.ts`
- `app/tests/crm.controller.test.ts`
- `web/src/app/actions/customers.test.ts`
- `web/src/lib/customer-duplicate-matches.test.ts`
- `web/src/lib/service-address-form.test.ts`
- `web/src/lib/crm-pipeline-card-actions.test.ts` + the dark-gate contract in `web/src/components/crm/crm-workspace-contract.test.ts`
- `app/tests/projects.controller.test.ts` covers customer/site-address/scope persistence on Project create/update
- `app/tests/rls.integration.ts` covers payment reconciliation's PostgreSQL locking, tenant boundary, and event behavior
- A12 Athena Office Manager contract coverage verifies bounded name/email/phone customer searches through the service boundary

## Known limitations

- CRM remains intentionally project-centered rather than a separate pipeline subsystem
- advisory duplicate matching is exact normalized name/email only; phone formatting is intentionally excluded
- authenticated browser mutation/reload and disposable PostgreSQL/RLS evidence for the rebuilt Customer→Project journey remain certification work, not a completed claim

## Deferred work

- richer communication history and deeper service-agreement workflows

## Last verified date

2026-09-28


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): customer, service-address, customer-equipment, job-notes, and invoice-payments UUID path parameters return `400 Validation failed` when malformed, before the controller. The notes list `?entityId=` query parameter is likewise UUID-validated in the controller. Well-formed IDs, authorization, and tenant scoping are unchanged.

S102 (prep, local only, 2026-12-21): recording a payment against a milestone-linked invoice recomputes the milestone's cached status (partially paid / paid) inside the same transaction; payment amount caps, terminal-invoice refusals, and reconciliation behavior are unchanged. No customer, address, or agreement behavior changes.

<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1634 | fix(sec,perf): owner/admin money gates, brand URL schemes, list caps (lane5 quality) |
Note (2026-12-27, draft PR #1681): `GET /api/v1/customers/:id` returns scalar `notes` text plus the comment thread as `customerNotes`. The thread previously overwrote `notes` with a `Comment[]`, crashing the customer detail render whenever a customer had any comment. No permission, schema, or tenant-scoping change.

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
