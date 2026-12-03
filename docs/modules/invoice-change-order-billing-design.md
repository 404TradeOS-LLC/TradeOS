# Change-order double-billing guard — design options

**Status:** DECIDED — Option A (per-invoice CO billing ledger table),
decided by Billy 2026-12-02 ~23:42 EST. Implementation is the next step on
PR #1222; this document is the decision record. It implements nothing
itself.

**Linked work:** PR #1222 (`fix/invoices: include approved change orders as
lines on estimate-derived invoices`, head `ce284047`, branch
`fix/invoice-change-orders`) — beta fix-list item #2. One unresolved
CodeRabbit Major thread (`app/modules/invoices/service.ts:765`): an approved
change order billed on one invoice can be charged again on a later invoice.
The thread requires schema-level per-change-order billed-amount tracking plus
defined void semantics before #1222 merges.

**Base verified against:** `origin/main` `8aa68bca` (Dec 2, 2026) and the
#1222 branch head `ce284047`. All code facts below were read from source,
not taken from the review thread on trust.

**Related docs:** `docs/modules/invoices-and-payments.md` (module doc),
`docs/API_REFERENCE.md`, `docs/WORKFLOW_LIFECYCLES.md`.

## 1. The problem, verified from source

#1222 makes `InvoicesService.resolveLineItems` append one line per approved
change order on the project after the estimate lines:

- Query: `prisma.changeOrder.findMany({ where: { projectId,
  status: "approved", project: { orgId } }, orderBy: { coNumber: "asc" } })`
  — every approved CO on the project, with no exclusion for COs already
  billed on another invoice.
- Line: `Change order #<coNumber> — <description>`, quantity 1, unit `job`,
  amount `roundCurrency(Number(changeOrder.amount) * scale)` where `scale`
  is `percentComplete / 100` on progress invoices and `1` on full invoices.
- The invoice total grows by the CO total. The New invoice form lists the
  approved COs that will be added, so the extra billing is visible before
  saving.

