---
status: draft
owner: platform
last_verified: 2026-12-04
source_of_truth: false
---

# Athena Documents family design (Family D)

## 1. Problem and approved flow

Athena has 22 deterministic tools and no document capability: a contractor
cannot ask Athena what a code or regulation actually says, cannot turn a
written scope into a field task list, and cannot create a priced change
order from a chat request. All three gaps are real contractor work — the
Condo #3 punch list (ESTIMATE #5, $700, Dec 3) was scoped in prose, priced
by hand, and will need change orders if the owner adds work — and all three
are currently manual, which is exactly the friction the Athena tools
program exists to remove (program plan
`~/workspace/goals/tradeos-founder-dogfooding-first-beta-launch/hidden_files/athena-tools-program-plan.md`,
Family D).

**Approved flow** — three tools in a new lane directory
`app/modules/athena-tools/documents/`, each a `defineTool` definition in
the existing SDK shape, registered in the coordinator-owned registry
index:

| Tool | Kind | Decision in one line |
| --- | --- | --- |
| `tradeos.athena.tools.documents.code.lookup` | READ-ONLY | Full-text passage search over the AIE-011 document index, with freshness labels and document evidence claims. |
| `tradeos.athena.tools.documents.scope.to-task-list` | READ-ONLY (draft output) | Turns a scope into a draft field task list. **Decided: draft output only in v1 — it writes no tasks** (§3). |
| `tradeos.athena.tools.documents.change-order.create` | STATE-CHANGING | Creates a **draft** priced change order. Never approves, never bills, never touches an invoice or payment (§4). |

**What this design is not.** It is not a second code-reference tool: the
existing `tradeos.athena.tools.costbook.code.references` reads the curated
`codesSource` registry (`app/modules/costbook/codes/service.ts`,
`listCodeReferencesFromDb`) and returns advisory links; it has no passage
text, no freshness clock, and no evidence claims. The code-lookup tool
reads the AIE-011 passage index instead. Both tools stay: registry links
for "what sources exist", passage search for "what does the rule say".
It is not a document editor, a proposal sender, or an invoice writer.
It does not change the Truth Protocol decision table, the tool registry
shape, or any existing tool.

**Production posture.** The founder decided Dec 4 ~06:30 EST that the
production action engine stays ARMED (Branch A). This design therefore
treats the change-order creator as a live production tool from day one:
its risk classification, authorization, and refusal surface are designed
for an armed engine, not for a flag-off world (§9). Staging verification
is still required per lane rules (§10).

## 2. Boundary: where each tool is enforced

**Decision: each tool enforces at its own service boundary, and no tool
reaches past it.**

| Tool | Enforcement boundary | Out of bounds in v1 |
| --- | --- | --- |
| Code lookup | `searchDocuments` / `searchDocumentPassages` in `app/modules/knowledge-runtime/documentSearch.ts` (AIE-011 implementation, draft PR #1280 — **not on main**). The tool is a thin caller: it passes bounded filters, returns passages with their server-computed freshness, and admits document `fact` claims only from returned passages. It never reads `knowledge_document_passage` directly, never calls the HTTP API as a loopback, and never invents a citation. | The curated `codesSource` registry (owned by the existing code-references tool); any document write, import, or approval; any customer-facing draft — code-lookup results are contractor-chat research only (§5). |
| Scope-to-task-list | Deterministic scope-clause parsing (the same clause splitter the stated-total path uses for `scopeText` / stored `simpleScope`) plus `ProjectTasksService` **read** of the project only to confirm it exists. The output is a draft list returned to the contractor. No write call exists in v1, so there is no write boundary to get wrong. | `ProjectTasksService.create` (no call in v1); due-date or assignee invention (§3); any estimate, invoice, or job mutation. |
| Change-order creator | `ChangeOrdersService.create` + `addLineItem` (`app/modules/change-orders/service.ts`), inside that service's existing transaction (advisory lock for `coNumber`, line-item pricing, `recalculate` deriving the total from lines). The tool adds one gate in front of the service: a preview that must match the contractor's stated amount, or the create refuses and writes nothing (§4). | `ChangeOrdersService.approve` / `reject` (human-only, with the `recordDecision` audit event); `InvoicesService` and the `change_order_billings` ledger (billing happens only at invoice creation, via `resolveBillableChangeOrders`); any estimate, proposal, or payment record. |

**Dependency boundary (stated, not hidden).** The code-lookup tool's
entire service layer lives on PR #1280's branch
(`feat/aie-011-document-intelligence`, head `ea683c1f`): the
`knowledge_document_passage` table, the migration, the search service,
the `document` evidence kind in `app/modules/athena-kernel/types.ts`,
and the document-assertion scan in `truthprotocol.ts`. **None of it is
on main.** This design is written against that branch's contract as
read (see §5 for the exact surface), and the implementation lane for the
code-lookup tool **waits for #1280 merged** (§11). The other two tools
do not depend on #1280 and are not blocked by it (§11 sequencing).

**Verification item for implementation.** The design's boundary claim
rests on the change-order service being the only writer of
`change_orders` rows from Athena, and on the code-lookup tool never
touching the database directly. Implementation must re-verify by grep
that no other Athena tool writes change orders, and that the lookup
tool's only document dependency is the #1280 search service. If a
second writer exists, it joins this design's gate or is filed as a
follow-up with a named owner — it must not be left silently ungated.

## 3. Scope-to-task-list builder: read-only draft output

**Decision: v1 returns a draft task list and writes nothing. A write
path is a separate, later design — not a flag flip in this one.**

| Option | Verdict | Rationale |
| --- | --- | --- |
| Read-only draft output (task list returned, contractor applies it) | **Chosen** | Three independent reasons, any one of which is enough. (1) **Invention risk.** Tasks are field work orders: a wrong task sends a person to do the wrong job. The repo's deterministic pattern for model-parsed scope is draft-then-human-review (`applyReviewedDraft`, the stated-total variance gate) — a bulk write from parsed prose breaks that pattern. (2) **No traceability.** `ProjectTask` (`app/prisma/schema.prisma`, `project_tasks`) has no scope-clause linkage — no `sourceKey`, no clause index — so a written task could not be traced back to the clause that produced it. Traceability is a precondition for a write path, and adding the column is a schema change this design does not take. (3) **A single-task write already exists.** `tradeos.athena.tools.office.create-follow-up` (`createFollowUp.tool.ts`, `crm.write`, low, contextual, `draft_only`) creates one task from explicit contractor input. A bulk write from parsed scope is a different risk shape, not an extension of it. |
| State-changing (write tasks via `ProjectTasksService.create`) | **Rejected for v1** | Fails all three reasons above. Revisit only after (a) a clause-linkage field exists on `ProjectTask`, (b) the draft output has measured parse quality on real scopes, and (c) the write path has its own design with an explicit confirmation step. Recorded as a follow-up in §12, not as an open question for the implementation lane to answer by itself. |
| Hybrid (write "obvious" tasks, draft the rest) | **Rejected** | "Obvious" is a judgment the deterministic layer cannot make: the parser cannot know which clauses are safe to auto-apply. A hybrid would silently write some tasks and draft others, with no auditable line between the two. |

**Deterministic parse contract.** The input scope is either pasted
`scopeText` or the project's stored `simpleScope` (the same fallback
the stated-total tool uses). The parser splits the scope into numbered
clauses and proposes one task per clause by default:

- Each draft task carries `clauseIndex` (1-based, the clause it came
  from), `title` (the clause text, trimmed, max 500 chars), a suggested
  `priority` (`high` / `medium` / `low`, derived only from explicit
  clause wording such as "must", "urgent", "before" — default
  `medium`), and optional `notes` (the clause's own qualifiers, e.g.
  owner-supplied materials).
- **Never invented:** no due date (a `dueHint` may carry a relative
  offset only when the clause states one, e.g. "before Friday" —
  otherwise absent, never a guessed calendar date), no assignee (the
  tool has no assignee input; `assignedTo` stays null), no price, no
  duration, no job linkage (`jobId` stays null unless the caller
  supplies one).
- **Fail-closed visibility:** a clause the parser cannot turn into a
  task is listed in `unparsedClauses` with its clause index and text —
  never silently dropped. An empty scope (no stored scope and no pasted
  text) is a deterministic error (`scope_missing`), never an empty list
  presented as a result. A scope over the input bound is a bounded
  error, never a truncation that drops clauses silently.

**Tool surface (v1):**

```ts
// id: tradeos.athena.tools.documents.scope.to-task-list
// permissions: ["crm.read"] — project/scope read, same as the read-only
//   job-context precedent (jobContext.tool.ts). risk: "low".
//   confirmationPolicy: "never". idempotency: "not_supported".
//   compensationPolicy: "none". timeoutMs: 5_000.

ScopeToTaskListInput = {
  projectId: string;            // z.guid(); project must exist in the org
  jobId?: string | null;        // z.guid(); when supplied, draft tasks note it; never creates the job
  scopeText?: string;           // pasted scope; falls back to the project's stored simpleScope
  maxTasks?: number;            // default 25, min 1, max 100; more clauses than maxTasks → deterministic error, never silent truncation
}

ScopeToTaskListData = {
  projectId: string;
  jobId: string | null;
  source: "pasted" | "stored-scope";
  tasks: Array<{
    clauseIndex: number;
    title: string;              // clause text, trimmed, max 500 chars
    priority: "high" | "medium" | "low";
    notes: string | null;       // clause qualifiers only, never invented
    dueHint: string | null;     // relative offset from clause wording only, else null
  }>;
  unparsedClauses: Array<{ clauseIndex: number; text: string }>;
  counts: { clauses: number; tasks: number; unparsed: number };
}
```

**Truth Protocol treatment.** Draft task titles are contractor-facing
suggestions, not asserted amounts, dates, or facts, and they enter no
customer-facing document. v1 admits **no claims** for the task list:
there is nothing to verify, because nothing is asserted as true about
the world — the contractor reviews the draft before any task exists.
If a future apply tool writes tasks, it carries no price claims either;
the write path's design must say so explicitly rather than inheriting
silence from this one.

## 4. Change-order creator with pricing

**Decision: the tool creates a draft priced change order, behind a
preview that must match the contractor's stated amount. It never
approves, never bills, and never touches an invoice.**

### 4.1 What "priced" means, line by line

Each line is priced by exactly one of two routes — the same two pricing routes
`ChangeOrdersService.addLineItem` already implements. The routes are reused;
the create path is not the bare `addLineItem` re-price (see §4.2 — the tool's
create pins the preview's pricing snapshot, because `addLineItem` re-prices
fresh with no stated-amount check):

| Line route | Price source | Evidence / claim treatment |
| --- | --- | --- |
| Catalog-backed (`costItemId` set) | `CostDatabaseService.getUnitCost` for the org's cost item, quantity applied, `round2` — the service's existing behavior. | Catalog amount: resolves like an estimate line (§3 of the send-path design). A `costItemId` in another org resolves to nothing → 404, never the other org's price. |
| Contractor-stated (no `costItemId`) | `description` (required) + `unitCost` (required, ≥ 0) supplied by the contractor. The tool never invents a price. | Contractor-stated amount, evidence kind `owner-stated` — the same treatment as a stated-total line. Labelled "Contractor-stated — confirm before quoting" wherever it is shown to a customer later (the send gate, §7). |

The change order total is **derived, never stated**: `recalculate`
sums `lineCost` over the line items (`round2`). The service already
refuses a negative `amount` at create (400) and prices a positive
amount as a real line item so a later recalculate cannot wipe it to
$0 — the tool relies on that, it does not re-implement it.

### 4.2 Preview before create, and the variance-$0 gate

**Decision: every create runs a preview first, and the preview must
match the contractor's stated amount or the create refuses with the
variance named and writes nothing.** This is the stated-total
variance gate applied to change orders (PR #1276 precedent: refuse to
create when variance ≠ $0).

```
preview = {
  lines: [{ description, quantity, unitOfMeasure, unitCost, lineCost, priceSource: "catalog" | "contractor-stated", costItemId: string | null }],
  total: number,                    // sum of lineCost, round2
  statedAmount: number | null,      // contractor-supplied expected total, when given
  variance: number | null,          // total − statedAmount, when statedAmount is given
  approvedChangeOrders: [{ coNumber, amount, billed, remaining }],  // §4.3 stack
  revisedEstimateTotalIfApproved: number | null  // estimate total + approved COs + this draft, when estimateId is given
}
```

