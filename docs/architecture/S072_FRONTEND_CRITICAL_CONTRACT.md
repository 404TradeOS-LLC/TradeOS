---
status: implemented
owner: platform
last_verified: 2026-12-14
source_of_truth: true
related_docs:
  - docs/architecture/S072_SCHEMA_DRIFT_READINESS_PLAN.md
  - docs/testing/FRONTEND_BACKEND_CONNECTION_MATRIX.json
  - docs/SPRINT_BACKLOG.md
related_code:
  - app/backend/health.ts
  - scripts/validate-s072-schema-contract.mjs
---

# S072 — Frontend-critical schema contract (derivation record)

## Corrections to the plan's counts

The S072 plan and the sprint task text state the current `/ready` schema
check covers "15 `table.column` pairs" over "93 tracked migration
folders". Both counts are wrong against current `main` (`54f2f7aa`):

- The hardcoded `DASHBOARD_SCHEMA_REQUIREMENTS` list in
  `app/backend/health.ts` contains **13 pairs**, not 15 (2 estimates + 3
  invoices + 3 contracts + 4 job_expenses + 1 job_expense_events).
- `app/prisma/migrations/` contains **92 folders with a `migration.sql`**,
  not 93 (93 directory entries including `migration_lock.toml`, which is
  not a migration). The generated manifest
  (`app/prisma/migration-manifest.json`) lists 92.

The plan's "15" and "93" are corrected here and in the plan's
implementation-status section; no implementation decision depends on the
wrong counts.

## The contract: 48 pairs

The generalized contract is `FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS` in
`app/backend/health.ts`: the 13 existing pairs (all retained — each is
named in a `where`/`data`/DTO path of a release-critical read, so a
missing column breaks the journey) plus 21 Tier-1 additions, 7 site-visit/crew additions (Dec 14, 2026, below), 1 invoice-notes addition (Dec 15, 2026), 1 email-outbox addition (S074, Dec 19, 2026), and 5 payment-terms/billing-milestone additions (S102, Dec 24, 2026). Every pair
was verified against the Prisma schema (`@map` column name) and the
migration that added it; the disposable-PostgreSQL integration test
(`app/tests/s072.readiness.integration.ts`) proves the full set is
present when all tracked migrations are applied.

Why a list at all, when it cannot be complete: most detail reads are bare
Prisma `findFirst`/`findMany` with no `select`, so strictly *any* column
of a bare-queried model breaks its read when missing. The 48 are the
pairs with an explicit named read or write in a release-critical journey
— the same evidential bar as the original 13. Everything else is covered
by the other half of S072, the migration-head (manifest-vs-ledger) gate,
which is the only mechanism that scales. The durable follow-up, beyond
this sprint, is converting detail reads to explicit selects (the `#1093`
pattern already used by the three queues) so additive columns stop being
breaking at all.

## Derivation table

`Justification` is the S051 matrix action id, or `ROUTE` where the matrix
has no action for the read (see the caveat below). `Read` is the backend
code path that names the column.