The double-billing scenarios (all reachable today on the #1222 head):

1. **Full invoice, then a second invoice.** A full invoice includes the
   approved $65 CO-1. A later estimate-derived invoice on the same project
   includes CO-1 again at $65.
2. **Progress invoices, then a full invoice.** Progress invoices at 50% +
   50% bill CO-1 once ($32.50 + $32.50). A full invoice after them bills
   CO-1 a third time at $65.
3. **Full invoice, then a progress invoice.** The progress invoice charges
   its percentage of the already-fully-billed amount again.

The PR body acknowledges this: "A second invoice created from the same
estimate re-includes the same approved change orders… a per-change-order
'already invoiced' guard would need a schema link and is deferred work."
Estimate lines have the identical re-billing behavior on estimate reuse, and
that is pre-existing and **out of scope here** — this design guards change
orders only. Invoices are snapshots and are never rewritten (see §2), so the
guard can only control what *future* invoices charge, never rewrite a created
invoice.

## 2. Ground rules the options must respect

Verified from `app/modules/invoices/service.ts`,
`app/modules/change-orders/service.ts`, `app/domain/contracts.ts`,
`app/prisma/schema.prisma`, and the migration history on main `8aa68bca`:

- **Invoices are immutable snapshots.** `create()` persists the invoice plus
  its lines in one nested `prisma.invoice.create`. Created invoices are
  never rewritten; the draft-only edit path replaces lines on manual
  (estimate-less) full invoices only — estimate-derived lines, including CO
  lines, cannot be hand-edited. Any guard therefore lives at creation time.
- **Change orders are terminal-approved.** Status transitions are draft →
  approved (`approvedAt` set) or draft → rejected. Approve and reject both
  require draft status, so an approved CO never leaves `approved`. "Already
  billed" cannot be derived from CO status; it needs its own record.
- **Invoices are never deleted.** No `prisma.invoice.delete` exists in
  `app/`. The only ways an invoice stops counting are void (status flip)
  and idempotent replay (same request key returns the first invoice).
- **Void is a status-only flip.** `InvoicesService.void()` sets status
  `"void"` (raw value; canonical `voided` via `legacyInvoiceStatusMap`),
  records an `invoice.voided` delivery/activity event, and touches nothing
  else: no line reversal, no payment reversal. A `paid` invoice cannot be
  voided (409); an already-void invoice cannot be voided again (409). A
  `partially_paid` invoice *can* be voided today — see §6.
- **Progress scaling and rounding.** CO lines scale by `percentComplete /
  100` and round per line with `roundCurrency` (half-up to cents). The
  unscaled base is not stored on invoice lines, so a billed amount must be
  recorded at creation time — it cannot be re-derived later from a progress
  line. Final-share rule (all options): when this invoice brings cumulative
  progress to 100%, the share charges exactly `remaining`, not
  `min(remaining, roundCurrency(amount * scale))` — the per-share cap alone
  cannot settle downward rounding (a $1 CO at 33.33% + 33.33% + 33.34%
  would otherwise bill $0.33 + $0.33 + $0.33 = $0.99 and leave $0.01
  unbilled). The implementation must detect the completing share (cumulative
  `percentComplete` reaches 100) and charge the remainder then.
- **Creation is transactional.** The controller calls
  `service.createWithIdempotency(input, key)` inside
  `runWithDatabaseSession` + `runInDatabaseTransaction`, with
  savepoint/replay on the `createRequestKey` unique index. The idempotency
  hash covers estimate, proposal, type, percentComplete, due date, and
  manual lines — **not** change orders, because the CO set is derived from
  project state at creation time, not from the request. A retry with the
  same key replays the first invoice (no double-bill); a new key is a new
  invoice and goes through the guard.
- **RLS pattern.** `change_orders`, `invoices`, and `invoice_line_items`
  are `FORCE ROW LEVEL SECURITY` with policies that scope through the
  parent project (`exists (select 1 from projects where projects.id =
  <table>.project_id)`), relying on the projects table's own org scoping.
  A new table must follow the same pattern (raw SQL in the migration,
  `FORCE ROW LEVEL SECURITY`, select/write policies through the project
  join) and needs live integration coverage in
  `app/tests/rls.integration.ts`. Mocked Prisma tests do not prove RLS.
- **Migration conventions.** New migrations live in
  `app/prisma/migrations/<YYYYMMDDHHMMSS>_<snake_name>/migration.sql`,
  deploy with `cd app && npm run db:deploy`, and (for a protected category
  like billing correctness) need a disposable-database rehearsal and a
  rollback plan in the implementation PR.
- **Tax is out of scope.** #1222 adds CO amounts to the invoice total
  without adjusting the estimate's tax composition. This design does not
  redesign tax.
- **The CO line is text-only today.** The persisted invoice line carries
  the CO only in its description (`Change order #<coNumber> — …`). There
  is no foreign key from any invoice row to a change order. Every option
  below creates a durable link of some form; that is the point.

## 3. Option A — Per-invoice CO billing ledger table (recommended)

A new first-class table records, for every invoice, how much of each change
order that invoice billed. The invoice itself stays a snapshot; the ledger
is the billing record of truth.

### Schema sketch

```prisma
model ChangeOrderBilling {
  id            String   @id @default(uuid())
  invoiceId     String   @map("invoice_id")
  changeOrderId String   @map("change_order_id")
  billedAmount  Decimal  @map("billed_amount") @db.Decimal(14, 2)
  createdAt     DateTime @default(now()) @map("created_at")

  invoice     Invoice     @relation(fields: [invoiceId], references: [id], onDelete: Cascade)
  changeOrder ChangeOrder @relation(fields: [changeOrderId], references: [id], onDelete: Cascade)

  @@unique([invoiceId, changeOrderId])
  @@index([changeOrderId])
  @@map("change_order_billings")
}
```

Migration `app/prisma/migrations/<timestamp>_add_change_order_billings/migration.sql`:
`CREATE TABLE`, `FORCE ROW LEVEL SECURITY`, select policy
(`exists (select 1 from invoices join projects … where
invoices.id = change_order_billings.invoice_id)` — the same join-through
pattern as `invoice_line_items`), write policy with
`current_app_can_write()` and the same join, plus the unique index. The
implementation PR rehearses it on a disposable database and records the
rollback (`DROP TABLE change_order_billings` + redeploy of the prior app
version; invoices already created keep their lines).

### How it works

- **At creation**, inside the existing `createWithIdempotency` transaction,
  after `resolveApprovedChangeOrders` returns the approved COs:
  `remaining(CO) = CO.amount − SUM(billedAmount)` over ledger rows joined
  to invoices whose status is not voided (see §6 for the status rule).
  `charge = min(remaining, roundCurrency(CO.amount * scale))`, except the
  completing share (cumulative progress reaches 100%), which charges exactly
  `remaining` — see §2 "Progress scaling and rounding". A CO with
  `remaining <= 0` is skipped (no line). One ledger row is written per
  charged CO in the same transaction as the invoice — the invoice and its
  billing record commit or roll back together.
- **Second invoice:** the remaining computation sees the first invoice's
  rows, so a full invoice after a full invoice charges $0 and adds no CO
  line; a full invoice after 50% + 50% progress invoices charges the
  remaining $0; a full invoice after a single 50% progress invoice charges
  the remaining $32.50. The cap absorbs per-share rounding drift only upward:
  ±1¢ per share accumulates in `remaining`, and the completing share charges
  exactly `remaining` (§2 final-share rule) instead of a fresh scaled
  amount — without that rule the cap cannot correct downward rounding
  ($1 at 33.33% + 33.33% + 33.34% would bill $0.99, not $1.00).
- **Progress shares:** sequential progress invoices that sum to 100% bill
  the CO exactly once, by construction — each share is capped at the
  remaining amount, and the completing share charges exactly `remaining`
  (§2 final-share rule), so the shares sum to the approved amount even
  when an intermediate share rounds down.

### RLS / tenant isolation

New table, new policies, same project-join pattern as `invoice_line_items`.
Live integration coverage in `app/tests/rls.integration.ts` must prove a
foreign-org session cannot read or write another org's ledger rows, and
that the remaining computation never sees them (the service query is
already org-scoped through `project: { orgId }`, as in #1222).

### Void / refund semantics

Void releases: the remaining computation excludes ledger rows belonging to
voided invoices, so voiding an invoice frees its CO amounts for a later
invoice. The rows themselves are kept as history (never deleted) — the
audit trail shows the voided invoice billed $X and the amount was
released. `paid` invoices cannot be voided, so no paid amount is ever
released. Partial-payment void is covered in §6.

### Trade-offs

- **Pros:** explicit, queryable billing record ("show me everything billed
  for CO-1, and on which invoices"); independent of customer-facing line
  text; atomic with invoice creation; void release is a defined rule, not
  a derivation future code must remember; one row per (invoice, CO) makes
  the "once in full or once through shares" invariant checkable by a
  unique index plus the cap.
- **Cons:** the largest schema change of the three (new table, policies,
  RLS test, service change, form preview change); one more table to
  maintain.

## 4. Option B — Denormalized billed total on the change-order row

One column on the existing table, updated in place.

### Schema sketch

```prisma
// on model ChangeOrder:
billedAmount Decimal @default(0) @map("billed_amount") @db.Decimal(14, 2)
```

Migration: `ALTER TABLE change_orders ADD COLUMN billed_amount
numeric(14,2) NOT NULL DEFAULT 0`. No new table, no new RLS policy (the
column inherits the `change_orders` policies).

### How it works

- **At creation**, inside the same transaction: read the CO row with a row
  lock, compute `remaining = CO.amount − CO.billedAmount`,
  `charge = min(remaining, roundCurrency(CO.amount * scale))` (completing
  share charges exactly `remaining` — §2 final-share rule), write the
  invoice lines, then `UPDATE change_orders SET billed_amount =
  billed_amount + charge`. The row lock serializes concurrent creates on
  the same CO, so two simultaneous invoices cannot both bill the same
  remaining amount.
- **Second invoice:** `remaining` is 0 after a full billing, so the CO is
  skipped; after partial progress shares it is the un-billed remainder.
- **Void:** voiding an invoice subtracts that invoice's CO charges from
  `billedAmount`. But the void path does not know what each voided invoice
  charged — the per-invoice amounts live only in invoice line text. The
  implementation must either (a) re-derive the voided invoice's CO charges
  from its line descriptions at void time (fragile — see §7), or (b) store
  the per-invoice charge somewhere anyway, which collapses this option
  into Option A with a redundant column. In practice, correct void release
  needs per-invoice records, so Option B alone cannot implement the void
  rule the Major thread requires without one of those workarounds.

### RLS / tenant isolation

No new policy surface. The column is written only by the invoice service
inside the request-scoped RLS transaction, under the existing
`billing.write` permission.

### Void / refund semantics

As above: void release requires knowing the voided invoice's per-CO
charges. Option B cannot express that from its own schema. The honest
versions of this option are "void does not release" (a voided invoice's CO
amounts stay billed — simple, but a voided-then-rebilled job under-bills
the contractor, and the Major thread explicitly asks for a defined release
rule) or "void release via line-description parsing" (fragile, not
recommended).

### Trade-offs

- **Pros:** smallest migration (one column); no new table; the row lock
  gives free concurrency safety; the remaining amount is readable in one
  row.
- **Cons:** mutates the CO row on every invoice create — the CO stops
  being a stable approval record and becomes a running counter; no
  per-invoice audit trail (cannot answer "which invoice billed how much
  of CO-1"); void release is not expressible from the schema alone; any
  future "un-bill" or correction path has no record to adjust.

## 5. Option C — Link invoice lines to change orders, derive the remaining amount

Add a nullable foreign key from the existing invoice line to the change
order, and make the persisted lines themselves the ledger.

### Schema sketch

```prisma
// on model InvoiceLineItem:
changeOrderId String? @map("change_order_id")

changeOrder ChangeOrder? @relation(fields: [changeOrderId], references: [id], onDelete: SetNull)
```

Migration: `ALTER TABLE invoice_line_items ADD COLUMN change_order_id uuid
NULL REFERENCES change_orders(id) ON DELETE SET NULL` + index on
`(change_order_id)`. No new table. No new RLS policy — the column rides
on the existing `invoice_line_items` policies (join through invoices →
projects).

### How it works

- **At creation:** the CO line written for a change order carries
  `changeOrderId`. `remaining(CO) = CO.amount − SUM(line_total)` over
  lines with that `change_order_id` joined to invoices whose status is not
  voided. `charge = min(remaining, roundCurrency(CO.amount * scale))`, same
  cap rule as Option A (completing share charges exactly `remaining` — §2
  final-share rule). A CO with `remaining <= 0` gets no line.
- **Second invoice:** identical outcomes to Option A — full-after-full
  charges $0, progress shares cap at the approved amount, the final share
  settles rounding drift.
- **Void:** derived, like Option A — voided invoices' lines are excluded
  from the sum, so their amounts release. No release bookkeeping to write.
- **Why the derivation is safe enough here:** estimate-derived CO lines
  cannot be hand-edited (the draft-only edit path is restricted to manual
  full invoices), so a linked line's `line_total` is stable after creation.
  Manual lines carry `change_order_id = NULL` and are unaffected.

### RLS / tenant isolation

No new policy surface. The derivation query must be org-scoped through
the project join, exactly as #1222's `resolveApprovedChangeOrders` query
already is.

### Void / refund semantics

Same as Option A: void excludes the invoice's lines from the billed sum,
releasing the amounts; rows are kept as history. `paid` invoices cannot
be voided. Partial-payment void is covered in §6.

### Trade-offs

- **Pros:** smallest correct option — one nullable column, no new table,
  no new RLS policy; the invoice itself is the ledger, so there is exactly
  one record of what was billed; void release falls out of the derivation
  with no extra bookkeeping.
- **Cons:** the derivation is the source of truth, so any future code that
  can touch a linked line's `line_total` silently rewrites the billing
  ledger — the invariant depends on the draft-edit restriction staying in
  place and on every future writer knowing the column is load-bearing;
  answering "what did invoice N bill for CO-1" requires joining lines
  rather than reading a ledger row; the column overloads a
  customer-facing display row with an internal billing meaning.

## 6. Decisions shared by all three options

These apply whichever option Billy picks; the implementation PR must settle
each one explicitly.

- **When billed attaches: at creation (draft included).** A draft invoice's
  CO amounts count as billed from the moment the invoice is created. The
  alternative — counting only when the invoice is sent — fails the
  two-drafts case: two drafts created before either is sent would both
  include the full CO amount, because neither counts yet. Counting at
  creation is the only race-safe choice without locking, and it is safe
  because drafts are never deleted and void releases (§6, below).
- **Void releases, and void-with-payments needs a rule.** Voiding an
  invoice releases its CO amounts for re-billing. But a `partially_paid`
  invoice can be voided today, and void does not reverse recorded
  payments: if the released CO share is re-billed on a new invoice while
  the old partial payment stands, the customer pays twice for that share.
  Recommendation: the implementation PR should block void when the invoice
  has recorded payments (`billed` release + payment reversal are separate
  problems; blocking is the small, protective rule). If Billy prefers void
  to stay available with payments, the alternative must be stated in the
  implementation PR: void releases CO amounts and recorded payments stay
  visible on the voided invoice's ledger, with the double-charge risk
  accepted and disclosed on the void confirmation.
- **Concurrency.** Two invoice creates with different request keys on the
  same project can both read the same remaining amount. The implementation
  must lock the CO rows (`SELECT … FOR UPDATE` inside the create
  transaction) before computing remaining — Options A and C — or rely on
  the row lock that comes with the `UPDATE` in Option B. The existing
  savepoint/replay only serializes same-key retries.
- **Rounding remainder.** Each share is `roundCurrency(amount * scale)`,
  capped at `remaining` — except the completing share (cumulative progress
  reaches 100%), which charges exactly `remaining`. The cap alone only
  prevents over-billing; it cannot correct downward rounding, so without
  the completing-share rule a $1 CO billed at 33.33% + 33.33% + 33.34%
  would total $0.99 and leave $0.01 unbilled despite reaching 100%
  (regression case for the implementation PR). A $0 approved CO has
  `remaining = 0` and gets no line — note this changes #1222's current
  behavior of adding a visible $0 line.
- **Form preview.** The New invoice form must list *remaining* amounts per
  CO (and mark fully-billed COs as excluded), not the full approved
  amounts it shows today. Frontend change rides in the implementation PR.
- **Backfill for invoices created between #1222's merge and the guard.**
  Ledger rows (A), the counter (B), and line links (C) only exist for
  invoices created after the guard lands. CO amounts billed by earlier
  #1222 invoices are invisible to the remaining computation unless
  backfilled. The only record of them is the invoice line description
  (`Change order #<coNumber> — …`; `coNumber` is unique per project).
  Recommendation: the migration backfills from those lines (match
  description prefix `Change order #N — ` per project, record `line_total`
  as billed) and fails loudly with a count query if any CO line cannot be
  matched, rather than silently under-counting. The alternative — accept a
  bounded one-time re-bill window for COs invoiced before the guard — must
  be a conscious decision, not an accident.
- **What this does not fix.** Estimate lines re-bill on estimate reuse
  exactly as before; that is pre-existing and out of scope. A CO approved
  after an invoice is created still belongs to the next invoice. Tax
  treatment of CO amounts is unchanged.

## 7. Comparison

| | A — ledger table | B — counter on CO | C — link lines, derive |
|---|---|---|---|
| New schema | New table + policies | One column | One nullable FK column |
| New RLS surface | Yes (table + policies + live test) | No | No |
| Per-invoice audit trail | Yes — one row per (invoice, CO) | No | Via line join |
| Void release | Defined (exclude voided) | Not expressible alone | Defined (exclude voided) |
| Concurrency safety | Row lock on COs in tx | Row lock via UPDATE | Row lock on COs in tx |
| CO row stays a stable approval record | Yes | No — becomes a counter | Yes |
| Backfill from pre-guard invoices | Parse line descriptions | Parse line descriptions | Link lines by description |
| Implementation size | Largest | Smallest | Small |
| Main risk | More surface to maintain | No audit trail; void undefined | Derivation depends on lines staying immutable |

## 8. Recommendation

**Option A — the per-invoice CO billing ledger table.**

It is the only option that fully satisfies the Major thread on its own
terms: the amount each invoice bills per change order is a durable,
queryable record; a CO's approved amount is charged once in full or once
through capped progress shares; void release is a defined rule
(exclude voided invoices) with the rows kept as history. It keeps the
invoice snapshot and the billing record separate concerns instead of
overloading a display row (C) or a stable approval record (B), and its
larger surface is all established pattern — a project-joined RLS table
with live integration coverage, a timestamped migration with rehearsal,
and writes inside the existing create transaction. The extra cost over
Option C is one table and one RLS test; the auditability it buys is the
point of the guard.

If Billy prefers the smallest correct change, Option C is the fallback:
same billing outcomes, same void rule, one column — accepting that the
ledger is a derivation future code must not break. Option B should not be
chosen: it cannot express void release from its own schema, and the void
rule is half the requirement.

## 9. What the implementation PR must contain (after Billy picked Option A)

- The chosen schema change + migration (timestamped per convention),
  rehearsed on a disposable database, with a rollback plan.
- Backfill for pre-guard #1222 invoices (see §6), with a verification
  count.
- `resolveApprovedChangeOrders` (or its equivalent) computing `remaining`
  and capping the charge; CO-row locking inside the create transaction.
- Form preview showing remaining amounts; fully-billed COs excluded.
- Void rule: release on void; void blocked when recorded payments exist
  (recommended, §6) or the accepted alternative stated explicitly.
- Tests: service tests (second invoice skips an exhausted CO; progress
  shares cap at the approved amount; void releases; $0 CO adds no line),
  live RLS integration coverage for any new table, and the existing
  `invoices.change-orders` integration test extended to the two-invoice
  case.
- Docs: `docs/modules/invoices-and-payments.md` (guard + void semantics),
  `docs/API_REFERENCE.md` if the invoice response gains a billed/remaining
  field, `docs/WORKFLOW_LIFECYCLES.md` if invoice states gain a rule,
  `docs/CURRENT_STATE.md` status update, and the #1222 ADR-009 record
  updated to point at the guard. `docs:check`, `docs:test`, `pr:test`,
  backend suite, and the live integration suite green on the head.
- Staging acceptance: recreate the beta invoice flow on staging (CO-1
  $65), create a second invoice, confirm CO-1 is excluded the second
  time; void the first invoice, confirm CO-1 becomes billable again.

## 10. Decision — 2026-12-02 ~23:42 EST (Billy)

1. **Option A, B, or C? DECIDED: Option A** — the per-invoice CO billing
   ledger table. Option C stays the acceptable smaller alternative if
   implementation finds A unworkable; Option B is not chosen.
2. **Void with recorded payments: block, or allow with the double-charge
   risk disclosed?** Not separately decided — the recommendation stands
   (block, new 409 when payments exist) and the implementation PR
   confirms it.
3. **Backfill: parse pre-guard CO lines into the ledger, or accept a
   bounded one-time re-bill window?** Not separately decided — the
   recommendation stands (parse + verify) and the implementation PR
   confirms it.
