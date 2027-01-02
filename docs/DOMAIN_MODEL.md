---
status: current
owner: platform
last_verified: 2026-12-25
source_of_truth: true
related_code:
  - app/prisma/schema.prisma
  - app/prisma/migrations/20260912044500_add_stripe_billing
  - app/prisma/migrations/20261124120000_add_closeout_warranty_workspace
  - app/modules/closeout/service.ts
  - app/modules/closeout/types.ts
  - app/backend/controllers/closeout.controller.ts
  - app/backend/routes/closeout.routes.ts
  - app/prisma/migrations/20260905050000_allow_custom_estimate_line_items
  - app/prisma/migrations/20260831214500_add_costbook_code_trgm_indexes
  - app/domain/contracts.ts
  - app/modules/billing
  - app/modules/athena-memory
  - app/modules/athena-events
  - app/modules/athena-observability
  - app/modules/athena-action-engine
---

# Domain Model

This file defines the canonical business entities as implemented in the repository.

Prisma 7 note (2026-12-30, held draft, not merged): the schema generator
moves to `prisma-client` (CJS output `app/generated/prisma`) and the
datasource URL moves to `app/prisma.config.ts`; no model, relation,
migration, or RLS policy in this document changes. Pool sizing is the
pg adapter `max: 1` in `app/db/createPrismaClient.ts` (Prisma 7 ignores
`connection_limit`).

## Concurrent organization settings saves

The organization settings JSON document is shared by Workspace Settings and CRM company profile. Both writers update the parent organization before reading and merging the JSON. The transaction holds the organization row lock until the merged settings are saved.

## Organization

The tenant boundary for all application data.

- persistent model: `Organization`
- owns memberships, cost-book records, customers, projects, jobs, activity, document history, settings, branding, and synchronized subscription billing state
- Settings Console brand asset storage location (bucket/path/content type/size, not the bytes themselves) is tracked per organization in `SettingsAssetUpload`, one row per `(orgId, assetKey)` for the four brand asset fields (`logoUrl`/`darkLogoUrl`/`iconUrl`/`watermarkUrl`); see [modules/settings-and-operations.md](modules/settings-and-operations.md)

## Organization onboarding state

One row per organization tracking first-estimate onboarding progress (DES-3 slice 2).

- persistent model: `OrganizationOnboardingState` (table `organization_onboarding_states`, migration `20261125120000_add_organization_onboarding_state`)
- `orgId` is unique; `status` is `in_progress` | `skipped` | `completed`; `currentStep` is 1 or 2
- wizard answers persisted per org: `workTypes` (text array), `scopeText`, `laborRateCents` ($1–$500/hr, default 4800 = $48/hr), `region`
- `skippedAt` / `completedAt` record the lifecycle transitions; a skipped row reopens on a later progress save, a completed row keeps `completed` on later saves (defaults may still update)
- forced row-level security is enabled; explicit per-role policies (owner/admin/estimator/dispatcher may write, viewer/technician denied) — no `current_app_can_write()` fallback
- labor/region live ONLY on this record: they are not copied to `organizations.default_labor_rate` / `region_code` — those are owner-managed settings values the estimate engine does not read today; wiring the engine to the persisted baseline is a follow-up

## User

An authenticated identity stored in `AppUser`.

- organization access is not implied by user existence
- organization access comes through `OrganizationMembership`
- user rows are created only on the provisioning plane (organization provisioning, invite accept, verified owner/admin member creation); direct staff-session inserts are denied by RLS, membership writes are owner/admin (or provisioning), and user updates require self, provisioning, or owner/admin of the target user's organization (migration `20261219070000_known_gap_lane3_rls_hardening`)

## Authentication control records

`OrganizationInvite`, `AuthRefreshToken`, `PasswordResetToken`, `CustomerPortalAccessToken`, and `CustomerPortalSession` are security-control records, not ordinary tenant-editable entities.

- invitation ownership (`orgId`, email, role, token, inviter, and expiry) is immutable after creation; invite acceptance may update only lifecycle fields such as status and acceptance time
- refresh-token ownership (`orgId`, user, membership, token, and expiry) is immutable after creation; rotation may update only usage, revocation, and replacement metadata
- password-reset-token ownership (`userId`, token, and expiry) is immutable after creation; reset completion may update only consumption metadata
- `UserTotpCredential` rows are self-only under forced RLS and `PasswordResetToken` rows are self-or-login-lookup only (migration `20261219080000_bind_totp_and_reset_token_rls`); no owner/admin/dispatcher session of any organization can read or write another user's credential or reset-token rows
- customer portal access-token ownership (`orgId`, customer, token digest, and expiry) is immutable after creation; redemption may update only consumption metadata
- customer portal session ownership (`orgId`, customer, access token, session digest, and expiry) is immutable after creation; portal activity may update only the last-seen timestamp
- staff read/mint of `CustomerPortalSession` rows is operations-writer only (owner/admin/dispatcher/estimator); technician sessions can neither read session rows nor insert sessions at the DB layer, while the session-hash lookup and token-redemption insert clauses are preserved for portal flows (migration `20261221090000_current_app_can_write_residue_narrowing`)

These invariants are enforced in PostgreSQL as well as in application service behavior so a login-lookup transaction cannot reassign an existing auth record across organizations or users.

## Migration history

`public._prisma_migrations` is deployment control-plane state rather than application data. It remains writable by the Prisma migration administrator/table owner, has row-level security enabled, and is intentionally outside the runtime application role's table privileges.

## Customer

A company-scoped account or homeowner record stored in `Customer`.

- customers own the business relationship
- customers can have many projects, service addresses, equipment assets, service agreements, and jobs
- tenant customer listing/search is service-owned: `CrmService.listCustomers` always excludes soft-deleted rows and supports database-side case-insensitive name/email/phone search; with no explicit `limit`/`offset` it returns every matching row (no silent default cap), while bounded reads page explicitly and `listCustomersPage` reports the full matching `total`/`hasMore`/`nextOffset` so truncation is never silent
- there is one customer API surface: the CRM router (`crm.routes.ts`). The legacy duplicate customers controller/router that lived unmounted in the projects routes was deleted 2026-12-27; no second customer write path exists
- public customer access is represented by a `CustomerPortalAccessToken` and short-lived `CustomerPortalSession`; neither is a staff membership or canonical role
- S103 portal payments (sandbox, livemode fence off) add `OrgPaymentAccount`
  (one Connect Express account per org, `livemode` defaults false),
  `PortalPaymentAttempt` (one active attempt per invoice, monotonic status,
  server-derived cent-exact amount), and `PaymentRefund` (capped at net
  collected); `payments.attempt_id` / `provider_charge_id` are unique
  exactly-once fences. All three tables are org-scoped with forced RLS;
  portal sessions cannot mark attempts paid or touch refunds, and no live
  customer money moves while the fence is off
- a portal session's database visibility is own-customer only: restrictive SELECT policies (migration `20261219060000_scope_portal_session_rls`) scope estimates, estimate lines, and payments through the owning project/invoice to the session customer, deny organization billing, the email delivery journal, Athena memories, and raw organization settings, and preserve only the `logoUrl` brand-asset upload row portal PDF rendering reads

## Service Address

A serviceable location for a customer stored in `ServiceAddress`.

- belongs to one customer and one organization
- can be attached to jobs, equipment assets, and service agreements
- at most one `ServiceAddress` per customer is marked `isPrimary`; creating or updating an address as primary demotes any other primary address for that customer inside a single database transaction. A production bug in that transaction (`prisma.$transaction` called on the request-scoped client instead of the existing `runInDatabaseTransaction()` helper, which throws inside any real request) was fixed without changing this invariant; see [modules/crm.md](modules/crm.md).

## Equipment

TradeOS currently has two equipment concepts:

- `CustomerEquipment` is the installed or serviced asset tied to a customer or service address
- `Equipment` in the cost-book area is estimating-rate data used for cost calculations

When product copy says "equipment" in field operations, it usually means `CustomerEquipment`.

## Project

The operational workspace hub stored in `Project`.

- belongs to one organization
- may be linked to one customer
- owns estimates, proposals, contracts, invoices, site visits, files, tasks, jobs, and service agreements
- canonical status follows the shared transition contract; `awarded -> completed` is allowed directly so a small job won, done, and paid without an `active` phase can still be closed out
- lead qualification lives on the Project (local unpushed slice 2026-12-26): nullable `budgetAmount`/`timeline`/`source` opportunity facts plus server-stamped `qualifiedAt`; no separate Lead entity, status unchanged by qualifying, and portal payloads exclude all four fields

## Job

A first-class scheduled field-execution record stored in `Job`.

- belongs to one organization, project, customer, and service address
- is separate from the project record
- owns assignments and links to site visits, tasks, notes, and equipment
- owns job expenses (actual job costs, see below)

## JobExpense and JobExpenseEvent

`JobExpense` records actual costs against a first-class Job (migration baseline `20261102020000_add_job_expenses`, payer `20261102074000_add_job_expense_payment_responsibility`, extension `20261102081500_complete_job_expenses`).

- Each expense belongs to an organization, job and creator; all detail, edit, receipt and void requests verify that the record matches the authenticated URL job and organization.
- `amountCents` is positive integer cents within a PostgreSQL integer; `currency` is `USD`. `description`, `vendor`, `receiptNote`, and a calendar date retain human context.
- Categories reuse the estimate cost-type vocabulary. `paymentResponsibility` is `contractor` or `customer`, defaulting to contractor for historical records; customer-paid entries are tracked but excluded from contractor cost and quote comparisons.
- Optional `idempotencyKey` is unique per (organization, job), allowing concurrent duplicate create attempts to resolve to the same row when the input matches, and conflict when it differs.
- A single receipt is linked by private `receiptStoragePath`, `receiptFileName`, `receiptContentType` and `receiptSizeBytes`, validated against job/expense ownership. The browser never receives a service-role Storage credential.
- `voidedAt`, `voidedById` and `voidReason` preserve a soft-void ledger. Voided records remain visible to authorized staff but do not contribute to active expense totals.
- Append-only `JobExpenseEvent` records create, edit, receipt-link and void provenance, with forced RLS inherited from the job relationship. Expense-event UPDATE/DELETE is not allowed by policy.
- The actual-cost summary is integer cents and uses only nonvoid contractor-paid records. The displayed quote comparison is not recognized revenue or accounting profit. `recognizedRevenueCents` and `profitCents` remain null until verified job-level revenue attribution exists.
- New constraint validation, migrations, receipt Storage and mobile acceptance require staged verification and documented release approval; code committed to a branch is not production deployment.

## CodesJobAssessment

