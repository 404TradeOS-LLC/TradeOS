---
status: draft
owner: platform
last_verified: 2026-12-04
source_of_truth: false
---

# Athena office / business tools design (Family F)

## 1. Problem and approved flow

Athena has 22 deterministic tools in `app/modules/athena-tools/`
(costbook 4, dispatcher 5, estimator 5, field 4, office 4). The office
family today can search and summarize customers, create a follow-up task,
and preview a draft invoice — but it cannot draft the message that goes
with a job, chase an overdue invoice, tell the contractor whether a job
made money, or turn an inbound message into a customer record. Those four
gaps are this family's four tools, specified in the Athena tools program
plan (`docs/athena/roadmap/athena-tools-implementation-program.md`,
Family F; program plan §3):

| Tool | Kind |
| --- | --- |
| Customer message/email draft from job state | Draft output only — NEVER sends |
| Overdue-invoice follow-up draft | Draft output only — NEVER sends |
| Job profitability report | READ-ONLY |
| Lead intake from a message | STATE-CHANGING (creates a customer record) |

**The boundary that shapes this whole design.** No Athena tool sends
email or messages today, and none of these four changes that. The A12
rollout plan states it as an explicit exclusion — "autonomous customer
communication" — and the program plan repeats it for this family:
sending stays human-gated. The two draft tools therefore produce text a
contractor reviews, edits, and sends through the existing human channels.
They are designed so that the non-send boundary is structural, not a
promise: their dependency sets are narrowed to read-only services, the
way `prepare-invoice` narrows `deps.invoices` to
`Pick<InvoicesService, "listByProject">` so no write method is even
reachable (§3). A draft tool with no mail or messaging dependency cannot
send, whatever the model asks it to do.

**Approved flow** — the contractor asks Athena about a job, an overdue
invoice, or an inbound message → the tool reads the org-scoped record
through the existing domain service → it returns a draft (or a report, or
a created customer) whose every fact is an admitted claim from that
record → the contractor reviews the draft in chat and sends it
themselves, or acts on the report, or follows up the new lead. Nothing
is sent, finalized, invoiced, marked paid, or deleted by any of these
tools (§9).

**Risk posture, stated up front.** All four tools are `risk: "low"`,
like all 22 existing tools. No tool in this design is medium or high
risk, so this design proposes **no** medium/high-risk tool and triggers
no founder review under the program plan's approval-gap rule (§2 of the
program plan: registration of a medium/high-risk tool needs founder
review). The lead-intake tool is state-changing but low-risk: it creates
one CRM record through an existing service method, reversible by the
existing soft-delete, with no money movement and no external send (§7).
The approval gap the program plan names — as long as every tool stays
low-risk the approval machinery can never engage — is therefore
**preserved, not closed, by this design**, and is recorded as an open
item in §12 rather than silently fixed here.

## 2. Tool surface

All four tools follow the established pattern in
`app/modules/athena-tools/office/`: a `defineTool` factory taking its
application-service dependencies explicitly (never a global locator),
a Zod input schema, `owner: "athena-tools-office"`, `timeoutMs: 5_000`,
telemetry `{ traceId, executionId }`, and deterministic errors (a thrown
`ApiError` propagates as-is; expected domain cases are named tool errors,
never guesses — §2 of each tool below). Registration goes in the
coordinator-owned registry (`app/modules/athena-tools/registry.ts`, §5
of the program plan — this lane does not touch it; the implementation
lane names the registry change and the coordinator sequences it).

| Tool | ID | Permissions | Risk | Confirmation | Idempotency | Compensation |
| --- | --- | --- | --- | --- | --- | --- |
| Draft customer message | `tradeos.athena.tools.office.draft-customer-message` | `crm.read` | low | `always` | `not_supported` | `none` |
| Draft overdue follow-up | `tradeos.athena.tools.office.draft-overdue-follow-up` | `billing.read` | low | `always` | `not_supported` | `none` |
| Job profitability report | `tradeos.athena.tools.office.job-profitability-report` | `billing.read` | low | `never` | `not_supported` | `none` |
| Lead intake | `tradeos.athena.tools.office.intake-lead` | `crm.write` | low | `contextual` | `optional` | `compensating_action` |

**Why these values.** `confirmationPolicy: "always"` on the two draft
tools copies `prepare-invoice` exactly: its output is explicitly a
draft a human must act on through the existing channels, never
auto-sent. The profitability report is a read-only computation, so
`never`, matching `search-customers` / `summarize-customer`. Lead
intake is an in-domain mutation, so `contextual`, matching
`create-follow-up`. Idempotency is `not_supported` for the three
read-only/draft tools (re-running them is harmless — they write
nothing); lead intake is `optional`, matching `create-follow-up`:
keyed dispatches use the action engine's durable, tenant/actor-scoped
receipt, and the optionality preserves callers that omit a key (§5).
Compensation is `none` where nothing is written; lead intake is
`compensating_action`, the soft-delete of the created customer through
the existing `CrmService.removeCustomer` (§5).

**Lane boundary (implementation).** The program plan's Family F lane
boundary line names `app/modules/athena-tools/office/` as a "new dir —
NOT `office/`", which names the same directory twice and is a copy
error in the plan (contrast Family E, which correctly names the new
`field-logging/` beside the existing `field/`). The existing `office/`
already holds the 4 existing office tools. This design therefore
specifies the new implementation directory as
**`app/modules/athena-tools/office-business/`** — a sibling of
`office/`, disjoint from the existing tools and from the sibling design
lanes' directories. If the coordinator prefers a different name, the
implementation PR states it; the requirement is only that it is a new
directory, not `office/`.

**Common input discipline.** Every tool takes org-scoped IDs only
(`z.guid()`), never names or free-text lookups, so a tool call can
never resolve to another org's record: the domain service enforces
`orgId` on every read, and forced RLS is the backstop. Free-text
inputs (`messageText`, contractor-supplied facts) are bounded
(`max(2_000)` for message text, `max(500)` per supplied fact) and are
treated as user-supplied claims, never as record facts (§6). No tool
accepts an amount, a date, a price, or a contact detail except as
contractor-supplied input explicitly labelled as such — and a supplied
value is rendered only as contractor-stated, never as verified (§6).

## 3. Draft contract: the two draft tools and the non-send boundary

Both draft tools share one contract. The differences are only in what
they read and which template slots they fill.

### 3.1 What a draft is