| Pair | Justification | Read | Added by |
| --- | --- | --- | --- |
| `estimates.tax_pct` | `estimate.read`, `estimate.finalize` | `estimate-engine/service.ts` `getById` + `recalculate` reads `estimate.taxPct`; `invoices/service.ts` reads it when deriving invoice tax | `20260824235000_estimate_deliverability_fields` |
| `estimates.tax_amount` | `estimate.read`, `estimate.finalize` | `estimate-engine/service.ts` `getById`/`toEstimateDTO` + `recalculate` computes and writes `taxAmount`; `invoices/service.ts` reads it | `20260824235000_estimate_deliverability_fields` |
| `invoices.subtotal` | `invoice.create`, `invoice.send`, `invoice.mark-paid`, `invoice.void`, `project.read`, `portal.invoice.read` | `invoices/service.ts` `getById` (bare) + `toInvoiceDTO`; `projects.controller.ts` maps it in `project.read` | `20260828130000_add_invoice_financial_breakdown` |
| `invoices.tax_pct` | `invoice.create`, `invoice.send`, `invoice.mark-paid`, `invoice.void`, `project.read` | `invoices/service.ts` `getById` + `toInvoiceDTO` + `create`/`update` write it; `projects.controller.ts` | `20260828130000_add_invoice_financial_breakdown` |
| `invoices.tax_amount` | `invoice.create`, `invoice.send`, `invoice.mark-paid`, `invoice.void`, `project.read` | `invoices/service.ts` `getById` + `toInvoiceDTO` + `create`/`update` write it; `projects.controller.ts` | `20260828130000_add_invoice_financial_breakdown` |
| `contracts.contract_amount` | `contract.create`, `portal.contract.read` | `contracts/service.ts` `create` writes it from `proposal.finalPrice`; `getById` bare; `getPdf` renders it | `20260828140000_freeze_contract_value` |
| `contracts.snapshot_json` | `contract.create`, `portal.contract.read` | `contracts/service.ts` `create` writes it; `getPdf` reads it; `toDTO` returns it | `20260828140000_freeze_contract_value` |
| `contracts.signature_user_agent_reported` | `contract.customer.sign` | `contracts/service.ts` `sign`/`signAsPortalCustomer` write it; `toDTO` returns it | `20260828140000_freeze_contract_value` (as `signature_user_agent`) → renamed `20260828160000_label_reported_signature_metadata` |
| `job_expenses.payment_responsibility` | ROUTE `POST/GET /api/v1/jobs/:jobId/expenses` | `expenses/service.ts` `create` validates/writes it; `getJobCostSummary` branches on it | `20261102074000_add_job_expense_payment_responsibility` |
| `job_expenses.receipt_storage_path` | ROUTE `POST /api/v1/jobs/:jobId/expenses/:expenseId/receipt` | `expenses/service.ts` `attachReceipt` validates, compares, writes it | `20261102081500_complete_job_expenses` |
| `job_expenses.idempotency_key` | ROUTE `POST /api/v1/jobs/:jobId/expenses` | `expenses/service.ts` `create` replay lookup `where: { orgId, jobId, idempotencyKey }` | `20261102081500_complete_job_expenses` |
| `job_expenses.voided_at` | ROUTE `PATCH/DELETE /api/v1/jobs/:jobId/expenses/:expenseId` | `expenses/service.ts` `update`/`remove`/`list` filter and write it | `20261102081500_complete_job_expenses` |
| `job_expense_events.expense_id` | ROUTE `GET /api/v1/jobs/:jobId/expenses/:expenseId/audit` | `expenses/service.ts` `listAuditEvents` bare `findMany({ where: { expenseId } })`; event writes pass it | `20261102081500_complete_job_expenses` (`CREATE TABLE`) |
| `contracts.signature_ip_reported` | `contract.customer.sign` | `contracts/service.ts` writes it alongside `signature_user_agent_reported`; `toDTO` returns it — the unlisted twin of a listed pair | `20260828140000_freeze_contract_value` → renamed `20260828160000_label_reported_signature_metadata` |
| `proposals.final_price` | `proposal.create`, `proposal.read`, `contract.create` | `contracts/service.ts` reads `proposal.finalPrice` for the contract amount and snapshot (409s if null); `proposals/service.ts` `toDTO` | `20260702103000_add_project_intake_foundation` |
| `proposals.idempotency_key` | `proposal.create` | `proposals/service.ts` `findReplay` `where: { projectId, idempotencyKey }` | `20261029010000_add_proposal_create_idempotency` |
| `proposals.idempotency_hash` | `proposal.create` | `proposals/service.ts` `findReplay` compares `existing.idempotencyHash` to the request hash (409 on mismatch) | `20261029010000_add_proposal_create_idempotency` |
| `invoices.create_request_key` | `invoice.create` (`createRecoverable`) | `invoices/service.ts` replay lookup `where: { createRequestKey }` with explicit `select: { id, createRequestHash }` | `20261109172000_add_invoice_create_request_key` |
| `invoices.create_request_hash` | `invoice.create` (`createRecoverable`) | Same replay lookup; the hash comparison is the 409 guard | `20261109172000_add_invoice_create_request_key` |
| `invoices.viewed_at` | `invoice.send`, `portal.invoice.read` (`markViewed`) | `invoices/service.ts` `markViewed` reads and writes it with `where: { viewedAt: null }` | `20261123120000_add_invoice_viewed_at` |
| `invoices.notes` | `invoice.create`, `invoice.send`, portal invoice read | `invoices/service.ts` `getById` + `toInvoiceDTO`; create/update write it; PDF renders it | `20261215010000_add_invoice_notes` |
| `proposals.signer_name` | `proposal.accept`, `proposal.customer.read` | `proposals/service.ts` portal accept writes it; `toDTO` returns it | `20261124150000_add_proposal_portal_acceptance` |
| `proposals.signer_email` | `proposal.accept`, `proposal.customer.read` | Same portal-accept write; `toDTO` | `20261124150000_add_proposal_portal_acceptance` |
| `proposals.signature_data_url` | `proposal.accept`, `proposal.customer.read` | Same portal-accept write; `toDTO` | `20261124150000_add_proposal_portal_acceptance` |
| `proposals.signed_at` | `proposal.accept`, `proposal.customer.read` | Same portal-accept write; `toDTO` | `20261124150000_add_proposal_portal_acceptance` |
| `proposals.declined_reason` | `proposal.reject` | `proposals/service.ts` decline writes it | `20261124150000_add_proposal_portal_acceptance` |
| `proposals.signature_ip_reported` | `proposal.accept` (portal) | Same portal-accept write (not in `toDTO`; the write itself fails on a missing column) | `20261124150000_add_proposal_portal_acceptance` |
| `proposals.signature_user_agent_reported` | `proposal.accept` (portal) | Same portal-accept write | `20261124150000_add_proposal_portal_acceptance` |
| `jobs.source_proposal_id` | `job.create` | `jobs/service.ts` `where: { sourceProposalId }`; `create` writes it; `toJobDTO` returns it | `20261028151000_accepted_proposal_job_handoff` |
| `jobs.accepted_baseline_json` | `job.create` | `jobs/service.ts` `create` writes it; `toJobDTO` returns it | `20261028151000_accepted_proposal_job_handoff` |
| `customers.deleted_at` | `customer.create`, `project.read`, `portal.*` | `crm/service.ts` and `customer-portal/service.ts` name `where: { deletedAt: null }` on essentially every customer read; soft-delete writes it | `20260624090000_add_customer_deleted_at` |
| `estimates.exclusions_reviewed_at` | `estimate.read`, `estimate.finalize` | `estimate-engine/service.ts` `updateEstimate` writes it; `finalize` reads it to gate the unreviewed list | `20261123120000_add_estimate_review_checklist` |
| `estimates.price_sources_reviewed_at` | `estimate.read`, `estimate.finalize` | Same write/read as `exclusions_reviewed_at` | `20261123120000_add_estimate_review_checklist` |
| `estimate_line_items.taxable` | `estimate.read`, `estimate.line.create`, `estimate.finalize` | `estimate-engine/service.ts` `recalculate` reads `li.taxable` — it directly feeds listed `estimates.tax_amount` | `20260824235000_estimate_deliverability_fields` |
| `estimate_line_items.source_key` | `estimate.read`, `estimate.line.create` | `estimate-engine/service.ts` `addLineItem` dedupe lookup on it | `20260715100000_add_estimate_line_item_source_key` |
| `site_visits.scheduled_at` | ROUTE `GET /api/v1/projects/:id`, Dispatch board | `projects.controller.ts` detail include + scheduled-window `where`/`orderBy`; missing column 500'd production project detail Dec 11–14, 2026 while `/ready` reported ok | `20261211193000_add_site_visit_scheduled_at` |
| `site_visits.captured_at` | ROUTE `GET /api/v1/projects/:id`, Dispatch board | `projects.controller.ts` selects/writes it alongside `scheduled_at` | `20261211193000_add_site_visit_scheduled_at` |
| `crew_groups.lead_user_id` | ROUTE `GET/POST /api/v1/crew-groups` | `crew-groups/service.ts` create/update/DTO name it; proves the crew tables exist | `20261214040000_add_crew_groups` |
| `crew_group_members.removed_at` | ROUTE crew-group member reads | `crew-groups/service.ts` active-member filters name it | `20261214040000_add_crew_groups` |
| `job_crew_assignments.assignment_ids` | ROUTE crew assign/remove on jobs | `crew-groups/service.ts` snapshots/reads the composed assignment ids | `20261214040000_add_crew_groups` |
| `site_visit_crew_assignments.member_user_ids` | ROUTE crew assign/list on site visits | `crew-groups/service.ts` snapshots/reads member ids | `20261214160000_add_site_visit_crew_assignments` |
| `site_visit_crew_assignments.lead_user_id` | ROUTE crew assign/list on site visits | `crew-groups/service.ts` lead snapshot read/write | `20261214180000_add_site_visit_crew_assignment_lead_snapshot` |
| `email_outbox.sealed_payload` | ROUTE invite/password-reset/portal issuance | `db/emailOutboxStore.ts` enqueue writes sealed payload in issuance transaction (S074) | `20261219160000_add_email_outbox` |
| `proposal_payment_terms.total_cents` | ROUTE payment-terms authoring/read, proposal acceptance | `payment-terms/service.ts` persists and reads `totalCents` on every terms save/read (S102) | `20261224120000_add_payment_terms_billing_milestones` |
| `proposal_payment_schedule_rows.amount_cents` | ROUTE payment-terms authoring/read, proposal acceptance | `payment-terms/service.ts` writes each schedule row `amountCents`; acceptance freeze derives milestones from it (S102) | `20261224120000_add_payment_terms_billing_milestones` |
| `billing_plans.total_cents` | ROUTE billing-plan read, proposal acceptance freeze | `payment-terms/service.ts` creates/reads the frozen plan `totalCents` at acceptance (S102) | `20261224120000_add_payment_terms_billing_milestones` |
| `billing_milestones.amount_cents` | ROUTE billing-plan read, milestone bill/due queue | `payment-terms/service.ts` writes/reads milestone `amountCents`; billing creates the exact-amount draft invoice (S102) | `20261224120000_add_payment_terms_billing_milestones` |
| `invoices.billing_milestone_id` | ROUTE invoice queue, milestone billing | `invoices/service.ts` queue DTO names `billingMilestoneId`; milestone billing links the draft invoice 1:1 (S102) | `20261224120000_add_payment_terms_billing_milestones` |
| `invoices.billing_cap_override_reason` | ROUTE invoice reads, cumulative billing cap | `invoices/service.ts` DTO selects the override record; cap enforcement writes it on authorized over-cap billing (audit finding 10) | `20261227233000_add_invoice_billing_cap_override` |
| `projects.budget_amount` | ROUTE `GET /api/v1/projects/:id`, Lead overview | bare Prisma Project reads name every column; `projects.controller.ts` DTO normalizes `budgetAmount` for the Lead opportunity card | `20261226010000_add_project_lead_qualification` |
| `projects.timeline` | ROUTE `GET /api/v1/projects/:id`, Lead overview | same bare Project read; Lead opportunity card renders `timeline` | `20261226010000_add_project_lead_qualification` |
| `projects.source` | ROUTE `GET /api/v1/projects/:id`, Lead overview | same bare Project read; Lead opportunity card renders `source` | `20261226010000_add_project_lead_qualification` |
| `projects.qualified_at` | ROUTE `GET /api/v1/projects/:id`, `POST /api/v1/projects/:id/qualify` | qualify action stamps `qualifiedAt`; Lead progress Qualified step reads it | `20261226010000_add_project_lead_qualification` |
| `project_messages.body` | ROUTE staff + portal project-message thread GET/POST (dark, `PROJECT_MESSAGING_ENABLED`) | thread reads/writes name the append-only message body; a database behind the migration reports not_ready instead of 500ing the first enabled request | `20261226020000_add_project_messages` |
| `project_messages.staff_read_at` | ROUTE staff project-message thread | staff read-stamp update writes it; unread count reads it | `20261226020000_add_project_messages` |
| `project_messages.customer_read_at` | ROUTE portal project-message thread | portal read-stamp update writes it; unread count reads it | `20261226020000_add_project_messages` |