`CodesJobAssessment` records a tenant-scoped Codes & Permits job assessment (migration `20261109220000_add_codes_job_assessment`, issue #946 TODO 4).

- Each assessment belongs to an organization and a project, optionally to one estimate of that project; all reads and writes verify the parent project/estimate matches the authenticated organization, and forced RLS policies scope every row to `(SELECT public.current_app_org_id())`.
- `workType` is the proposed work in 1–120 characters; `status` is `needs_review`, `in_review`, `owner_approved`, or `needs_verification` (default `needs_review`).
- `citations` is a JSON array of `{source_id, rationale}` (max 20, rationale 1–500 characters); `source_id` references a TODO 2 `codes_source` id (or pilot registry id) by string, not by foreign key, so the table lands independently of TODO 2. `unknowns` is a JSON array of open questions (max 20).
- Owner approval is never set at creation; the sign-off path sets `owner_signoff`, `signed_off_by`, and `signed_off_at`, and refuses a second approval. `created_by` records the creating user id as text.
- The matching rules, fail-closed behavior, hints surface, and Route 63 acceptance case are documented in `docs/architecture/COSTBOOK_CODES_JURISDICTION_MATCHING.md`.

## EmailDeliveryMessage and EmailDeliveryEvent

`EmailDeliveryMessage` is the outbound Resend journal and `EmailDeliveryEvent` is the verified event inbox (migration `20261105220000_add_resend_delivery_journal`, issue #927). Neither is a Prisma model; both are raw-SQL tables accessed through `app/db/resendDeliveryJournalStore.ts`, mirroring `athena_action_idempotency`.

- Each message row is keyed by unique Resend `provider_message_id` with a `kind` of `password_reset`, `team_invite`, or `customer_portal_access`. `org_id` is nullable by design: password-reset mail is user-wide and must never have a tenant guessed for it.
- `recipient_digest` is a SHA-256 hex digest of the normalized recipient address. No recipient plaintext, action-link token, raw HTML, or provider secret is ever stored.
- `status` tracks the latest known provider state (`sent`, `delivered`, `delayed`, `failed`, `bounced`, `complained`, `suppressed`). `suppression_candidate` is set only by a hard bounce or complaint and performs no suppression by itself; see `docs/modules/resend-delivery-suppression-policy.md`.
- Each event row is keyed by unique Svix `svix-id`, so duplicate provider retries are no-ops. Only allowlisted metadata (`eventType`, `createdAt`) is stored; the raw payload is never stored, only its irreversible SHA-256 digest.
- Org attribution for an event comes only from the journal row matched by `email_id`. Payload-supplied org claims are ignored, so a forged or misdirected event can never correlate or update another tenant. An unrecognized `email_id` is recorded with no tenant attribution and updates no journal row.
- Both tables have forced RLS. Tenant sessions read only their own org's rows; NULL-org rows are visible to no tenant session and portal sessions are denied journal reads. No session writes either table directly: writes go only through the `tradeos_private` SECURITY DEFINER functions `record_email_delivery_outbound` / `process_resend_delivery_event` (migration `20261224230000_harden_resend_delivery_journal_rls`, #927 P1; the former switchable `app.resend_webhook` GUC policies are dropped), plus the journal insert inside `complete_email_outbox`. Event rows are append-only; journal rows have no DELETE policy.
- The inbox processor has no caller on `main` until the #923 signed webhook route wiring lands; the outbound journal is live from the journal PR. No webhook is registered by this change, and the staging migration is applied only under a separate approval.


## EmailOutbox

`EmailOutbox` is the S074 transactional delivery intent for the three
bearer-link emails (migration `20261219160000_add_email_outbox`). Like the
journal tables it is a raw-SQL table, not a Prisma model, accessed through
`app/db/emailOutboxStore.ts`.

- One row per issuance, written in the issuance transaction: `kind` is
  `password_reset` (user-wide: `user_id` set, `org_id` NULL, never a guessed
  tenant), `team_invite`, or `customer_portal_access` (both org-scoped).
- `dedupe_key` is unique and equals the provider Idempotency-Key derived
  from the token digest; retries re-send the sealed original under that
  same key and never re-issue a token.
- The payload (recipient, raw token, expiry, invite role) is stored only
  as AES-256-GCM ciphertext (`sealed_payload`, `seal_key_id` for rotation)
  under the dedicated `EMAIL_OUTBOX_SEALING_KEY`; `recipient_digest` is a
  SHA-256 hex digest. The sealed payload is wiped on `sent` and
  `dead_letter`.
- `status` moves `pending` → `sending` → `sent`, or back to `pending`
  with deterministic backoff, terminally `dead_letter` at the S038
  five-attempt bound with a bounded `last_failure_code`. Completion writes
  the `EmailDeliveryMessage` journal row in the same transaction.
- Forced RLS with an insert-only tenant policy (org match, or user match
  under login-lookup for resets); no tenant SELECT/UPDATE/DELETE.
  Dispatch transitions run only through `tradeos_private` SECURITY
  DEFINER functions — no switchable GUC.

## CodesPermitTask and CodesFeeReview

`CodesPermitTask` and `CodesFeeReview` are the Codes & Permits execution records (issue #946, TODO 5; migration `20261110000000_add_codes_permit_tasks_fee_reviews`). They extend the read-only advisory pilot (#945) and must not be confused with generic `ProjectTask` field tasks.

- Each record belongs to one organization and one project; `assessmentId` optionally references TODO 4's `codes_job_assessment` (foreign key in migration SQL only — the table does not exist on main yet, so the migration fails until TODO 4 lands; merge order #945 → TODO 2 → TODO 4 → this PR).
- `CodesPermitTask` is an owner-assigned permit or inspection task with an explicit permit number/status, official evidence attachment references only, and append-only change history. `permitStatus` is explicit only — one of `not_submitted`, `submitted`, `under_review`, `approved`, `denied`, `inspection_scheduled`, `inspection_passed`, `inspection_failed` — and is never inferred from an address, source link, or AI message. Submitting requires an explicit confirm step on a `not_submitted` task; there is no auto-submit. No source link or AI message counts as a permit.
- `CodesFeeReview` is a price-neutral permit-fee review: quoted/verified fee → `pending` → human `approved`/`rejected`. `costItemId` is set only by an explicit select step on an approved fee. The fee-review code never mutates an estimate; only an approved fee with an explicitly selected CostItem may ever affect estimated cost, through the existing explicit CostItem write semantics. Pending, rejected, and unselected fees are financial no-ops.
- Both tables have forced RLS. Task reads are org-scoped; task writes are owner/admin, or the assigned technician on their own task (status/evidence only). Fee-review writes are owner/admin only.
- No full model-code text is stored in either table: evidence holds official references only, and the Athena enrichment stores citation + SHA-256 source hash only.

## KnowledgeDocumentPassage

`KnowledgeDocumentPassage` is the shared document index for AIE-011 document intelligence (migration `20261204120000_add_knowledge_document_passage`, design merged as PR #1269). One row is one immutable passage of one revision of one reference document (code, ordinance, regulation, guide, manufacturer reference). It is org-less reference data, like the ABC shared catalog — the table has no organization, customer, project, job, or tenant-price columns, and only vetted shared publisher content may enter, through the reviewer-approved manifest importer (`app/modules/knowledge-runtime/documentImporter.ts`).

- Identity: `passageId` (primary key), `documentId`, `revisionId`, `passageOrdinal` (unique per document + revision + ordinal). `collectionKey` + `publisherSourceKey` name the collection and publisher source; the manifest also declares one trusted origin (`publisherSourceOrigin`), and the dry run requires every `canonicalUrl` to be served from exactly that host (exact hostname equality; a mismatch quarantines the manifest as `untrusted-publisher`). `publisher`, `canonicalUrl`, `title`, `authorityKind` (`regulation` | `amendment` | `ordinance` | `agency-guidance` | `manufacturer-guidance` | `other`), `language`, `tradeTags`, `productKeys`, `jurisdictionKey`, `applicabilityTags`, `edition`, `publishedOn`, `effectiveFrom`, `effectiveTo` describe the document. `sourceLocator` is the citable location inside the document (e.g. `1926.451(g)(1)`); `bodyText` is the passage text. `search_vector` is a generated tsvector over title + body text with a GIN index; it is intentionally unmapped in Prisma.
- Provenance: `documentSha256` (SHA-256 of the revision's passage hashes in ordinal order) and `passageSha256` (SHA-256 of locator + body) are 64-hex with CHECK constraints; `manifestSha256` is the SHA-256 of the canonical manifest JSON, `importBatchId` the publish batch, `sourceCheckedAt` the recorded verification date, `approvedAt` + `approvalRef` the reviewer sign-off. `reviewState` is `pending` by default; the importer publishes `approved` rows only. `publicationState` is `current` by default; supersession sets the previous current revision to `superseded` with `supersededByRevisionId`, and withdrawal sets `withdrawn` — never a hard delete.
- Forced RLS: runtime SELECT admits approved current/superseded rows for any authenticated org session (`current_app_org_id() IS NOT NULL`); withdrawn and unapproved rows are invisible to the runtime role and every tenant session — the ingestion SELECT policy admits them only to the importer role under the ingestion flag (bound to the importer role at provisioning, since the migration itself cannot name that role), so a runtime session cannot read them even with the flag set. Writes require the transaction-local `app.knowledge_document_ingestion` flag (the codes/ABC precedent). No DELETE policy exists. The runtime role additionally holds no DML grant on this table — the revoke runs unconditionally on every provisioning run, so a deployment re-run can never re-grant it — and writes run on a separate importer role provisioned by `app/scripts/sql/provision-app-role.sql` and used by the importer CLI via `KNOWLEDGE_IMPORTER_DATABASE_URL` — because the runtime role could set the flag itself, the grant (not the flag) is the effective mutation boundary. Until importer provisioning runs once, the migration's permissive flag-gated ingestion SELECT policy stands, so provision the importer role before relying on the read boundary.
- The search service (`app/modules/knowledge-runtime/documentSearch.ts`) returns snippets (max 300 chars) and citation metadata over HTTP, never full rows; Athena reads full rows in-process only. Document evidence cannot promote a quoted amount, and document evidence stays off the customer-estimate surface until the send-path check proves the destination gate.

## Estimate

A priced commercial draft stored in `Estimate`.

- belongs to one project and organization
- owns estimate line items
- estimate line items may reference zero or one Costbook source (`costItemId` or `assemblyId`): zero is a valid custom line item, while referencing both sources simultaneously is prohibited by the database constraint
- may feed proposals and invoices
- line items may include an optional `sourceKey` used by reviewed AI-estimator applies to reconcile retries; ordinary manual line items do not need one
- lifecycle values are `draft`, `ready`, `sent`, `viewed`, `approved`, `declined`, `expired`, and `superseded`; historical `rejected` normalizes to `declined`, while canonical `sent` remains distinct from `ready`
- Estimate Engine currently enforces draft-only mutations and `draft -> ready` finalization; customer-facing later transitions are separate workflow scope
- carries two nullable Review readiness attestations, `exclusionsReviewedAt` and `priceSourcesReviewedAt` (DES-10-F2): timestamps recording when the estimator confirmed the exclusions and the line price sources were reviewed. Both must be set before `draft -> ready` is allowed; there is no line-count gate — decision 22-B (Billy's word 2026-11-23) allows finalizing a $0 estimate. A duplicated draft starts with null attestations and must be re-reviewed
- carries `pricingBasis` (`catalog` default | `stated-total` | `mixed`) and nullable `statedTotal` (stated-total path, fix-list item 17 part 2): how the estimate was priced and the contractor-stated total anchor. A stated-total estimate's lines are owner-stated labor lines with null catalog refs and `sourceKey` `athena:stated-total:v1:<estimateId>:<clauseIndex>`; `finalize` refuses when the lines no longer sum to the stored stated total
- carries `discountAmount` (`Decimal(14,2)`, default 0) and nullable `manualStatedTotal` (manual discount / stated total, Lane A Dec 26 2026, dark behind `ESTIMATE_MANUAL_DISCOUNT_ENABLED`): contractor-entered fixed dollars off the pre-tax sell price, customer-labelled "Discount", with the stated pre-tax total anchor for internal variance display. Distinct from the Athena stated-total path above, whose variance gate is unchanged; manual discount is refused on stated-total estimates
- carries nullable `crewPlanJson` (internal Crew Plan, Billy Jan 1 2027, dark behind `ESTIMATE_CREW_PLAN_ENABLED`): contractor-edited helper count/days and per-line lead/helper hour allocation with notes. Internal only — never part of proposal, portal, invoice, or PDF payloads; copies into the job's manager-only accepted baseline (`internalCrewPlan`) on accepted-proposal job creation

## ProjectTakeoff, ProjectTakeoffRevision, ProjectTakeoffApplication (S065)

A project-scoped quantity takeoff stored in `ProjectTakeoff`, owned by one project and organization.

- lifecycle values are `draft` and `reviewed`; review is the verification step required before estimate application, and editing returns the takeoff to `draft`
- each edit appends an immutable `ProjectTakeoffRevision` (unique per takeoff + revision number); prior revisions are retained and tenant sessions have no UPDATE/DELETE policy on revisions
- a revision's `lines` JSONB snapshots each line's contractor-entered inputs, inspectable formula, server-calculated quantity/unit/family, and optional installed-assembly mapping; quantities are always recalculated server-side from the entered inputs (`app/modules/project-takeoff/calculation.ts`), never trusted from the client, and re-verified against the stored inputs at application time
- `ProjectTakeoffApplication` is the append-only record of one explicit reviewed application of a revision to an estimate (unique per revision + estimate), with per-line results; the estimate lines themselves are written only through the Estimate Engine reviewed-add path and carry provenance `sourceKey` `takeoff:<takeoffId>:r<revision>:<lineKey>`
- all three tables are org-scoped with forced RLS; writes require the `crm.write` roles (owner, admin, estimator, dispatcher), reads are org-scoped staff reads, and portal-customer sessions are denied entirely

## EstimateScopeClarification

The internal field note or explicit site-check assumption belongs to one Estimate and one stable question key. The row stores the question as asked, the current answer, and a positive revision. Forced RLS follows the parent Estimate's organization, and writes require the existing billing-write roles and a draft parent. A new estimate version starts without an inherited answer. Saving the row leaves the parent estimate and its line items untouched.

## Proposal

A customer-facing commercial document stored in `Proposal`.

- belongs to one project
- may reference one estimate
- owns proposal delivery history
- owns proposal selections (`ProposalSelection`, DES-10-F8): one row per customer decision — `label`, nullable `detail` (chosen option), `status` (`action_required` | `confirmed`), nullable `dueDate`
- owns proposal allowances (`ProposalAllowance`, DES-10-F8): one row per allowance line — `description` and `amount` (>= 0); the allowances total is the sum of the rows, computed at read time, and is display-only — it is never added to `finalPrice`
- records the governed public-portal response (DES-10-F7): `signerName`, `signerEmail`, `signatureDataUrl` (drawn image — the decoded payload must start with the magic bytes of the declared type, PNG/JPEG/GIF/WebP; migration `20261124185609_add_signature_image_magic_bytes` carries the same check into the trigger), reported IP/user agent, `signedAt` on portal accept; `declinedReason` (≤ 500 chars) on portal decline. Staff acceptance of a sent/viewed proposal records the same name + drawn signature + `signedAt` (beta item #7), with `signerEmail` from the linked customer record on file and no signer IP/user-agent; staff reject and offline acceptance leave these null
- selections and allowances are org-scoped through their own `orgId` (forced RLS, mirroring `ProposalDelivery`), cascade on proposal delete, and are immutable once the proposal is accepted or has a contract
- stores an optional create-attempt idempotency key and request fingerprint; the pair is unique per Project, with null values reserved for historical or non-keyed rows
- can produce contracts and support invoices
- uses canonical lifecycle states `draft`, `generated`, `sent`, `viewed`, `accepted`, `declined`, and `expired`; historical stored `rejected` rows remain read-compatible and normalize to `declined`, while new decline mutations persist canonical `declined`

## Contract

A signable commercial agreement stored in `Contract`.

- belongs to one project and one proposal
- stores the agreed `contractAmount` and an immutable `snapshotJson` of the accepted proposal when created
- owns contract event history
- read shape depends on the route (draft PR #1666, 2026-12-27): the
  project-detail endpoint returns contract rows without fetching
  `termsText`, `snapshotJson`, or the signature fields, restoring those
  keys as `null` (web type `ProjectDetailContract`, `termsText` always
  null there); contract detail/list and portal endpoints return the full
  stored record (`Contract`, `termsText: string`). The same narrowing
  applies to proposal rows on project detail (signature fields and
  `idempotencyHash` restored as `null`)
- tenant indexes declared in the Prisma schema to match existing
  migrations (draft PR #1666, no new migration): `idx_suppliers_org` on
  Supplier, `idx_subcontractors_org` on Subcontractor, and
  `idx_customers_org` / `idx_customers_org_deleted` on Customer, created
  by `20260623180000_enable_org_rls` and
  `20260624090000_add_customer_deleted_at`; declaring them stops a future
  migrate diff from proposing to drop the tenant indexes
- customer portal signing may transition only its pending state through the dedicated portal RLS policy; the signed event records the customer and portal session attribution

## Invoice

A billing document stored in `Invoice`.

Draft PR #956 adds optional paired create-request key and payload fingerprint fields, unique by project and key. Legacy invoices remain unkeyed; a matching retry resolves the original invoice without creating a second billing document.

- belongs to one project
- may reference an estimate and proposal
- stores `subtotal`, `taxPct`, and `taxAmount` so customer documents can itemize the persisted total
- owns invoice line items, payments, and delivery history
- invoice line items store the issued selling-price allocation as `unitPrice`
  and `lineTotal`; estimate and change-order line items retain their separate
  cost-oriented `unitCost`/`lineCost` fields
- the canonical physical invoice-line-item columns are `unit_price` and `line_total`; production migration `20260902200000_contract_invoice_line_price_columns` applied successfully on 2026-09-08 and removed the synchronized `unit_cost`/`line_cost` aliases plus their sync trigger/function. Disposable PostgreSQL migration coverage confirms canonical values, the invoice-line index/constraints, and tenant-scoped forced RLS survive; live production schema verification confirms the canonical columns, required indexes, and forced RLS.
- a fully covered eligible `sent` or existing raw `overdue` invoice may be reconciled to persisted `paid` by recorded payment entry; `partially_paid` and new overdue presentation remain derived, and persisted `paid` is authoritative for follow-up exclusion
- records `viewedAt` (nullable) on the customer's first portal view of a sent invoice; repeat views do not rewrite it
- carries optional customer-facing `notes` (nullable text, migration `20261215010000_add_invoice_notes`, max 2000 chars, blank normalizes to null): set at create or on any draft edit (notes-only edits allowed on estimate-linked/progress drafts), rendered on the detail page, portal read, and PDF Notes section; no pricing, status, or permission effect

- draft migration-only PR #977 proposes nullable physical `create_request_key` and `create_request_hash` columns on `invoices`, paired-field check `NOT VALID`, and a unique `(project_id, create_request_key)` index. A non-null key is independent across projects but must not be reused with a different payload in the **same** project once the separate #956 service code ships. Legacy/unkeyed rows remain allowed via NULL keys. The current Prisma model and invoice API/web are **not changed** by #977; these fields/index are **not yet applied** to staging or production and are not a shipped client contract. Protected migration release and subsequent #956 feature rollout require separate verification and approval.

## Payment

A recorded payment event stored in `Payment`.

- belongs to one invoice and organization
- tracks amount, payment date, method, reference, notes, and status
- only `recorded` payments count toward reconciliation and queue balance derivation; concurrent payment reconciliation serializes on the Invoice row and preserves the Payment/status/audit transaction boundary; payment recording on a terminal (paid/voided) invoice and any recorded payment exceeding the remaining balance are refused, so net recorded payments never exceed the invoice amount
- manual payments and `PaymentRefund` rows carry an optional create-request idempotency key + request hash (migration `20261227233000_add_payment_refund_idempotency_keys`; unique per organization+invoice / organization+payment, null for legacy unkeyed and portal rows); a keyed replay returns the committed row, key reuse with different details conflicts, and the manual-payment cap/paid flip are net of succeeded refunds

## Organization subscription billing

TradeOS SaaS subscription state is projected into `organization_billing`, one row per organization, by the Stripe Billing integration introduced in migration `20260912044500_add_stripe_billing`.

- Stripe is authoritative for subscription/payment lifecycle; browser Checkout redirects never grant plan access by themselves
- the row stores Stripe customer/subscription identifiers, the normalized internal TradeOS plan (`starter`, `pro`, `business`, or `scale`), billing interval, Stripe status, active price id, trial/period boundaries, cancellation-at-period-end state, last invoice status, and a short-lived pending Checkout attempt/session projection used for organization-scoped concurrency control
- the server-owned catalog is shared by the billing UI and Checkout price validation; configured Stripe Prices must match its amount, currency, and recurring interval
- plan entitlements are resolved inside TradeOS from the normalized plan, apply only to `active` and `trialing` subscriptions, and are deliberately independent of Stripe price identifiers
- `organization_billing` uses forced organization-scoped RLS; authenticated reads are tenant-scoped and writes require the existing organization-admin boundary
- signed Stripe webhook processing establishes an explicit tenant database context from immutable `tradeos_org_id` metadata before mutating billing state
- `stripe_webhook_events` atomically claims processed Stripe event ids per organization so concurrent retries are idempotent; subscription event payloads are hydrated from Stripe before projection so stale delivery order cannot restore older state. The table is forced-RLS protected and is control-plane synchronization history rather than customer/project accounting data
- subscription billing is distinct from contractor invoice payments: this entity family pays 404 TradeOS LLC for the SaaS product and does not make TradeOS the merchant of record for a contractor's customer transaction

## Change Order

A scoped commercial amendment stored in `ChangeOrder`.

- belongs to one project
- may reference one estimate
- owns change-order line items

## Change Order Billing

The per-invoice billing record for an approved change order, stored in
`ChangeOrderBilling` (migration `20261203050354_add_change_order_billings`,
PR #1222 Option A). One row per (invoice, change order) records how much of
the change order that invoice billed; the invoice itself stays a snapshot
and this table is the billing record of truth.

- belongs to one invoice and one change order (unique per pair)
- `remaining = approved amount − SUM(billed_amount)` over rows joined to
  non-voided invoices; the next invoice's charge is capped at the remaining
  amount, so a change order is billed once in full or once through capped
  progress shares
- void releases by exclusion (rows are kept as history, never deleted); void
  is blocked while the invoice has recorded payments, because void reverses
  no payment
- written atomically with the invoice inside the create transaction; the
  change-order rows are locked (`SELECT … FOR UPDATE`) before the remaining
  amount is computed, so concurrent creates cannot bill the same remainder
- forced row-level security with the same project-joined policies as
  `invoice_line_items`

## Cumulative billing cap

Cumulative non-voided invoicing on a project (drafts count; void releases)
may not exceed basis + approved change orders, cent-exact, where basis is
the signed contract amount, else the accepted proposal final price, else
the estimate stated total/total (`app/domain/billingCap.ts`, audit finding
10). Billing past the cap requires an explicit override recorded on the
invoice (`billing_cap_override_*`: actor, reason, basis kind, cap /
prior-billed / overage cents, timestamp; migration
`20261227233000_add_invoice_billing_cap_override`) plus an
`invoice.billing_cap_override` event. Enforced at create, draft edit, and
send; manual invoices with no basis are uncapped.

## Closeout and warranty workspace (S069)

Three records that close a project out and keep its handoff together,
stored in `PunchItem`, `ProjectCloseout`, and `WarrantyRecord`
(migration `20261124120000_add_closeout_warranty_workspace`). No closeout
operation ever mutates a `Contract`, `Proposal`, `Invoice`, or `Estimate`
row — closeout records are new, attributable records; historical
snapshots are read, never rewritten.

### PunchItem

The project's explicit unresolved-items list, stored in `PunchItem`.

- belongs to one project and one organization (`orgId` direct)
- may be linked to one job
- `status` vocabulary: `open`, `in_progress`, `resolved`, `verified`
- `priority` vocabulary: `low`, `medium`, `high`
- may be assigned to one active member of the organization
  (`assignedUserId` + denormalized `assignedTo` display name); assignment
  requires an active membership, not an active job assignment — punch work
  attaches to jobs at (and after) field completion
- `resolvedAt` / `resolvedById` record who resolved it; a verified punch
  item cannot be edited (`409`)
- transitions: resolve (a manager, or the assigned technician — the one
  field-staff write in this workspace), verify (manager only), reopen
  from `resolved` or `verified` (manager only)

### ProjectCloseout

The single per-project handoff record, stored in `ProjectCloseout`
(one row per project; `projectId` unique).

- belongs to one project and one organization (`orgId` direct)
- links the most recently completed job on the project at creation time
- `status` vocabulary: `draft`, `ready`, `handed_off`
- creation requires a completed job on the project (`409` otherwise);
  a second closeout for the same project is a `409`
- readiness is computed, not stored: `computeChecklist` requires a
  completed job, a signed contract (a `Contract` with `signedAt` set —
  the stored status vocabulary keeps the legacy `pending_signature`
  value until `sign()`), a final invoice (any non-`draft` `Invoice`),
  an accepted proposal (or `not_applicable` when the project has no
  proposal at all), and zero open punch items (`open` or `in_progress`)
- `ready` (manager only) requires the checklist to be ready and stamps
  `completedAt` / `completedById`; `handed_off` (manager only) requires
  `ready` and stamps `handedOffAt` / `handedOffById`. Handoff rechecks
  the checklist first (for the detailed `409`), and the write itself is
  conditional in a single statement — it matches only a still-`ready`
  closeout whose project has no `open` or `in_progress` punch item — so
  a punch item reopened or created between the recheck and the write
  makes the write match zero rows and the handoff `409`s instead of
  landing with an open punch item. (`markReady` still uses the
  recheck-then-write shape; making it conditional the same way is a
  follow-up, not done here.)
- the readiness checklist and the closeout document are assembled from
  real project records at read time

### WarrantyRecord

A warranty the contractor actually gave, stored in `WarrantyRecord`.
No warranty given means no row: there is no default or invented
coverage term.

- belongs to one project and one organization (`orgId` direct)
- may be linked to one job, one contract, and/or one invoice
- `sourceType` vocabulary: `contract`, `invoice`, `other`; `sourceId`
  names the source record when one is linked
- `coverageText` is staff-supplied and must quote the source document
  verbatim — it is the only coverage the workspace carries. The closeout
  document renders manufacturer coverage, exclusions, and the support
  process as not recorded in this workspace ("see the source document")
  because the record never carries them
- `startsAt` / `endsAt` are optional; a record with no dates states no
  term beyond its own quoted coverage text. The closeout document's
  warranty frame renders `startsAt` as "Effective" and `endsAt` as
  "Expires", each exactly as stored and "Not recorded" when absent —
  never a substituted date. The portal handoff section renders the same
  expiry ("Coverage ends …" / "Not recorded").

### Tenant isolation and audit

- all three tables carry a direct `orgId` with forced RLS. Reads are
  org-scoped for every role, and a `portal_customer` session additionally
  reads only its own customer's projects — a restrictive
  `*_customer_portal_scope_policy` on each table joins through the owning
  project to the portal customer (`current_app_portal_customer_id()`),
  the same pattern as the projects/customers portal-scope policies. The
  portal checklist's completed-job evidence comes from the narrow
  read-only `app_completed_job_ids_for_project()` probe (SECURITY
  DEFINER, same shape as `app_job_belongs_to_caller_org()`): a portal
  session cannot read jobs at all (`jobs_select_policy` is staff-only),
  so the plain jobs read would always report the completed-job artifact
  missing; the probe answers only for the caller's own org, and for a
  portal session only for a project owned by the portal customer. Jobs
  RLS itself is untouched, and staff paths keep the plain jobs read.
  Writes are owner/admin/estimator (via
  `current_app_can_write()`) plus `dispatcher` — the closeout manager
  role, which holds `crm.write` — and the assigned technician's punch
  resolve carve-out: a technician may update only a punch item assigned
  to them, and the `WITH CHECK` pins the row to that same assignee so
  the assignment itself cannot be moved by a technician write. No new
  role or permission is introduced
- every create and transition records an attributable `ActivityEvent`
  (`entityType` `punch_item` / `project_closeout` / `warranty_record`,
  `eventType` `*.created` / `punch_item.resolved` /
  `punch_item.verified` / `punch_item.reopened` /
  `project_closeout.ready` / `project_closeout.handed_off` /
  `warranty_record.updated` / `warranty_record.deleted`) with the acting user as actor
- write policies also require each referenced parent to belong to the
  caller's organization — the project always, and the job / contract /
  invoice where one is referenced — because foreign-key checks bypass
  RLS and `org_id` alone cannot prove parent ownership; the punch-item
  assignee update carve-out is technician-only
- the customer portal shows the same handoff read-only
  (`PortalCloseoutHandoff`: status, checklist, resolved/open punch
  counts, warranty records exactly as stored, and the link to the
  rendered closeout document); the portal exposes no closeout mutation

## Site Visit

An intake and field-observation record stored in `SiteVisit`.

- belongs to one project
- may be linked to one job
- stores notes, transcript, intake details, measurements, missing information, and confidence metadata
- may carry `scheduledAt`, the planned future visit instant, distinct from actual arrival/departure in intake details; `capturedAt` is the persisted completion state (null while pending, including overdue) — a schedule-only record with prep notes is not captured evidence, does not advance a lead, and does not create intake analysis — explicit Finish Visit capture (notes/photos only included) stamps `capturedAt` on the same row

## Activity Event

A generic tenant-scoped event record stored in `ActivityEvent`.

- keyed by `entityType` and `entityId`
- supports recent activity, notification linkage, and intelligence surfaces

## Athena kernel execution

Project Athena A1 kernel lifecycle/audit state, stored in `AthenaExecution`, `AthenaExecutionTransition`, and `AthenaTelemetryRecordRow`; see [athena/roadmap/A1-ai-kernel-implementation-plan.md](athena/roadmap/A1-ai-kernel-implementation-plan.md).

- `AthenaExecution` is actor-scoped, not merely org-scoped: RLS restricts each row to its `actorUserId` unless the reader is an org admin/dispatcher/owner
- `AthenaExecutionTransition` and `AthenaTelemetryRecordRow` inherit that same actor visibility through the parent `AthenaExecution` row
- none of these tables store a raw user message, model prompt, or model output - only safe summaries, error codes, and structural metadata
- the kernel is feature-flagged off (`ATHENA_KERNEL_ENABLED=false`) by default; see `app/modules/athena-kernel`

## Athena memory

Project Athena A7 durable assistant memory is stored in `AthenaMemory` rows behind `AthenaMemoryService`.

- every memory is tenant-scoped and carries scope, subject, source attribution, confidence, retention, lifecycle status, visibility, actor audit fields, and timestamps
- caller-facing retrieval exposes only active, unexpired records
- corrections supersede prior rows instead of overwriting them in place
- forgetting clears stored value/metadata while preserving minimal audit identity/status
- `user` and `conversation` scopes are exact-actor only; `organization` scope is exact-organization
- `project` and `job` scope values are contract-recognized but fail closed in A7 until explicit object-scope authorization exists at both the service and RLS layers
- Athena memory is not authoritative business state and does not replace projects, jobs, customers, estimates, invoices, payments, dispatch, or costbook records

## Athena events

Project Athena A8 event integration state is stored in `AthenaEvent`, `AthenaEventDelivery`, and `AthenaEventDeadLetter` rows behind `app/modules/athena-events`.

- `AthenaEvent` is the canonical tenant-scoped event envelope for dark Athena infrastructure, including event type/version, entity reference, actor reference, correlation id, idempotency key, occurrence time, and safe JSON payload
- `AthenaEventDelivery` tracks one subscriber delivery attempt stream per event/subscriber, including status, retry timing, attempt count, replay metadata, and safe failure reason code
- `AthenaEventDeadLetter` records exhausted delivery attempts with the event payload snapshot and safe failure reason code for future operator replay
- the original A8 rollout wired proposal send as the first production publisher; A12 additionally publishes `EstimateStarted`/`EstimateCompleted` from `EstimateEngineService` and `JobScheduled`/`TechnicianAssigned`/`WorkCompleted` from `JobsService`
- No production subscriber, scheduler, autonomous Athena action, or business-state authority is introduced by these tables

## Athena observability

Project Athena A10 observability adds one new table, `AthenaAlert`, plus indexes on the existing A1/A8 tables above (no new telemetry/execution/event tables - A10 is a read/derivation layer, not a second persistence system); see [athena/roadmap/A10-observability-implementation-plan.md](athena/roadmap/A10-observability-implementation-plan.md).

- `AthenaAlert` holds only derived operator-alert lifecycle state (rule id, dedupe key, severity, active/resolved status, safe summary/metadata, first/last-seen timestamps) - never a copy of the underlying telemetry/event data it was evaluated from
- unique on `(orgId, dedupeKey)` so re-evaluating the same rule updates the existing row instead of creating duplicates
- RLS is forced and deliberately narrower than the codebase's usual `current_app_can_administer()` (which also admits `dispatcher`): only `owner`/`admin` may read or write `athena_alerts`, matching the HTTP layer's `requireRoles(req, ["owner", "admin"])` gate
- writes are service-owned (the alert evaluator/exporter/retention jobs run as an authenticated org session scoped to one `{orgId, userId}` membership pair via the existing `runWithBackgroundDatabaseSession` pattern), never tied to the alert's own "actor"
- observability is feature-flagged off (`ATHENA_OBSERVABILITY_ENABLED=false`) by default; see `app/modules/athena-observability`

## Athena approvals and audit trail

Project Athena production-readiness hardening adds two new entity families:

- `AthenaApproval` stores the exact action-binding required to authorize a
  medium- or high-risk Athena action: org, requesting user, action id, tool id
  and version, risk level, idempotency key, canonical input hash, plan id, step
  id, status, expiration, and review metadata.
- `AthenaAuditEvent` stores safe internal Athena lifecycle events such as
  request receipt, context gathering, tool consideration, action attempts,
  approval requests, completion, and failure.

`AthenaApproval` is requester-readable but reviewable only by operator roles at
the API layer, with database RLS now also restricting row updates to
`owner`/`admin`/`dispatcher`. `AthenaAuditEvent` is tenant-scoped and inherits
the same request-scoped session model as the rest of Athena's runtime tables.

## Athena action idempotency

**Unreleased (PR #214):** the durable A6 action-idempotency implementation described below exists on PR #214 and must not be treated as shipped on `main` or available in production until that PR is merged and deployed.

PR #214 introduces `athena_action_idempotency` as an internal control record for dedup-eligible production actions:

- each reservation is uniquely scoped by organization, tool id, tool version,
  and caller-supplied idempotency key;
- the current authenticated actor is stored from the PostgreSQL session rather
  than trusted caller input, and forced RLS restricts visibility/mutation to
  that exact actor and organization;
- lifecycle is deliberately narrow: `reserved` while the owning request is in
  progress, then `completed` with canonical input hash plus the original safe
  action/result envelopes;
- reservation and completion run through the same request-scoped transaction as
  the underlying Athena tool/application-service mutation, so a transaction
  rollback also removes an uncommitted reservation;
- the record is execution-control state, not authoritative customer, project,
  estimate, dispatch, invoice, pricing, Costbook, or approval state;
- the in-memory A6 idempotency implementation remains a test/local fixture and
  is not the production controller dependency.

## Costbook workspace foundation

C001 introduces `CostbookWorkspace` and `CostbookWorkspaceEvent` as organization-scoped foundation records for the future unified Costbook workspace.

- `CostbookWorkspace` belongs to one organization and stores workspace setup state and foundation lifecycle status
- `CostbookWorkspaceEvent` belongs to one organization and one Costbook workspace; database guardrails require the event organization to match the workspace organization
- both tables use forced RLS and do not replace existing `Division`, `Category`, `Subcategory`, `CostItem`, `LaborRate`, `Material`, `Equipment`, `Assembly`, or `AssemblyItem` catalog models
- the C001 workspace foundation does not add pricing calculations, materials CRUD, labor-engine state, estimate integration snapshots, or Athena advisor records

## Costbook material catalog

C002 exposes the existing `Material` model through the unified Costbook boundary.

- `Material` belongs to one organization and stores SKU, name, unit of measure, current unit cost, waste factor, optional supplier link, last price-update timestamp, and timestamps
- migration `20261008132000_add_material_classification_codes` adds nullable `omniclass23` (OmniClass Table 23 product code, construction-native canonical key) and `unspsc` (8-digit UNSPSC commodity code, procurement crosswalk) to `Material`, plus an index on `omniclass23`. Both stay nullable — no NOT NULL until legacy data, supplier imports, and classification exceptions are accounted for. Codes are assigned progressively per canonical material (verified codes only); the static `CANONICAL_MATERIAL_CODES` map (`app/modules/costbook/canonicalMaterialCodes.ts`) tracks mapped/ambiguous/unmapped status with provenance and feeds classification-assisted matching, which narrows candidates but never silently merges on codes alone.
- material reads remain tenant-scoped by `orgId`; C002 tightens material and material-price-audit writes to the owner/admin Costbook boundary through forced RLS
- Costbook material create/update requests derive organization scope from the authenticated membership; caller-supplied organization IDs are not accepted
- a material may link to a supplier only when that supplier belongs to the same authenticated organization
- material unit-cost changes continue to write `MaterialPriceAudit` rows for audit history, but C002 does not introduce a price-history engine or pricing calculations
- a later follow-up (migration `20260912120000_add_material_active_state`) adds an `isActive` flag to `Material`, matching the C005 Division/Category/Subcategory and existing CostItem/LaborRate soft-delete pattern; deactivating a material (`DELETE /api/v1/costbook/materials/:id`, or a PATCH that sets `isActive`) requires `costbook.manage` and never deletes the row, preserving historical CostItem/Estimate references. `materials_write_policy` already restricted every material write to the `costbook.manage` boundary, so no RLS policy changed.

## Supplier integration credential boundary

Supplier OAuth credentials are operational secrets, not Costbook catalog entities.

- the `Supplier` row keeps only its canonical integration identifier such as `ABC_SUPPLY`; rotated OAuth refresh tokens are not stored in `suppliers.api_integration_key`
- migration `20261007031500_add_supplier_refresh_token_vault` creates a non-public `tradeos_private` helper boundary over Supabase Vault
- ABC refresh-token reads/writes require the active organization/user session, an owner/admin membership, and an `ABC_SUPPLY` Supplier belonging to that organization
- `tradeos_app` receives execute access to the private helpers but no direct read/write privileges on Vault secrets or decrypted-secret views
- the environment refresh token remains a bootstrap/recovery value; provider rotations replace the durable Vault value before the pricing request continues
- this credential boundary does not change Material costs, supplier price approval, Estimate pricing, or catalog identity semantics
- migration `20261011123000_add_abc_oauth_states` creates `abc_oauth_authorization_states` for the user-present reauthorization handshake (issue #711): 10-minute TTL, atomic single-use consume, and only HMAC-SHA256 hashes (keyed with the server-side `ABC_OAUTH_STATE_HMAC_SECRET`) of the state and browser-binding tokens stored at rest
- the OAuth wrappers are SECURITY DEFINER with no app-role table access; `tradeos_app` receives explicit execute grants via `app/scripts/sql/provision-app-role.sql`
- the callback is bound to the initiating browser via a short-lived httpOnly/Secure/SameSite=Lax cookie (RFC 6749 section 10.12); the raw binding secret never leaves the browser cookie or server memory, and a mismatched or missing cookie rejects the callback without consuming the state

## Costbook labor-rates foundation

C003 exposes the existing `LaborRate` model through the unified Costbook boundary.

- `LaborRate` belongs to one organization and now stores foundational `role`, optional `description`, `hourlyCost`, `billRate`, `active`, and timestamps alongside older compatibility fields still consumed by legacy labor and cost services
- labor-rate reads remain tenant-scoped by `orgId`; C003 tightens labor-rate writes to the owner/admin Costbook boundary through forced RLS
- Costbook labor-rate create/update requests derive organization scope from the authenticated membership; caller-supplied organization IDs are not accepted
- `DELETE /api/v1/costbook/labor-rates/:id` and the legacy `/api/v1/labor-rates/:id` compatibility route soft-deactivate the row by setting `active` to `false`
- C003 does not add labor burden calculations, pricing rollups, estimate integration, or Athena advisor state

## Costbook equipment foundation

C004 exposes the existing `Equipment` model through the unified Costbook boundary.

- `Equipment` belongs to one organization and stores `name`, `ownershipCostPerHour`, `operatingCostPerHour`, optional `dailyRate`, timestamps, and a derived `hourlyCost` in DTO/view-model surfaces
- equipment reads remain tenant-scoped by `orgId`; C004 tightens equipment writes to the owner/admin Costbook boundary through forced RLS
- Costbook equipment create/update requests derive organization scope from the authenticated membership; caller-supplied organization IDs are not accepted
- `DELETE /api/v1/costbook/equipment/:id` and the legacy `/api/v1/equipment/:id` compatibility route hard-delete the row because the current schema has no `active` or archive state
- C004 does not add advanced equipment-rate analytics, estimate integration, or Athena advisor state

## Costbook hierarchy management

C005 exposes the existing `Division`, `Category`, and `Subcategory` models through the unified Costbook boundary, completing the CRUD gap C001-C004 left (those models previously had only list + create; `CostItem` already had full CRUD).

- `Division` belongs to one organization directly (`orgId`); `Category` and `Subcategory` inherit organization scope through their parent join (`Category.divisionId -> Division.orgId`, `Subcategory.categoryId -> Category.divisionId -> Division.orgId`), matching how `CostItem` already inherits scope through `Subcategory`
- all three models gained an `isActive` boolean (default `true`) in C005 — previously only `CostItem` had a soft-delete flag anywhere in this hierarchy
- Costbook hierarchy create/update requests derive organization scope from the authenticated membership; caller-supplied organization IDs are not accepted, and a category/subcategory create rejects a parent id that does not belong to the authenticated organization
- category and subcategory database write policies also carry explicit authenticated-organization predicates through their parent joins, so write isolation does not depend on nested row visibility alone
- the database rejects any create/reactivation that would leave an active `Category` under an inactive `Division`, or an active `Subcategory` under an inactive `Category` or `Division`; these active-parent invariants apply even when application-layer code is bypassed
- delete is soft-deactivate only (`isActive = false`); child `Category`/`Subcategory`/`CostItem` rows are never cascade-deleted through the Costbook API, even though the underlying Prisma relations define `onDelete: Cascade` for a true hard delete
- C005 tightens `divisions_write_policy`/`categories_write_policy`/`subcategories_write_policy` from the generic app-wide write boundary to the Costbook-specific owner/admin boundary, matching C002/C003; legacy `estimator` loses direct database write access to these three tables
- C005 does not add pricing calculations, estimate integration, or Athena advisor state

## Costbook assemblies and historical pricing

PR #216 does not add replacement catalog entities. It promotes the existing `Assembly` and `AssemblyItem` models under the canonical Costbook workflow and strengthens database checks so parent Assembly, referenced CostItem, and referenced child Assembly remain in the authenticated organization. Estimate lines continue to persist `costItemId` or `assemblyId` provenance together with `unitCost` and `lineCost`; those persisted values are historical pricing snapshots and are not rewritten when current Costbook prices later change. Catalog-backed lines also persist `pricing_snapshot_json` (price date + D1/D2 freshness label at capture, DATA-1 2027-01-01); an unpriced Cost Item/assembly (no priced labor/material/equipment component, including subcontractor-only) can never be saved as a $0/incomplete line — an explicitly recorded $0 component is priced. `MaterialPriceAudit` remains the catalog price-change record; Estimate snapshots are a separate read-model input rather than price-change events.

Cost Item and Assembly lookup semantics remain unchanged: both services support case-insensitive substring search across `name` and `code`. PostgreSQL `pg_trgm` GIN indexes cover both searched fields, including additive `code` indexes, so code substring matching has an index path without changing organization scope, RLS, catalog ownership, or DTO behavior.

`Assembly` carries two nullable install-override columns (migration `20261123050000_add_assembly_install_overrides`, DEV-17 S10, issue #518): `waste_override_pct` (absolute waste percentage, 0–100) and `production_rate_factor` (dimensionless multiplier, greater than 0 and at most 10), each guarded by a database CHECK matching the API validation. NULL on either column means "recipe defaults". The columns ride the existing tenant-scoped assembly row — no RLS change, no new role — and they store assumptions only, never prices: the waste override replaces each mapped Material's own `wasteFactorPct` on material legs and the production factor multiplies each mapped CostItem's `productionRate` on labor/equipment legs, applied at pricing time through the existing unit-cost resolver. Stored `AssemblyItem` quantities are never rewritten by an override.

Catalog installs record `installed_recipe_id`, `installed_recipe_version`,
and `installed_at` on the tenant's Assembly. A catalog-derived AssemblyItem
also records its stable `recipe_component_key`. Standalone assemblies and
custom components have null recipe fields. The migration identifies legacy
installs by the known recipe code and installer description marker, uses the
assembly creation time as the install time, and assigns slot keys only to
complete layouts matching the original install positions and quantities.

`AssemblyRecipeUpgrade` is an append-only history of confirmed upgrades. It
records the parent assembly, recipe ID, from/to versions, authenticated actor
ID, and timestamp. Forced RLS scopes reads through the tenant's parent Assembly.
Inserts require a Costbook writer and matching session actor and installed
recipe version. Tenant roles have no audit update or delete policy.


## Codes & Permits registry (issue #946 TODO 2, draft)

The #945 Codes & Permits advisory pilot's in-code source index moves into four global reference tables (migration `20261109220000_add_codes_authority_jurisdiction_source`). These tables are **not** tenant-scoped: they carry no `org_id`, no pricing, no CostItem, no estimate, no customer and no payment data.

- `codes_authority` stores the governing authority (`name`, kind `county`/`state`/`federal`/`municipality`/`utility`, `state`, `county`, source URL, contact); unique `(name, state, county)`
- `codes_jurisdiction` stores the geographic/legal scope under one authority (kind `county`/`municipality`/`unincorporated`/`state`/`federal`/`overlay`, `state`, `county`, opaque `gis_ref` with no geometry yet, self-parent, notes); unique `(authority_id, name, jurisdiction_kind)`
- `codes_source` stores one cited official source version (`code_family`, section, citation, title, source URL, sha256 `source_hash`, license note, published/amended/effective/expiry dates, `status` `research`/`reviewed`/`superseded`, review timestamp/by, `version_label`, self-`supersedes_id`, plus `topics`, `summary`, `next_action` presentation text carried over from the pilot so the API response is unchanged); unique `(authority_id, code_family, citation, version_label)`, with a partial unique index enforcing the unversioned singleton when `version_label IS NULL`
- `codes_source_history` is the append-only version history for `codes_source` (version label, hash, status, change summary, recorded at/by); no `UPDATE`/`DELETE` policy exists for any role
- all four tables use forced RLS with a single `SELECT` policy each, readable by any authenticated session (`current_app_org_id() IS NOT NULL`); there is no `INSERT`/`UPDATE`/`DELETE` policy for tenant roles — writes go only through the governed ingestion path (TODO 3). `costbook.read` is enforced at the API layer (`GET /api/v1/costbook/codes`, which serves only `reviewed` rows)
- the six #945 pilot references are seeded as `reviewed` rows; `source_hash` is NULL until the first governed fetch and no effective date is guessed. Full model-code text is never stored: citation + URL + hash + metadata only
- this registry does not duplicate Costbook evidence: `provenance.ts` is a trust-state vocabulary for cost data, supplier prices and assemblies store pricing/groupings, and none of them stores authority/jurisdiction/versioned-source records

## ABC shared catalog (issue #735, Phase 1)

The ABC shared catalog is one shared, org-less reference copy of ABC Supply product data (migration `20261127010000_add_abc_shared_catalog`). The four tables carry no `org_id`, no tenant data, and **no prices** — prices stay live via the authorized pricing lane (`pricing.read`) and are never stored here; a catalog row containing a price is a defect. Permission record: Penny Simpson (ABC Supply), 2026-11-25, Gmail `1a21437ff648b076` — storing one shared reference copy is allowed when it serves mutual ABC customers doing business with ABC Supply.

- `abc_catalog_items` stores one row per ABC item number (the provider identity, verbatim, case and leading zeroes preserved): `description`, `marketing_description`, `manufacturer`, `family_id`/`family_name`, `status` (`Active`/`Inactive` as returned; only `Active` is displayed), `is_dimensional`, `uoms`/`dimensions`/`color`/`finish`/`weights`/`variations`/`prop65_warnings` as `jsonb`, `hierarchy_path` (six nested levels), sha256 `content_hash` (the Phase 2 delta detector), `first_seen_at`/`last_seen_at`/`last_synced_at`, and `is_displayable` (false for `Inactive` items and anything withheld by the importer). Trigram GIN index over `description` + `manufacturer` + `family_name` for Costbook search; GIN index on `hierarchy_path` for hierarchy browse.
- `abc_catalog_hierarchy` is a **table**, not a view over `abc_catalog_items.hierarchy_path`: hierarchy is seeded from its own provider endpoint (`GET /api/product/v1/hierarchy` — 9,059 paths per Phase 0), so a view would miss paths with no imported item yet and could carry no index. One row per distinct six-level path, keyed by `path_key` (six level codes joined with `/`; a missing/empty code collapses to `''` — Phase 0 found 8 empty nodes per level in the sample), with per-level code/label/name columns plus the full level objects in `levels` (`jsonb`, GIN-indexed).
- `abc_catalog_sync_runs` is the audit trail for import/delta runs: `kind` (`full`/`delta`), `status` (`running`/`succeeded`/`failed`/`partial`), provider totals, reconciliation counts, `checkpoint_page` (the item-phase resume point), `hierarchy_checkpoint_page` + pinned `hierarchy_total_items`/`hierarchy_total_pages` and cumulative hierarchy counts (the seed-phase resume point, advanced after each committed hierarchy page so a mid-seed stall resumes instead of re-seeding), `correlation_id`, sanitized `error`. Never deleted.
- `abc_catalog_sync_state` is the single-row checkpoint (`id` always `'abc-catalog'`, enforced by CHECK): `last_full_sync_at`, `last_delta_at`, `last_seen_total_items`/`last_seen_total_pages`, `last_successful_run_id`. Read by the scheduler; written only by the importer.
- all four tables use forced RLS with a global `SELECT` policy for any authenticated session (`current_app_org_id() IS NOT NULL`) plus a flag-scoped SELECT for the ingestion transaction; writes are ingestion-only (INSERT/UPDATE only under the transaction-local `app.abc_catalog_ingestion` flag, set solely by the Phase 2 importer inside its own transaction — the `app.codes_ingestion` pattern). No DELETE policy on any catalog table: rows are soft-deactivated (`is_displayable = false`), never hard-deleted. Live RLS coverage in `app/tests/rls.integration.ts` proves any org can read, no org can write, and the background session can write under the flag; a migration-shape test (`app/tests/abcCatalog.migration.test.ts`) guards the SQL text.
- the global ABC Supply `Supplier` row is migration-seeded (fixed id `73500001-0000-4000-8000-000000000001`, `org_id` NULL, `apiIntegrationKey` `ABC_SUPPLY`, idempotent `ON CONFLICT`), not hand-made: the migration-seeded equivalent of extending `npm run db:import-suppliers`, which only creates per-org rows. A partial unique index guarantees at most one global row per integration key, and `suppliers_global_select_policy` makes org-less rows readable by any authenticated session (the existing org-scoped SELECT would hide them); the existing write policy still requires an org match, so no tenant session can write the global row. The per-org ABC rows and `ABC_SUPPLY_SANDBOX_SUPPLIER_ID` in the pricing lane are untouched until Phase 5 adoption switches to the global row.
- Phase 2 importer (`app/modules/supplier-integration/abcCatalogImport.ts`, CLI `app/scripts/run-abc-catalog-import.ts`): pages the sandbox catalog at 1000/page via `AbcCatalogClient.listRaw`, upserts by `item_number` on the SHA-256 content hash (a second identical run is 0 adds / 0 updates), checkpoints after every committed page (`checkpoint_page` in `abc_catalog_sync_runs`; resume from `checkpoint_page + 1`, one sync at a time, ownership serialized with a transaction-scoped advisory lock), seeds `abc_catalog_hierarchy` from the hierarchy endpoint plus item payloads (empty level nodes preserved), fails closed on an empty first page, aborts as `partial` on provider-total drift or a truncated page, and captures per-item failures without aborting the sync (counted in the run report; failing item numbers live in the run row's `error` field, never in the stdout report). A checkpoint-0 resume revalidates page 1 instead of restoring the failed attempt's totals. A pre-flight headroom gate requires `capacity − used ≥ ~2 GB` with capacity from `ABC_CATALOG_DB_CAPACITY_BYTES` (Supabase dashboard figure); without it the import fails closed. Dry-run mode counts only and writes nothing, including no run row; a bounded dry run ends `partial`, not `succeeded`. The manual workflow (`.github/workflows/abc-sandbox-catalog-import.yml`, main-only, `abc-sandbox` environment, exact confirmation `IMPORT_ABC_SANDBOX_CATALOG`) imports into a disposable Postgres in the runner: no single GitHub environment holds both the ABC credentials and a staging database URL, so a staging-DB run is blocked on the owner placing one half with the other (runbook `docs/operations/ABC_SUPPLY_CATALOG_IMPORT.md`).

## Costbook research candidates (Stage 6 ingestion)

`CostbookResearchCandidate` (new model, 2026-09-08) is the persisted form of the Stage 5 `CostbookResearchCandidate` type contract (`app/modules/costbook/candidateCostItem.ts`), per `docs/architecture/COSTBOOK_RESEARCH_INGESTION_DESIGN.md`. It is not a production Costbook entity — it is a staged, org-scoped research proposal awaiting a named human review decision, mirroring the `SupplierPriceUpdate` staged-review precedent rather than a new review-queue shape.

- belongs to one organization (`orgId`, cascade-deleted with it); carries the same evidence fields as the Stage 5 contract (trade/category/item/unit, material/labor/equipment cost evidence, source name/URL/identifier/date, retrieval timestamp, regional basis, qualitative confidence, research notes) plus the shared `provenanceStatus` vocabulary (`app/modules/costbook/provenance.ts`)
- lifecycle: `reviewStatus` moves `candidate -> needs-review -> approved | rejected`; every candidate starts as `candidate`, and no code path defaults it to `approved` — a database check constraint additionally requires `reviewedByUserId`/`reviewedAt` whenever `reviewStatus` is `approved` or `rejected`, and requires an `approved` review plus `promotedAt`/`promotedByUserId` whenever `promotedCostItemId` is set, independent of the application-layer `isEligibleForCostbookPromotion()` gate
- `reviewedByUserId`/`promotedByUserId`/`createdByUserId` are foreign keys to `AppUser` (`onDelete: SetNull`), never a free-text field — a reviewer or promoter is always a real authenticated user id, so a synthetic string like `"AI"` or `"system"` can never appear there
- `promotedCostItemId` is a unique, nullable foreign key to `CostItem`, set only once by the reviewed promotion service (`app/modules/costbook/candidateCostItemService.ts`) after it re-validates `isEligibleForCostbookPromotion()` against the persisted row inside a transaction serialized by a per-candidate Postgres advisory lock — a candidate can promote to at most one `CostItem`, and promotion writes through the existing `CostbookService`/`CostDatabaseService` methods (Material/LaborRate/Equipment/CostItem), never a second parallel pricing store
- promotion requires an existing `Subcategory` in the organization's Costbook hierarchy whose name matches the candidate's `category` (case-insensitive); it does not create Division/Category/Subcategory structure on the candidate's behalf
- select/write RLS policies mirror the `materials_write_policy` shape: any org member may read the queue (`costbook.read`), but insert/update is restricted to `current_app_can_manage_costbook()` (owner/admin), matching `costbook.write`/`costbook.manage` both being owner/admin-only today
- Stage 7 (regenerating the Knowledge Engine's static corpus from governed Costbook/candidate data) remains unimplemented; this model does not touch `packages/knowledge-engine/**`


## Codes & Permits source registry (issue #946, TODO 2 tables / TODO 3 pipeline)

`codes_source` and `codes_source_history` (TODO 2, draft PR for issue #946 — not yet merged) are the governed version registry for official code/permit sources, per `docs/architecture/COSTBOOK_CODES_INGESTION.md`. They are deliberately **not** tenant-scoped and **not** pricing: they hold shared official reference material (citation + URL + sha256 hash + metadata only — never full code text), beside the read-only pilot index in #945.

- `codes_source` carries `jurisdiction_id`, `authority_id`, `code_family`, `section`, `citation`, `title`, `source_url`, `source_hash`, `license_note`, `published/amended/effective/expiry` dates, `status` (`research` | `reviewed` | `superseded`), `reviewed_at`, `reviewed_by`, `version_label`, and `supersedes_id`. Dates are NULL unless the source itself states them; no date is ever guessed.
- one version chain per cited source — keyed by `(authority_id, code_family, citation)`, TODO 2's unique key; `version_label` is auto-generated `v<n>` under a per-citation advisory lock (head lookups sort `version_label` `NULLS LAST` because TODO 2's seed rows carry `version_label = NULL`). A hash change inserts a new `research` version and supersedes the old head — never mutates a reviewed row in place, never auto-publishes. When the old head is `reviewed`, it transitions to `superseded` with its reviewed content fields unchanged (the supersede UPDATE sets status only).
- `codes_source_history` is the append-only version **event log**, not a snapshot store: `(source_id, version_label, source_hash, status, change_summary, recorded_by, recorded_at)` — one entry per insert and per status transition. An org-scoped `ActivityEvent` is recorded only for ingests that create a new version and for approve/reject decisions, in the same transaction; an ingest whose hash matches the current head is an idempotent no-op that writes neither a history entry nor an event. The TODO 3 pipeline writes history against the contract verified in TODO 2's PR #960 (head `9cdea60d`); `reviewed_by` is TEXT, `source_hash`/`version_label` are NULLABLE — see the ingestion doc.
- RLS is global-read (any authenticated tenant session may SELECT; the global SELECT policies come from TODO 2's migration) and ingestion-only-write (INSERT/UPDATE only under the transaction-local `app.codes_ingestion` flag, set solely by `app/modules/costbook/codes/store.ts`). No DELETE policy on either table; no UPDATE policy on history. Migration `20261109220000_add_codes_source_ingestion_rls` fails hard if TODO 2's tables are missing — merge TODO 2 first. It shares the timestamp `20261109220000` with TODO 2's migration; alphabetical ordering puts TODO 2's directory first.
- the pipeline fetches only allowlisted official hosts (`vigocounty.in.gov`, `in.gov` including subdomains; 15 s timeout per fetch hop, 5 MiB cap, manual redirects re-validated, max 3 hops) and only on an explicit authenticated owner/admin trigger (`POST /api/v1/costbook/codes/sources/ingest`, `costbook.manage`). There is no background fetch, scraper, or cron in this slice.

## Costbook composite installed-price benchmarks

`CostbookCompositePriceBenchmark` is an organization-scoped reference entity for externally sourced installed/composite unit-price evidence such as INDOT awarded-bid summaries. It is deliberately separate from `Material`, `LaborRate`, `Equipment`, `CostItem`, estimate snapshots, and customer selling-price records.

- belongs to one organization and stores source name/identifier/year, item code/description/unit, low/weighted-average/high price, optional bid count/total quantity/extended total, geography, price-basis text, source URL/file/row, retrieval timestamp, and importer identity
- unique by `(orgId, sourceName, sourceYear, itemCode)` so repeated imports update the same benchmark observation instead of duplicating it
- forced RLS limits reads to the authenticated organization and writes to the established owner/admin Costbook management boundary
- import endpoints derive `orgId` and importer identity from authenticated context; callers cannot choose another tenant
- benchmark values are installed/composite evidence and are not raw material cost, employee wage, equipment-only cost, or customer bill rate; this entity has no autonomous promotion path into those pricing tables

## Regional supplier evidence intake

Draft PR #531 adds a separate, tenant-scoped evidence boundary for regional supplier workbook observations. It is intentionally not a replacement for current Material pricing or the human-reviewed `SupplierPriceUpdate` workflow.

- `SupplierProduct` stores a supplier catalog row, canonical material key, optional organization-scoped Material link, availability state, and source-file/row provenance.
- `SupplierPriceObservation` stores dated supplier/store observations, priced or unavailable status, raw price components, normalized unit-price fields, eligibility reason, and source provenance. Unavailable observations are retained rather than converted into invented prices.
- Product and observation keys are unique within organization and supplier. Product imports remain updateable catalog listings, while price observations are append-oriented evidence: an exact observation-key replay is idempotent, but changed evidence under the same key is rejected so historical observations are not rewritten. Writes occur through `RegionalSupplierEvidenceService` only.
- `POST /api/v1/costbook/supplier-evidence/import` derives organization scope from the authenticated request, resolves an explicitly supplied tenant-local Supplier, validates optional Material links in that same organization, and requires `costbook.manage`.
- `GET /api/v1/costbook/supplier-evidence` and `GET /api/v1/costbook/supplier-evidence/summary` are tenant-scoped review reads requiring `costbook.read`.
- Both tables use forced RLS with tenant-scoped reads and manager-only writes. No production import or migration deployment is included in the draft PR.
- The supplied eight-workbook bundle validated to 5,189 products/observations, including 701 unavailable observations. Carter Lumber is preserved as catalog-only evidence because its 670 observations are unavailable; since 2026-12-31 (S082) that is an enforced ingest rule — priced Carter observations or any Carter price component are rejected before any write, and review rows carry `sourceUrl`/`catalogOnly`/`handling` provenance.

## Codes & Permits reference tables (issue #946)

The Codes & Permits advisory pilot's in-code source index lives in four global reference tables (migration `20261109220000_add_codes_authority_jurisdiction_source`, issue #946 TODO 2). These tables are **not** tenant-scoped: they carry no `org_id`, no pricing, no CostItem, no estimate, no customer and no payment data.

- `codes_authority` stores the governing authority (name, kind `county`/`state`/`federal`/`municipality`/`utility`, state, county, source URL, contact); unique `(name, state, county)`
- `codes_jurisdiction` stores the jurisdiction matched to a parcel (authority reference, name, kind `county`/`municipality`/`unincorporated`/`state`/`federal`/`overlay`, state, county, GIS reference, optional parent jurisdiction); unique `(authority_id, name, jurisdiction_kind)`
- `codes_source` stores one cited official source version (authority reference, code family, citation, version label, URL, hash, metadata only — never full code text); version chain keyed by `(authority_id, code_family, citation)`
- `codes_source_history` is the append-only version history for `codes_source` (no UPDATE policy; no DELETE policy)

## Codes & Permits job assessments (issue #946 TODO 4)

`codes_job_assessment` (migration `20261109220000_add_codes_job_assessment`) records a tenant-scoped Codes & Permits job assessment: explicit Project/Estimate context, work type, citations with rationale, unknowns, needs-review statuses, and owner signoff under forced RLS.

## Codes & Permits source ingestion RLS (issue #946 TODO 3)

Migration `20261109220000_add_codes_source_ingestion_rls` adds the governed-ingestion RLS policies for the TODO 2 tables: global-read (any authenticated tenant session may SELECT) and ingestion-only-write (INSERT/UPDATE only under the transaction-local `app.codes_ingestion` flag, set solely by the governed ingestion path). No DELETE policy on either table; no UPDATE policy on history.

## Codes & Permits tasks and fee reviews (issue #946 TODO 5)

`codes_permit_task` and `codes_fee_review` (migration `20261110000000_add_codes_permit_tasks_fee_reviews`) are the Codes & Permits execution records. Each record belongs to one organization and one project; `assessmentId` optionally references a `codes_job_assessment`. Permit statuses are explicit only (`not_submitted`, `submitted`, `under_review`, `approved`, `denied`, `inspection_scheduled`, `inspection_passed`, `inspection_failed`) and never inferred; submitting requires an explicit confirm step and there is no auto-submit. Fee reviews are price-neutral by construction: no estimate write, `cost_item_id` is set only by an explicit select step on an approved fee, and pending/rejected/unselected fees are financial no-ops. Forced RLS on both tables; cross-org reads return nothing and cross-org writes are refused.

## Core relationships

Canonical relationship flow:

`Organization -> Customer -> Project -> Estimate/Proposal/Contract/Invoice/Job`

Operational sub-relationships:

- `Customer -> ServiceAddress -> Job`
- `Project -> SiteVisit`
- `Project -> ProjectTask`
- `Invoice -> Payment`
- `Organization -> organization_billing`
- `Organization -> stripe_webhook_events`
- `Organization -> email_delivery_messages`
- `Organization -> email_delivery_events` (org resolved only from the matched journal row; user-wide password-reset rows carry no org)
- `Job -> JobAssignment`
- `Organization -> CrewGroup -> CrewGroupMember`
- `Job -> JobCrewAssignment -> CrewGroup`
- `SiteVisit -> SiteVisitCrewAssignment -> CrewGroup`
- `ActivityEvent` may describe changes across multiple entity types

## AI generation metadata

S025 introduces tenant-owned `AthenaGenerationRun` metadata and append-only
`AthenaGenerationReview` provenance. These records identify the organization,
actor, execution correlation, model usage, status, and retention expiry; they
do not persist raw prompts, model output, tool arguments, or tool results by
default. Business mutations remain owned by existing review-first services.

The daily Gemini spend cap reads the ledger through
`public.athena_org_daily_spend_usd(p_org_id, p_day_start, p_day_end)`
(migration `20261127050000_add_athena_org_daily_spend`), a read-only STABLE
SECURITY DEFINER function — not a new entity. The generation-runs SELECT
policy is actor-scoped, so a plain read would give non-admin actors separate
budgets; the function sums the whole org (`succeeded` plus `failed` rows with
non-null `estimatedUsd`) from the caller's session org and raises 42501 unless
the requested org equals the session org. It reveals only the org's aggregate
spend, never per-actor rows, and changes no entity, relationship, or policy.


## S028 estimate deliverability

The S028 lane preserves the existing Estimate and Proposal entities while adding additive estimate metadata for tax percentage/amount and line-item section, cost type, and taxable semantics. These fields remain organization-scoped through the existing relationships and do not introduce a new identity, payment, or accounting model.

## S030 dispatcher workspace

S030 uses the existing Job and JobAssignment entities as the dispatcher work queue; it does not introduce a replacement dispatch model.

- Job remains organization-owned through orgId and retains the existing project, customer, service-address, scheduling, lifecycle, and archive relationships.
- JobAssignment is the active technician relationship when both removedAt and declinedAt are null. Declined assignments remain provenance/history but are not active dispatch ownership, technician job access, queue assignment, or conflict participation.
- S036's review-only index candidate adds a partial `(org_id, job_id)` lookup for active JobAssignment rows (`removed_at IS NULL AND declined_at IS NULL`); it changes no entity, relationship, authorization, RLS, or assignment lifecycle semantics and is not production-applied until its plan, write-cost, and rollback evidence is accepted.
- Dispatcher mutations continue to use the established manager authorization and owner/admin conflict-override rules. The browser surface calls the authenticated same-origin proxy; it does not hold backend bearer credentials.
- The S030 RLS hardening migration aligns the forced jobs and job_equipment policies with the active-assignment invariant. It changes existing policy predicates only and does not add entities or alter tenant ownership.
- S030 does not introduce persisted derived lifecycle states, route optimization, GPS, notifications, billing behavior, or concurrency semantics.

## Crew groups (beta fix-list item 16)

A `CrewGroup` is a named, organization-owned set of crew members
(`CrewGroupMember`, membership history kept via `removedAt`, max 12 active
members, assignable roles `technician`/`owner`/`admin`) with an optional
lead who must be a member. One active crew per name per organization;
deactivation (`isActive = false`) keeps history and frees the name.
`JobCrewAssignment` records a crew assigned to a job as one unit and
snapshots exactly the `JobAssignment` incarnations that assignment created
or reactivated (`assignmentIds` + index-aligned `assignmentAssignedAts`),
so crew removal never removes an individually-added assignment — including
one reactivated in place under the same id after a decline, which carries
a fresh `assignedAt`. Crew assignment composes the existing
per-member `JobAssignment` lifecycle — conflict detection, lead
uniqueness, decline/accept, and technician job access keep their S030
semantics; there is no parallel assignment model. `SiteVisitCrewAssignment`
records a named crew assigned to a scheduled site visit as one unit; a site
visit has no per-technician assignment primitive to compose, so the row is
the assignment and snapshots the group's active members (`memberUserIds`)
and lead (`leadUserId`, null when no active member led) — later membership
or lead changes do not rewrite who was sent or who led them, and removal is the
`removedAt` soft stamp. One active crew per site visit; ad-hoc technician
sets stay job-only. All four tables carry a direct `orgId` with forced RLS;
writes are manager roles (owner/admin/estimator/dispatcher) and portal
sessions cannot read crew composition. Site-visit write policies prove the
visit's org through its project (site visits carry no `orgId` of their own;
projects are org-visible to staff, so no SECURITY DEFINER probe is needed).


### Costbook canonical supplier identity and resolved-price evidence (2026-10-02)

The data-foundation slice does not add replacement catalog models. `SupplierProduct.canonicalMaterialKey` remains the supplier-listing → canonical-material bridge. A governed 12-item Terre Haute pilot registry and deterministic matcher can auto-link only unambiguous identities; unresolved products remain unlinked until a `costbook.manage` reviewer explicitly selects a governed pilot key through the supplier-evidence canonical-match route.

`SupplierPriceObservation` remains tenant-scoped under forced RLS. `PriceResolver` is a read model over eligible evidence, not a table: it rejects cross-tenant, incompatible-unit and expired candidates, ranks trust before price, and returns provenance/confidence/freshness with the selected value. Existing `EstimateLineItem.unitCost`/`lineCost` values remain the historical consumption snapshot; the resolver does not rewrite them.

## Davis-Bacon reference rates (PR #700, pending)

`DavisBaconDetermination` stores tenant-scoped SAM.gov WD metadata and county coverage. `DavisBaconRate` stores versioned, provenance-labeled prevailing-wage floor rows and references its parent by both determination ID and organization ID, enforced by a composite foreign key. Forced row-level security protects reads and writes. These government-contract floors are not commercial estimating prices, and syncing does not reprice existing estimates.

## Personal field-task ownership and status updates (2026-10-27)

Implementation on `feat/field-task-ownership` adds nullable
`ProjectTask.assignedUserId` (user FK, no name-based backfill). Shared job tasks
remain readable. Only the authenticated technician personally assigned by user
ID, with an active non-declined JobAssignment on a nonterminal/unarchived Job,
may use `PATCH /api/v1/jobs/:jobId/tasks/:taskId/status`. The strict payload is
status plus mandatory expectedUpdatedAt. The transaction locks Job/assignment
rows, checks tenant/identity/revision, updates atomically and records activity.
Stale saves return 409; invisible/not-assigned records return 404.

The migration removes technicians from the historical broad project-task write
policy (whose generic helper includes technicians), adds a narrowly scoped RLS
update policy, and restricts technician updates to status/timestamps with an
immutable-column trigger. DB-controlled timestamps retain millisecond revision
precision. Technician task create/delete/reassignment remains denied.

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

## Team & Time sourced schema and security model (2026-10-30)

The previously out-of-repository staging Team & Time schema is represented by two tracked Prisma migrations before the FORCE migration. `team_time_profiles`, `team_time_shifts` and `team_time_events` retain organization identifiers, audited shift changes and integrity constraints. Fresh databases create all three before FORCE; existing staging tables are preserved. The last migration fails closed if any expected table is missing, preventing permanently recorded no-op FORCE status.

The deployed v6 Edge Function's server-only PostgREST client runs with a service-role secret, which bypasses PostgreSQL RLS even under FORCE. Therefore JWT verification, active membership, organization-bound lookups, supervisor approval checks, job assignment and shift ownership are mandatory service controls. An isolated synthetic transport test exercises denied cross-tenant, unassigned and non-supervisor calls. No direct public client grants, policy escape hatches or production activation are introduced. All code remains unshipped until protected staging review and runtime acceptance.

## Proposal-derived Job source and approval baseline — PR #810 (merged) + DEV-22 follow-ups

The canonical `Job` adds nullable `sourceProposalId` (unique globally) and
nullable `acceptedBaselineJson` as an additive migration. Standalone jobs
retain NULL values. An accepted-proposal handoff uses the existing Job
`orgId/projectId/customerId/serviceAddressId` relations, with one job per
source proposal and a frozen version-1 customer-approved snapshot (estimate id,
scope, assumptions, exclusions, timeline, Decimal amounts serialized as
strings, payment milestones, terms and accepted timestamp). It is neither a
replacement Estimate/Proposal entity nor a costbook repricing operation.
Tenant and ownership checks precede creation; subsequent job mutations cannot
reparent a proposal-derived job to a different project or customer — the live
service address stays editable for field ops, while the address accepted with
the proposal is frozen in the baseline (see below).

DEV-22 (2026-11-24, migration `20261124141015_add_job_source_proposal_fk`)
backs `sourceProposalId` with a real foreign key: the column is UUID
(`proposals.id` is UUID; the #810 migration added it as TEXT), constrained by
`FOREIGN KEY (source_proposal_id) REFERENCES proposals(id) ON DELETE RESTRICT
ON UPDATE CASCADE` with the Prisma `JobSourceProposal` relation
(`Job.sourceProposal` / `Proposal.job`). The migration audits first — it
refuses to apply while any job references a proposal from another org — and a
direct create linking a cross-org proposal fails with the same 404 as a
missing one, so RLS never leaks cross-tenant existence. Deleting a proposal a
job derives from is rejected (RESTRICT); no proposal delete path exists in the
service today, so the constraint bites on direct database deletes and any
future delete path. The version-1 baseline now also freezes `customerId`,
`serviceAddressId`, and the structured `serviceAddress` (id, label, line 1/2,
city, state, postal code, country) accepted with the proposal; older baselines
recorded without those fields keep them absent and are never rewritten.

## Active crew GPS

`team_time_live_locations` stores a single latest, optional device point per open `team_time_shifts` row. The shift owns the organization, worker and job identity. Location writes are scoped to the worker and the current share ID and are separate from time events. Clock-out deletes the row in the same transaction. Direct browser and regular app roles have no table access.


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): UUID path parameters on these routes are rejected with the central Zod `400 Validation failed` before the controller runs, instead of reaching Prisma's UUID columns and returning a generic `500`. Well-formed UUIDs, authorization, and tenant scoping are unchanged.

## S077 operator controls

`BackgroundJobRun` is the org-scoped run ledger for scheduled seams that
previously persisted nothing (supplier price sync, Davis-Bacon sync): job
name, status (`running|succeeded|retryable_failure|terminal_failure|
skipped_unconfigured`), attempt, correlation id, bounded failure code,
counts, trigger source (`cron|operator`), and started/finished timestamps.
`OperatorActionAudit` is the append-only audit of operator mutations (and
dead-letter snapshot detail inspects): org, actor user/role, seam, action,
target, before/after status, outcome, redacted metadata; forced RLS,
owner/admin SELECT, session-bound INSERT, no UPDATE/DELETE.
`AthenaEventDeadLetter` gains nullable resolution fields
(`resolvedAt/resolvedByUserId/resolution/replayDeliveryId`) claimed
atomically by single-flight guarded replay. Email operator reads go through
org-filtered redacted `tradeos_private` SECURITY DEFINER functions;
`email_outbox` RLS is unchanged (INSERT-only) and terminal rows are never
resent (sealed payload stays wiped).

## S081 organization pricing policy

`OrganizationPricingPolicy` is the org-scoped, immutable, versioned
pricing policy: monotonic `version` per org, `status`
(`draft|active|superseded`), `mode` (`markup|targetMargin`) with exactly
the mode's percent stored, `overheadPct`, `effectiveFrom`, supersedes /
rollback-of links, creator, and activated/superseded timestamps. At most
one `active` row per org (partial unique index); values never edit in
place (guard trigger) — change and rollback both create a new version.
The governing suggestion resolves deterministically over ever-activated
rows not superseded before their effective date: latest `effectiveFrom`
not in the future wins, ties by version, so a future-dated activation
does not displace the current suggestion until its date.
`OrganizationPricingPolicyAudit` is the append-only create/activate/
supersede/rollback audit (actor, from/to version, values), written in the
same transaction as the change. Both tables carry forced RLS: owner/admin
read/write, dispatcher/estimator read of ever-activated rows only,
technician/portal/foreign denied, no DELETE. `Estimate` gains nullable
applied-policy snapshot columns recorded only on explicit author apply to
a draft; manual pricing clears them, so a non-null snapshot always
describes the pricing currently on the estimate. Fresh estimates still
start at 0% markup (Dec 11 2026); nothing auto-applies.

## Document send email (Lane 1, 2026-12-23)

Real email send (Lane 1, 2026-12-23): invoice send, proposal send, and proposal resend queue customer email through the S074 durable outbox (`invoice_sent` / `proposal_sent` kinds, migration `20261224010000_add_document_email_outbox_kinds`), atomic with the status transition in the request transaction. Send refuses 409 with no linked customer email and 503 when email delivery is not configured, before any mutation — no in-app-only fallback. Invoice totals render cent-exact; proposal totals whole dollars from the verified send-gate snapshot with D2 labels verbatim. No portal link or PDF attachment rides the email. Delivery events record `deliveryChannel: "email"` with the outbox id. See [modules/resend-delivery.md](modules/resend-delivery.md).
## Athena durable conversations (2026-12-23, dark-flagged)

Org+user-scoped multi-turn Athena conversations
(`20261224030000_add_athena_conversations`, forced RLS) with
S048 delete-on-request and a 90-day retention ceiling, behind
`ATHENA_CONVERSATIONS_ENABLED` (routes 404 while dark; nothing
enabled in any environment). Voice dictation transport carries
provenance with no audio stored; stored-photo references route into
material-intake extraction by storage reference only (#870 rule).
## Athena job actuals (Q4, 2026-12-24, dark-flagged)

`AthenaJobActual` (`athena_job_actuals`, migration
`20261224120000_add_athena_job_actuals`, forced RLS) is one derived
fact per job whose actuals an owner/admin confirmed complete at
closeout: estimated vs actual cents, change-order cents, variance by
type, effective markup/overhead/profit, vendors, and source expense
ids, with confirmation provenance required for a teachable fact. It is
deletable/rebuildable derived data, never a source of truth for money,
and carries no customer-identifying columns. Owner/admin only (facts
carry margins); dispatcher, technician, portal, foreign org, and anon
see nothing — there is deliberately no portal policy. A guard trigger
proves the referenced job/estimate/proposal belong to the same org.
Profile aggregates live in `athena_memories` via the governed
athena-memory service; there is no parallel store. Capture runs only
behind `ATHENA_ACTUALS_LEARNING_ENABLED` (default off).
## TOTP two-factor, dark-flagged (2026-12-23)

App-level TOTP implemented behind `TOTP_ENROLLMENT_ENABLED` /
`TOTP_ENFORCEMENT_ENABLED` (both default off, nobody enrolled, no
production enablement): additive migration
`20261224020000_add_totp_full_implementation`, local-login challenge
and Supabase `session_id`-bound proof, org `mfa_policy` default
`optional`. Enablement still requires staging migration + evidence,
key placement, Billy-approved production migration, and Billy's own
enrollment custody step.
## Athena web-research findings (2026-12-24, dark)

Org-scoped research findings (`athena_web_research_findings`, migration
`20261224120000_add_athena_web_research_findings`, forced RLS, no shared
cross-org cache) hold one pending-confirmation claim with grounding-metadata
citations (server-decided Tier 1/2 publisher domains, bounded excerpts),
the D2 label verbatim enforced by CHECK, retrieval time, and 30-day expiry.
Claim/citations/scope are immutable after insert (guard trigger); only
status transitions (confirm/discard/review, S-C) may change. A finding is
unverified reference data — never a priced line or customer-facing claim
without contractor confirmation. S-C (2026-12-25, dark) adds the review
queue transitions (creator or admin for pending, admin-only review-queue
resolution, expired = discard-only), PII-safe admitted-subject query
construction, and atomic D4 budget reservation on the generation ledger
(migration `20261225120000_add_athena_web_research_budget_reservation`:
advisory-locked reserve-before-dispatch + finalize-in-place). The tool is
registered dark behind its feature flag; the global flag and per-org
opt-in both default OFF and nothing is enabled. Google Search Suggestions
HTML (`search_suggestions_html`, migration
`20261231233000_add_athena_search_suggestions_html`, 2026-12-31, dark) is
stored unmodified on the finding (nullable, length CHECK, guard-trigger
pinned) and displayed only in a scriptless sandboxed srcDoc iframe
alongside the claim; it is display markup, never a citation or prompt
input.
S102 entities (PR #1604): `ProposalPaymentTerms` (1:1 proposal, server-derived `totalCents`) and `ProposalPaymentScheduleRow` (deposit/milestone/final; percent-bp/fixed-cents/remainder basis; due trigger/date; derived `amountCents`) hold authored terms. `BillingPlan` (unique per accepted proposal) and `BillingMilestone` (frozen cents, derived+cached status, invoice/change-order links) are the accepted ledger; `Invoice.billingMilestoneId` links the billing invoice 1:1. All carry `orgId` for forced RLS. Legacy percent schedules convert on read; no backfill of accepted work.

<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1634 | fix(sec,perf): owner/admin money gates, brand URL schemes, list caps (lane5 quality) |
| #1638 | feat(518): catalog price-freshness surfacing + estimate-line recipe snapshots |
| #1661 | feat(field): dark offline note outbox + clientMutationId dedupe, migration staged |
| #1662 | feat(s103): dispute card/banner, Stripe link-out, portal-silent, gated re-request (dark, sandbox only) |
Role coherence (audit findings 7/8/19, Dec 27, 2026, held draft): dispatcher is scheduler-only — `company.manage`/`settings.manage` are owner/admin only, so `requireOrgAdmin()` no longer admits dispatcher/estimator to billing checkout/portal, Athena organization policy, feature flags, settings update, Brand Studio writes, or company-profile update; `dispatch.manage` scheduling is retained. Admin passes every CRM role gate (equipment, service agreements, import, company read, notes, payments). `requireRoles()` normalizes estimator→dispatcher; viewer is never normalized to technician on write gates (read-only, proven by closeout/project-task tests). Expenses: reads `billing.read`, create/update/receipt owner/admin/dispatcher/technician (estimator denied, matching jobs-RLS visibility), void owner/admin only. Technicians capture photos (image only) and site visits only on actively assigned jobs (no scheduling/rescheduling, no deletes), backed by policy-only migration `20261227120000_role_coherence_technician_capture` (manifest 117). DB residue: `current_app_can_administer()` still admits dispatcher for tables that use it directly; the API gate above is the enforced boundary until a follow-up RLS narrowing.
| #1702 | feat(field): dark offline foundation — SW app-shell + dedupe scope hardening (stacked on #1661, held) |
Note (2026-12-27, draft PR #1681): a Customer's scalar `notes` text and its comment thread are distinct truths — the detail read returns the thread as `customerNotes` and never overwrites `notes`. The legacy staff `/portal/*` preview routes are deleted; customer access is the magic-link portal only.

Note (2026-12-28, Athena honesty lane, held draft): Costbook rows carry additive `priceAsOf` (oldest priced-component date for org rows, corpus sourceDate for reference rows) and Athena Costbook tools label D1/D2 freshness (material 90 days, labor 12 months, undated/non-documented reference pricing unverified). Pre-LSA-#26-128 Indiana plumbing passages (675 IAC 16-1.4 effective before 2026-11-27) are stale-labelled "unverified — reference data, confirm before quoting" until recollection. Athena generation ledger gains a `reserved` status for reserve-before-call/settle-after daily spend accounting (cap unchanged). Nothing merged, deployed, or enabled.
without contractor confirmation. The tool is unregistered/unrouted and both
the global flag and per-org opt-in default OFF; nothing is enabled.

## S102 deposit and payment-schedule terms (2026-12-24)

S102 entities (PR #1604, merged `2e0b3f22`): `ProposalPaymentTerms` (1:1 proposal, server-derived `totalCents`) and `ProposalPaymentScheduleRow` (deposit/milestone/final; percent-bp/fixed-cents/remainder basis; due trigger/date; derived `amountCents`) hold authored terms. `BillingPlan` (unique per accepted proposal) and `BillingMilestone` (frozen cents, derived+cached status, invoice/change-order links) are the accepted ledger; `Invoice.billingMilestoneId` links the billing invoice 1:1. All carry `orgId` for forced RLS. Legacy percent schedules convert on read; no backfill of accepted work.

## Formula registry (2026-12-24, approved, not wired)

The formula registry (`app/modules/formula-registry/`, PR #1603 merged `eb0ad211`) is a deterministic in-code registry of 31 construction calculations, not a database entity: definitions carry typed inputs with units and domain guards, an output unit, provenance, the D2 label, and a safety banner. Billy approved all 31 definitions as written on 2026-12-24; every definition's status is `approved_pending_wiring` and `evaluateFormula` refuses every formula, returning no value. Approval is not enablement: an approved evaluation path (Athena tool contract) and staging proof are owed before any formula is exposed to Athena, a customer surface, or an estimate. See `app/modules/formula-registry/README.md`.

> Dark-gate clearance fixes #1756 (2026-12-29, rebased 2026-12-30): not enabled, flags OFF; enablement gated on staging proof and Billy's word per feature.

## Canonical status labels (S070, 2026-12-30)

`lifecycleStatusLabels` in `app/domain/contracts.ts` is the single label
table for every canonical workflow status (organization member, project,
job, estimate, proposal, contract, invoice, change order, task, site
visit, billing milestone, Athena kernel). `getStatusLabel` normalizes
case/spacing, returns the explicit label, and title-cases unknown future
statuses — raw snake_case never reaches a surface. Web surfaces render
through `formatStatusLabel`, which delegates to `getStatusLabel`; local
`replaceAll("_", " ")`/capitalize derivations are a defect. Labels are
presentation only and never change stored status values or transitions.

## FieldSyncRecord (2026-12-30, dark)

`FieldSyncRecord` (`field_sync_records`, migration
`20261230140000_add_field_sync_records`) is the server receipt for a
field capture queued offline on-device (photo tier): one row per
`(orgId, clientMutationId)`, forced RLS, with submitter, project/job
target, content hash, byte size, and status
`accepted | parked | applied | discarded`. A replayed flush verifies
submitter/target/hash against the existing row (mismatch = 409, never
a silent drop); a photo whose job closed while the device was offline
parks preserved for office review instead of overwriting anything.
Discard requires a reason, is audit-logged, and never deletes the
stored photo. `ProjectFile` gains nullable `orgId` (backfilled from
the parent project), `clientMutationId`, and `contentHash` with a
unique `(orgId, clientMutationId)` dedupe key; online uploads leave
them null. Behind `FIELD_JOBS_FIELD_TARGET_ENABLED` +
`FIELD_SYNC_RECEIPT_ENABLED`, hard-off in production on any host;
staging enablement after proof, production untouched. Production
serving from any host must set `TRADEOS_ENVIRONMENT=production`
(or `VERCEL_ENV=production`) for the fence to trip.

## Lane D entities (2026-12-31, dark)

JobExpense gains nullable quantity/unitRateCents/unit and optional changeOrder attribution (approved change orders on the job's project only, exact quantity×rate total when supplied). Beta lifecycle steps and support feedback records are org-scoped, forced-RLS, additive tables behind OFF-by-default production-fenced flags; lifecycle export is a counts-only manifest and feedback diagnostics are consent-only allowlisted keys. Nothing enabled in production.

Jan 2, 2027 (D10 invoice freeze + portal display): `Invoice.estimatorOverrideJson` stores the per-invoice estimator override tri-state (same shape as proposals) and `Invoice.estimatorFrozenJson` stores `{"estimator": {name,mobile,email}|null}` frozen inside the send transition; frozen null = issued with no estimator, NULL frozen = draft/legacy row falling through override > Settings default. Additive nullable columns, migration `20270102100000` (manifest 142); no money or lifecycle change.

Dec 31, 2026 (D10 override persistence): `Proposal.estimatorOverrideJson` stores the per-proposal estimator override tri-state (null = inherit Settings default; `{"suppressed":true}` = no Estimator block; `{name,mobile,email}` = named override), edited in the proposal review form and frozen into the send snapshot at send.

Jan 1, 2027 (audit hardening SEC-4): no entity change. Migration
`20270101050000_revoke_public_execute_secdef_helpers` (manifest 138)
revokes PUBLIC/`anon`/`authenticated` EXECUTE on the eight public
SECURITY DEFINER helpers (job probes + Athena spend functions),
granting only `tradeos_app`; grant-only and reversible.

Jan 1, 2027 (lane J): migration 20270101150000 revokes PUBLIC/anon/authenticated privileges on knowledge_document_passage (Supabase default-privilege residue incl. TRUNCATE), SELECT only to tradeos_app; grant-only, reversible, staging first.

Quote-input protection (Jan 1, 2027): `supplier_price_updates` carries evidence binding columns (`observed_at`, `evidence_id`, `unit`, `expected_material_updated_at`) and `estimates.price_sources_reviewed_revision` binds the review attestation to the exact priced lines; both additive/nullable (migration 140).
