---
status: current
owner: platform
last_verified: 2026-09-27
source_of_truth: false
related_code:
  - app/modules/invoices
  - app/modules/payments
  - app/backend/routes/invoices.routes.ts
  - app/backend/routes/crm.routes.ts
  - app/backend/routes/payments.routes.ts
  - web/src/lib/payment-ledger.ts
  - web/src/app/(app)/projects/[id]/invoices
  - web/src/app/(app)/portal/invoices
  - web/src/app/customer-portal/invoices
---

# Invoices and Payments

## Organization logo in invoice PDFs

The internal invoice PDF service optionally loads the active logo asset belonging to its authenticated organization using private Storage metadata and validated bytes. It does not change invoices, prices, payment records or client-facing API contracts. Missing or disallowed logo files preserve text-only organization identity. Production PDF output needs authenticated staging verification and a server-only key.

## Invoice PDF pagination

The PDF keeps the Invoice summary heading with subtotal, any tax, total, any payments applied, and balance due. If the full summary will not fit below the line items, it starts on the next page.

## Invoice PDF logo byte rendering

The PDFKit invoice renderer supports an optional validated trusted PNG/JPEG image byte buffer without changing financial totals, invoice status or payment semantics. The source must come from an authenticated organization's private asset storage, not an arbitrary URL. PR #873 implements private organization-scoped Storage retrieval. Until protected staging credentials and a current uploaded logo are available, text-only branding remains the fallback under issue #870.

## Copperline invoice sections — F9 (2026-12-04, branch `feat/f9-pdf-fidelity`)