A draft is a **contractor-facing text artifact returned in the tool
result only**. It is not persisted (no new table, no migration, no
note, no task — v1 writes nothing anywhere). The contractor copies it
from chat, edits it, and sends it through the existing human channels.
Not persisting is deliberate: persisting a draft as a customer note or
a project task would turn a read-only tool into a writer and would put
unreviewed text into the customer record. If a later version wants
persisted drafts, that is a separate design with its own write surface
(§12).

A draft result carries:

```ts
DraftResult = {
  draftOnly: true;                 // structural marker: this is not sendable by any tool
  sendable: false;                 // no tool, route, or event in this design sends it
  kind: "customer-message" | "overdue-follow-up";
  subject: string | null;          // email subject line, when kind is email; null for SMS-style messages
  channel: "email" | "sms" | "unspecified";
  body: string;                    // the draft text, slots filled only from admitted claims (§6)
  placeholders: Array<{ slot: string; needed: string }>;  // facts the draft needs that no record supplied
  factsUsed: Array<{ claimId: string; subject: string; value: string }>;  // admitted claims rendered, for the ledger
  warnings: Array<{ code: string; message: string }>;
}
```

### 3.2 `draft-customer-message` — what it reads, what it writes

**Inputs (Zod):**

```ts
{
  jobId: z.guid().optional(),
  projectId: z.guid().optional(),
  kind: z.enum(["status-update", "schedule-notice", "completion", "payment-reminder"]).default("status-update"),
  channel: z.enum(["email", "sms"]).optional(),   // omitted → "unspecified"; the tool never picks a channel for the contractor
  tone: z.enum(["professional", "friendly", "brief"]).default("professional"),
  contractorFacts: z.array(z.object({
    subject: z.string().min(1).max(200),
    value: z.string().min(1).max(500),
  })).max(10).optional(),                          // contractor-supplied facts, user-supplied claims (§6)
}
.refine(input => Boolean(input.jobId || input.projectId), {
  message: "At least one of jobId or projectId is required.",
})
```

**Reads (deps narrowed to read-only methods only):**
`JobsService.getById` (job title, status, scheduled/actual dates,
service address), `CrmService.getCustomer` (customer name, email,
phone), `EstimateEngineService.getById` via the project's latest
finalized estimate only when `kind` is `payment-reminder` (total due —
never for other kinds), and `ProjectTasksService` reads only if the
contractor asks for open items (v1: not read; open items come from
`contractorFacts` if the contractor supplies them — the tool does not
invent a punch list).

**Tone and labels.** Tone changes phrasing only, never facts: the same
admitted claims render in all three tones, and no tone adds a fact,
a promise, or a date the record does not support. The draft is
labelled in the result (`draftOnly: true`, warning code
`athena_draft_only`, message: "Draft only. No message has been sent —
review, edit, and send it yourself."). The body itself carries no
"sent by Athena" claim and no signature the contractor did not supply:
it ends with a `[Your name / company]` placeholder unless the
contractor's company profile supplies a name (read from the existing
company profile, org-record evidence — never invented).

**Job with no contact info (required eval case, §10).** A job whose
customer has neither email nor phone still gets a draft: the draft is
produced, `channel` is `"unspecified"`, and the result carries
`placeholders: [{ slot: "recipient", needed: "customer email or phone
— the customer record has neither" }]` plus warning
`athena_draft_no_contact`. The tool never invents contact details, never
guesses an email from a name, and never refuses on missing contact —
refusing would hide the draft the contractor still needs for an
in-person or mailed message. The missing-contact fact is visible in the
result, not silent.

**Failure modes (deterministic, never guesses):**

| Condition | Outcome |
| --- | --- |
| Neither `jobId` nor `projectId` | Zod validation error (input rejected before any read). |
| Job/project not found (org-scoped) | The service's `ApiError` 404 propagates as-is. |
| Job belongs to another org | 404, never the other org's job (same as `getCustomer` today). |
| `kind: "payment-reminder"` with no finalized estimate | Deterministic tool error `no_finalized_estimate` — the draft is not produced with an invented amount. |
| Contractor fact contradicts the record (e.g. supplied date ≠ scheduled date) | The record wins; the supplied fact is dropped and listed in `warnings` (`athena_fact_conflict`), never silently rendered. |

### 3.3 `draft-overdue-follow-up` — what it reads, what it writes

**Inputs (Zod):**

```ts
{
  invoiceId: z.guid(),
  tone: z.enum(["polite-first", "firm-second", "final-notice"]).default("polite-first"),
  contractorFacts: /* same shape as §3.2, max 10 */ .optional(),
}
```

**Reads:** `InvoicesService.getById` (invoice number, amount,
`dueDate`, `sentAt`, project) plus the existing overdue predicate from
`InvoicesService.listByProject` filters — `due_date IS NOT NULL AND
due_date < now() AND balance_due > 0 AND status NOT IN (voided)` — and
`calculateInvoiceFinancials` for `balanceDue` / `paidAmount`. The
customer and project come from the invoice's project
(`CrmService.getCustomer` via the project, read-only).

**Overdue is a precondition, not a tone.** The tool refuses with a
deterministic error when the invoice is not overdue, so it can never
produce a follow-up that claims an amount is overdue when it is not:

| Condition | Outcome |
| --- | --- |
| Invoice not found | `ApiError` 404 propagates. |
| Invoice not overdue (`balanceDue <= 0`, or `dueDate` null/future) | Tool error `invoice_not_overdue` — no draft is produced. The error names the actual state (`balanceDue`, `dueDate`) so the contractor can see why. |
| Invoice `voided` | Tool error `invoice_voided` — no draft. |
| Invoice `paid` / `partiallyPaid` but `balanceDue > 0` and past due | Draft produced: a partially-paid invoice with a remaining balance past due IS overdue (the existing predicate says so). The draft states the remaining balance, never the original total, and names the amount already paid. |
| Invoice `draft` (never sent) | Tool error `invoice_not_sent` — a follow-up to an invoice the customer never received is a different message; the contractor uses `draft-customer-message` instead. |

**Tone is contractor-chosen, escalation is not automated.** The tool
does not decide which tone fits: the contractor passes `tone`
(default `polite-first`). It does not read prior follow-ups, does not
count how many reminders were sent, and does not escalate on its own —
there is no follow-up history to read in v1, and inventing an
escalation count would fabricate a dunning history. Tone changes
phrasing only: all three tones state the same admitted facts (invoice
number, balance due, due date, days overdue). No tone threatens legal
action, adds a late fee, or promises a payment link: late fees do not
exist in the invoice record, and a payment link the record does not
supply is never rendered — the draft ends with a `[payment link /
instructions]` placeholder unless the contractor supplies payment
instructions as a `contractorFact`.