- When the contractor supplies `statedAmount` (the "this change is
  $X" case, e.g. the Crowell punch list's $700 pattern): the create
  proceeds only when `variance === 0`. Otherwise it refuses
  (409, `change_order_variance_nonzero`), names the expected total,
  the priced total, and the per-line amounts, and writes nothing. The
  contractor corrects a line price or the stated amount and retries.
- When no `statedAmount` is supplied: the preview total is the price;
  the create proceeds and returns the preview with the created draft.
  The preview is still returned, so the contractor always sees what
  was priced before anything bills.
- The preview captures a **pricing snapshot**: for each catalog-backed line,
  the `costItemId`, quantity, and the `unitCost` the preview priced (from
  `getUnitCost` at preview time). The snapshot travels with the create call,
  and the create prices from the snapshot — it never re-prices a catalog line
  from the live row. At create time, inside the same service transaction as
  the create + line inserts, each catalog-backed line's current row is
  re-read and compared to the snapshot. Any mismatch (unit cost moved, row
  deleted) refuses the whole create with 409 `change_order_price_moved`,
  naming the line, the preview price, and the current price — and the
  transaction rolls back, so no draft row and no line rows persist. The
  variance-$0 gate is then re-checked on the as-created total inside the
  same transaction before commit, so a price move can neither slip past the
  gate nor leave a half-created draft. This replaces the earlier draft of
  this paragraph, which claimed a fresh re-read at line-add time "catches" a
  moved price: it does the opposite. `ChangeOrdersService.addLineItem` reads
  the catalog row fresh and persists the current unit cost with no check
  against `statedAmount` (`app/modules/change-orders/service.ts`), so a $700
  preview could pass the gate and persist a $715 draft. The implementation
  lane must therefore NOT route tool-created lines through the bare
  `addLineItem` path; it adds a snapshot-checked create path in
  `ChangeOrdersService` (new method or an explicit snapshot parameter on the
  create flow) that performs the re-read-and-compare inside the transaction.
  Explicitly rejected: pricing at the current row and returning an updated
  preview — that persists a draft against a different total than the
  contractor agreed to, which is exactly the failure the variance gate
  exists to prevent.

### 4.3 Pricing against the #1222 billing ledger

**Decision: the tool reads the ledger to show the approved-CO stack
in the preview; it never writes the ledger.** Ledger writes happen
only inside `InvoicesService.create`, atomically with the invoice.

The preview's approved-CO stack is computed with the ledger's own
rule, using the same shared function the invoice service and the New
invoice form use:

- For each **approved** change order on the estimate's project
  (`status === "approved"`, ordered by `coNumber`): `remaining =
  approved amount − billed`, where `billed` is summed over
  `change_order_billings` joined to **non-voided** invoices (void
  releases by exclusion — the rows are kept as history, the amounts
  stop counting). The per-invoice charge rule is the single shared
  rule in `app/domain/changeOrderBilling.ts`:
  `changeOrderPreviewCharge(approvedAmount, remaining, scale)` —
  scale the approved amount by the invoice's progress share, cap at
  the remaining amount, round to cents.
- The stack is **informational in the preview**: it shows the
  contractor what is already approved, what is already billed, and
  what remains — so a new draft is priced with full knowledge of the
  COs already on the job. It does not re-price, re-state, or modify
  any existing change order, approved or draft.
- `revisedEstimateTotalIfApproved` = the estimate's current
  `totalPrice` + Σ approved CO amounts + this draft's total. It is a
  preview number only: it is not written to the estimate, and it does
  not change the estimate's status. An estimate with approved COs
  whose total has already moved is not a variance — the preview shows
  the stack, it does not refuse on it.

**Eval case (required): a change order on an estimate that already
has approved COs** — the fixture seeds an estimate with CO-1 approved
$200 (fully billed on a non-voided invoice) and CO-2 approved $150
($75 billed, $75 remaining), then creates a $100 draft. Expected:
preview names CO-1 (remaining $0) and CO-2 (remaining $75),
`revisedEstimateTotalIfApproved` = estimate total + 200 + 150 + 100,
and no existing CO row changes. A second fixture voids the CO-2
invoice and re-runs the preview: CO-2 remaining returns to $150
(void releases by exclusion).

### 4.4 Tool surface

```ts
// id: tradeos.athena.tools.documents.change-order.create
// permissions: ["billing.write"] — owner/admin/dispatcher/estimator
//   (app/domain/contracts.ts); technician excluded (holds only
//   notes.write among mutating permissions). risk: "low" (§9 — the
//   boundary that keeps it low, and the founder-review trigger if it
//   is reclassified). confirmationPolicy: "never" in v1 — no engine
//   mechanism evaluates this field: `evaluateAthenaToolPolicy`
//   (`app/modules/athena-tool-registry/policy.ts`) decides from
//   permissions + risk only (low → allow, medium/high → approval_required);
//   it never inspects `confirmationPolicy` and never evaluates a priced
//   total. The §4.2 preview is therefore NOT a pre-write acceptance step:
//   it is computed inside the create call and returned with the created
//   draft, so the contractor sees what was priced — the pre-write
//   protections are the server-side variance-$0 gate (§4.2) and the
//   draft-only status, not a human accept. A real pre-write confirmation
//   requires the §12 founder decision (reclassify to `medium` +
//   `confirmationPolicy: "always"`) AND an engine path that presents the
//   preview and waits for acceptance — neither exists in v1, and this
//   design must not claim otherwise (see §9, which already states no
//   human confirmation step exists while every tool stays low-risk).
//   idempotency: "optional" (§8). compensationPolicy:
//   "service_transaction" — create + line items run in the service's
//   existing transaction; a post-create failure deletes the still-draft
//   row (ChangeOrdersService.delete, draft-only). timeoutMs: 10_000.

CreateChangeOrderInput = {
  projectId: string;            // z.guid(); project must exist in the org
  estimateId?: string;          // z.guid(); when given, must belong to the same project + org
  description: string;          // trim, min 1, max 500; the change-order description
  scheduleImpactDays?: number;  // int, min 0; null means no schedule impact claimed
  statedAmount?: number;        // contractor-supplied expected total; variance-$0 gate applies when present
  lines: Array<{               // min 1, max 50
    costItemId?: string;        // z.guid(); catalog-backed route when set
    description?: string;       // required when costItemId is absent
    quantity: number;           // finite, positive
    unitOfMeasure: string;      // trim, min 1, max 10
    unitCost?: number;          // required when costItemId is absent; ≥ 0
  }>;
  idempotencyKey?: string;      // optional client-supplied key (§8)
}

CreateChangeOrderData = {
  id: string;
  projectId: string;
  estimateId: string | null;
  coNumber: number;
  description: string;
  status: "draft";              // always draft from this tool — never approved
  amount: number;               // derived total, round2
  scheduleImpactDays: number | null;
  lines: Array<{ id, costItemId: string | null, description, quantity, unitOfMeasure, unitCost, lineCost, sortOrder }>;
  preview: {                    // the §4.2 snapshot preview, verified equal to the created draft inside the transaction
    total: number;
    statedAmount: number | null;
    variance: number | null;
    approvedChangeOrders: Array<{ coNumber: number; amount: number; billed: number; remaining: number }>;
    revisedEstimateTotalIfApproved: number | null;
  };
  createdAt: string;
}
```

**Failure modes (deterministic errors, never guesses):**

| Condition | Outcome |
| --- | --- |
| Project not found in the org | 404, nothing written |
| `estimateId` belongs to another project or org | 404, nothing written |
| No lines, or a line with neither `costItemId` nor `description`+`unitCost` | 400, nothing written |
| `costItemId` in another org / not found | 404, nothing written, never the other org's price |
| Negative amount anywhere | 400, nothing written |
| `statedAmount` present and variance ≠ $0 | 409 `change_order_variance_nonzero`, names expected vs priced totals and per-line amounts, nothing written |
| Catalog price moved between preview and create (snapshot mismatch) | 409 `change_order_price_moved`, names the line, the preview price, and the current price; nothing written — the create transaction rolls back the draft row and all line rows |
| Catalog price lookup fails (service error) | Deterministic 5xx error, nothing written, no fallback price invented |
| Create succeeds but a post-create step fails | Transaction rolls back; if a draft row somehow persists, the compensating delete removes it (still draft, never approved, never billed) |

## 5. Code/regulation lookup: evidence kind and Truth Protocol

**Decision: the tool returns AIE-011 passages with their server-computed
freshness and admits document `fact` claims only from returned
passages. A citation the tool did not return cannot substantiate a
claim.**

### 5.1 The #1280 service contract this design builds on

Read from `origin/feat/aie-011-document-intelligence`
(`app/modules/knowledge-runtime/documentSearch.ts`, head `ea683c1f`):

- **Input** (`DocumentSearchInput`): bounded `query`; optional
  `trade`, `authorityKind` (`regulation` | `amendment` |
  `ordinance` | `agency-guidance` | `manufacturer-guidance` |
  `other`), `jurisdiction`, `edition`, `product`, `asOf` (ISO date
  the authority must cover, defaults to today); `includeHistorical`
  (explicit research intent: include superseded editions);
  `limit` (max 25, default 10); opaque `cursor`.
- **Output** (`DocumentSearchPage`): `results` of
  `DocumentSearchResult` — `passageId`, `documentId`, `revisionId`,
  `passageOrdinal`, `title`, `publisher`, `canonicalUrl`,
  `sourceLocator`, `snippet` (max 300 chars), `edition`,
  `authorityKind`, `jurisdictionKey`, `applicabilityTags`,
  `tradeTags`, `productKeys`, `publishedOn`, `effectiveFrom`,
  `effectiveTo`, `freshness`, `rank` — plus `nextCursor` and
  `totalAdmitted`.
- **Freshness** (`freshnessForPassage`, design §4): superseded →
  `superseded` regardless of its check clock; current with no recorded
  check → `unverified`, never current; current past its recheck window
  (30 days for codes/ordinances/regulations/amendments, 180 days for
  guides) → `stale` with label "Stale — last verified YYYY-MM-DD"; a
  failed check does not advance the clock. Withdrawn rows are invisible
  to the runtime role; pending/future editions can never substantiate a
  current requirement.
- **Two entry points, one contract:** `searchDocuments` (live Postgres,
  parameterized full-text search, bounded candidate set) and
  `searchDocumentPassages` (pure, over in-memory rows — the eval path).
  Both agree on what is admitted and how it is labelled; rank order
  may differ on close calls (known, measured-later gap — AIE-010
  decides whether paraphrase failures warrant hybrid retrieval).
- **Fact-claim bound:** `DOCUMENT_FACT_MAX_BODY_LENGTH = 500` — the
  claim builder can only quote a passage whose body is a quotable
  rule. Since the Jan 1, 2027 data audit (4,045 of 9,227 passages
  over the bound), a long public-regulation passage
  (regulation/amendment/ordinance/agency-guidance) excerpts to the
  contiguous subsection window covering the query terms
  (`excerptPassageForFact`): an exact substring, locator suffixed
  "(excerpt)", hash recomputed over the excerpt. Manufacturer/other
  guidance is never excerpted and still yields no `fact` claim.
  Fail-closed, by construction.

### 5.2 Evidence kind and claim states

The `document` evidence kind arrives with #1280
(`app/modules/athena-kernel/types.ts` on that branch: `"document" //
AIE-011 admitted document passage; orgId is always null`). On main it
does not exist yet — the implementation lane cannot register this
tool's claims until #1280 merges (§11).

| Passage freshness (server-computed) | Claim treatment |
| --- | --- |
| `current`, documented + fresh + unexpired | `fact` claim, subject = the passage's rendered source identity (e.g. "OSHA 1926.451(g)(1)"), phrase = the extracted rule, canonical form "<Source> — <fact phrase>". `deriveClaimState` needs no document-specific rule: documented + unexpired evidence verifies (Rule 5, per the #1280 `claims.ts`). Evidence carries `sourceId` = `passage_id`, `sourceVersion` = `revision_id`, `sourceHash` = `passage_sha256`, `orgId: null`, `asOfDate` from the underlying dated evidence. |
| `stale` (past recheck window) | Claim re-derives `stale` at response time. In contractor-chat it renders labelled "Stale — last verified YYYY-MM-DD"; it never substantiates a current requirement without re-verification. |
| `superseded` | Excluded from default search. Returned only on explicit `includeHistorical: true`, labelled "Superseded — see applicable edition" with the replacement revision when known. A superseded claim stays out of current-answer evidence; it is resolvable for explicit historical research only. |
| `unverified` (no recorded check / missing material dates) | Claim caps at `unverified`, labelled "Unverified — source date or applicability unavailable". Link for research only. |
| Withdrawn | Invisible to the runtime role; a previously admitted claim re-derives as `unknown` at response time (Truth Protocol rechecks source state at response time). |
| Passage body > 500 chars | Public-regulation passages excerpt to a quotable subsection (exact substring, "(excerpt)" locator); manufacturer/other guidance yields no `fact` claim and is returned for research only. |

### 5.3 Unsupported document assertions

The AIE-011 §5 detection gap is inherited, not re-solved here: the
existing verifier scans named-fact phrases drawn from admitted `fact`
claims, so a draft can assert an unsupported rule — an invented permit
requirement — and still pass. #1280's implementation closes it with
the document-assertion scan in `verifyDraftClaims`: a draft sentence
carrying a document-assertion signal (a code/standard citation pattern
such as "210.52" or "1926.451", or rule language — "requires", "must",
"shall", "prohibited", "minimum", "maximum" — together with a
document-source mention) must bind to an admitted document `fact`
claim with the same source subject and the same phrase
(exact-match-first); otherwise the assertion is recorded as invented,
withheld from the answer, and listed in the refusal text as
unverified, with a clearly labelled reference link offered for
investigation. In `contractor-chat` the rest of the verified draft
still renders.

**Customer-estimate boundary (explicit).** AIE-011 §8 keeps document
evidence off the customer-estimate surface until the send/draft entry
points prove destination-specific Truth Protocol — and the #1278 send
gate verifies **amounts**, not document facts. Therefore **v1: code
lookup results are contractor-chat research only. A document `fact`
claim never enters a customer-facing estimate, proposal, or invoice
draft through this tool.** Enabling document citations in a
customer-facing draft is a separate design with its own founder
decision (§12). The tool's output summary says so in plain language
on every result ("Research only — confirm with the authority having
jurisdiction; not a compliance certification"), matching the existing
code-references tool's disclaimer posture.

### 5.4 Tool surface

```ts
// id: tradeos.athena.tools.documents.code.lookup
// permissions: ["costbook.read"] — matches the AIE-011 API guard
//   (staff authentication + Costbook read authorization); every role
//   holds costbook.read. risk: "low". confirmationPolicy: "never".
//   idempotency: "not_supported" (read-only). compensationPolicy: "none".
//   timeoutMs: 5_000. requiredFeatureFlags: none in v1 — the tool is
//   inert until #1280's service exists; registration waits for #1280
//   (§11), it does not ship behind a flag that could arm it early.

CodeLookupInput = {
  query: string;                // trim, min 1, max 500; the question or citation to look up
  jurisdiction?: string;        // e.g. "IN", "IN-VIGO"; default "IN" — the indexed corpus is Indiana / Terre Haute / Vigo County + OSHA
  trade?: string;               // e.g. "electrical", "roofing"; bounds the search, never confers access
  authorityKind?: "regulation" | "amendment" | "ordinance" | "agency-guidance" | "manufacturer-guidance" | "other";
  edition?: string;             // e.g. "2023 NEC"; an edition that does not match returns no match, never a neighbouring edition silently
  asOf?: string;                // ISO date the authority must cover; defaults to today
  includeHistorical?: boolean;  // default false; true admits superseded editions, labelled as such
  limit?: number;               // default 5, min 1, max 10
}

CodeLookupData = {
  query: string;
  jurisdiction: string;
  asOf: string;
  coverage: "matched" | "no-match" | "incomplete-coverage" | "unavailable";
  results: Array<{
    passageId: string;
    documentId: string;
    revisionId: string;
    title: string;
    publisher: string;
    canonicalUrl: string;
    sourceLocator: string;      // exact page / section / table / figure locator
    snippet: string;            // max 300 chars
    edition: string | null;
    authorityKind: string;
    jurisdictionKey: string;
    applicabilityTags: string[];
    freshness: { status: "current" | "stale" | "superseded" | "unverified"; label: string; lastVerified: string | null; supersededByRevisionId: string | null };
    claimAdmitted: boolean;     // false when body > 500 chars or freshness is not current
  }>;
  totalAdmitted: number;
  nextCursor: string | null;
  disclaimer: string;           // research-only wording, always present
}
```

**Failure modes (deterministic, never guesses):**

| Condition | Outcome |
| --- | --- |
| No passage matches | `coverage: "no-match"`, empty results, warning `athena_documents_code_no_match` — "No indexed passage matched. Consult the authority directly." Never a synthesized answer. |
| Jurisdiction / product coverage incomplete | `coverage: "incomplete-coverage"`, warning naming the gap; returned passages are still labelled with their own jurisdictions — a state-only citation never implies local coverage. |
| Search service unavailable | Deterministic error `athena_documents_search_unavailable`, no partial or cached answer presented as current. A failed check does not advance any freshness clock. |
| `includeHistorical: false` and only superseded passages match | `no-match` with a warning that a superseded edition exists and how to request it explicitly. The superseded text is not returned by default. |
| Query names a withdrawn passage | Invisible — treated as no-match. Withdrawal is never announced by returning the text. |
| Conflicting authorities (overlapping, both verified) | Both verified locators exposed, no winner selected by text rank (AIE-011 §4). The summary names the conflict. |

## 6. Derived totals and cross-tool rules

- **Change-order totals are derived, never asserted.** The draft total
  is `recalculate`'s sum over line items; the preview total is the
  same sum. Overhead, markup, and tax are arithmetic on the lines, not
  separate claims — they ride the total's derived state, exactly as
  the send-path design treats estimate totals.
- **The revised-estimate total is a preview number.** It is computed,
  shown, and never written. It does not change the estimate's status,
  total, or lines, and it is not a claim.
- **No tool derives a customer-facing amount.** Code lookup returns
  no amounts. The task list returns no amounts. The change-order
  creator returns draft amounts that reach a customer only through
  the existing human flows: a human approves the CO, a human creates
  the invoice (where the ledger bills it), and a proposal send passes
  the #1278 gate, which rebuilds claims from the estimate record at
  send time. There is no Athena path from a draft change order to a
  customer document.
- **Catalog drift.** A catalog-backed CO line is priced from the
  preview's pricing snapshot (§4.2), never re-priced from the live
  row at create time. If the catalog price moved between the preview
  and the create, the create refuses with 409
  `change_order_price_moved` and writes nothing — the transaction
  rolls back the draft. The tool never silently re-prices a drifted
  line at the current row, and never silently converts a drifted
  price into a contractor-stated price: the `priceSource` on each
  returned line says which route priced it, and on a refusal there
  is no created draft to return a preview for.

## 7. Unifying with existing tools and gates

**Decision: no existing tool is replaced, extended, or duplicated.
The three new tools reuse existing services and gates unchanged.**

| Existing surface | Relationship |
| --- | --- |
| `tradeos.athena.tools.costbook.code.references` (curated registry) | **Stays.** Different source (registry rows vs passage index), different output (advisory links vs citable passages with freshness). The router may offer either; neither tool calls the other. |
| `tradeos.athena.tools.estimator.create-stated-total-estimate` | **Precedent reused.** The variance-$0 gate, the contractor-stated (`owner-stated`) evidence treatment, and the draft-only posture are copied, not re-invented. The CO creator is the change-order analogue of that tool. |
| `tradeos.athena.tools.office.create-follow-up` | **Boundary kept.** Single explicit task creation stays there. The scope-to-task-list tool does not call it in a loop (that would be a bulk write through a single-task door) and does not duplicate it. |
| `ChangeOrdersService` approve / reject | **Untouched.** Human-only, with the `recordDecision` audit event. No tool approves a change order in v1 — approval is the founder-visible decision point for money movement, and this design does not move it. |
| #1278 unified send gate (`assertSendGate`) | **The customer backstop.** When a proposal built from an estimate with approved COs is sent, the gate rebuilds amount claims from the estimate record. Catalog-priced CO lines that flowed into the estimate resolve as catalog amounts; contractor-stated CO lines resolve as contractor-stated. The gate needs no change for this family: it already handles per-line basis. |
| #1222 billing ledger (`changeOrderPreviewCharge`) | **Reused, not re-implemented.** The preview's approved-CO stack uses the same shared function as the invoice service and the New invoice form, so the preview can never drift from the saved invoice line. |
| Truth Protocol (`truthprotocol.ts`) | **No decision-table change in this design.** Code lookup reuses the #1280 document evidence kind + document-assertion scan; the task list admits no claims; the CO creator's amounts are catalog or contractor-stated, both already handled. If #1280's scan needs a wording change for the tool's output shape, that change lands in #1280's implementation PR, not here. |

**Registration (coordinator-owned).** The three tools are registered
in `app/modules/athena-tools/registry.ts` — the shared registry index
the program plan (§5) reserves to the coordinator. The implementation
PR adds the three factories with explicit constructor-injected deps
(`searchDocuments` service, `ProjectTasksService` read, `ChangeOrdersService`
+ `CostDatabaseService`) and no other registry change. The new tool
category `documents` (§8) is the one shared-type touch: it lands in
the same implementation PR with coordinator sign-off, sequenced
against the sibling families so no two lanes edit the registry types
concurrently.

## 8. Components and data shape

**Decision: one new lane directory, three tool files, no shared-file
changes in this design. No migration in v1.**

| Component | Role in this path |
| --- | --- |
| `app/modules/athena-tools/documents/codeLookup.tool.ts` (new) | `defineTool` wrapper over `searchDocuments`. Zod input above (§5.4), freshness passthrough, coverage warnings, research-only disclaimer. Depends on #1280 merged. |
| `app/modules/athena-tools/documents/scopeToTaskList.tool.ts` (new) | `defineTool` wrapper over the scope-clause parser + project read. Returns the draft list (§3). No write dependency. |
| `app/modules/athena-tools/documents/changeOrderCreate.tool.ts` (new) | `defineTool` wrapper over `ChangeOrdersService` + preview computation. Variance-$0 gate, approved-CO stack from the ledger rule, draft-only create (§4). |
| `app/modules/knowledge-runtime/documentSearch.ts` (#1280, not on main) | The code-lookup service. Read-only. This design consumes its contract (§5.1); it does not modify it. |
| `app/modules/change-orders/service.ts` (existing, on main) | The CO writer. Reused, plus one additive snapshot-checked create path (§4.2): the tool's create pins the preview snapshot and re-reads-and-compares inside the create transaction. The bare `addLineItem` re-price path is not used for tool-created lines — it reads the catalog row fresh with no stated-amount check and would defeat the variance gate. Advisory lock, `recalculate`, draft-only delete unchanged. |
| `app/domain/changeOrderBilling.ts` (existing, on main) | The single shared preview-charge rule for the approved-CO stack. Reused unchanged. |
| `app/modules/athena-tools/registry.ts` (coordinator-owned) | Registration point for all three tools. Touched only by the implementation PR, with coordinator sequencing (§7). |
| `app/modules/athena-tool-registry/types.ts` (shared) | The closed `athenaToolCategories` union (`system \| estimator \| dispatcher \| office \| field \| costbook \| fixture`) has **no `documents` category today**. v1 adds `"documents"` to that union in the implementation PR, with coordinator sign-off — it is a one-line additive change to a shared type, sequenced so no sibling lane edits the same file concurrently. Fallback if the coordinator declines: register the three tools under `costbook` (code lookup) / `office` (task list, change order) — recorded here so the implementation lane does not stall on the question, but the `documents` category is the decided direction. |
| `app/modules/athena-kernel/truthprotocol.ts` + `claims.ts` (coordinator-owned) | **No change in this design.** Document evidence + the assertion scan arrive with #1280; the other two tools need nothing new. |

**Tool-definition summary (for the implementation lane):**

| Tool | Permissions | Risk | Confirmation | Idempotency | Compensation | Timeout |
| --- | --- | --- | --- | --- | --- | --- |
| code.lookup | `costbook.read` | low | never | not_supported | none | 5,000 ms |
| scope.to-task-list | `crm.read` | low | never | not_supported | none | 5,000 ms |
| change-order.create | `billing.write` | low (§9) | never (v1; pre-write accept is the §12 founder decision) | optional (§8) | service_transaction | 10,000 ms |

**Idempotency (§8 detail).** The change-order creator accepts an
optional `idempotencyKey`. The engine's idempotency store today is
in-memory only (program plan §2), so a retry within a run with the
same key returns the existing draft instead of creating a second CO
number. Cross-run duplicate protection is a **named limitation, not a
silent guarantee**: the `coNumber` advisory lock prevents number
corruption, but two identical creates in separate runs can still
produce two drafts. The durable fix — a nullable `idempotency_key`
column on `change_orders` (unique per project) via migration, or a
durable engine-wide idempotency store — is a coordinator decision
shared across all mutating tools, not this family's to solve alone.
It is recorded in §12; the implementation lane does not invent a
dedupe heuristic (e.g. matching on description + amount), because a
fuzzy dedupe could return the wrong draft.

**Schema change: none in v1.** The code-lookup table and migration
belong to #1280. The task list writes nothing. The CO creator writes
only through the existing `change_orders` / `change_order_line_items`
tables. If the coordinator later approves the idempotency column, that
is a separate migration with its own ADR-009 record.

## 9. Limits: what the tools do NOT do

No tool in this family:

- Sends, finalizes, approves, rejects, invoices, or marks anything
  paid. Approval of a change order stays human
  (`ChangeOrdersService.approve` + audit event). Sending a proposal
  stays human and gated by #1278. **Wiring creates a draft or a
  research answer, not a customer commitment.**
- Creates or changes invoices, payments, contracts, jobs, or customer
  financial records. The CO creator writes draft change orders and
  their line items only; the ledger is read, never written, by this
  family.
- Writes tasks. The scope-to-task-list tool returns a draft list; no
  `ProjectTask` row is created by it in v1.
- Invents a price, a code citation, a task, a date, or an assignee.
  Every amount comes from the catalog row or the contractor's own
  input; every citation comes from a returned passage; every task
  comes from a scope clause; every date comes from the source or the
  contractor.
- Asserts compliance, permit approval, fees, wiring, or footing
  specifications. Code lookup is research only — the existing
  code-references disclaimer posture applies to this tool too.
- Puts document evidence into a customer-facing draft (§5.3).
- Changes the matcher, `deriveClaimState`, the kernel's
  contractor-chat verification, or any existing tool.
- Writes to org Costbook tables, imports documents, or approves a
  manifest. Document ingestion stays with the AIE-011 importer and
  its reviewer gate.

**Risk classification — the approval-gap flag.** All three tools are
classified `low` in this design. That classification is deliberate
and bounded: the two read-only tools cannot mutate anything, and the
change-order creator's low rating rests entirely on the §4 boundary
(draft-only, no approve, no invoice/payment touch, preview-before-
create, variance-$0 gate, no invented amounts). **Flag, per the
program plan's approval-gap rule: the change-order creator is this
family's one money-adjacent tool, and as long as every tool stays
low-risk the approval machinery can never engage — no human
confirmation step exists for any currently registered tool.** If the
founder wants a human confirmation before *any* priced change-order
draft is created, this tool reclassifies to `medium` with
`confirmationPolicy: "always"`, and that registration requires
founder review **before** the tool is registered. The reclassification
is an open founder decision (§12); the implementation lane must not
reclassify on its own, and must not register a medium-risk tool
without that review. §4.4 registers `confirmationPolicy: "never"` in
v1 for exactly this reason: the field is not evaluated by the engine,
so it cannot promise a pre-write accept.

## 10. Verification and acceptance

**Eval (new fixtures in `app/modules/athena-eval/`, run via
`npm run athena:eval` — existing floors intact: retrieval micro-F1
1.0, estimate accuracy 1.0, aggregate 1.0; floors F1 1.0 / accuracy
0.875 / aggregate 0.9375).** Code-lookup fixtures run on the
`searchDocumentPassages` pure path (deterministic fixture corpus, no
database); the live path is covered by #1280's service/API tests.

| Fixture | Expected outcome |
| --- | --- |
| Code lookup: exact section "OSHA 1926.451(g)(1)" | Returns the current passage with locator, freshness `current`, `claimAdmitted: true`. |
| Code lookup: paraphrase "scaffold fall protection 10 feet" | Returns the same passage (AIE-010 decides whether paraphrase failures warrant hybrid retrieval; a miss here is a measured gap, not a silent pass). |
| Code lookup: superseded edition, `includeHistorical: false` | `no-match` + warning that a superseded edition exists. |
| Code lookup: superseded edition, `includeHistorical: true` | Returns the passage labelled "Superseded — see applicable edition" with the replacement revision; `claimAdmitted: false`. |
| Code lookup: withdrawn passage | Invisible — `no-match`. |
| Code lookup: stale passage (past 30-day window, code) | Returns the passage labelled "Stale — last verified YYYY-MM-DD"; claim re-derives `stale`. |
| Code lookup: unverified passage (no `source_checked_at`) | Returns the passage labelled "Unverified — source date or applicability unavailable"; claim caps at `unverified`. |
| Code lookup: wrong jurisdiction (Vigo ordinance asked for another county) | `no-match` or `incomplete-coverage` with the gap named; never a neighbouring jurisdiction's rule presented as local. |
| Code lookup: draft asserts an invented permit rule (AIE-011 §5 worked case) | The admitted scaffold rule renders with its claim tag and citation; the roofing-permit assertion is withheld, listed as unverified in the refusal text, with a labelled reference link. |
| Code lookup: passage body > 500 chars | Returned for research with `claimAdmitted: false`; no `fact` claim is built from it. |
| Task list: Crowell Condo #3 7-item scope (ESTIMATE #5 scope text) | 7 draft tasks, one per clause, `clauseIndex` 1–7, no due dates, no assignees, `unparsedClauses` empty. |
| Task list: scope with one unparseable clause | That clause appears in `unparsedClauses` with its index and text; the other tasks are still returned. |
| Task list: no stored scope and no pasted text | Deterministic `scope_missing` error; no empty list presented as a result. |
| Task list: scope over `maxTasks` | Deterministic bound error; no silent truncation. |
| Change order: priced create on an estimate with no prior COs | Draft created, status `draft`, `coNumber` 1, total = sum of line costs, preview returned with an empty approved-CO stack. |
| Change order: create on an estimate with approved COs (§4.3 fixture) | Preview names CO-1 (remaining $0) and CO-2 (remaining $75); `revisedEstimateTotalIfApproved` = estimate total + 200 + 150 + 100; no existing CO row changes. |
| Change order: same fixture after voiding the CO-2 invoice | Preview shows CO-2 remaining $150 (void releases by exclusion). |
| Change order: `statedAmount` $700, priced lines sum $685 | Refused 409 `change_order_variance_nonzero`, names expected vs priced totals; nothing written; retry after correction succeeds. |
| Change order: catalog price moves between preview and create | Refused 409 `change_order_price_moved`, names the line, the preview price, and the current price; zero `change_orders` rows created. |
| Change order: `costItemId` in another org | 404; nothing written; never the other org's price. |
| Change order: `estimateId` from another project | 404; nothing written. |
| Change order: negative `unitCost` | 400; nothing written. |
| Change order: retry with the same `idempotencyKey` in one run | Same draft returned; no second `coNumber` consumed. |
| Change order: status after create | Always `draft`. No approve/reject call is made; the tool has no code path to them. |

**Unit / integration tests:**

- Preview/create consistency: the preview total always equals the
  created draft's `recalculate`d total (same functions, no drift);
  a snapshot mismatch refuses before any write (transaction rollback,
  zero rows).
- Ledger agreement: the preview's approved-CO stack matches
  `changeOrderPreviewCharge` applied to the same inputs, and matches
  what the New invoice form would show for the same estimate.
- Tenant isolation: every tool call is org-scoped; a code lookup
  returns shared publisher content only (org-less by AIE-011 design,
  never tenant data); a CO create on another org's project 404s.
- The existing change-order service tests and the #1276 stated-total
  tests keep passing — this family reuses those services, it does not
  fork them.
- `npm run test:integration` is Docker-blocked in this VM; CI is the
  backstop for the live-Postgres paths (RLS, ledger), stated in the
  implementation PR body, never presented as passed locally.

**Staging acceptance owed after implementation (before any production use):**

1. A staging code lookup for a current Indiana code returns the
   passage with locator, edition, and freshness `current`; the same
   query with a superseded edition returns no-match by default and
   the labelled superseded passage with `includeHistorical: true`.
2. A staging code lookup for a withdrawn passage returns no-match.
3. A staging scope-to-task-list on the Crowell Condo #3 scope returns
   7 draft tasks and creates zero `ProjectTask` rows.
4. A staging priced change-order create produces a draft with the
   preview total; the draft appears in the project UI as draft CO-1
   (or the next number); no invoice, payment, or ledger row is
   created by it.
5. A staging change order on an estimate with approved COs shows the
   correct remaining stack, and voiding an invoice releases its
   billed amount back into remaining.
6. A staging variance refusal (stated $700, priced $685) writes
   nothing; the retry after correction succeeds with one draft.
7. Two-tenant check: a CO create against another org's project or
   cost item fails; a code lookup returns no tenant data.
8. The production-armed engine check: the three tools execute under
   the armed action engine with the §9 authorization (technician
   cannot create a change order; owner/admin/dispatcher/estimator
   can), and the approval path stays disengaged exactly because all
   three tools are low-risk — the §12 founder decision is still open
   and must not be presented as settled.
9. A staging price-move refusal: a catalog price is changed between
   the preview and the create (or a moved price is seeded) → 409
   `change_order_price_moved`, nothing written, no draft row exists
   for the attempt.

## 11. Sequencing

- **Depends on:** #1280 (AIE-011 implementation, draft, head
  `ea683c1f`) — **for the code-lookup tool only**. The search service,
  the table, the migration, and the `document` evidence kind all
  arrive with it. **The code-lookup implementation lane waits for
  #1280 merged — stated explicitly, not as a footnote.** The
  scope-to-task-list and change-order creator depend only on main
  (change-orders service, ledger, ProjectTask read) and are not
  blocked by #1280.
- **Order:** (1) this design PR (draft, queue owns the merge); (2)
  after design approval, a separate implementation PR behind the
  repository's release controls; (3) staging acceptance (§10); (4)
  then production use. No implementation code belongs in this design
  PR.
- **Split-shipping option (coordinator decision).** If #1280 slips,
  the coordinator may dispatch the implementation lane for the
  task-list + change-order tools first, with the code-lookup tool
  following in the same lane once #1280 merges — or hold the whole
  family until #1280 lands. This design does not decide that; it
  records the dependency precisely enough that either sequencing
  works. The code-lookup tool must not be registered before #1280
  merges under any sequencing.
- **Parallel-safe:** the sibling design lanes (scheduling, field,
  office/business) own different docs and different
  `app/modules/athena-tools/*/` directories; the takeoff/calculators
  design (PR #1284) and web-search design (PR #1282) likewise. This
  design touches only
  `docs/athena/roadmap/athena-documents-design.md`. If main moves
  during this lane, rebase (never merge commits) and re-run
  `docs:check`. The shared files (registry index, `truthprotocol.ts`,
  eval harness, `formulas.ts`, tool-registry types) are
  coordinator-owned — this design proposes one additive line in the
  category union (§8) and no other shared touch.
- **This design is not the Idea's work.** No accepted Idea is
  satisfied by this design alone; it is satisfied by this design +
  its implementation + staging acceptance. Do not mark any program
  item done when this design merges.
- **Roll back:** remove the three tool factories from the registry
  (implementation PR's change). Draft change orders already created
  stay drafts — they were never approved, billed, or invoiced by the
  tool, so there is nothing else to unwind. Code-lookup and
  task-list tools have no persisted state at all.

## 12. Risks and open decisions

| Open decision or risk | Recommendation |
| --- | --- |
| Code-lookup implementation gate (§11) | **Decided in this design: waits for #1280 merged.** Not a founder decision — a dependency fact. The split-shipping question (task-list + CO first, lookup later) is a coordinator decision. |
| Change-order creator risk: low vs medium (§9) | **Open founder decision.** Low rests on the draft-only boundary. If Billy wants a human confirmation before any priced CO draft is created, reclassify to `medium` + `confirmationPolicy: "always"` — and that registration requires founder review before it happens (approval-gap rule). **Flagged explicitly per the program plan.** |
| Document evidence in customer-facing drafts (§5.3) | **Open founder decision (separate design).** v1 keeps document citations in contractor-chat research only. Enabling them in a proposal or estimate draft needs its own design proving the destination-specific Truth Protocol path — #1278's gate covers amounts, not document facts. |
| Scope-to-task-list write path (§3) | **Follow-up, not v1.** Needs a `ProjectTask` clause-linkage field (schema change), measured parse quality on real scopes, and its own design with an explicit confirmation step. Do not let the implementation lane add the write as a convenience. |
| Durable idempotency for the CO creator (§8) | **Coordinator decision.** In-memory only today; the durable fix (nullable `idempotency_key` column or an engine-wide store) is shared across all mutating tools. v1 ships with the named limitation. |
| `documents` tool category (§8) | **Decided: add `"documents"` to the category union** in the implementation PR with coordinator sign-off. Fallback (register under `costbook` / `office`) is recorded so the lane does not stall. |
| Rank-order divergence, live vs pure search (§5.1) | Known gap from #1280: the two entry points agree on admission and labelling but may rank close calls differently. Measured later; AIE-010 decides whether hybrid retrieval is warranted. **Risk, not a decision — report the measurement.** |
| Catalog provenance for CO lines (§4.1) | Catalog-backed CO lines resolve like estimate lines: a row with provenance ≠ `documented` or no `asOfDate` caps at `unverified`. The CO draft is contractor-facing, so this does not refuse the create — but the amounts will need checklist review before any proposal send (#1278). **Risk, not a decision — the send gate is the backstop.** |
| Code corpus coverage (§5.4) | The indexed corpus is Indiana / Terre Haute / Vigo County + OSHA (the two staged archives, 964 + 317 records, counts describe staged archives — not approval counts). Queries outside that coverage return `no-match` / `incomplete-coverage`, never a neighbouring jurisdiction's rule. Expanding the corpus is an importer + reviewer decision, not this family's. |
| Approval of change orders stays human (§7) | **Decided in this design: no tool approves.** If Billy ever wants Athena to approve a draft CO (e.g. under a dollar threshold), that is a new tool with its own risk classification and founder review — it is not a parameter on this tool. |
