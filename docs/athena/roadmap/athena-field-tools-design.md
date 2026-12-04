---
status: draft
owner: platform
last_verified: 2026-12-04
source_of_truth: false
---

# Athena field-logging tools design (Family E)

## 1. Problem and approved flow

Athena has 22 deterministic tools, four of them field tools
(`app/modules/athena-tools/field/`): `job-context` (read-only),
`update-job-status`, `add-note`, and `create-recommendation` (draft output
only). None of them records what actually happened on the job. A technician
can ask Athena what a job is, move it to `on_site`, add a note, and get a
follow-up suggestion — but the hours worked, the money spent, the materials
consumed, and the scope visible in site photos have no Athena path into the
record. The job profitability report (Family F, office/business) needs those
actuals, and today it would be built on an empty ledger: `team_time_*`
tables exist with no backend service writing to them from Athena,
`job_expenses` exists with no Athena caller, and no materials-used record
exists at all.

**Approved flow** — the field worker (or dispatcher/owner on their behalf)
speaks or types what happened → Athena calls one bounded logging tool →
the tool validates the job, the actor, and the payload, then writes exactly
one record through the owning service → the result names the created record,
its idempotency outcome, and any flag (duplicate, over-estimate, closed
job) → the logged actual is labelled as logged, never as verified (§5).
Nothing is approved, paid, invoiced, repriced, or sent by any of these
tools (§9). Photo intake is the one exception to "writes a record": in v1
it writes nothing — it returns draft scope items for human review, exactly
like `create-recommendation` returns a suggestion that must go through
human review before it reaches anyone (§6).

**Risk posture, stated up front.** All four tools are `risk: "low"` with
`confirmationPolicy: "never"` for the three logging tools and draft-only
output for photo intake. No tool in this design is medium or high risk, so
no registration in this family triggers the program's approval-gap founder
review (program plan §2). That is a deliberate, reviewable choice, and it
rests on three mitigations named in this design: every write is bounded
and reversible (void/correct, never delete — §3, §8); no tool approves,
pays, invoices, reprices, or sends anything (§9); and the one
authorization change — granting field-logging permissions to technicians —
is scoped to jobs they are assigned to (§4) and is called out as the
implementation PR's authorization change for review. Any future variant
that auto-approves time, auto-pays an expense, or auto-sends scope items
to a customer is a different tool at a higher risk, and its registration
needs founder review before it lands.

## 2. Tool surface

**Decision: four new tools in a new directory
`app/modules/athena-tools/field-logging/` (NOT `field/`, which already
holds the four existing field tools — program plan §3, Family E).** New
tool ids, new owner `athena-tools-field-logging`, same `defineTool` /
`successResult` / `zod` pattern as the existing field tools. Registration
in `app/modules/athena-tools/registry.ts` (coordinator-owned shared file —
the implementation lane registers through the coordinator, program plan
§5; the design does not change the registry).

| Tool | Id | Kind |
| --- | --- | --- |
| Photo intake to scope items | `tradeos.athena.tools.field-logging.photo-intake` | Draft output only — writes nothing |
| Expense / receipt logging | `tradeos.athena.tools.field-logging.log-expense` | State-changing |
| Time logging | `tradeos.athena.tools.field-logging.log-time` | State-changing |
| Materials-used logging | `tradeos.athena.tools.field-logging.log-materials-used` | State-changing |

### 2.1 `photo-intake` — draft scope items from job photos

v1 input is photos the field worker already uploaded plus the worker's own
words about each photo. The tool does NOT upload photos and does NOT see
image pixels in v1 (§6 decides why). The technician's description is the
machine-readable input; the photos are attachments that travel with the
draft for the human reviewer.

```ts
photoIntakeInputSchema = z.object({
  jobId: z.guid(),
  photos: z.array(z.object({
    storagePath: z.string().min(1).max(500),   // path in the `project-files` bucket, job namespace; verified to exist (§7)
    description: z.string().min(1).max(2_000), // the technician's own words about THIS photo — the only content input
    takenAt: z.string().datetime().optional(),
  })).min(1).max(10),
  contextNote: z.string().max(2_000).optional(),
});
```

Output: exactly one draft scope item per photo, built from the technician's
full description of that photo. The description is parsed per clause with
the existing scope parser (`app/modules/ai-estimate-assist/scopeItems.ts`
— the same parser the structured estimator uses, per clause, never
scope-global) for the quantity only: `quantity` comes from
`parseScopeItems` when the description states one, and is `null`
otherwise. Draft existence never depends on parser output — a photo
always yields its draft, even when the description parses to nothing. The
catalog suggestion (`suggestedCostItemId`, `suggestedAssemblyId`,
`matchConfidence`) comes from the knowledge runtime's catalog match
(`KnowledgeRuntimeService.matchScope`, the same matcher the structured
estimator uses), not from the scope parser: `toScopeSuggestion` performs
no catalog matching — its suggestions carry `resolution.target: null`
("no costbook target yet"). Each draft carries the photo reference it came
from. No line is created, no estimate is touched.

```ts
PhotoIntakeData = {
  jobId: string;
  drafts: Array<{
    description: string;            // technician's wording, lightly normalized — never invented detail
    quantity: number | null;        // only when the description states one, per-clause; null otherwise
    unitOfMeasure: string | null;
    suggestedCostItemId: string | null; // catalog match on the description text, or null
    suggestedAssemblyId: string | null;
    matchConfidence: "exact" | "likely" | "none";
    photoStoragePath: string;
  }>;
  requiresReview: true;            // always true — a draft is never an estimate line
  unresolved: string[];             // photos whose description matched nothing, named for the reviewer
}
```

A photo whose description matches no catalog item still produces a draft
with `matchConfidence: "none"` and no suggested id — the reviewer's words
are preserved, never dropped, and never auto-matched to a wrong item.

### 2.2 `log-expense` — log an expense / receipt against a job

Wraps the existing `JobExpensesService` (`app/modules/expenses/service.ts`),
which already implements idempotency, receipt-object verification against
the `project-files` bucket, and void/event history. The tool adds no new
expense semantics; it is the Athena entry point to that service.

```ts
logExpenseInputSchema = z.object({
  jobId: z.guid(),
  idempotencyKey: z.guid(),          // REQUIRED — client-generated; retries are safe by construction (§3)
  amountCents: z.number().int().positive().max(100_000_000), // integer cents, > 0; no fractional cents, ever
  category: z.enum(["labor", "material", "equipment", "disposal", "subcontractor", "other"]),
  vendor: z.string().max(200).default(""),
  description: z.string().max(2_000).default(""),
  paymentResponsibility: z.enum(["contractor", "customer", "owner-supplied"]).default("contractor"),
  incurredOn: z.string().date(),    // calendar date of the spend, not the logging time
  // No receipt fields in v1. A receipt path must contain the expense ID
  // (job-expenses/<orgId>/<jobId>/<expenseId>/receipt-<uuid>.(png|jpg|pdf)),
  // and the ID is generated inside create — so no caller can supply a valid
  // path in the same call that creates the expense. A receipt attaches
  // afterwards, in a separate step, through the existing
  // JobExpensesService.attachReceipt (which verifies the object exists in
  // the `project-files` bucket before linking it; 4 MiB max,
  // JobExpensesService.MAX_RECEIPT_BYTES). log-expense never links a receipt.
});
```