**Amounts are org-record claims.** Invoice number, balance due, due
date, and days overdue are admitted as `amount` / `date` claims with
evidence kind `org-record` (§6). Days overdue is arithmetic on
`dueDate` and today, computed deterministically by the tool, not by
the model. The draft never states the original invoice total as the
amount owed when a partial payment exists — that would overstate the
debt.

### 3.4 The non-send boundary (both draft tools)

The boundary is enforced four ways, and the implementation PR must
prove all four:

1. **Dependency narrowing.** Each draft tool's deps type is
   `Pick<...>` over read-only service methods only, following
   `prepare-invoice`'s precedent. No mail service, no messaging
   service, no `InvoicesService.send` / `markPaid` / `create`, and no
   delivery-event publisher is in scope. A send is not reachable
   through `deps`.
2. **Result marking.** Every draft result carries `draftOnly: true`
   and `sendable: false`, plus the `athena_draft_only` warning. A
   consumer that treats a draft result as sendable is violating the
   contract, and the marker makes that visible.
3. **No canonical event.** Neither draft tool emits an A8 event
   (there is no "message sent" event to emit — nothing was sent), and
   neither writes a delivery record. The `events` array is `[]`,
   matching `create-follow-up`'s precedent for tools with no canonical
   event.
4. **No send path consumes drafts.** The #1278 send gate governs
   proposal sends; it does not accept draft-tool output as input, and
   this design adds no route, job, or hook that feeds a draft into any
   send path. A draft reaches a customer only when the contractor
   copies it out of chat and sends it themselves. There is no path on
   which producing a draft auto-sends anything.

## 4. Job profitability report (read-only) and the Family E decision

### 4.1 The Family E decision — DECIDED in this design: ship with partial actuals

**Decision: the profitability report ships with partial actuals (time
+ expenses) in v1. It does NOT wait for Family E materials-used
logging to land.**

| Option | Verdict | Rationale |
| --- | --- | --- |
| Ship with partial actuals (time + expenses), completeness-flagged | **Chosen** | The report is useful the day it lands: labor hours and receipted expenses are the two actuals that exist today, and a contractor who can see "estimate $700, labor 11 hrs, expenses $43, materials unknown" makes a better decision than one who sees nothing until a second family lands on an uncommitted date. The partial state is explicit in the result (§4.3), not hidden — a partial report that says it is partial is honest; a missing report is not. |
| Wait for Family E materials-used logging, ship complete actuals | **Rejected** | It gates a read-only report on a state-changing family's schedule, including Family E's open vision question (photo intake) and its own design-then-implement sequence. The report would be blocked indefinitely on work outside this family, and the labor/expense actuals that exist today would stay invisible meanwhile. |

**Consequence, stated plainly.** Until Family E lands, materials
actuals are **expenses-only**: only `JobExpense` rows (receipted,
contractor-paid expenses) count as materials actuals. Materials pulled
from stock, bought on a supplier account without a receipt, or logged
nowhere are not counted, and the report says so. The gross margin the
report computes is therefore an **upper bound** until Family E lands —
it can only fall as more actuals are captured — and the report labels
it as such. A contractor who reads the margin without reading the
completeness flags would overstate the job's profit; the flags exist
precisely so that misreading requires ignoring them (§4.3). When
Family E lands, the implementation adds the materials-used source to
the same aggregation with no input-schema change; the completeness
flag for materials flips from `expenses-only` to `complete` and the
margin stops being an upper bound. That upgrade is a follow-up
implementation task, not a new design (§11).

### 4.2 `job-profitability-report` — what it reads

**Inputs (Zod):**

```ts
{
  jobId: z.guid().optional(),
  projectId: z.guid().optional(),
}
.refine(input => Boolean(input.jobId || input.projectId), {
  message: "At least one of jobId or projectId is required.",
})
```

**Reads (all read-only):**

| Actual / baseline | Source (existing) | What it contributes |
| --- | --- | --- |
| Estimate baseline | The estimate linked to the job's `sourceProposalId` → proposal → estimate; fallback: the project's latest finalized estimate. The result names which baseline was used (`baseline: { estimateId, version, basis: "source-proposal" \| "latest-finalized" }`). If neither exists, deterministic error `no_finalized_estimate` (§4.4). | Estimated labor, materials, subtotal, total price, and the estimate's line structure for the per-line comparison. |
| Labor hours | `team_time_shifts` / `team_time_events` (raw-SQL tables, not Prisma — see `app/tests/team-time-force-rls.integration.ts` for the table names and the forced-RLS posture). Read through the existing Team & Time read path, org-scoped, job-scoped. | Hours worked per job. |
| Labor cost | Hours × hourly cost rate. The rate source is decided here: **the job's estimate labor lines' implied rate is NOT used** (that would compare the estimate against itself). v1 uses the rate from the Team & Time profile where the existing read path supplies one; where no rate is available, labor cost is `unknown` and the report carries hours only (§4.3). No rate is ever invented. | Labor actual cost, or `unknown`. |
| Materials / expenses | `JobExpense` rows for the job (`voidedAt: null` only; voided rows are excluded and counted in `excludedVoidedCount`). | Receipted expense actuals. |
| Materials used (Family E) | **Not in v1.** The slot exists in the result shape (`materialsUsed: null` + completeness flag) and is filled when Family E lands (§4.1). | Nothing in v1 — and the result says so. |
| Invoiced / paid | `InvoicesService.listByProject` + `calculateInvoiceFinancials` (invoiced total, paid total, balance due). | Cash position: what was billed vs collected vs the estimate. |
| Change orders | `ChangeOrder` rows for the project (`status: "approved"` only; drafts are not actuals and are listed separately as `pendingChangeOrders`). | Approved scope changes adjust the baseline total; the report shows both the original and the adjusted baseline. |

**Computation is deterministic.** Every number in the report is
arithmetic on the reads above, performed by the tool (or the shared
formula helpers in `app/modules/estimate-engine/formulas.ts` where one
already exists — e.g. margin — never by the model). The model receives
the computed report and narrates it; it does not compute it. Overhead
and profit percentages come from the estimate record; they are not
re-derived.