The invoice PDF now renders the Copperline document sections (DES-10 F9) with embedded Space Grotesk + Inter: a title row with status, a 4-item metadata grid (Project / Customer / Invoice Date / Due Date) plus site/email lines and the progress-billing line, a Payment focus panel (balance due, total, due date), a Scope Line Item Table with DESCRIPTION/SOURCE + AMOUNT headings and subtitle source lines (`1 job @ $1,250.00`), and a Payment schedule section (due row, or "Payment schedule to be confirmed." when there is no due date, plus payments applied to date). The invoice summary block is unchanged — it is correct by document type (F9-G4), including the keep-together page-break guard. The header repeats on later pages and every page is stamped `PAGE 01 / 03`. When the contractor sets invoice `notes`, a Notes section renders after Payment schedule with that exact text. The invoice record carries no terms text, so no payment-terms copy is rendered (the design's "Due within 7 calendar days…" text is Figma copy, not a product fact) — an invoice terms field is follow-up work. Pinned by `app/tests/documents.pdf.test.ts` (Copperline invoice sections) and `app/tests/pdf-copperline.test.ts`.

## F9 invoice PDF fidelity fixes (branch `fix/invoice-pdf-fidelity`, #870 §11)

Five Dec 9 staging-verification failures, fixed in one PR (no Terms section added):

1. **Title row carries the server invoice ID** — the PDF prints `ID <uuid>` under `Invoice #<number>`, so the detail URL, the PDF, and the API name the same invoice (`InvoicesService.getPdf` passes `row.id`; `InvoiceForPdf.id` is required). Pinned by `app/tests/documents.pdf.test.ts` ("F9 invoice PDF fidelity fixes").
2. **"Powered by TradeOS" footer defaults ON** — see the Brand Studio doc ("Copperline PDF system — F9"): no settings row means "never chose", a stored `false` is an explicit opt-out, and a partial settings save preserves the stored value.
3. **No trailing footer-only page; printed count matches the file** — `stampPageNumbers` relaxes the bottom margin for the stamp only (PDFKit 0.20 wraps bottom-margin `text()` onto a new page). Pinned by page-count/stamp assertions across 1–40 line items in `app/tests/documents.pdf.test.ts`, plus `pdfinfo`/`pdftotext` on the Dec 9 fixture PDF (1 page, `PAGE 01 / 01`).
4. **Validation error focus** — a rejected new-invoice submission shows a headed error summary (`role="alert"`, `aria-labelledby`, `data-testid="invoice-error-summary"`) and moves focus to it with a `focus:` (not `focus-visible:`-only) ring, so the indicator shows on programmatic focus after a pointer submit. The form stays editable with values retained and never enters uncertain-save recovery for a rejected submission. Pinned by `web/src/app/(app)/projects/[id]/invoices/new/form.test.ts` and `tests/components/invoice-draft-recovery.spec.ts` (alert focused at 390/768/1024/1440).
5. **Progress label names its estimate** — the invoice detail Billing card reads `25% complete billed · ESTIMATE #<version>` for progress invoices (fetched via `getEstimate`; an unresolvable estimate leaves the label without the reference rather than breaking the page). Pinned by `web/src/app/(app)/projects/[id]/invoices/[invoiceId]/page.test.ts`.

## Purpose

Own invoice creation, send and pay state changes, voiding, line items, delivery history, payment recording/reconciliation, invoice financial composition, and read-only payment-ledger reporting.

## Source code locations

- `app/modules/invoices/*`
- `app/modules/payments/*`
- `app/backend/routes/invoices.routes.ts`
- invoice-scoped payment routes in `app/backend/routes/crm.routes.ts`
- organization payment-ledger routes in `app/backend/routes/payments.routes.ts`
- `web/src/lib/payment-ledger.ts`
- `web/src/app/(app)/projects/[id]/invoices/**`
- `web/src/app/(app)/portal/invoices/**`
- `web/src/app/customer-portal/invoices/**`

## Core models

- `Invoice`
- `InvoiceLineItem`
- `InvoiceDelivery`
- `Payment`

## Routes

- `/api/v1/invoices/*`
- `GET /api/v1/invoices` — organization-scoped work-queue read (see below)
- `GET /api/v1/invoices/:id` — organization-scoped invoice detail with recorded payment history and server-derived `paidAmount`/`balanceDue`; includes `viewedAt` (null until the customer first opens the invoice in the portal)
- `POST /api/v1/invoices/:id/payment-failures` — records a failed manual record-payment attempt as an `invoice.payment_failed` delivery event carrying the reason; requires `billing.write` and organization scope, returns 204, and never changes the invoice status (see Viewed and Payment Failure below)
- `POST /api/v1/invoices/:id/void` — voids a non-paid invoice that has not already been voided (an already-void invoice returns 409 instead of recording a duplicate void event); persistence uses the database-compatible raw status `void`, while normalized UI/activity semantics remain canonical `voided`
- `PATCH /api/v1/invoices/:id` — draft-only invoice edit (`InvoicesService.update`): replaces line items and recomputes the total for manual (estimate-less) full drafts, or edits only the due date and/or customer-facing `notes` (max 2000 chars, blank/null clears, omitted leaves unchanged; notes-only edits allowed on any draft) for progress and estimate-linked drafts; requires `billing.write` and organization scope, 409 otherwise
- `/api/v1/invoices/:id/payments`
- `GET /api/v1/payments/current-week` — read-only organization-scoped ledger of `recorded` Payment rows in the current organization week, with invoice/project/customer context and organization-timezone-aware boundaries

## Recoverable invoice draft creation

The New invoice form posts to `POST /api/v1/invoices/drafts` with an `Idempotency-Key` UUID. A new draft returns 201 and a matching replay returns 200 with the original invoice ID; both set `Idempotency-Replayed`. A changed payload under the same project/key returns 409. The dedicated path fails without a write on an older API. `POST /api/v1/invoices` uses the same recoverable handler when the key is supplied (400 for a malformed key, 200 for a matching replay). Existing unkeyed requests retain their original create behavior.

The recoverable route authenticates before opening its tenant-scoped transaction and sends success only after commit. A known unique or serialization failure can start one fresh tenant-scoped transaction to recover the concurrent winner. The form preserves the original payload and key while it stays open and offers an explicit retry after an uncertain response. If the form was closed or reloaded, check the project’s invoices before creating another draft. Creating a draft never sends it or records payment.

### Required invoice maintenance window

Migration `20261109172000_add_invoice_create_request_key` adds nullable columns and a `NOT VALID` pair check without scanning old rows for that check. Its transactional index build retains an `ACCESS EXCLUSIVE` lock on `invoices` until commit. That can block reads as well as writes; do not run this migration as an unattended rollout during active invoice traffic.

1. On a representative disposable copy, run the normal Prisma deployment path and record the invoice row count, relation size and DDL duration. The hosted synthetic fixture proves correctness, not a production lock budget. If the representative build approaches the 30-second statement limit or exceeds the allowed window, stop and review an alternate migration rather than raising the limits.
2. Schedule and approve an invoice maintenance window for the specific environment. Pause entry points and jobs that read or write invoices, including create, edit, send, payment reconciliation, and PDF generation. Drain active invoice transactions. Use a read-only check of `pg_locks` for `public.invoices` to confirm no other session holds a granted lock before beginning; this check supplements the traffic pause.
3. Use the repository's approved migration runner. The SQL aborts when lock acquisition exceeds 3 seconds or a statement exceeds 30 seconds. On failure, keep the candidate API/web disabled, confirm the new columns and index were rolled back, and reconcile any failed Prisma ledger entry through the approved migration recovery process before a retry. Do not manually mark the migration as applied.
4. Before resuming traffic, verify the exact migration is recorded as successful, both columns and the pair check exist, and the project's request-key index is unique and valid. Deploy the matching API before enabling its web build. In staging, verify replay returns one invoice and one creation event, check tenant denial, and capture same-ID PDF evidence at all four widths. Production approval remains separate.

## Invoice integrity: rounding, locking, commit-before-response (Jan 1, 2027 audit DATA-2/DATA-3/FLOW-1)

Manual line items normalize to cents exactly once (`normalizeManualLineItems`): a supplied cent-exact `lineTotal` (progress-scaler residual) is preserved, an omitted one is derived from `quantity x unitPrice` and cent-rounded, and the header amount is the integer-cent sum of those persisted line totals. The milestone check, billing-cap check, header, and lines therefore always agree — 3 × 0.3333 × $10 bills $9.99 (3 × $3.33), never a $10.00 header over $9.99 of lines. Invoices remain cent-exact; whole-dollar presentation stays on proposal/portal surfaces only.

Draft edit, send, and mark-paid run in one transaction under the project billing lock followed by the invoice row lock (`lockProjectAndInvoiceForBilling`, same lock order as create's cap serialization, then the row void/payment writers lock). Status, milestone, and cap checks read the locked row; the header/status writes are conditional on the expected status; the send outbox payload is built from the locked amount and lines. A concurrent edit vs send therefore issues exactly one consistent amount — the edit lands first and is issued, or the send lands first and the edit is refused 409.

All invoice writes (create, edit, send, mark-paid, payment-failure record, void) mount before the generic response-bound database session and commit before the HTTP response (`commitBeforeResponse` in the controller, the recoverable-create pattern). A commit failure surfaces as an error response instead of a success acknowledgement followed by a rollback. Reads stay on the generic session. Pinned by `app/tests/invoices.service.test.ts` (DATA-2/DATA-3), `app/tests/invoices.recoverable.controller.test.ts` (FLOW-1), and `app/tests/invoices.integrity.integration.ts` (live concurrent edit vs send, synthetic data).

## Organization work-queue read

Request validation on this module is strict (Dec 27 audit, lane 06 F8): invoice create/update and recorded-payment bodies reject unknown keys, string/coerced amounts, fractional cents, and negatives with 400. Invoice line items accept an optional cent-exact `lineTotal` verified against `quantity x unitPrice` within rounding — the manual progress scaler's residual total is persisted instead of stripped, so lines foot the amount. The service layer likewise refuses negative quantity/unit-price/line-total from internal callers; credit belongs on a credit note, never a negative invoice line.

`GET /api/v1/invoices` (`InvoicesService.listOrganizationQueue`) returns every invoice in the caller's organization, newest-activity-first, for dashboard/reporting/future-Athena-tool consumers that need a company-wide view rather than a single project's invoices.

- **Scope:** organization-wide (scoped through the invoice's project, since `Invoice` has no direct `orgId` column); every authenticated organization member with `billing.read` may call it. Organization scope is derived from the authenticated request context, never a caller-supplied id, and is enforced both in the query and by forced RLS on the `invoices`/`projects` tables.
- **Filters:** `status` (comma-separated, multiple statuses, legacy-synonym-aware), `sent` (`sentAt` non-null), `overdue`, `partiallyPaid`, `unpaid` (see semantics below), `updatedAfter`, `updatedBefore`.
- **paidAmount/balanceDue derivation:** `Invoice` has no stored balance column — it only carries its own `amount`; payments are recorded separately on `Payment` rows (the same rows the Revenue-This-Week ledger reads). The queue computes `paidAmount` as the sum of that invoice's `Payment` rows with `status = "recorded"`. For non-paid invoices, `balanceDue` is the non-negative remainder `amount - paidAmount`; when persisted invoice status is `paid`, `balanceDue` is forced to zero even if the supported manual `mark-paid` path created no Payment row. The calculation remains database-side (via `$queryRaw`, still routed through the same request-scoped RLS session every other service call uses) so `overdue`/`partiallyPaid`/`unpaid` can filter and paginate exactly instead of loading every invoice into memory to filter client-side. Balance arithmetic has one owner, `app/modules/invoices/balance.ts` (cent-based: net paid = recorded payments − succeeded refunds, paid clamped ≥ 0, balance clamped ≥ 0 and forced 0 for persisted `paid`); office presentation, portal charge balance, and portal status recompute call it directly, queue SQL mirrors it, and `app/tests/fixtures/billing-balance-fixtures.ts` pins office = portal on refund/credit/milestone/overpayment cases.
- **Semantics:** `overdue` = due date passed AND `balanceDue > 0` AND status is neither persisted `paid` nor voided. `partiallyPaid` = `paidAmount > 0` AND `balanceDue > 0` AND status is neither persisted `paid` nor voided. `unpaid` = `balanceDue > 0` AND status is neither persisted `paid` nor voided (so partially-paid invoices are included, per the locked product decision). The voided exclusion checks the actual persisted raw value the live `invoices_status_check` database constraint allows (`void`) rather than the canonical display spelling `voided`; the void mutation now persists that same raw `void` value. The queue also checks `cancelled` as a defensive legacy synonym (`legacyInvoiceStatusMap`), even though no currently-reachable write path can produce that value — the constraint has never allowed it either. Persisted `paid` is authoritative for both follow-up exclusion and a displayed zero queue balance even when the manual `mark-paid` path has no Payment row.
- **Pagination:** opaque cursor, default 25 / max 50, `updatedAt desc, id desc` with a stable id tie-breaker, invalid cursor -> `400`. Response is `{ items, total, nextCursor }` with an exact filtered `total`.
- **Response fields:** `id`, `documentNumber` (the existing `invoiceNumber`), `projectId`, `projectName`, `customerName`, `status`, `amount`, `paidAmount`, `balanceDue`, `dueDate`, `updatedAt`. No `orgId` on individual items.

## Estimate-backed invoice creation

Creating an invoice with `estimateId` transfers the persisted customer-facing
`Estimate.totalPrice` into `Invoice.amount`; an accepted proposal tied to the
estimate overrides that source with its non-null `finalPrice`. The service does
not sum the estimate's raw direct `unitCost` values. The persisted pre-tax
subtotal is allocated across the existing itemized invoice lines in proportion When the estimate carries a manual discount (Lane A), the gross pre-tax sell price is allocated across the scope lines and a customer-facing `Discount` line (−amount, progress-scaled) is appended, so stated line amounts are preserved and the invoice foots exactly to the discounted total.
to each line's persisted `lineCost` share of `Estimate.subtotalCost`; each
allocation is rounded to cents and any residual is assigned to the largest
line. Progress invoices scale the sell total and tax composition by
`percentComplete`. Explicit non-empty
`lineItems` override estimate resolution and retain their supplied values;
estimate allocation applies only when `lineItems` are absent or empty. Custom
`lineItems` remain an explicit direct-input path and retain their existing
behavior. Naming an accepted proposal without an `estimateId` prices from
that proposal: when the proposal is linked to an estimate, the estimate is
derived from the proposal (its lines carry the allocation of the proposal's
`finalPrice`, and the persisted invoice records both IDs; manual line items
never inherit the estimate, so a manual draft stays line-editable). A
proposal created from the project carries no estimate (`estimateId: null`);
naming such a proposal without an `estimateId` creates the invoice from the
supplied manual line items, and with no line items returns `400` (nothing to
price from). Derivation requires the proposal to be named explicitly: a
request carrying only `projectId` (no `estimateId`, no `proposalId`, no
non-empty `lineItems`) returns `400` and never prices from the latest
accepted proposal on the project. The estimate-link guard rejects only a present `estimateId` that
differs from the proposal's, with a `409` naming both IDs — an omitted
`estimateId` is never a mismatch (2026-11-25 fixed the estimate-less case;
2026-12-14 lifecycle acceptance found the estimate-linked proposal-only case
still 409ing with the literal `undefined` in the message). Malformed
(non-UUID) `:id`/`:projectId` path parameters on the invoice routes return
`400` validation errors, never `500`. Invoice-backed estimate creation rejects draft estimates. The
invoice persists `subtotal`, `taxPct`, and `taxAmount`; when an accepted
proposal changes the total, the estimate's persisted tax composition is scaled
proportionally so `subtotal + taxAmount = amount` without inventing a new tax
basis.

Invoice creation and draft edits validate finite values at the service layer: a progress invoice requires a finite `percentComplete` in (0, 100], manual line items require finite `quantity`, `unitPrice`, and `lineTotal` when supplied, and `dueDate` must parse as a valid date — otherwise the call returns 400. The HTTP controller already rejects non-numeric strings for these fields; the service guard covers in-process callers, where NaN would otherwise pass every range comparison and persist NaN amounts (Postgres `numeric` accepts NaN).

Approved change orders are billable scope the estimate never contained, so an estimate-derived invoice appends one line per approved change order on the project, after the estimate lines: `Change order #<coNumber> — <description>`, quantity 1, unit `job`, priced at the change order's persisted `amount` (scaled by `percentComplete` on progress invoices, like the estimate lines). The change-order total lands in the subtotal with no tax of its own, so the estimate's tax composition is unchanged and the line totals still sum to the subtotal; the `invoice.created` delivery event records the included change-order ids. Draft and rejected change orders are never included, and only change orders in the caller's organization are read (scoped through the project, same shape as the change-orders list). Manual (caller-supplied) line items are an explicit direct-input path and are left alone — the caller owns those lines in full. This closes beta fix-list item #2 (Dec 1 staging: estimate v1 $604 + approved CO-1 $65 invoiced as $604) and the S068 GAP-3 open question for invoices: approved change orders now roll into invoice lines, while estimate totals and contract amounts still do not. A change order approved after an invoice is created belongs to the next invoice; the invoice is a snapshot at creation time. The New invoice form lists the approved change orders that will be added whenever an estimate is selected, so the extra billing is visible before saving.

A per-invoice billing ledger (`change_order_billings`, Option A per the design doc `docs/modules/invoice-change-order-billing-design.md` §3) guards against double-billing: one row per (invoice, change order) records the billed amount, written atomically with the invoice inside `createWithIdempotency`'s transaction. Remaining = approved amount − sum billed on non-voided invoices; the new charge is `min(remaining, scaled amount)`, so a change order is billed once in full or once through capped progress shares, and the final share settles per-share ±1¢ rounding drift. A CO with nothing remaining — including a $0 approval — gets no line. The change-order rows are locked (`SELECT … FOR UPDATE`) inside the create transaction before the remaining amount is computed, so two concurrent creates cannot both bill the same remaining amount. Void releases: the remaining computation excludes ledger rows of voided invoices (rows are kept as history), so a voided invoice's amounts become billable again — but void is blocked (409) when the invoice has recorded payments, because void reverses no payment and releasing a partially-paid share would let the customer pay twice for it. Pre-guard #1222 invoices are backfilled into the ledger from their invoice line descriptions by the migration, which fails loudly if any CO line cannot be matched to a change order on the invoice's project. The table is `FORCE ROW LEVEL SECURITY` with the same project-joined policies as `invoice_line_items`, and the New invoice form previews remaining amounts per change order (fully-billed ones shown as excluded). No permission change (`billing.write`). Live PostgreSQL coverage in `app/tests/invoices.change-orders.integration.ts` proves the $604 + $65 = $669 case end to end through the request-scoped RLS session, with the CO line on the PDF, that draft and foreign-org change orders stay out, plus the two-invoice exclusion, progress-share capping, void release, and void-with-payments block; `app/tests/rls.integration.ts` proves the ledger table's tenant isolation.

A cumulative billing cap (audit finding 10, Dec 27 2026) closes the base-amount hole the change-order ledger left: progress + full invoices against one estimate/contract could bill 150–200% of the agreed price. Cumulative non-voided invoicing on a project (drafts count; voiding releases the share) may not exceed basis + approved change orders, where basis is the signed contract amount when a signed contract governs the priced proposal, else the accepted proposal's final price, else the estimate's stated total when one was stated (the stated number governs over the line sum), else the estimate total. The math is integer cents (`app/domain/billingCap.ts`); exactly at the cap passes, one cent over refuses with `409` `billing_cap_exceeded` naming the cap, already-invoiced, remaining, and overage. Billing past the cap requires an explicit override — `billingCapOverride: { reason }` (8–500 chars) from a named actor — recorded on the invoice (`billing_cap_override_*` columns: who, why, basis kind, cap/prior-billed/overage cents, timestamp; migration `20261227233000_add_invoice_billing_cap_override`) and as an `invoice.billing_cap_override` delivery/activity event. The overage is always server-derived; a caller cannot authorize a smaller amount than the one recorded. The cap is enforced at create, at draft line edit, and again at send (pre-cap drafts cannot go out over the cap; a recorded override covers its authorized overage). Purely manual invoices with no estimate/proposal/contract basis are uncapped — there is no agreed price to measure against. Creates serialize per project (project row lock) so concurrent creates cannot both pass against the same prior-billed sum. The New invoice form reveals the override-reason field only after a cap refusal. Pinned by `app/tests/billing-cap.test.ts` and `app/tests/invoices.billing-cap.test.ts`.

`InvoiceLineItem` uses the selling-price names `unitPrice` and `lineTotal`.
These replace the legacy `unitCost` and `lineCost` names for invoice rows only;
estimate, change-order, and Costbook line items retain their cost-oriented
names. Migration `20260826140000_rename_invoice_line_price_columns` renames the
persisted columns without changing values or invoice/payment behavior. Its
rollback plan is the reverse pair of column renames: `unit_price` to
`unit_cost` and `line_total` to `line_cost`, before redeploying the prior
application version.

## Permissions

The organization payment-ledger read endpoint and the organization invoice work-queue read both require the canonical `billing.read` permission and still run under the existing authenticated organization/database-session stack. See [RBAC_MATRIX.md](../RBAC_MATRIX.md).

## Lifecycle and statuses

See [WORKFLOW_LIFECYCLES.md](../WORKFLOW_LIFECYCLES.md).

The current ledger counts only Payment rows whose status is `recorded`, matching the existing payment-recording default. It does not infer revenue from invoice status or `paidAt`.

Invoice voiding intentionally distinguishes storage from canonical semantics: `InvoicesService.void()` persists raw `void` because that is the value permitted by the live `invoices_status_check` constraint, while normalization, delivery history, and activity metadata continue to expose the canonical `voided` concept. This avoids changing the schema or lifecycle vocabulary while keeping the write path constraint-compatible.

Payment reconciliation records the Payment, then recomputes the total recorded payments while holding a PostgreSQL row lock on that Invoice. An eligible persisted `sent` or existing `overdue` Invoice becomes `paid` when the recorded total is at least the Invoice amount; the payment, status update, and `invoice.paid` delivery/activity event share the existing request-scoped database transaction. `partially_paid` and new overdue persistence remain derived. The authenticated invoice detail now exposes a payment-entry form for amount, date, method, reference, and notes; overpayments remain ledger-visible while displayed balance is clamped at zero.

Invoice DTOs and queue items derive `overdue` from a non-terminal sent/viewed/partially-paid invoice whose due date has passed while a positive balance remains. The database status is not rewritten by reads, so the existing lifecycle constraint and reconciliation writer remain unchanged.

## Viewed and Payment Failure (DES-7)

**Viewed.** A customer portal view is the mark-viewed writer: `CustomerPortalService.getInvoice` calls `InvoicesService.markViewed` after its organization + customer scope check. A `sent` invoice moves to persisted `viewed` and records `viewedAt` (additive nullable column, migration `20261123120000_add_invoice_viewed_at`) plus an `invoice.viewed` delivery/activity event with delivery channel `portal`; an invoice already past viewed (partially paid, paid, overdue, voided) keeps its status and only gains its first `viewedAt`. Repeat views are idempotent — no second write or event — and drafts can never be marked viewed (409; the portal never serves them). The write runs under the portal session's narrowly scoped RLS policy (migration `20261123120100_add_invoice_portal_viewed_policy`): the portal UPDATE policy is keyed by the transaction-local `app.portal_invoice_id` and a trigger pins every other invoice column, so a portal session never gains staff write privileges. The contractor detail page surfaces the state as the `Viewed` badge plus `Viewed <date>` in the Billing status block and the Document card.

**Payment Failure.** There is no online payment flow, so Payment Failure is defined as a failed manual record-payment attempt (validation or server error). The attempt records an `invoice.payment_failed` delivery event carrying the failure reason (`POST /api/v1/invoices/:id/payment-failures`, `billing.write`, 204); the invoice status does not change. The detail page derives the Payment Failure banner from the latest such event — shown with its reason while it is the latest payment outcome — and a later successful recorded payment (or a mark-paid, which emits `invoice.paid`) supersedes it. The record-payment form shows the same failure inline immediately. No processor, checkout, or public payment contract is introduced.

## Contract relation

**Contract relation.** Invoices carry no contract foreign key, so invoice reads resolve the relation at read time (`resolveInvoiceContractRelation`, `app/modules/invoices/presentation.ts`; selection rule is Forge's recommendation under Billy's Dec 7, 2026 use-the-recommendation rule, closing the relation #1409 left unlinked): the most recently signed contract on the invoice's project wins (a legacy signed contract without `signedAt` ranks by `createdAt`); draft/sent/viewed/voided contracts are never eligible. Equally recent signed contracts resolve as `ambiguous` and no signed contract as `none` — both carry no contract id rather than guessing which agreement governs. The read is tenant-scoped through the project (`project: { orgId }`), same shape as the invoice reads. The detail page's Billing card links a resolved contract directly and otherwise links the project's contracts list (`/projects/[id]?tab=contracts`), alongside the Estimate/Proposal links from #1409. Regression coverage: `app/tests/invoices.contract-relation.test.ts` (resolver + real serializer/service output) and the invoice detail page test.

## Frontend surfaces

- `/projects/[id]/invoices/new`
- `/projects/[id]/invoices/[invoiceId]` — canonical contractor Invoice workspace
- `/projects/[id]/invoices/[invoiceId]/edit` — draft-only invoice edit: full line editing for manual full drafts, due-date-only editing with an explanatory note for progress and estimate-linked drafts; the detail page offers the link only for drafts to `billing.write` roles
- The former `/dashboard/revenue-this-week` orphan page was removed in the Dec 27 Today simplification; `GET /api/v1/payments/current-week` remains the ledger read
- `/portal/invoices/[invoiceId]`
- `/customer-portal/invoices/[invoiceId]`

The authenticated Invoice workspace presents server-derived `amount`, `paidAmount`, `balanceDue`, and recorded-payment count first, then billing/customer/job context, work performed, activity, and document access. It does not maintain a second client-side balance calculation.

For an eligible sent/viewed/overdue/`partially_paid` Invoice with a
positive balance, `RecordPaymentForm` is the primary billing action
when the current role has the same `billing.write` grant pinned by the
existing frontend/backend role regression test. `partially_paid` is
the raw status a portal part-payment persists (S103, dark); including
it in the payment-entry and mark-paid gates keeps the remainder
recordable and closable instead of stranded (Dec 27 audit). The form
is explicitly framed as recording money already received; it does not
imply TradeOS processed a customer payment. The staff detail lists
each recorded payment (amount/method/date, cent-exact), not only the
count. Send, mark-paid-without-payment, and void are rendered only
for `billing.write` roles, each behind an explicit confirm step
naming the amount/recipient/consequence, and backend refusals render
inline instead of throwing; void is withheld with an explanation
once a payment is recorded (the backend refuses it).

The Invoice PDF and staff portal preview are direct existing destinations. Customer-view telemetry exists as the portal mark-viewed contract above: the detail page shows the viewed time once the customer has opened the invoice, and that it has not been viewed yet before then.

On mobile the draft detail page leads with a top action row (`InvoiceTopActions`, visible only below `xl`) carrying Send invoice and Open PDF, so neither action is buried below the invoice body at 390px; the aside keeps the same actions for desktop widths only. The new-invoice form shows a `NOT SAVED` badge whenever it holds unsaved changes, cleared on save.

The canonical Money-page Expense receipt-capture frame remains a design `[TARGET]`, not current production authority.

The staff portal project summary lists every invoice for the selected
organization project. The staff portal invoice detail reads `paidAmount`,
`balanceDue`, and a sanitized history of only `recorded` payments from the
server response; it does not calculate balances in the browser or expose
payment-entry actions. A persisted `paid` invoice remains authoritative even
when it has no Payment row.

The public `/customer-portal/*` surface uses the ADR-010 customer-scoped
magic-link session. Draft invoices are excluded from public access, and public
invoice/PDF reads remain scoped to both the redeemed customer's organization
and customer identity. Public payment recording/processing is not exposed.

The owner dashboard's Revenue This Week KPI uses the same weekly Payment-ledger response as the drill-down. If that read fails, the KPI reports `Unavailable` instead of substituting paid-invoice totals.

Invoice PDFs resolve their company identity, contact rail, accent palette, and
optional trust signals from the authenticated organization's canonical Brand
Studio profile and document settings. The company name follows the shared
`getDocumentBrand` precedence: an explicitly configured Brand Studio display
name or legacy settings company name wins, but a document's own configured
name outranks the bare organization record name. An invoice derived from an
accepted proposal therefore prints that proposal's stored `companyName`
(`InvoicesService.getPdf` loads it through the invoice's `proposalId`, scoped
to the same project and organization); an invoice with no linked proposal
keeps the organization record name. This changes presentation only: invoice
amounts, payment records, balance/status derivation, billing permissions,
payment reconciliation, and organization/RLS boundaries are unchanged.
Regression coverage: `app/tests/documents.pdf-company-name.test.ts` renders
real proposal and invoice PDF bytes and asserts the printed company name
(beta fix-list item #3: both PDFs printed "404 TradeOS LLC" while the
proposal form said "Demo Contractor Co.").

## Tests

- `app/tests/invoices.service.test.ts`
- `app/tests/documents.pdf.test.ts` — F9 Copperline invoice sections (title row/status, metadata grid, payment focus, line-item table, payment schedule, header repeat + page numbers)
- `app/tests/pdf-copperline.test.ts` — shared Copperline table/summary/fonts
- `app/tests/documents.pdf-company-name.test.ts` — rendered proposal/invoice PDF bytes carry the document company name (beta item #3)
- `app/tests/invoices.controller.update.test.ts` — PATCH update authorization, payload forwarding, and validation
- `app/tests/crm.service.test.ts` — payment validation, recorded-payment aggregation, partial-payment derivation, and payment-triggered paid reconciliation
- `app/tests/invoices.void.test.ts` — regression coverage for raw `void` persistence plus canonical `invoice.voided` delivery/activity metadata
- `app/tests/payments.service.test.ts`
- `app/tests/invoice-contract-history.migration.test.ts`
- `app/tests/invoices.queue.test.ts`, `app/tests/invoices.queue.paid-balance.test.ts`, `app/tests/invoices.controller.queue.test.ts` — organization work-queue filter/SQL wiring, authoritative persisted-paid balance behavior, DTO mapping, and authorization
- `app/tests/rls.integration.ts` (`organization work-queue reads` describe block) — live tenant isolation and real Payment-aggregate balance computation (overdue/partiallyPaid/unpaid, voided exclusion) for the queue read
- `app/tests/rls.integration.ts` — live PostgreSQL concurrent-payment serialization, one paid event, payment durability, cross-organization denial, and voided-invoice non-revival
- `app/tests/documents.branding.test.ts` — canonical organization-brand resolution and safe fallback/color behavior
- `app/tests/customer-portal.service.test.ts`, `app/tests/customer-portal.migration.test.ts` — public invoice visibility, portal identity/session scope, and tenant/customer isolation

## Known limitations

- payment recording is an authenticated staff action; public payment processing does not exist
- payment statuses are not yet a canonical domain enum; the weekly revenue ledger intentionally includes only the existing `recorded` status
- the public customer magic-link portal is implemented, but it is read-only for invoice/payment actions; it does not provide customer payment processing

## Deferred work

- deeper accounts-receivable automation and external payment integration
- canonical payment lifecycle/reversal/refund semantics

## Last verified date

2026-09-27

## S022 rendering boundary

Invoice PDF rendering continues to use server-derived invoice and payment semantics. The S022 slice adds deterministic UTC dates, safe finite numeric/currency output, and an explicit empty line-item state without changing payment aggregation, balance presentation, invoice status, authorization, or RLS behavior.

## Invoice recovery controls and project context — 2026-11-13

The new-invoice workspace shows the actual project/customer identity, separates
invoice details from context, and uses 44 px controls and primary actions.
Manual quantity and unit-price fields stack on phones, with numbered labels and
remove actions for additional lines. Shared production primitives are reused;
these ergonomics do not change invoice payloads, pricing or authorization.

A validation or uncertain-save response moves keyboard focus to its alert.
Unconfirmed submissions replace the editor with the last submitted details and
explicit leave/reload guidance; the retained form attempt remains the sole
source for retry transport. Explicit retry shows the same branch's disabled
pending editor and resends its original payload/key. Success still navigates to
the existing invoice detail route using the committed server invoice ID; its
PDF and separate send/payment actions remain authoritative. No simulated saved
amount is calculated for the recovery summary.

The isolated browser regression `tests/components/invoice-draft-recovery.spec.ts`
mounts the real form and shared controls with synthetic transport at
390/768/1024/1440. It checks target sizes, mobile field stacking, numbered lines,
validation focus, last-submission recovery and exact retry payload identity.
This component evidence does not replace authenticated staging persistence,
foreign-tenant denial, document identity, or full-shell acceptance.

2026-12-11 (D-870-2): invoice and contract PDF titles render through `readableAccentTitleColor` — a near-white brand accent falls back to ink instead of an invisible title. No endpoint, lifecycle, or data change.

PDFKit is loaded lazily via `app/modules/documents/pdfkit-loader.ts` (cached dynamic import) at render time, not at module import, so a broken pdfkit/fontkit upgrade fails only PDF endpoints instead of API cold start (#1440 follow-up; pdfkit pinned 0.20.2, Dependabot ignores `>0.20.2`).

## Real email send (Lane 1, 2026-12-23)

Real email send (Lane 1, 2026-12-23): invoice send, proposal send, and proposal resend queue customer email through the S074 durable outbox (`invoice_sent` / `proposal_sent` kinds, migration `20261224010000_add_document_email_outbox_kinds`), atomic with the status transition in the request transaction. Send refuses 409 with no linked customer email and 503 when email delivery is not configured, before any mutation — no in-app-only fallback. Invoice totals render cent-exact; proposal totals whole dollars from the verified send-gate snapshot with D2 labels verbatim. No portal link or PDF attachment rides the email. Delivery events record `deliveryChannel: "email"` with the outbox id. See [resend-delivery.md](resend-delivery.md).

## S103 review repairs (2026-12-24, sandbox only)

Succeeded portal refunds and lost-dispute reversals (`payment_refunds`
rows) reduce net paid in the shared invoice financials
(`calculateInvoiceFinancials`), the invoice queue aggregate, project
invoice projections, and the invoice PDF — the original payment row
stays for audit, so a refunded invoice reopens with a truthful
balance everywhere. Pending/failed refunds do not move balances;
terminal refund failure (`refund.failed`/`refund.updated`) releases
its reservation. Checkout attempts and refund reservations commit in
short transactions before any Stripe call and are reused (same
idempotency identity) on retry, so provider timeouts cannot orphan
or duplicate money operations. Connect onboarding returns to the
real `/settings/payments` page, whose authenticated action mints a
fresh account link for expired links. Livemode fence unchanged/OFF.
## S102 billing milestones (2026-12-21 design; PR #1604)

Accepted payment terms freeze into a billing plan whose milestones are the
ledger. `POST /api/v1/billing-milestones/:id/bill` creates the linked draft
invoice at exactly the milestone amount (server-derived, idempotent per
milestone; `invoices.billing_milestone_id` is the 1:1 link). Mark-due and
waive (reason required, audited) are contractor actions; due triggers only
set visibility state. Recorded payments move the milestone to
`partially_paid`/`paid` by derivation from the linked invoice; voiding the
invoice reverts the milestone to due/scheduled and clears the link.
Milestone paid/balance derivation is net of succeeded refunds/reversals.
A milestone-linked draft cannot be edited or sent at other than the frozen
milestone amount (same-total and nonfinancial edits remain allowed).
Change-order adjustment milestones reconcile with the Option A
`change_order_billings` ledger under the change-order row lock: billing one
writes its ledger row in the invoice transaction, and an adjustment already
billed (full or partial) through an estimate-derived invoice refuses
milestone billing instead of double-charging; voiding releases the amount.
Manual mark-paid settlement of a linked invoice derives the milestone
paid (no payment row required); negative credit adjustments never
report unapplied overpayment. Waiving requires voiding any linked invoice first (draft included), and a
waived/void milestone's invoice cannot be sent. Commercial writes are
operations-writer RLS only; technicians get one column-guarded write —
marking their actively assigned job's on_job_start/on_completion
milestones due, and the
plan job-link write validates the job's org/project/source proposal at
the database boundary. A project can carry several accepted plans:
`GET /api/v1/projects/:id/billing-plans` lists them all (newest first),
the project and portal pages render every plan, and Today links anchor
to the milestone's own plan card.
Approved change orders append adjustment milestones (negative for credits);
paid/invoiced milestones are never re-priced. Overpayment beyond the
milestone amount is flagged as unapplied, never silently reallocated.
Deposit-due state is badged on the project page and shown rounded in the
portal. `GET /api/v1/billing-milestones/due` lists due, unbilled milestones
org-wide (deposit first) for invoices-queue/Today visibility, and invoice
queue items carry milestone kind/label so a billed deposit stays called
out. Listing/billing never auto-sends or collects. No collection/self-pay
in S102 (S103, hard-gated).

Lane B gaps (2026-12-25, local/unpushed, no migration): milestone split
(`POST /billing-milestones/:id/split`, cent-exact, total preserved,
CO/credit/invoiced rows refused), clear org defaults
(`DELETE /settings/payment-terms-defaults`, idempotent), dark fixed-date
cron sweep (`GET /api/cron/payment-terms-fixed-date`, flag
`PAYMENT_TERMS_FIXED_DATE_CRON_ENABLED` default off, no vercel.json entry
until staging proof), and credit change orders end to end (negative
create amount / negative line-item unitCost; approval appends the
negative adjustment milestone, plan total nets it, estimate-derived
invoicing still excludes non-positive CO charges so a credit is never
billed as a charge; a project with no billing plan records the credit CO
with no milestone to net against).
<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1641 | feat(documents): Copperline print/style/remaining + Brand Studio document settings (dark) |
Draft note (2026-12-27, Copperline pixel-pass defects, stacked on #1669, status:do-not-merge): proposal/contract PDFs omit placeholder terms/payment-schedule sections when unsupplied, proposal subtotal foots to displayed lines, D2 label prints once, invoice PDFs drop raw UUID with Progress/Final titles. Merged dark; not enabled.

Tier 2 follow-up (2026-12-29): Athena conversation persistence stores the actual reply text; invoice idempotent replay is rechecked after the project billing lock. Flags unchanged, nothing enabled.

## Money residue: reports / receipt OCR intake / bank sync (dark, Dec 29 2026)

Figma Money page residue (`275:389`: receipt OCR, bank sync, and global
reports target-only) now has a dark backend in `app/modules/money/`,
mounted at `/api/v1/money` behind auth + database session. Nothing is
enabled: each surface has its own flag, OFF unless exactly `true`, and
answers 404 while OFF (`MONEY_REPORTS_ENABLED`,
`RECEIPT_OCR_INTAKE_ENABLED`, `BANK_SYNC_ENABLED`).

- `GET /reports/summary?from&to` aggregates existing org-scoped data
  only: non-voided job expenses (by category/vendor/month, contractor-
  vs customer-paid, receipt coverage) and recorded payments received
  (by method/month). It never claims profit (`profitCents: null`).
  Ranges over 5 years or 10,000 rows per source fail closed (400/422)
  rather than returning silently truncated totals.
- `POST /receipt-ocr/intake` parses OCR text the caller already has
  (device OCR/paste) into a human-review draft (vendor/date/total/tax/
  subtotal + confidence + warnings). It stores nothing, creates no
  expense, and calls no provider; image-only intake returns 503 until
  Billy chooses an OCR provider (vendor, spend, key custody).
- Bank sync is a fail-closed scaffold: `GET /bank-sync/status` reports
  `provider_not_configured`; `POST /bank-sync/connect|sync` reject any
  body field (bank credentials are never accepted) and return 503 even
  with the flag on, because no provider adapter is registered. Provider
  choice (aggregator vs. manual CSV import), spend, and credential
  custody are Billy gates; no money movement exists.

Pinned by `app/tests/money-residue.test.ts` (flags OFF, tenant isolation
in query + aggregation, voided/non-recorded exclusion, parser warnings,
credential rejection). No schema migration, UI, send, or enablement.

Note (2026-12-30, D10 estimator hybrid, merged via integration batch): invoice PDF accepts the estimator hybrid (per-document override > Settings default via brand; renderer accepts a frozen value). Invoice record has no snapshot column yet, so freeze-at-issue persistence is a gated follow-up. No money behavior changes.

Note (2027-01-02, D10 invoice freeze + portal display): `invoices.estimator_override_json` stores the tri-state per-invoice override (same shape as proposals; create/update API), and `send()` freezes override > Settings default into `invoices.estimator_frozen_json` (`{"estimator": …|null}`) inside the locked send transition. Invoice PDF and the customer-portal invoice page render frozen first; draft/legacy rows (frozen NULL) fall through override > Settings default exactly as before. Additive migration `20270102100000`; apply staging first, production only with Billy's production-environment approval. No money behavior changes, nothing sends from this slice.

### Money CSV import + reports UI + receipt improvements (dark, Dec 30 2026)

Billy's bank-sync alternative: manual CSV import with no provider,
spend, or credentials. `POST /csv-import/preview`
(`MONEY_CSV_IMPORT_ENABLED`, exact `true`, fenced out of production)
parses a bank-export CSV the caller downloaded themselves (signed
amount or debit/credit columns, quoted fields, duplicate flagging via
a stable content hash, per-row warnings, cent-exact amounts) into a
human-review preview. It writes nothing: recording a row still goes
through the existing expense/payment flows (expenses require a job).
Bank sync itself remains fail-closed with no provider.

CSV commit (dark, Dec 30 2026, #1778 follow-up): `POST
/csv-import/commit` records reviewed expense rows as job expenses on
one caller-chosen job through the existing `JobExpensesService` (org
scoping, audit events, idempotency unchanged). It has its OWN flag,
`MONEY_CSV_COMMIT_ENABLED` (exact `true`, fenced out of production), so
enabling the write-nothing preview never enables writes; the gate is
the expense-creation exact-role list (owner/admin/dispatcher/
technician). Income rows are skipped, never recorded as payments;
in-file duplicates and missing date/description/amount rows skip with
a reason. Each row's dedupeKey derives a stable idempotency UUID, so
re-importing the same file to the same job replays without duplicating
(the same row to a different job is a separate expense). Category:
row category when it names a real expense category, else the caller's
batch category, else `other`. No UI yet, no provider/spend/payment;
staging enablement is Billy's separate word, production untouched.
Pinned by `app/tests/money-csv-commit.test.ts`.

Receipt OCR intake stays provider-free; the parser now also reads
tax-after-rate lines ("Sales Tax 7.00% 2.80"), named and 2-digit-year
dates, OCR digit confusions (O/0, l/1) inside amounts, tender word +
masked card last-4, derives the missing subtotal/tax figure with a
warning, and falls back to the largest amount at medium confidence
(warned) when no total line exists.

Reports UI: `/money` (web) renders only when `MONEY_REPORTS_ENABLED`
is `true` outside production (404 otherwise, linked from Invoices
only while enabled): range presets, expense/payment totals, receipt
coverage, category/vendor/month/method buckets, and the no-profit
disclaimer. CSV preview and receipt draft tools render under their
own flags. Staging enablement only after proof; production untouched.
Pinned by `app/tests/money-csv-import.test.ts`, the receipt cases in
`app/tests/money-residue.test.ts`, and `web/src/lib/money-*.test.ts`.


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