## Caveat: expense pairs are route-justified, not matrix-justified

The S051 connection matrix (baseline 2026-09-22) contains zero expense
actions — the expense tables post-date it (added 2026-11-02). Pairs
9–13 are justified by the live expense routes
(`app/backend/routes/expenses.routes.ts`) and the expense service reads,
not by a matrix entry. This record says so explicitly so a future
matrix re-derivation does not drop them as "unjustified"; extending the
matrix with an expense journey is follow-up work, not part of this
sprint.

## Deliberately excluded (Tier 2)

These columns are read by matrix journeys but are display-only,
fallback-covered, or bare-query-only, so they add little signal beyond
what the migration-head gate already catches. They are NOT in `/ready`:

- `estimate_line_items.section`, `cost_type` — DTO defaults only.
- `invoice_line_items.unit_price`, `line_total` — DTO-mapped only.
- `proposals.scope_of_work`, `assumptions`, `exclusions`, `timeline`,
  `payment_schedule_json`, `price_low`, `price_high`, `pdf_url` —
  DTO/display text; `contract.create` already fails without
  `final_price`.
- `projects.job_type`, `simple_scope` — genuinely read, but project reads
  degrade to missing labels rather than failing a money flow.
- `job_expenses.description`, `receipt_file_name`,
  `receipt_content_type`, `receipt_size_bytes`, `voided_by_id`,
  `void_reason` — DTO-mapped only. (`job_expenses.currency` is not even
  read from the row — `toDTO` hardcodes `"USD"`.)
- `customers.address`, `customers.notes` — written on create/update,
  returned via row spread, no named read.
- `organizations.phone`, `address`, `logo_url` — explicit-select read in
  settings only.
- Change-order, project-task-assignment, ABC hierarchy-checkpoint
  (`abc_catalog_sync_runs.hierarchy_*` — import job only, no detail
  endpoint queries it), and Costbook/
  assembly/material columns — no S051 matrix journey reads them
  directly; whole-table gaps (`proposal_selections`,
  `proposal_deliveries`, `invoice_deliveries`, `contract_events`,
  `estimate_scope_clarifications`) are read via bare `include:` and are
  invisible to any column list — that is the structural argument for the
  migration-head gate over further list expansion.

## Machine check

`scripts/validate-s072-schema-contract.mjs` parses this table and the
`FRONTEND_CRITICAL_SCHEMA_REQUIREMENTS` array in `app/backend/health.ts`
and fails when they differ, so the record and the code cannot drift
apart. It is wired into `npm run pr:test` via
`scripts/__tests__/s072-schema-contract.test.mjs`.