### 4.3 Result shape and completeness flags

```ts
ProfitabilityReport = {
  jobId: string;
  projectId: string;
  baseline: { estimateId: string; version: number; basis: "source-proposal" | "latest-finalized";
              estimatedTotal: number; estimatedLabor: number; estimatedMaterials: number;
              approvedChangeOrdersTotal: number; adjustedEstimatedTotal: number };
  actuals: {
    laborHours: number;
    laborCost: number | null;            // null → rate unavailable; see completeness
    expensesTotal: number;               // JobExpense, voided excluded
    materialsUsedTotal: number | null;   // null in v1 (Family E not landed)
    totalCountedActuals: number;         // laborCost (if known) + expensesTotal + materialsUsedTotal (if known)
  };
  margin: {
    grossProfit: number | null;          // null when any actuals category needed for it is unknown
    grossMarginPct: number | null;
    isUpperBound: boolean;               // true until Family E lands (materials partial) — §4.1
  };
  cash: { invoicedTotal: number; paidTotal: number; balanceDue: number };
  completeness: {
    labor: "costed" | "time-only";       // "time-only" when no rate was available
    materials: "expenses-only" | "complete";  // "expenses-only" in v1
    baseline: "source-proposal" | "latest-finalized";
  };
  warnings: Array<{ code: string; message: string }>;  // e.g. athena_profitability_partial_actuals, athena_profitability_labor_time_only
  perLine: Array<{ description: string; estimated: number; actual: number | null; variance: number | null }>;
       // per-line comparison where a line maps to an actuals category; unmapped lines carry actual: null, never a guessed split
}
```

**Rules the shape enforces:**

- A `null` actual is a fact ("this category has no counted actuals"),
  never a zero. Zero would claim the job cost nothing; `null` claims
  only that nothing was counted.
- `grossProfit` / `grossMarginPct` are `null` when labor cost is
  unknown — a margin computed without labor cost would be a fiction.
  The report still shows hours, expenses, and cash position; it just
  refuses to state a profit it cannot compute.
- `isUpperBound: true` whenever `materials` is `expenses-only`: the
  margin can only fall as uncounted materials are captured. The
  warning text says this in plain words.
- Per-line variances are computed only where a line maps cleanly to
  an actuals category (labor lines ↔ labor actuals, materials lines ↔
  expenses). A line that does not map carries `actual: null`. The tool
  never splits a lump actual across lines by proportion — that would
  invent a per-line actual.

### 4.4 Failure modes

| Condition | Outcome |
| --- | --- |
| Neither `jobId` nor `projectId` | Zod validation error. |
| Job/project not found | `ApiError` 404 propagates. |
| No finalized estimate (no source-proposal estimate, no finalized estimate on the project) | Tool error `no_finalized_estimate` — no report. A profitability report with no baseline is a list of costs with nothing to compare against; the tool refuses rather than inventing a baseline from the invoice total. |
| **Job with no actuals (required eval case, §10)** | **Report produced, all actuals zero/`null`, margin `null`.** No actuals is a legitimate state (a job not yet started, or worked with nothing logged). The report states `laborHours: 0`, `expensesTotal: 0`, `laborCost: null`, `materialsUsedTotal: null`, `grossProfit: null`, with warning `athena_profitability_no_actuals` ("No time or expenses have been logged against this job yet — the report compares the estimate against zero counted actuals."). It does NOT refuse: refusing would hide the "nothing logged yet" fact the contractor most needs to see. |
| Team & Time read path unavailable | Tool error `labor_actuals_unavailable` with the report still produced minus labor (labor completeness `unavailable`, margin `null`) — decided: partial report over refusal, because the expense and cash sections are still true. The error is carried as a warning, not a refusal, and the missing section is named. |
| Estimate is stated-total (`pricingBasis: "stated-total"`) | Report produced; baseline lines are owner-stated amounts (§6). The per-line comparison still runs, but the baseline carries warning `athena_profitability_owner_stated_baseline` — the estimate total was the contractor's stated number, not a catalog build-up, so a "variance" against it measures the contractor's own anchor, not a catalog price. |

## 5. Lead intake from a message (state-changing)

### 5.1 What it creates — and what it never creates

**Inputs (Zod):**

```ts
{
  name: z.string().min(1).max(200),                    // the person's name, as stated in the message
  phone: z.string().min(7).max(30).optional(),         // as stated; normalized for dedup (§5.2), stored as given
  email: z.string().email().max(200).optional(),       // as stated; lowercased+trimmed for dedup
  address: z.string().max(500).optional(),             // ONLY if stated in the message
  messageText: z.string().min(1).max(2_000),           // the inbound message, verbatim
  source: z.enum(["messenger", "phone", "sms", "email", "walk-in", "referral", "other"]).default("other"),
  referrer: z.string().max(200).optional(),            // only when source is "referral" and the message names one
  idempotencyKey: z.guid().optional(),                 // keyed dispatches; engine receipt (§2)
}
.refine(input => Boolean(input.phone?.trim() || input.email?.trim()), {
  message: "At least one of phone or email is required — a lead with no way to reach them cannot be followed up.",
})
```

**Creates (v1):** one `Customer` row through the existing
`CrmService.createCustomer` (name, email, phone, address — only the
fields supplied; everything else stays `null`), plus one `CrmService`
note on that customer (`entityType: "customer"`) recording the verbatim
`messageText`, the `source`, and the intake timestamp. That is the
whole write surface. The note is the audit trail: the message that
created the lead is preserved word-for-word on the record it created.

**Never creates in v1:** no project, no estimate, no job, no invoice,
no service address row (an address supplied in the message is stored
on the customer record only — a `ServiceAddress` requires a structured
address the message rarely supplies, and splitting a free-text address
into street/city/state would invent structure), no follow-up task
(the contractor creates one with `create-follow-up` if they want it —
composing the two tools is the contractor's choice, not this tool's
side effect), and no portal access. A lead is a customer record with a
note; turning it into work is a separate human step.

### 5.2 Dedup rules — decided

Dedup runs **before any write**, org-scoped, against non-deleted
customers only (`deletedAt: null` — a soft-deleted customer is not a
match; re-creating them is legitimate).