Output: the created (or already-existing, §3) expense id, `jobId`,
`amountCents`, `category`, `receipt: "none"` (a receipt attaches only
afterwards, via `attachReceipt` — see above), `createdAt`, and the record's
current state (`voidedAt` as stored, never pinned to `null`: a matching
retry after a void returns the voided record, §3). The receipt-path rules
(under `job-expenses/<orgId>/<jobId>/<expenseId>/`,
`receipt-<uuid>.(png|jpg|pdf)` filename, object verified in the bucket)
are enforced by `attachReceipt`, not by this call — a logged expense must
not claim a receipt that is not there (§7, `JobExpensesService.attachReceipt`).

### 2.3 `log-time` — log field time against a job

Sits on the `team_time_*` tables (`team_time_shifts`,
`team_time_profiles`, `team_time_events`). There is **no backend service
module owning these tables today** — the tables exist (migrations
`20261030004500_team_time_foundation`,
`20261030005500_team_time_integrity`,
`20261030010000_force_team_time_rls`) and are covered by tests
(`app/tests/team-time-edge-auth.test.ts`,
`app/tests/team-time-force-rls.integration.ts`), but no
`app/modules/team-time/service.ts` exists. The implementation lane creates
that service (a new module, not a shared-file edit); this design fixes its
contract.

**Decision: v1 logs a completed time entry (start + end), not a live
clock-in / clock-out session.** A chat-driven tool cannot hold a live
session reliably — the model call is a single request, and a clock-in
with no matching clock-out strands the worker in an open shift (the
`team_time_one_open_shift` unique index allows exactly one open shift per
worker). The tool therefore creates a shift that is already ended, in
status `"pending"` — the existing review state, never `"approved"`.
Approval stays human (owner/admin/dispatcher review, the existing
`approve` transition). Live clock-in/out remains a UI flow, not an Athena
tool, in v1.

```ts
logTimeInputSchema = z.object({
  jobId: z.guid(),
  idempotencyKey: z.guid(),          // REQUIRED (§3)
  workerUserId: z.guid(),            // the person who worked the hours; must equal the actor for technician role (§4)
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime(),    // must be after startedAt; max 24 h span
  breakMinutes: z.number().int().min(0).max(1440).default(0),
  note: z.string().max(500).default(""),
});
```