| Match | Rule | Outcome |
| --- | --- | --- |
| Normalized phone matches an existing customer | Phone normalized by stripping all non-digits and keeping the last 10 digits (US numbers; a leading `1` is dropped, not treated as a different number). | **Duplicate: create nothing.** Deterministic result `duplicate_customer` returning the existing `customerId`, `name`, and which field matched. No note is written to the existing customer in v1 (writing to a record the contractor did not ask to touch would be a silent side effect). |
| Normalized email matches an existing customer | Email normalized by trimming and lowercasing. (No `+tag` stripping and no domain normalization in v1 — `name+tag@x.com` is a different address from `name@x.com` for dedup purposes; over-aggressive normalization would merge distinct people.) | **Duplicate: create nothing.** Same result shape as the phone match. |
| Both phone and email match — to *different* customers | Conflict: the two channels point at two records. | **Refuse with `duplicate_conflict`.** The tool creates nothing and names both existing customers. Merging or picking a winner would invent a customer identity. The contractor resolves it by hand. |
| Same name, no contact match | Names collide; a name is not an identity. | **Create, with warning** `athena_lead_possible_name_match` listing the same-name customers (id + phone/email on file). The contractor sees the possible duplicate and decides; the tool does not refuse on a name alone, because refusing would block every "John Smith" after the first. |
| No match | — | Create the customer + note (§5.1). |

**Normalization is dedup-only.** The stored phone/email are exactly
as supplied (the contractor's spelling is the record); only the
comparison is normalized. Dedup compares within the org only — a
phone that exists in another org is not a match and never leaks the
other org's customer (the lookup is org-scoped before comparison).

### 5.3 What it never invents

- **No invented contact details.** A missing phone stays `null`; a
  missing email stays `null`; a missing address stays `null`. The tool
  never derives an email from a name, never guesses an address from a
  phone's area code, and never fills a field "to complete the record".
- **No invented service need.** The message text is stored verbatim
  in the note; the tool does not summarize it into a scope, does not
  infer a trade, a budget, or a timeline, and does not create a project
  from it. If the message says "my roof leaks", the record says the
  message said "my roof leaks" — it does not become a roofing project.
- **No invented identity.** If the message gives only a first name,
  the customer is created with that first name only. The tool never
  expands it, never attaches a surname from a different record, and
  never merges with a same-name customer (§5.2).
- **No invented consent.** Creating a customer record is not consent
  to be contacted by any particular channel, and the tool records no
  consent flag. Outreach consent is the contractor's separate
  decision, outside this tool.

### 5.4 Failure modes and idempotency

| Condition | Outcome |
| --- | --- |
| No phone and no email | Zod validation error (the `.refine` in §5.1). |
| Name missing/blank | Zod validation error. |
| Phone/email match an existing customer | `duplicate_customer` result — **not an error**: the tool succeeded at its real job (tell the contractor this person already exists) without writing. The result shape is `{ duplicate: true, customerId, matchedOn: "phone" \| "email" }`. |
| Phone and email match different customers | Tool error `duplicate_conflict`, naming both customers. |
| `CrmService.createCustomer` fails (e.g. DB error) | The error propagates; nothing is half-created — the note is written only after the customer row exists, in the same service transaction where `CrmService` supports it; if the note write fails after the customer is created, the compensation is the soft-delete of the created customer (§2, `compensating_action`). |
| Retried with the same `idempotencyKey` | The action engine's durable receipt replays the original result (existing customer id or duplicate result) instead of creating a second customer — the `optional` idempotency posture from `create-follow-up` (§2). A retry with no key may create a second customer; that is why the key exists, and the contractor-facing guidance is to always pass one. |

## 6. Evidence kinds and Truth Protocol treatment

**Destination: `contractor-chat`.** All four tools produce
contractor-facing output — drafts the contractor reads, a report the
contractor reads, a customer record the contractor owns. None produces
a customer-facing document, so none is verified for the
`customer-estimate` destination. The kernel's verifier already
supports `contractor-chat`; this design adds no new destination and no
new claim state.

**Evidence kinds (existing, reused — no new kind in v1):**

| Fact in these tools | Evidence kind | Claim state |
| --- | --- | --- |
| Job status, scheduled/actual dates, service address | `org-record` (job row) | `verified` when the row is the org's own record with a date; a status with no date is still `verified` as a record fact, not a dated claim |
| Customer name, email, phone, address | `org-record` (customer row) | `verified` |
| Invoice number, balance due, due date, paid amount | `org-record` (invoice row + `calculateInvoiceFinancials`) | `verified`; days overdue is derived arithmetic, not a separate claim |
| Estimate lines, totals, overhead/profit pct | `org-record` (estimate row) — capped at `unverified` when the estimate's `pricingBasis` is `stated-total` (owner-stated amounts, §4.4) or when a line's catalog provenance is `knowledge-reference` (D2 label "reference data, confirm before quoting") | Per the existing `deriveClaimState` rules; the report renders the label, it does not hide the number |
| Labor hours, expense amounts | `org-record` (team_time rows / `JobExpense` rows) | `verified` as record facts |
| Contractor-supplied facts (`contractorFacts`, message text) | `user-supplied` | Passes in `contractor-chat` as the contractor's own words (the existing user-supplied rule); never `verified` as a record fact |
| Anything with no admitted claim | — | **No claim → not rendered as fact.** Rendered as a `[NEEDS: ...]` placeholder in a draft, or `null` in the report (§4.3). The existing Gate 1 rule (no claim → refuse the assertion) applies at render time: the draft simply does not assert it. |

**Drafts are contractor-facing, never customer-sendable without
review — tie into the #1278 send-path gate.** The #1278 gate enforces
D2 at the proposal-send boundary: unverified amounts never appear in a
customer-facing draft without review. These tools sit upstream of that
boundary and must not become a way around it:

- A draft tool's output is a `contractor-chat` artifact. It is never
  fed into a proposal, an estimate, or a send path by any tool, route,
  or event in this design (§3.4). If a contractor pastes draft text
  into a proposal, the #1278 gate verifies the proposal's amounts from
  the record at send time — the pasted text confers no provenance.
- Amounts in a draft carry their claim state in the result
  (`factsUsed` with `claimId`s, §3.1), so a later reader can see which
  numbers were verified record facts and which were contractor-stated.
  A draft that states an owner-stated estimate total renders it with
  the owner-stated label in the contractor-facing text, the same way
  the chat renderer labels it — the contractor sees the label before
  deciding to send anything.
- The profitability report's margin is a computed contractor-facing
  number, not a customer-facing price. It is never written into an
  estimate or a proposal by this tool. If a contractor copies a margin
  into a customer document, that copy is their act, verified (or
  refused) by the #1278 gate at send time from the record — not from
  this report.
- **Unsupported-assertion rule (AIE-011 §5 discipline, applied
  here).** A draft sentence that asserts a fact with no admitted claim
  — a date, an amount, a promise, a scope item — is withheld and
  replaced by a placeholder, and the placeholder is listed in the
  result. The draft never renders an invented fact to fill a gap in
  the template. This is the same fail-closed posture as the document
  -assertion scan: no admitted claim, no asserted sentence.

**No new evidence kind is needed in v1.** The four tools' facts are
all org records or contractor-supplied words, both of which the
existing kinds cover. If a later version drafts from document evidence
(AIE-011 passages), that version adds the document kind then — this
design does not pre-add it.

## 7. Authorization per tool

Authorization follows the established A4 posture: the tool's
`permissions` array declares the domain permission, and the domain
service enforces the real authorization (role checks, org scoping, RLS)
— the same split as `field.update-job-status`, whose `permissions` is
`[]` because `JobsService`'s own `assertFieldWorker` /
`assertManager` is the real authorization layer.

| Tool | Permissions | Who can run it | Service-level enforcement |
| --- | --- | --- | --- |
| Draft customer message | `crm.read` | Any staff role with CRM read (owner, admin, dispatcher, technician — per A4; technicians hold `notes.write` among mutating permissions today, and this tool mutates nothing) | `JobsService.getById` / `CrmService.getCustomer` org-scoped reads; a technician drafting about a job they are not assigned to still reads only their own org's records — cross-org is impossible, cross-job within the org is the same visibility the dispatcher tools already grant. |
| Draft overdue follow-up | `billing.read` | Staff with billing read | `InvoicesService.getById` org-scoped; invoice financials are org data, never another org's. **Note:** `prepare-invoice` declares `billing.write` for a read-only compose; this tool declares `billing.read` because it reads only. The inconsistency is recorded here so the implementation lane reconciles the two (either this tool follows the precedent or `prepare-invoice` is corrected — an implementation decision, not a behavior change). |
| Job profitability report | `billing.read` | Staff with billing read | Estimate, invoice, expense, and Team & Time reads are all org-scoped; labor rates come from the org's own Team & Time profiles, never another org's. |
| Lead intake | `crm.write` | Staff with CRM write (owner, admin, dispatcher — **not** technicians, matching `create-follow-up`'s `crm.write` posture) | `CrmService.createCustomer` org-scoped create; the created customer belongs to the caller's org by construction (`orgId` from the execution context, never from input). |

**Decision identity binding.** Every tool execution binds the acting
user (`execution.actor.id`) in the telemetry and, for lead intake, as
the note author — the same binding the existing tools carry. No tool
acts as another user, and no tool accepts an actor override in input.

**Approval.** All four tools are `risk: "low"`, so the approval path
never engages for any of them — the same as all 22 existing tools.
This is the approval gap the program plan names (§1): it is preserved
here, flagged explicitly, and recorded as an open item in §12. If a
future version of any of these tools gains a medium/high-risk behavior
(e.g. auto-sending a draft, auto-creating a project from a lead), that
version is a new design with founder review before registration — it
is not a quiet risk bump in an implementation PR.

## 8. Components and data shape

**Decision: four tool factories in the new
`app/modules/athena-tools/office-business/` directory (§2), each
following the existing office-tool file pattern (`*.tool.ts`, factory
+ Zod schema + `Pick<>`-narrowed deps). No migration, no schema
change, no new claim state, no new evidence kind, no shared-file
change in v1.**

| Component | Role in this design |
| --- | --- |
| `office-business/draftCustomerMessage.tool.ts` (new) | §3.2. Deps: `Pick<JobsService, "getById">`, `Pick<CrmService, "getCustomer">`, `Pick<EstimateEngineService, "getById">` (payment-reminder only). No mail/messaging dep exists in its deps type. |
| `office-business/draftOverdueFollowUp.tool.ts` (new) | §3.3. Deps: `Pick<InvoicesService, "getById" \| "listByProject">`, `Pick<CrmService, "getCustomer">`. Reuses the existing overdue predicate and `calculateInvoiceFinancials`; no `send`/`markPaid`/`create` method in scope. |
| `office-business/jobProfitabilityReport.tool.ts` (new) | §4. Deps: `Pick<EstimateEngineService, "getById">`, `Pick<InvoicesService, "listByProject">`, `Pick<JobsService, "getById">`, plus the existing Team & Time read path and a `JobExpense` read (through the existing expenses service — implementation names it; no new data access is invented here). Pure computation over reads. |
| `office-business/intakeLead.tool.ts` (new) | §5. Deps: `Pick<CrmService, "createCustomer" \| "createNote" \| "listCustomers" \| "removeCustomer">` (the last only as the compensation action). Dedup via `listCustomers` with the normalized phone/email query, bounded. |
| `athena-tools/registry.ts` (coordinator-owned, §5 of the program plan) | Registration of the four factories. This lane does not edit it; the implementation lane states the registration change and the coordinator sequences it against the sibling families. |
| `athena-kernel/truthprotocol.ts` (coordinator-owned) | **Read-only for this design.** No decision-table change: `contractor-chat` already admits `org-record` and `user-supplied` claims, and the no-claim → placeholder rule is the existing Gate 1 posture applied at render time. If implementation finds a verifier gap (e.g. a draft sentence that cannot be bound to an admitted claim), it files it as a follow-up — it does not extend the decision table in the implementation PR. |
| `athena-eval/` (coordinator-owned) | New fixtures per §10, added by the implementation lane. The existing floors stay intact (retrieval micro-F1 1.0, estimate accuracy 1.0, aggregate 1.0; floors F1 1.0 / accuracy 0.875 / aggregate 0.9375). |
| `estimate-engine/formulas.ts` (coordinator-owned) | Reuse where a helper already exists (margin); no change in v1. If the report needs a helper that does not exist, the implementation lane asks the coordinator — it does not edit the shared file unilaterally. |
| Existing services (`crm`, `invoices`, `jobs`, `estimate-engine`, `project-tasks`, Team & Time reads) | **Read-only, except `CrmService.createCustomer` / `createNote` / `removeCustomer` for lead intake.** No service method is added or changed in v1. The profitability report's Team & Time read goes through the existing read path; if that path has no server-side reader the implementation lane can reuse, the lane reports it as a blocker instead of inventing direct table access. |

**Data shapes.** The draft result shape is in §3.1, the
profitability report in §4.3, and the lead-intake result below. No
shape requires a migration: drafts and reports are returned, not
stored; the only persisted rows are the customer + note that lead
intake creates through existing tables.

```ts
LeadIntakeResult =
  | { duplicate: false; customerId: string; noteId: string;
      warnings: Array<{ code: string; message: string }> }   // created; warnings may carry athena_lead_possible_name_match
  | { duplicate: true; customerId: string; matchedOn: "phone" | "email";
      warnings: [] }                                          // existing customer; nothing written (§5.2)
```

## 9. Limits: what the tools do NOT do

These tools explicitly do NOT:

- Send, schedule, or queue any email, SMS, Messenger message, or
  other customer communication. There is no send path in this design
  at all (§3.4). A draft that reaches a customer got there because a
  human sent it.
- Create, send, edit, void, or mark paid any invoice. The overdue
  draft reads the invoice; `prepare-invoice` already owns the
  preview; the human owns the invoice.
- Create or change estimates, proposals, jobs, contracts, payments,
  or customer financial records. The profitability report reads them;
  lead intake creates a customer record and a note only.
- Reprice, overwrite, or consult catalog prices. The profitability
  report reads the estimate as recorded; it never re-prices a line and
  never writes to Costbook tables.
- Invent a price, a date, a contact detail, a scope item, a promise,
  or a review attestation. Every rendered fact is an admitted claim
  (§6); everything else is a placeholder or `null`.
- Persist drafts. Drafts live in the tool result only (§3.1). There
  is no draft store to clean up, migrate, or secure in v1.
- Decide escalation, dunning cadence, or tone for the contractor. The
  contractor picks the tone; the tool does not count prior reminders
  and does not escalate.
- Merge, deduplicate by hand, or delete customers. Dedup refuses or
  warns (§5.2); merging two customer records is a human decision with
  its own design.
- Change the Truth Protocol decision table, the tool registry, the
  eval harness, or the shared formula helpers. Those are
  coordinator-owned (§8); this design's implementation lane touches
  only its own new directory plus the fixtures §10 names.
- Create empty drafts, customers, or reports on failure. A refusal
  writes nothing (lead intake's `duplicate_conflict` and the draft
  tools' precondition errors create no rows and no drafts).

## 10. Verification and acceptance

**Eval (new fixtures in `app/modules/athena-eval/`, run via
`npm run athena:eval` — existing floors intact):**

| Fixture | Expected outcome |
| --- | --- |
| Status-update draft for a scheduled job with full contact info | Draft produced; body states the scheduled date and job title from org-record claims; `placeholders: []`; `draftOnly: true`, `sendable: false`; warning `athena_draft_only` present. |
| **Draft for a job with no contact info (required case)** | Draft produced; `channel: "unspecified"`; `placeholders` names the missing recipient contact; warning `athena_draft_no_contact`; no invented email/phone anywhere in the body. |
| Completion draft for a completed job | Draft states completion from the job's `completedAt`; no invented next steps; open items appear only if supplied as `contractorFacts`. |
| Payment-reminder draft with no finalized estimate | Tool error `no_finalized_estimate`; no draft, no invented amount. |
| Payment-reminder draft with a partially-paid invoice | Draft states the remaining balance due, never the original total; names the amount already paid. |
| Contractor fact contradicting the record | Record wins; supplied fact dropped, listed in `warnings` as `athena_fact_conflict`. |
| Overdue follow-up for a genuinely overdue invoice | Draft states invoice number, balance due, due date, days overdue (deterministic arithmetic); tone `polite-first` by default. |
| Overdue follow-up for a paid invoice | Tool error `invoice_not_overdue`, naming the actual state. No draft. |
| Overdue follow-up for a draft (never sent) invoice | Tool error `invoice_not_sent`. No draft. |
| Overdue follow-up for a voided invoice | Tool error `invoice_voided`. No draft. |
| Overdue follow-up for a partially-paid, past-due invoice | Draft produced; states remaining balance + amount paid. |
| Profitability report for a job with estimate + time + expenses | Report shows baseline vs counted actuals, margin with `isUpperBound: true`, completeness `{ labor: "costed" \| "time-only", materials: "expenses-only" }`, warning `athena_profitability_partial_actuals`. |
| **Profitability report on a job with no actuals (required case)** | Report produced; `laborHours: 0`, `expensesTotal: 0`, `laborCost: null`, `grossProfit: null`, warning `athena_profitability_no_actuals`. No refusal. |
| Profitability report with no finalized estimate | Tool error `no_finalized_estimate`. No invented baseline. |
| Profitability report, stated-total estimate baseline | Report produced with warning `athena_profitability_owner_stated_baseline`. |
| Profitability report, voided expense excluded | Voided `JobExpense` excluded from `expensesTotal`; `excludedVoidedCount` counts it. |
| **Lead intake for an existing customer (required case)** | `duplicate: true` result with the existing `customerId` and `matchedOn`; no customer created, no note written. |
| Lead intake, phone matches one customer, email another | Tool error `duplicate_conflict`, naming both customers; nothing created. |
| Lead intake, same name, no contact match | Customer created; warning `athena_lead_possible_name_match` lists the same-name customers. |
| Lead intake, no phone and no email | Zod validation error; nothing created. |
| Lead intake, message with address stated | Address stored on the customer record as given; no `ServiceAddress` row created. |
| Lead intake, message with no address | Address stays `null`; nothing invented. |
| Lead intake retry with the same `idempotencyKey` | Original result replayed; no second customer created. |
| Tenant isolation (all four tools) | A job/invoice/customer in another org yields 404 / no match — never the other org's record, price, or contact. Dedup never matches across orgs. |

**Unit / integration tests:**

- Draft tools: dependency narrowing is proven by type — the deps
  type contains no mail/messaging/invoice-write method (a test that
  constructs the tool with a fake deps object lacking those methods
  must compile and pass; adding a send method to deps must fail the
  type check).
- Draft determinism: the same job + same inputs produce the same
  `factsUsed` and the same placeholders (tone changes phrasing, not
  facts).
- Profitability arithmetic: margin, `totalCountedActuals`, and
  per-line variances are computed from fixture reads with exact
  expected values; a `null` actual never becomes a zero in any
  computed field.
- Lead intake: dedup normalization cases (leading `1`, punctuation,
  spacing in phones; case/whitespace in emails); `+tag` emails do
  NOT match; soft-deleted customers do NOT match.
- `npm run test:integration` is Docker-blocked in this VM; CI is the
  backstop for the live-Postgres paths (RLS, Team & Time reads),
  stated in the implementation PR body, never presented as passed
  locally.

**Staging acceptance owed after implementation (before any
production use):**

1. A staging status-update draft for a real job renders the correct
   scheduled date and job title; the draft is visible only in chat —
   no email, SMS, or delivery record exists for it.
2. A staging job with no contact info produces a draft with the
   missing-recipient placeholder and no invented contact.
3. A staging overdue follow-up for a genuinely overdue invoice
   states the correct balance due and days overdue; a paid invoice
   refuses with `invoice_not_overdue`.
4. A staging profitability report for a job with logged time and
   expenses shows the margin flagged as an upper bound with the
   partial-actuals warning; a job with no actuals shows the
   no-actuals warning and a `null` margin.
5. A staging lead intake creates exactly one customer + note from a
   new message; repeating the same message returns the existing
   customer as a duplicate with nothing created.
6. Two-tenant check: a draft/report/intake in one org never reads
   or matches another org's jobs, invoices, or customers.
7. No tool in this family has sent anything: the staging mail /
   messaging outboxes (or their absence) are checked after every
   staging run, and the check is recorded.

## 11. Sequencing

- **Depends on:** the 22 existing tools and their services (all on
  main); the #1278 send-path gate (merged) for the §6 boundary tie-in;
  the existing Team & Time read path for labor actuals (§8 — if no
  reusable server-side reader exists, the implementation lane reports
  it as a blocker rather than inventing direct table access). No
  dependency on Family E (decided §4.1: the report ships with partial
  actuals), on #1280 (AIE-011), or on any sibling design lane.
- **Order:** (1) this design PR (draft, queue owns the merge); (2)
  after design approval, a separate implementation PR behind the
  repository's release controls, in the new
  `app/modules/athena-tools/office-business/` directory; (3) staging
  acceptance (§10); (4) then production use. No implementation code
  belongs in this design PR.
- **Parallel-safe:** the sibling design lanes (scheduling,
  documents, field) write different docs in `docs/athena/roadmap/`
  and own disjoint implementation directories; this lane touches only
  `docs/athena/roadmap/athena-office-tools-design.md`. The takeoff /
  web-search design PRs (#1284, #1282) and the AIE-011 implementation
  (#1280) touch neither the office tools nor this doc — verify
  disjointness at implementation time by re-running the overlap
  search; if a sibling lane lands first, rebase onto main.
- **Follow-up implementation task (no new design):** when Family E
  materials-used logging lands, add its source to the profitability
  aggregation, flip materials completeness to `complete`, and drop
  `isUpperBound` — the input schema does not change (§4.1).
- **Roll back:** remove the four tool factories and their registry
  entries. Drafts and reports are returned, not stored, so there is
  nothing else to unwind; lead-intake customers created before
  rollback keep their records (soft-delete is the per-record remedy,
  not a rollback step).

## 12. Risks and open decisions

| Open decision or risk | Recommendation |
| --- | --- |
| Approval gap preserved (§1, §7) | All four tools are low-risk, so the approval machinery still cannot engage for any tool. That is the program plan's named open item, not something this design closes. **Open founder decision (program-level):** whether any future tool should be medium/high-risk and engage approval — this design proposes none. |
| Profitability ships with partial actuals (§4.1) | **Decided in this design: ship partial, completeness-flagged.** The consequence (margin is an upper bound until Family E lands) is labelled in the result. If Billy wants the report held until materials actuals are complete, that is a founder word overturning §4.1. **Open founder decision.** |
| Labor cost rate source (§4.2) | v1 uses the Team & Time profile rate where the existing read path supplies one; otherwise labor cost is `null` and the report is time-only. If Billy wants a configured org labor-cost rate instead (e.g. a default $/hr in settings), that is a product decision with its own design — this design does not invent a rate setting. **Open founder decision.** |
| Drafts not persisted (§3.1) | v1 returns drafts in the tool result only. If Billy wants drafts saved (as notes, tasks, or a draft store) so they survive the chat, that is a follow-up design with its own write surface — persisting unreviewed text into the customer record needs a decision, not a silent addition. **Open founder decision.** |
| Overdue tone and escalation (§3.3) | v1: contractor picks the tone; no escalation counting, no dunning history. If Billy wants the tool to pick the tone from reminder history, that needs a follow-up history store and a decision about what counts as a reminder. **Open founder decision.** |
| `billing.read` vs `prepare-invoice`'s `billing.write` (§7) | The two read-only billing tools declare different permissions. Reconcile at implementation (one line, no behavior change). **Implementation decision, recorded here.** |
| Lane-boundary directory name (§2) | The program plan's Family F boundary line names the same directory twice; this design specifies `office-business/`. If the coordinator prefers another name, the implementation PR states it. **Coordinator decision.** |
| Lead intake creates a customer, not a lead (§5.1) | There is no Lead model; a lead is a Customer + a note. If Billy wants a distinct lead stage / pipeline (e.g. "new lead" vs "customer"), that is a data-model decision with a migration — explicitly out of v1. **Open founder decision.** |
| Name-only dedup (§5.2) | Same-name customers create with a warning, not a refusal. A stricter rule (refuse on name + partial contact similarity) would block legitimate same-name leads; a looser rule (silent create) would hide possible duplicates. The warning is the middle ground — if Billy wants refusal on name match, that is a founder word. |
| Profitability baseline when the estimate is stated-total (§4.4) | The report runs and labels the baseline owner-stated. The alternative (refuse stated-total baselines) would hide the only profitability view for stated-total jobs like the Crowell $700 punch list. **Decided in this design: run labelled.** |
| Team & Time read path (§8) | The report's labor actuals depend on the existing Team & Time read path. If no reusable server-side reader exists, the implementation lane reports it as a blocker instead of inventing direct table access — the report must not ship with labor silently missing. **Implementation risk, fail-closed.** |
| Drafts as an end-run around the #1278 gate (§6) | A contractor could paste draft text into a proposal. The gate verifies proposal amounts from the record at send time, so pasted text confers no provenance — but a draft's *words* (promises, dates) are not amounts and the gate does not verify them. A draft promise pasted into a proposal is the contractor's words, reviewed by the contractor at send. Recorded as a residual risk, not a design hole. |