Output: the created (or already-existing) shift id, `jobId`,
`workerUserId`, `startedAt`, `endedAt`, `breakMinutes`,
`billableMinutes` (derived: `endedAt − startedAt − breakMinutes`),
`status` as currently stored (`"pending"` at creation; a retry after human
approval returns `"approved"` — the record's current state, §3), `createdAt`. `worker_type` is resolved server-side
from `team_time_profiles` (employee vs subcontractor); a worker with no
profile refuses (the profile is the employment record — Athena must not
invent one).

### 2.4 `log-materials-used` — log materials used against the estimate

**Decision: a new table `job_materials_used` — NOT the `job_expenses`
`category = "material"` row.** An expense row is a cost actual: it has an
amount in cents and no quantity, no unit, and no link to an estimate line.
Materials-used is a quantity actual: how much of what, against which
estimate line, on which date. Collapsing the two would lose the
quantity-vs-estimate comparison the profitability report and the
over-estimate eval case need, and would let a materials log silently
double as a cost log (or vice versa). The two records are complementary,
not interchangeable: a materials log may accompany an expense log for the
same purchase, and the design does not merge them.

```ts
logMaterialsUsedInputSchema = z.object({
  jobId: z.guid(),
  idempotencyKey: z.guid(),          // REQUIRED (§3)
  estimateLineItemId: z.guid().optional(), // link to the estimate line this material fulfils; null = unlinked
  costItemId: z.guid().optional(),   // catalog identity of the material, when known
  description: z.string().min(1).max(500),
  quantity: z.number().positive().max(1_000_000).multipleOf(0.0001), // Decimal(12,4) in storage, like estimate lines; >4 decimal places refuse (400) — storage must never silently round
  unitOfMeasure: z.string().min(1).max(20),       // e.g. "EA", "LF", "SF", "BD" — must match the linked line's unit when linked
  unitCostCents: z.number().int().nonnegative().max(100_000_000).optional(), // actual unit cost when known; absent = quantity-only log
  usedOn: z.string().date(),
});
```

Output: the created (or already-existing) record id, `jobId`,
`estimateLineItemId`, `description`, `quantity`, `unitOfMeasure`,
`usedOn`, plus `estimateComparison` when linked: `{ estimatedQuantity,
cumulativeUsedQuantity, exceedsEstimate: boolean }` — and, when it
exceeds, the warning `athena_materials_exceed_estimate` (§8). The tool
never reprices the estimate and never creates a change order; exceeding
is flagged, not refused.

### 2.5 Common tool fields

All four tools follow the existing field-tool pattern: `version:
"1.0.0"`, `owner: "athena-tools-field-logging"`, `timeoutMs: 5_000`,
`compensationPolicy: "compensating_action"` for the three logging tools
(void/correct the created record — §8) and `"none"` for photo intake
(it writes nothing), `idempotency: "key"` for the three logging tools
(client-supplied key, §3) and `"not_supported"` for photo intake (pure
draft output, no write to dedupe). Telemetry (`traceId`,
`executionId`) and the `successResult` summary shape match the existing
tools. Every logging result carries `loggedAt` (server time) and
`loggedBy` (actor user id) so the record's provenance is visible without
a second read.

## 3. Idempotency and duplicate handling

**Decision: duplicate submission of the same logical log is a
deterministic no-op that returns the current record — never a duplicate
row, never a silent second charge of hours, money, or materials.** The
client (Athena's action engine, on retry, or the contractor re-sending the
same message) supplies a UUID `idempotencyKey` with every logging call;
the key is REQUIRED in the input schema, not optional. This mirrors the
existing `JobExpensesService` contract, where the key is already enforced
(`assertSubmissionKey`, unique index on `(org_id, job_id,
idempotency_key)`).

| Tool | Idempotency mechanism | Duplicate outcome |
| --- | --- | --- |
| `log-expense` | Reuse the existing one: unique `(orgId, jobId, idempotencyKey)` on `job_expenses`; service returns the existing row. No new migration. | Returns the current expense record with `duplicate: true` in the result; no second row, no second event. |
| `log-time` | New: nullable `idempotency_key` uuid column on `team_time_shifts` + unique partial index on `(org_id, worker_user_id, idempotency_key)` where the key is not null. Scoped to the worker, not just the job — the same worker re-logging the same entry is the duplicate; a different worker logging the same hours is a different entry. | Returns the current shift record with `duplicate: true`; no second shift, no second event. |
| `log-materials-used` | New table carries `idempotency_key` uuid + unique index on `(org_id, job_id, idempotency_key)`, same shape as `job_expenses`. | Returns the current record with `duplicate: true`; cumulative-used quantities do not move. |
| `photo-intake` | Not applicable — no write. A repeated call re-derives the same drafts from the same inputs (deterministic parser, no model call in v1); the result is identical, and nothing is persisted either time. | N/A. |

**Payload match decides duplicate vs conflict.** A reused key returns
the current record with `duplicate: true` only when the submitted
payload matches the original submission on the fields that define the
log. The comparison runs against the creation snapshot (the service's
`assertSameSubmissionForRetry`: an edit, receipt link, or void after
creation must not turn a retry of the original submission into a 409 —
the returned record is current, the compared submission is the original).
`log-expense` — `amountCents`, `category`, `vendor`, `description`,
`paymentResponsibility`, `incurredOn`, and the actor (from auth context —
the service fingerprint includes `actorUserId`, so a matching retry by a
different authorized actor refuses 409, "Idempotency key already belongs
to a different expense", instead of returning the original record). No
receipt fields in the input (§2.2 — a receipt attaches separately via
`attachReceipt`); `log-time` — `jobId`, `workerUserId`, `startedAt`,
`endedAt`, `breakMinutes` (`note` excluded — annotation only, it does not
change the logged hours; a reused key with a different `jobId` refuses 409
— the key is scoped to the worker, not the job, so without the comparison
the same key on jobs A and B would return A's shift for B);
`log-materials-used`
— `estimateLineItemId`, `costItemId`, `description`, `quantity`,
`unitOfMeasure`, `unitCostCents`, `usedOn`. When any defining field
differs, the call refuses with 409 (changed payload under a reused key) —
the same 409 the service already returns for changed expense payloads —
and writes nothing. Fields that do not define the log (e.g. `contextNote`,
client timestamps) are ignored for the comparison.

**Retry vs closed-job gate.** The closed-job gate (§4.4) applies to new
writes only. Check order is: authorization (§4), then the idempotency
lookup, then the job-state gate. A retry — a matching key with a matching
payload — returns the current record even if the job has since closed,
because it writes nothing new. A new write to a closed job still refuses
with 409 `athena_job_closed`.

**What idempotency does NOT cover (deterministic errors, not no-ops).**
A second log with a *different* key but the *same business content* is
not a duplicate the tool can prove — it is a new log, and it is the
caller's responsibility not to send it. The tool defends the cases it can
prove cheaply instead: a time entry overlapping an existing shift for the
same worker refuses with 409 `athena_time_overlap` (§8); an expense with
the same amount, vendor, and date on the same job is accepted (it may
legitimately be a second purchase) and is surfaced to the reviewer in the
result as `similarExisting: [{ id, amountCents, vendor, incurredOn }]`
when one exists within 7 days — flagged, not refused, because refusing a
real second purchase would block truthful logging.

**Correction, not deletion.** Logged rows are never deleted by these
tools. A mistaken log is corrected by voiding (expenses: the existing
`voidedAt`/`voidedById`/`voidReason` + `JobExpenseEvent`; materials: the
same void columns on the new table) or by correcting (time: the existing
`correct` transition on `team_time_shifts`, which writes a
`team_time_events` row with before/after). The tools expose void/correct
only as compensating actions through the action engine's compensation
path — there is no separate "delete log" tool in v1, and no tool edits a
record in place without an audit row.

## 4. Authorization (A4)

**Decision: the tool layer enforces three checks in order — A4 role
permission, job assignment scope, job state — and the database RLS
policies enforce the same scope a second time (defense in depth, never a
replacement).** The existing field tools already delegate transition
validity and field-worker authorization to the owning service
(`updateJobStatus` delegates to `JobsService`); these tools do the same:
the tool checks the permission and the assignment, the service checks the
job state and performs the write, RLS bounds the row.

### 4.1 New permissions

No permission in `app/domain/contracts.ts` covers field logging today —
the vocabulary has `notes.write`, `billing.write`, `costbook.write`, but
no expense, time, or materials write. The implementation adds three
additive permissions in the existing `<domain>.write` style:

| Permission | Tools | Granted to |
| --- | --- | --- |
| `expenses.write` | `log-expense` | owner, admin, dispatcher, technician |
| `team-time.write` | `log-time` | owner, admin, dispatcher, technician |
| `materials.write` | `log-materials-used` | owner, admin, dispatcher, technician |

`photo-intake` needs no new permission: it reads job context
(`crm.read`, which technicians already hold) and writes nothing.

**The technician grant is the design's one authorization change, and it
is deliberate.** Technicians are the primary field loggers — a tool the
field worker cannot call is a tool that does not exist on the jobsite.
The grant is safe only with the assignment check in §4.2: a technician
holding `expenses.write` can log against jobs they are assigned to and
nothing else. The implementation PR carries this grant as an explicit
authorization change (AGENTS.md PR-only category) for review; it is not
snuck in as a side effect of a tool registration. Owner holds every
permission already (owner = all of `domainPermissions`), so the owner row
needs no change beyond the vocabulary addition.

### 4.2 Job-assignment scope

- **Technician:** may log only against jobs they are actively assigned
  to (`job_assignments`, `removed_at IS NULL`) — the same visibility rule
  the `job_expenses` RLS policies already enforce (office roles see every
  job in the org; other roles see only assigned jobs). A technician
  logging against an unassigned job gets 403, and the refusal names the
  job, not the assignment table.
- **Owner / admin / dispatcher:** may log against any job in the org
  (including on behalf of a field worker — in which case `log-time`'s
  `workerUserId` may differ from the actor; §4.3).
- **Viewer / estimator (legacy-mapped):** viewer maps to technician and
  inherits the assignment rule; estimator maps to dispatcher.
- **Tenant isolation:** every write is org-scoped through the
  request-scoped session (`app.org_id` / `app.user_id` / `app.role`) and
  the forced-RLS policies on `job_expenses`, `team_time_shifts`, and the
  new `job_materials_used` table. A `jobId` from another org resolves to
  "not found", never to the other org's job — the tool must not leak
  cross-org existence through distinct error messages.

### 4.3 Actor rules per tool

| Tool | Actor rule |
| --- | --- |
| `photo-intake` | Any role with `crm.read` on an assigned (technician) or any (office) job. The drafts are attributed to the actor; the photos must belong to the job's namespace. |
| `log-expense` | Permission `expenses.write` + assignment scope. `createdById` is always the actor — an office role logging "for" a technician still records the office user as the logger, with the technician named only in the description if relevant. No impersonation. |
| `log-time` | Permission `team-time.write` + assignment scope. When the actor is a technician, `workerUserId` MUST equal the actor's user id — a technician cannot log hours for another worker. When the actor is owner/admin/dispatcher, `workerUserId` may be any active worker with a `team_time_profiles` row on the job. |
| `log-materials-used` | Permission `materials.write` + assignment scope. `createdById` is always the actor. |

### 4.4 Job-state gate (shared by all four tools)

All four tools refuse (409) when the job is closed: status
`completed` or `cancelled`, or `archivedAt` set. (JobsService treats
`completed`/`cancelled` as the terminal statuses and `archivedAt`
independently of status; implementation must confirm the exact terminal
set against the live `TERMINAL_JOB_STATUSES` constant rather than
re-asserting it here.) The refusal names the job and its state and states
the fix: log against the open job, or ask an owner to reopen. The gate
does not apply to a retry: a matching idempotency key with a matching
payload returns the current record (§3) before the gate runs — a retry
writes nothing new, so there is nothing for the gate to refuse. Photo
intake against a closed job refuses too — a draft scope item for a
finished job is a scope change, and scope changes on closed jobs go
through the change-order path (Family D), not a photo draft.

## 5. Evidence kinds + Truth Protocol treatment for logged actuals

**Decision: logged ≠ verified. A field-logged actual is admitted evidence
about what was recorded, never a verified price, rate, or quantity — and
it can never support a customer-facing amount.**

### 5.1 A new additive evidence kind: `field-logged`

The existing kinds (`app/modules/athena-kernel/types.ts`) cover org rows
(`org-record`), shared reference data (`knowledge-reference`), reviewed
registry entries, memory, user-supplied facts, owner-stated amounts, and
derived values. A field-logged actual is an org row, but it is not the
same kind of org row as a catalog price: its author is a field worker
recording an event, its verification is "someone wrote it down", and its
failure mode is misattribution (wrong job, wrong line, wrong quantity),
not staleness. Collapsing it into `org-record` would let a logged actual
borrow a catalog row's credibility. The design therefore adds one
additive kind, following the AIE-011 precedent for an additive document
kind:

```ts
EvidenceKind = ... | "field-logged"; // a field worker's logged actual (expense, time shift, materials-used row):
                                      // org-scoped, author + timestamp recorded, never independently verified
```

Evidence assembly for a logged actual: `kind: "field-logged"`,
`providerId: "tradeos.athena.tools.field-logging.<tool>"`,
`providerVersion: "1.0.0"`, `sourceId` = the row id, `sourceVersion` =
the row's `updatedAt` (a void/correction changes it),
`sourceHash` = content hash of the row's logged fields,
`fetchedAt` = admission time, `asOfDate` = `incurredOn` / `usedOn` /
shift date, `provenanceStatus: "unverified-legacy"`, `orgId` = the org.
This is the design's one Truth Protocol extension, and it touches the
coordinator-owned shared files (`truthprotocol.ts`, `claims.ts`,
`resultValidation.ts` — program plan §5): the implementation lane does
not edit them unilaterally; the coordinator sequences the extension and
verifies it before the next lane builds on it.

### 5.2 Claim states for logged actuals

| Logged actual | Claim in `contractor-chat` | Claim in `customer-estimate` |
| --- | --- | --- |
| Expense (with or without receipt) | `unverified` — "field-logged expense — confirm before quoting/billing". A receipt proves a purchase happened; it does not prove the amount is correctly categorized, attributed to the right job, or the right price to quote. Receipt presence is recorded as evidence completeness (`receipt: attached/none`, §2.2), never as a state upgrade. | **Inadmissible.** Actuals are costs, not prices. The send gate (§3 of the send-path design) rebuilds claims from estimate lines + catalog rows only, so a logged actual cannot leak into a proposal by construction. No change to the send gate. |
| Time shift, status `pending` | `unverified` — "field-logged time, pending review". | Inadmissible (same as above). |
| Time shift, status `approved` (human review, `reviewed_by_id` set) | `unverified` — the `field-logged` kind caps at `unverified`, and human approval does not upgrade it (logged ≠ verified, §1). The approval is review metadata, not a Truth Protocol verification: the label reads "field-logged time, approved by <reviewer>" (§5.3), and the renderer may show the reviewer and date — but the claim state stays `unverified`. The labor *cost* (hours × rate) is a `derived` claim and follows the rate claim's state. | Inadmissible as a price; approved hours may be cited in an internal job summary, never in a customer amount. |
| Materials used (linked or unlinked) | `unverified` — "field-logged materials — confirm before quoting/billing". When linked to an estimate line, the claim also carries the comparison (`cumulative used vs estimated`, §2.4). | Inadmissible. A materials log never reprices an estimate line and never enters a proposal. |
| Photo-intake draft scope item | **No claim, no evidence.** A draft is a suggestion, not an asserted fact. It becomes a claim only after a human applies it through the reviewed-draft flow (`applyReviewedDraft`) and the DES-10-F2 checklist — at which point it is an ordinary estimate line with the ordinary claim treatment (catalog-backed, contractor-stated, or drifted). The draft result carries `requiresReview: true` and the model must not repeat a draft quantity as a fact in chat. | Inadmissible — drafts never reach a customer. |

### 5.3 Labelling

Wherever a logged actual is rendered — the job view, the Family F
profitability report, or an Athena chat answer — it renders with its
label: "field-logged — confirm before quoting/billing" (expense /
materials), "field-logged time, pending review" (unapproved shift), or
"field-logged time, approved by <reviewer>" (approved shift — review
metadata only, state stays `unverified`). The label is
render-time, like the send-path D2 labels: the claim carries the state
and reason, the renderer prints the label next to the amount. An
approved shift's derived labor cost renders with the rate claim's label,
not the hours label — the two must never be conflated in one line.

### 5.4 What this does not change

No new `ClaimState`. No change to `deriveClaimState`'s existing rules for
catalog prices, D1 staleness windows (90 days materials / 12 months
labor), or the D2 destination rules. The `field-logged` kind caps at
`unverified` in every destination, with no exception: human approval of
a shift is review metadata (§5.2), not a state upgrade — the cap is what
"logged ≠ verified" means. The verifier's
existing destination rules apply unchanged: an `unverified` field-logged
amount in `contractor-chat` renders labelled; in `customer-estimate` it
is refused — and since actuals never enter the send-gate rebuild, the
refusal path is unreachable by construction, which is the point.

## 6. Photo intake and the vision decision

**Decision: v1 ships WITHOUT any vision capability. The design does not
assume a vision capability exists, and photo intake v1 is useful without
one. Whether to add vision is a separate founder decision, recorded in
§12 with the options below.**

### 6.1 Why v1 does not need vision

The tool's job in v1 is to turn *what the technician says about a photo*
into a structured draft scope item, with the photo attached for the
reviewer. The technician is on site, looking at the work; their words
("replace 11 windows, single-hung, second floor") are the content. The
deterministic per-clause scope parser extracts quantities and matches
catalog items from those words — the same machinery that already parses
scope text for the structured estimator. The photo's role in v1 is
evidence and context for the human reviewer, not model input. This keeps
v1 inside capabilities that exist today: no new model call, no new
vendor, no image egress, no per-image spend.

### 6.2 The vision options (founder decision)

| Option | Mechanism | Pros | Cons |
| --- | --- | --- | --- |
| **A. Gemini vision** | Extend the existing Gemini provider adapter (`app/modules/athena-kernel/provider.ts`, model from `ATHENA_GEMINI_MODEL`) with a multimodal `generateContent` call carrying image parts (`inlineData`) alongside the technician's note. | No new vendor; Gemini key already on all three Vercel environments; same spend-cap machinery as text. | The provider adapter is **text-only today** (request parts are text; no image part exists anywhere in the kernel) — a new multimodal call path, image size/format handling, and per-image cost accounting are all new work. Photos of customer property leave the org to Google — a data-egress decision, not just a technical one. Model vision output is non-deterministic: quantities read off a photo need the same claim treatment as any model assertion (unverified, labelled, reviewed) and must never auto-create estimate lines. |
| **B. Deterministic image processing only** | EXIF, dimensions, format, duplicate detection — no content understanding. | No model, no cost, no egress. | Cannot turn a photo into a scope item at all. Only a pre-step (organize/dedupe), never the tool's purpose. Rejected as the intake mechanism; kept as an optional v1.1 enhancement for duplicate detection. |
| **C. Human-in-the-loop structured intake (v1, chosen)** | Technician's per-photo description + deterministic scope parsing + catalog match (§2.1). | Works today; deterministic; reuses the existing parser and matcher; no egress, no new spend. | Not automatic photo understanding — the technician must describe what they photographed. A photo with an empty or vague description yields a draft with no quantity and no match, which the reviewer must complete. |
| **D. Third-party vision vendor** | A dedicated vision API (new vendor, new secret, new spend). | Possibly better image understanding than Gemini for construction scenes. | New vendor, new secret (founder-gated), new cost, new egress surface — with no demonstrated advantage over Option A for this use. Rejected unless Option A is evaluated and found wanting. |

**Recommendation: ship v1 as Option C; decide Option A separately.**
If the founder approves Gemini vision, it lands as a v2 extension to the
same tool id: the input gains an optional `analyzeImage: true` flag, the
provider gains a multimodal call path behind its own spend accounting,
and vision-derived quantities are admitted only as `unverified` draft
suggestions with `requiresReview: true` — vision output never becomes a
claim, never writes an estimate line, and never bypasses the DES-10-F2
review. The v1/v2 boundary is the founder's call on cost and on photos
leaving the org, not an engineering preference. Until that decision,
implementation must not build the multimodal path, must not send image
bytes to any model, and must not present photo intake as "AI sees your
photos".

### 6.3 Photo storage and verification (v1)

Photos live in the existing `project-files` Supabase bucket (the same
bucket receipts use — `RECEIPT_BUCKET = "project-files"` in
`app/modules/expenses/service.ts`), under the job's namespace. Upload is
NOT this tool's job: the field UI (or the existing receipt-attach flow's
sibling) uploads the file and hands the tool a storage path. The tool
verifies each path exists (same `verifyReceiptObjectExists` pattern the
expenses service uses: service-role check, fail closed on `unavailable`,
400 on `missing`) before accepting the draft — a scope item must not cite
a photo that is not there. A path outside the job's namespace, or in
another org's namespace, refuses. The tool never returns photo bytes and
never renders a photo URL into chat; the reviewer opens the photo from
the job view.

## 7. Components and data shape

**Decision: reuse the owning services wherever they exist; add exactly
one new service and one new table; no other schema change except the
time-shift idempotency column.**

| Component | Role in this family |
| --- | --- |
| `app/modules/athena-tools/field-logging/` (new dir) | The four tool factories (`photoIntake.tool.ts`, `logExpense.tool.ts`, `logTime.tool.ts`, `logMaterialsUsed.tool.ts`), following the existing field-tool file pattern (one tool per file, `defineTool`, Zod schema exported, deps injected as `Pick<Service, …>`). |
| `app/modules/athena-tools/registry.ts` (coordinator-owned) | Registration of the four tools. Implementation does not edit it unilaterally (program plan §5). |
| `app/modules/expenses/service.ts` (existing) | `log-expense` delegates to `JobExpensesService` (create + receipt verification + idempotency + void/event history). No change to the service in v1 — the tool is a new caller. If the service needs a tool-shaped return (e.g. `duplicate: true` surfaced), that is a small additive change inside the implementation PR, stated there. |
| `app/modules/team-time/service.ts` (new) | `log-time`'s owning service: profile lookup, overlap check, shift insert in `pending`, event row in `team_time_events`, idempotency-key lookup. Takes `orgId` explicitly, never the Express request object; all writes go through the request-scoped session so forced RLS applies. |
| `job_materials_used` (new table) | `log-materials-used`'s store (§7.1). One migration, forced RLS, org-scoped policies mirroring `job_expenses`. |
| `team_time_shifts.idempotency_key` (one column) | Nullable uuid + unique partial index (§3). One migration, additive only. |
| `app/modules/athena-kernel/truthprotocol.ts` + `claims.ts` + `resultValidation.ts` + `types.ts` (coordinator-owned) | The one additive `field-logged` evidence kind (§5.1). Coordinator-sequenced; the implementation lane does not edit these files unilaterally. |
| `app/domain/contracts.ts` | Three additive permissions (§4.1). Authorization change, reviewed in the implementation PR. |
| `app/modules/jobs/service.ts` (read-only) | Job lookup, assignment check, and closed-job determination. No change — the tools call existing reads. |
| `app/modules/ai-estimate-assist/scopeItems.ts` (read-only) | Per-clause scope parsing + catalog matching for photo-intake drafts (§2.1). No change. |
| `app/modules/estimate-engine/service.ts` (read-only) | Estimate-line reads for the materials comparison (§2.4). The tools never write to estimates. |

### 7.1 `job_materials_used` table (new)

```sql
CREATE TABLE public.job_materials_used (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  estimate_line_item_id uuid REFERENCES public.estimate_line_items(id) ON DELETE SET NULL,
  cost_item_id uuid REFERENCES public.cost_items(id) ON DELETE SET NULL,
  description text NOT NULL CHECK (char_length(description) BETWEEN 1 AND 500),
  quantity numeric(12,4) NOT NULL CHECK (quantity > 0),
  unit_of_measure text NOT NULL CHECK (char_length(unit_of_measure) BETWEEN 1 AND 20),
  unit_cost_cents integer CHECK (unit_cost_cents IS NULL OR unit_cost_cents >= 0),
  used_on timestamptz NOT NULL,
  created_by_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  idempotency_key uuid,
  voided_at timestamptz,
  voided_by_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  void_reason text NOT NULL DEFAULT '' CHECK (char_length(void_reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT job_materials_used_pkey PRIMARY KEY (id)
);
CREATE UNIQUE INDEX job_materials_used_org_job_key_idx
  ON public.job_materials_used (org_id, job_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX job_materials_used_org_job_idx ON public.job_materials_used (org_id, job_id);
CREATE INDEX job_materials_used_line_idx ON public.job_materials_used (estimate_line_item_id) WHERE estimate_line_item_id IS NOT NULL;
```

RLS: `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`, with
select/insert policies mirroring `job_expenses` (office roles see every
job in the org; other roles see only jobs they are actively assigned to;
insert requires the same visibility). No grants to anon/authenticated.
Live integration coverage in `app/tests/rls.integration.ts` is required
in the implementation PR (AGENTS.md: new RLS-protected tables include live
integration coverage) — mocked Prisma tests do not prove RLS correctness.
The `estimate_line_item_id` link is `SET NULL` on line deletion: a
materials log survives the estimate line it referenced (the log is a
record of what happened; deleting the line must not erase history).

**Cumulative-used computation.** `cumulativeUsedQuantity` for a linked
line is `SUM(quantity)` over non-voided `job_materials_used` rows for
that line in the org, computed at read time by the tool (no denormalized
counter — a counter would drift under void/correct). The sum MUST be
computed server-side under org scope — a service-layer aggregation over
all of the project's jobs for the line — never from the rows visible in
the caller's assignment-scoped RLS session: a technician assigned to job
B but not job A would otherwise see six units instead of twelve and miss
the over-estimate warning. Only the total is returned; per-job rows the
caller is not assigned to are never exposed. Jobs within the same
project share one estimate line's cumulative usage total: the sum runs
over rows for that line across every job in the project (the line belongs
to the project's estimate; the project is the association between jobs
and estimate lines). A log that links a line from another project's
estimate refuses (400) — the link is project-scoped, not org-scoped (§8).
The comparison uses the line's current `quantity` and `unitOfMeasure`; a
unit mismatch between the log and the line refuses (400) rather than
converting — unit conversion is Family B's calculator work, not a silent
coercion here.

### 7.2 Data shape (tool result envelope)

```ts
FieldLogResult<T> = {
  record: T;                 // the created (or duplicate-returned) row, DTO-shaped
  duplicate: boolean;        // true when the idempotency key matched an existing row (§3)
  flags: Array<{ code: string; message: string }>; // e.g. athena_materials_exceed_estimate, athena_similar_expense_exists
  loggedAt: string;          // server time of the ORIGINAL log when duplicate: true; the retry time otherwise
  loggedBy: string;          // user id of the ORIGINAL logger when duplicate: true; the retrying actor otherwise
  jobId: string;
}
```

When `duplicate: true`, `loggedAt`/`loggedBy` come from the original
record — the retrying actor and retry time are never substituted, so the
duplicate response preserves the original record's provenance. If the
retrying actor must be tracked, the implementation records it separately
(e.g. in the audit event), without changing the original record's
`loggedAt`/`loggedBy`.

## 8. Behavior on violation

**Decision: refuse the whole log call (deterministic error, nothing
written) for authorization, job-state, overlap, and validation failures;
accept-and-flag for over-estimate materials. Never partially write, never
silently drop a field, never auto-correct the contractor's numbers.**

| Violation | Outcome | Fix named in the refusal |
| --- | --- | --- |
| Technician not assigned to the job | 403, nothing written | "Ask an owner/dispatcher to assign you to this job, or log against a job you are assigned to." |
| Job closed (`completed`/`cancelled`, or archived) | 409 `athena_job_closed`, nothing written | "Log against the open job, or ask an owner to reopen this job." Applies to all four tools, including photo intake (§4.4). |
| Duplicate idempotency key | **Not a violation** — returns the current record with `duplicate: true` when the payload matches (§3); a changed payload under a reused key refuses with 409 (§3). | — |
| Time entry overlapping an existing shift for the same worker | 409 `athena_time_overlap`, nothing written; names the overlapping shift's date span. An overlap is either a double-log or a real scheduling conflict — the tool cannot tell which, so it refuses and lets a human sort it. | "Correct the existing shift or log non-overlapping hours." |
| Time entry with `endedAt <= startedAt`, span > 24 h, or `breakMinutes` exceeding the span | 400, nothing written. | "Enter an end time after the start time, within one day." |
| Worker has no `team_time_profiles` row | 400, nothing written. Athena must not invent an employment record. | "Ask an owner/admin to set up the worker's time profile first." |
| Expense receipt object missing in the bucket (`attachReceipt` step) | 400, nothing written (§2.2). | "Re-upload the receipt and attach again with the new path." |
| Materials quantity unit ≠ linked line's unit | 400, nothing written (§7.1). | "Log in the line's unit, or log unlinked with a note." |
| Materials linked line belongs to another org's estimate, or to an estimate of a different project than the job, or the line does not exist | 400 (line treated as not found), nothing written. The log may still proceed unlinked at the caller's choice — the tool does not invent the link. | "Log without a line link, or link the correct line." |
| Materials cumulative used exceeds the estimate line | **Accepted, flagged** with warning `athena_materials_exceed_estimate` + the comparison numbers (§2.4). Field reality is that materials get used; refusing a truthful log would falsify the record. The flag is visible in the result, the job view, and the Family F profitability report. | No fix required to log; the follow-up (change order, re-estimate) belongs to Family D, not this tool. |
| Expense similar to an existing one (same job, same amount + vendor within 7 days, different key) | **Accepted, flagged** with `similarExisting` (§3). | "Void the duplicate if this was a re-send." |
| Photo description empty, or photo path missing in the bucket | 400 for that photo; the whole call refuses (no partial drafts). | "Describe each photo and confirm the upload finished." |
| Photo intake on a job with no photos uploaded | 400 — the tool cannot invent scope items from nothing. | "Upload site photos first, then describe them." |

**Atomicity.** Each logging call writes exactly one row plus its audit
event row (expense event / time event) in one transaction; a failure in
either rolls back both. A refused call writes nothing — no row, no event,
no draft. The action engine's rollback-on-failure and the services'
transactional publishers cover this; the implementation PR proves it with
the §10 atomicity test.

## 9. Limits: what the tools do NOT do

The tools sit at the field-logging boundary. They explicitly do NOT:

- Approve time, approve expenses, or approve materials. Approval stays
  human (owner/admin/dispatcher review); a `pending` shift is not an
  approved shift, and an expense is not a payment.
- Pay anything, move money, create or change invoices, payments,
  contracts, or customer financial records. Logging an expense records a
  cost; it does not pay the vendor.
- Reprice, overwrite, or consult catalog prices for any line. Materials
  logging reads the linked estimate line's quantity only to compare (§7.1);
  it never writes a new price or quantity into the estimate. No writes to
  org Costbook tables, no writes to `estimates` or `estimate_line_items`.
- Create a change order when materials exceed the estimate. The flag is
  raised; the change order is Family D's tool, invoked by a human.
- Create estimate lines from photo drafts. Photo intake returns drafts;
  a human applies them through the existing reviewed-draft flow. There is
  no path on which a photo — described or (later) vision-analyzed —
  becomes an estimate line without human review.
- Send, finalize, or mark ready any estimate, proposal, or invoice.
  Nothing in this family reaches a customer.
- Upload photos or receipts. Upload stays in the field UI / existing
  attach flows; the tools accept storage paths and verify them (§6.3).
- Send image bytes to any model in v1 (§6). No vision call exists until
  the founder decides it.
- Invent a worker profile, a job, an estimate line, a quantity, a unit,
  or a price. Every value comes from the caller's input or an existing
  record; a missing value refuses or stays null, never defaults to a
  plausible-looking number.
- Delete logged rows. Correction is void/correct with an audit row (§3);
  deletion is not offered.
- Change `applyReviewedDraft`, the matcher, `deriveClaimState`, the
  kernel's contractor-chat verification, or the send gate. The Truth
  Protocol gains only the additive `field-logged` kind specified in §5.1.

## 10. Verification and acceptance

**Eval (new fixtures in `app/modules/athena-eval/`, run via
`npm run athena:eval` — existing floors intact: retrieval micro-F1 1.0,
estimate accuracy 1.0, aggregate 1.0; floors F1 1.0 / accuracy 0.875 /
aggregate 0.9375).** Eval cases are per tool, and every case names the
exact expected outcome — a log that "mostly works" is not a pass.

| Fixture | Expected outcome |
| --- | --- |
| `log-expense` happy path (assigned technician, receipt attached) | One `job_expenses` row; result names the id; `receipt: "attached"`; claim `field-logged` / `unverified` with the §5.3 label. |
| `log-expense` same idempotency key twice | Second call returns the original row with `duplicate: true`; still exactly one row and one event. |
| `log-expense` different key, same amount + vendor + date | Accepted with `similarExisting` flag; two rows exist (a real second purchase is possible). |
| `log-expense` receipt path missing in bucket | 400; no row, no event. |
| `log-expense` against a closed job | 409 `athena_job_closed`; nothing written. |
| `log-expense` by a technician not assigned to the job | 403; nothing written. |
| `log-expense` by a technician against another org's job | 404 (not found); nothing written; no cross-org leak. |
| `log-time` happy path (assigned technician, own hours) | One `team_time_shifts` row, status `pending`; one `team_time_events` row; `billableMinutes` = span − breaks. |
| `log-time` same idempotency key twice | Second call returns the current shift with `duplicate: true`; still one shift. |
| `log-time` overlapping an existing shift (same worker) | 409 `athena_time_overlap`; nothing written; refusal names the overlapping span. |
| `log-time` technician logging hours for another worker | 403; nothing written. |
| `log-time` dispatcher logging hours for a worker on the job | Accepted; `workerUserId` ≠ actor; shift attributed to the worker, `loggedBy` to the dispatcher. |
| `log-time` worker with no `team_time_profiles` row | 400; nothing written. |
| `log-time` against a closed job | 409; nothing written. |
| `log-time` `endedAt <= startedAt` / span > 24 h | 400; nothing written. |
| `log-materials-used` happy path, linked line, within estimate | One row; `estimateComparison.exceedsEstimate: false`; cumulative quantity moves by exactly the logged amount. |
| `log-materials-used` same idempotency key twice | Second call returns the current record with `duplicate: true`; cumulative quantity does not move. |
| `log-materials-used` cumulative used exceeds the estimate line | Accepted with warning `athena_materials_exceed_estimate` + comparison numbers; estimate line untouched; no change order created. |
| `log-materials-used` unit ≠ linked line's unit | 400; nothing written. |
| `log-materials-used` linked line in another org | 400 (line not found); nothing written unless re-sent unlinked. |
| `log-materials-used` against a closed job | 409; nothing written. |
| `photo-intake` happy path (2 photos, described, one catalog match) | Drafts returned with the match on the matched photo and `matchConfidence: "none"` on the other; `requiresReview: true`; nothing persisted anywhere. |
| `photo-intake` photo path missing in bucket | 400; no drafts returned. |
| `photo-intake` empty description | 400; no drafts returned. |
| `photo-intake` against a closed job | 409; no drafts returned. |
| `photo-intake` description stating a quantity | Draft carries exactly that quantity, per-clause; a quantity stated for one photo never appears on another photo's draft (beta item #4 rule). |

**Unit / integration tests:**

- Idempotency: the §3 matrix above, per tool, with row counts asserted
  after each call (not just the returned payload).
- Atomicity: a logging call whose audit-event write fails rolls back the
  row (no orphan row, no orphan event).
- Tenant isolation: every write path resolves a foreign-org `jobId` to
  not-found; a line resolving to another org's estimate refuses; RLS
  policies on `job_materials_used` proven by live Postgres tests in
  `app/tests/rls.integration.ts` (not mocked Prisma).
- Void/correct: voiding an expense keeps the row with `voidedAt` set and
  appends an event; correcting a shift appends a `team_time_events` row
  with before/after; cumulative materials exclude voided rows.
- Permission matrix: each tool × each role (owner/admin/dispatcher/
  technician/viewer) × assigned/unassigned, asserting the §4 outcomes.
- `npm run test:integration` is Docker-blocked in this VM; CI is the
  backstop for the live-Postgres paths (RLS, migration), stated in the
  implementation PR body, never presented as passed locally.

**Staging acceptance owed after implementation (before any production use):**

1. A staging technician assigned to a staging job logs an expense with a
   receipt, time for a full day, and materials against an estimate line
   through Athena chat; all three rows appear in the job view with the
   §5.3 "field-logged" labels, and the shift sits in `pending`, not
   `approved`.
2. The same expense re-sent (same key) returns the original row; the job
   shows exactly one expense.
3. A staging time entry overlapping the logged day refuses with the
   overlap reason; a non-overlapping entry the next day accepts.
4. Materials logged past the estimate line quantity accept with the
   exceeds-estimate flag visible in the job view and in the Family F
   profitability report (once it lands); the estimate total is unchanged.
5. A staging technician not assigned to the job gets 403 on all three
   logging tools; a second staging org's job id returns not-found.
6. A staging closed job refuses all four tools with the closed-job
   reason.
7. Photo intake on a staging job returns drafts with the technician's
   descriptions and the photo references, persists nothing, and a draft
   applied by a human through the reviewed-draft flow becomes an ordinary
   estimate line with ordinary claim treatment.
8. An owner approves the staging `pending` shift; the shift renders
   "field-logged time, approved by <reviewer>" with state `unverified`
   while the derived labor cost keeps the rate claim's label — the two
   are never conflated in one line.

## 11. Sequencing

- **Depends on:** nothing unmerged. `JobExpensesService`,
  `team_time_*` tables, `scopeItems` parser, and the existing field-tool
  pattern are all on main (`42f9adb6`). The `field-logged` evidence kind
  is a coordinator-sequenced shared-file extension (§5.1), not a merge
  dependency — the implementation lane states its sequencing with the
  coordinator before touching `truthprotocol.ts` / `claims.ts`.
- **Order:** (1) this design PR (draft, queue owns the merge); (2) after
  the design merges, a separate implementation PR behind the repository's
  release controls — one migration (new table + time-shift idempotency
  column), the new `team-time` service, the four tools, the three
  permissions, the eval fixtures; (3) staging acceptance (§10); (4) then
  production use. No implementation code belongs in this design PR.
- **Parallel-safe:** the sibling design lanes (scheduling, documents,
  office/business) write different docs under
  `docs/athena/roadmap/` and own disjoint tool directories
  (`scheduling/`, `documents/`, `office/`); this lane touches only
  `docs/athena/roadmap/athena-field-tools-design.md`. The Family F
  profitability report consumes these actuals but does not write them —
  if Family F lands first, it ships with partial actuals and notes it;
  if Family E lands first, Family F's design already accounts for it. The
  AIE-011 implementation lane (#1280) touches document ingestion/search,
  not field logging. If main moves during this lane, rebase (never merge
  commits) and re-run `docs:check`.
- **This design does not mark anything done.** The Family E tools exist
  only when design + implementation + staging acceptance are all complete.
  Do not mark the family done when this design merges.
- **Roll back:** remove the four tool registrations from the registry and
  the three permissions (a migration rollback is not required for the
  additive `job_materials_used` table or the idempotency column — they
  stay empty and unused). Logged rows keep their state; the tools are a
  write path with no persisted gate state beyond the rows themselves, so
  there is nothing else to unwind.

## 12. Risks and open decisions

| Open decision or risk | Recommendation |
| --- | --- |
| Gemini vision for photo intake (§6.2, Option A) | **Open founder decision.** v1 ships as Option C (technician's words + deterministic parsing, no vision). Approving vision means approving per-image model cost and photos of customer property leaving the org to Google, plus a new multimodal provider path. If approved, vision lands as a v2 extension to the same tool id, vision output stays `unverified` draft-only, and it never writes an estimate line. Until decided, no image bytes go to any model. |
| Technician permission grant (§4.1) | **Decided in this design: grant `expenses.write`, `team-time.write`, `materials.write` to technicians, scoped to assigned jobs.** The grant is the implementation PR's explicit authorization change for review. If the founder wants field logging office-only, the tools still work — but a technician in the field could not log, which defeats the family. |
| All four tools low-risk (§1) | **Decided in this design: low, with the mitigations named in §1.** No medium/high-risk tool is proposed, so no approval-gap founder review is triggered by this family. A future auto-approve / auto-pay / auto-send variant is a different tool and needs founder review before registration. |
| Time logging as completed entries, not live clock-in/out (§2.3) | **Decided in this design: completed entries in `pending`.** Live clock state is a UI flow. If the founder wants Athena clock-in/out, that is a second tool pair (clock-in, clock-out) with session-state design — not a change to this tool. |
| Materials exceeding the estimate: accept-and-flag vs refuse (§8) | **Decided in this design: accept and flag.** Refusing a truthful log falsifies the record. The flag, not a refusal, is the control; the change order is Family D's tool. A founder word overturns it at implementation review. |
| Similar-expense flag vs refusal (§3) | **Decided in this design: flag, don't refuse.** A second purchase of the same amount from the same vendor is legitimate. The flag gives the reviewer the signal without blocking truthful logging. |
| New `job_materials_used` table vs reusing `job_expenses` (§2.4) | **Decided in this design: new table.** An expense row cannot carry quantity, unit, or an estimate-line link. The cost actual and the quantity actual are complementary records. |
| `field-logged` evidence kind (§5.1) | **Decided in this design: additive kind, coordinator-sequenced.** Reusing `org-record` would let a field log borrow a catalog row's credibility. The extension is one kind + validator entry; implementation states its sequencing with the coordinator. |
| Receipt proves purchase, not correctness (§5.2) | **Decided in this design: receipt presence never upgrades a claim state, and neither does human approval of a shift** — approval is review metadata (§5.2), not a state upgrade. If the founder wants a receipt or an approval to upgrade a claim, that is a stricter evidentiary rule to decide — this design does not invent it. |
| Approved-hours `verified` exception (§5.2) | **Decided in this design: no exception — the `field-logged` cap holds, approved hours stay `unverified`.** An earlier draft of this design made approved hours `verified`; that contradicted the "logged ≠ verified" cap (§1) and was removed after review. Approval is review metadata (reviewer + date in the label, §5.3), never a claim-state upgrade. |
| Photo storage bucket (§6.3) | v1 reuses the `project-files` bucket under the job namespace, same as receipts. If the founder or platform wants a separate photos bucket (lifecycle, retention, access), that is an implementation detail to decide then — the tool takes storage paths either way. |
| Time-shift idempotency column (§3, §7) | Additive migration, no behavior change to existing shifts (null keys stay null). The unique index is partial (only where the key is not null) so existing rows are unaffected. |
| No backend service owns `team_time_*` today (§2.3) | **Risk, not a decision:** the implementation lane creates `app/modules/team-time/service.ts` from scratch. Its contract is fixed here, but the lane must verify the RLS policies and the `approve`/`correct` transitions against the live tables — this design read the migrations and tests, not a running service. |
| Photo-intake match quality (§2.1) | The per-clause parser was built for scope text, not technician shorthand ("11 wins 2nd fl"). Match quality on terse field language is unmeasured until the §10 eval fixtures run. A low match rate degrades gracefully (drafts with `matchConfidence: "none"`), never wrongly — but the founder should see the measured rate before production use. |
