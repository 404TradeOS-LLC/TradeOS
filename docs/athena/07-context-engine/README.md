---
status: current
owner: platform
last_verified: 2026-09-28
source_of_truth: true
---

# Volume 7 - Context Engine

The Context Engine builds the shared immutable AI Context for one Athena
request. It gathers facts; it does not implement business logic, choose final
permissions, or mutate records. Tool-execution failures are surfaced by the
action engine, not the Context Engine: domain conflicts return a plain
conflict summary, and context assembly is unchanged.

## Athena organization draft policy

The model-draft policy is read before provider delivery. Context assembly, authorization, evidence verification, and deterministic tool routing keep their existing boundaries.

## Athena deployment configuration

Material intake (2026-12-24, dark, PR #1599) does not assemble Athena context: `POST /api/v1/athena/material-intake/extract` is a bounded extraction call (stored photo or note text in, review-only draft out) gated by `ATHENA_PHOTO_INTAKE_ENABLED` + `ATHENA_MATERIAL_INTAKE_LIVE_EXTRACTION_ENABLED`, reported on capabilities as `transport.photoIntakeEnabled` / `transport.materialIntakeLiveExtractionEnabled`. It gathers no context sections, invokes no tools, and writes no domain records; its only persistence is the generation-run usage ledger entry for a live call.

Chat material-extraction asks (2026-12-31) likewise assemble no context: a read-only extraction request ("extract the materials … create a draft material list") classifies as `draft_response` in both the router and kernel policy classifiers via `app/modules/athena-router/materialExtraction.ts`, instead of being denied as a mutation on the bare "create" verb. Extraction paired with a genuine mutation verb remains a denied mutation; no context section, budget, or provider contract changes.

Deployment draft availability is resolved independently of context assembly. The configuration snapshot contains no context, actor identity, or credential value. The resolved deployment adapter controls delivery of the context already admitted by the kernel. The authenticated capability response exposes draft configuration without assembling context. Context providers continue to apply their existing scope and disclosure rules.

Chat request rate is bounded separately from context assembly: `POST /api/v1/athena/chat` carries a dark per-user rate limiter (`ATHENA_CHAT_RATE_LIMIT_ENABLED`, default off; 30 requests / 5 minutes per `orgId:userId` when enabled) that rejects excess requests with HTTP 429 before any context is assembled. It changes no context section, budget, or provider contract.

Gemini spend estimation is likewise outside context assembly and, since 2027-01-02 (PR #1848), model-aware: `estimateGeminiUsd` in `app/modules/athena-kernel/geminiPricing.ts` prices reported usage at the configured model's Jan 1, 2027 paid-tier rates (default `gemini-3.5-flash-lite` $0.30/$2.50 per 1M input/output tokens; silently-routed `gemini-3.5-flash` priced as billed, `gemini-3.6-flash` at $1.50/$7.50; unknown models fail closed at a $15/$75 guard bound) across the kernel provider, web-research grounding, and the context-free material-intake extraction above. It changes no context section, budget, provider contract, model, or cap value — only the `estimatedUsd` recorded against the existing daily/monthly spend guards, which remains a telemetry estimate, never the bill.

## Required Context Sections

Required means Athena recognizes the section contract, not that every section is
loaded for every request. A1 uses only minimal request context. Business context
providers are activated later by intent, selected scope, permissions, and
freshness policy.

| Section | Purpose |
| --- | --- |
| `request` | Request ID, timestamp, channel, locale, idempotency seed |
| `organization` | Tenant identity, settings summary, policy flags |
| `user` | Authenticated user, role, membership, preferences |
| `permissions` | Current capability grants and denials |
| `workspace` | Current page, selected records, filters, UI state |
| `conversation` | Recent visible messages and conversation state |
| `dashboard` | Owner/dashboard alerts and metrics |
| `weather` | Weather conditions and forecasts relevant to work |
| `calendar` | Availability, appointments, blackout windows |
| `dispatch` | Jobs, assignments, conflicts, technician status |
| `customers` | Customer, address, equipment, agreements, notes |
| `estimates` | Selected estimate scope, status, totals, and bounded estimate context |
| `costbook` | Cost items, assemblies, supplier and regional pricing summaries |
| `knowledgeEngine` | Read-only Knowledge Runtime facts and retrieval metadata, plus admitted document passages (AIE-011) |
| `inventory` | Materials, reservations, order constraints |
| `notifications` | Unread alerts, reminders, follow-up queue |
| `mobile` | Minimized actor-scoped field context for mobile/voice interactions |
| `telemetry` | Correlation IDs, trace IDs, model/tool budget hints |

## Live Today Versus Contract Surface

Athena recognizes the full contract surface above. The live registry includes
first-party customer, estimate, Costbook, dispatch, knowledge-engine, memory,
and A14 mobile-field provider seams. These providers remain bounded by
server-derived organization/user context, permission checks, selected resource
scope, and existing Athena feature flags; merged code does not by itself prove
that Athena is enabled in production.

- minimal request/organization/user/permissions/conversation/telemetry context
  is always available through the kernel;
- `dispatch` and `knowledgeEngine` are live provider-backed sections;
- `customers`, `estimates`, and `costbook` have first-party provider
  implementations available to the live context registry;
- `memory` is a real provider registration seam but remains gated/dormant for
  ordinary runtime use;
- `mobile` is an explicit-only A14 provider for minimized field context;
- `workspace`, `dashboard`, `weather`, `calendar`, `inventory`, and
  `notifications` remain contract-recognized future sections.

## Scope-derived context intents (DES-4 D3, 2026-12-11)

The router classifies message text only and never sees `selectedScope`, so a
job-scoped turn like "Summarize this job" matched no keyword intent, context
assembly was skipped entirely, and the model received bare scope ids with no
job facts — `contextUsed` truthfully reported that no provider ran. The kernel
now derives provider-activating intents from the attached scope
(`scopeDerivedContextIntents` in `app/modules/athena-kernel/service.ts`) and
unions them with the router's requested intents for the assembly gate and the
context telemetry span, and passes them to the assembler separately as
`enrichmentIntents`:

- `selectedScope.jobId` → `dispatch_overview` (dispatch and customer providers);
- `selectedScope.estimateId` → `estimate_review` (estimate, customer, and
  Costbook providers);
- a bare `selectedScope.customerId` (no job or estimate) → `customer_summary`
  (customer provider).

An explicitly selected record scope is therefore itself a context request.
Router/planner classification, tool discovery, provider permission checks, and
RLS scoping are unchanged: scope-derived intents only request assembly, they
grant nothing. A scope whose providers are denied, empty, or failed still
produces no `contextUsed` entries.

Review repair (Codex P2s on PR #1384, 2026-12-11): enrichment must not widen
or displace what the user asked for. A provider activated only by an
enrichment intent is admitted after every provider the message requested
(priority order preserved within each tier), and an empty section
(`itemCount` 0) consumes no slot in the 4-provider aggregate budget — so a
job-scoped price question keeps its requested Knowledge Engine section
instead of losing it to scope-derived dispatch/customer enrichment. The
customer provider also no longer falls back to the org customer directory
(first ten customers' names/emails/phones) for a record-scoped turn that
carries no `customerId` (the dashboard estimate picker supplies only estimate
and project ids); it returns an empty section, and the directory fallback
remains only for unscoped requests. The estimate provider's permission gate
was corrected from `estimates.read` — a permission no role holds, which made
assembly deny it for every actor — to `billing.read`, the permission the
estimator tools require. Regression coverage:
`app/tests/athena-kernel.service.test.ts` (job-scoped grounding plus
full-live-registry estimate-scope and job-scoped-price tests),
`app/tests/athena-context-engine.assembler.test.ts` (enrichment ordering,
empty-section budget), and
`app/tests/athena-context-engine.customer-provider.test.ts` (no directory
fallback for record scopes). Staging proof (DES-4 leg 2 rerun) is owed after
merge and promotion.

## Context used in chat responses

The assembler records an attribution entry only when it admits a provider
section with data and a positive provider-reported `itemCount` into the
request context. Cache hits use the original item count and pass through the
same inclusion budget. Empty, denied, failed, skipped, and omitted sections
produce no entries. The kernel exposes this metadata as `contextUsed` on
generated drafts and successful tool responses. The count describes items in
the assembled context supplied to the tool or draft adapter.

Since AIE-002 (2026-12-01) the Gemini adapter renders the admitted sections
into the model input after the minimal scope block. `contextUsed` is
assembly-level attribution: it lists the sections admitted into the assembled
context, not a guarantee of what the model received. A section can still be
withheld by the renderer's provider aggregate budget. A successful Gemini
draft marks those existing entries with `modelInput: "withheld-budget"`
from the renderer’s admission result. The count still describes assembled
items. The Workspace shows the omission reason in place of the count. Rendering is allowlist-based (only
human-meaningful fields; record ids, organization/user ids, permission
names, and request ids never render) and fail-closed on tenant: the assembler
stamps every section with the requesting `orgId`, and the adapter renders
only sections whose stamp equals that organization — a foreign-tenant or
unstamped section renders nothing. Sections render whole or are skipped
under the provider aggregate budget, never truncated mid-section.

Since AIE-003 Slice 1 (2026-12-02) the kernel also attaches a `claims` set
to the kernel result alongside `contextUsed`. Unlike `contextUsed`, which is
assembly-level attribution, claims are built from the budget-admitted set
only — the kernel applies the renderer's budget decision once, before claim
construction (`selectBudgetAdmittedSections`), so a section withheld by the
renderer budget contributes zero claims. The Costbook provider retains the
reference rows dropped by the #1236 name-dedup as read-only
`competingEvidence` on the section (never rendered); a competing row can
establish a `conflicting` claim for the same material but never authorizes a
model assertion on its own. Since Slice 2 (2026-12-02) the renderer tags
each rendered priced row that has a claim with its claim's state (`formatClaimTag` in
`claims.ts`: `[claim: verified]`, or `[claim: <state> — <one-phrase
reason>]`), from the same budget-admitted claim set the kernel built — a
section withheld by the renderer budget yields no claims and no tags.
Knowledge Engine reference rows now render their reference unit cost with
the tag, and the system prompt carries one additive sentence telling the
model to repeat a number only as shown with its tag and never upgrade an
`unverified` or `stale` claim. Since Slice 3 (2026-12-02, Truth Protocol
gates) a draft is verified before it returns, for the supported assertion forms only (amounts; measurements only when measurement claims are admitted; statuses from the closed lifecycle vocabulary only when status claims are admitted): invented or `conflicting`
values refuse it, `unverified` / `stale` values asserted as certain
downgrade it with the qualifier appended, and the verdict + per-claim
ledger land on the generation record (see the design doc §5). Since the AIE-005 follow-up (2026-12-02) the gate also scans dates (ISO, US slash, and long-form tokens, normalized to the ISO day; subject + field + value binding) and named facts (phrases drawn from the admitted `fact` claims, subject-bound) — an invented date, or a named fact asserted about another subject, refuses the draft. Since the DES-4 leg-2 follow-up (2026-12-11) the tenant's own scoped records are verified-by-record: the estimates section yields `amount` claims for an estimate's rendered total/cost and a job's rendered scheduled start verifies on documented `org-record` evidence dated at fetch time (catalog/KE admission unchanged), with `subjectAliases` (job number, title, "estimate") so a summary naming either binds. In contractor chat an invented assertion now degrades instead of refusing the whole draft — its sentence is withheld and listed as unverified, admitted content is delivered; refusal remains when nothing admitted survives, in `customer-estimate` (D2), and for conflicting/unknown assertions. Claim values are parsed separator-safely (2026-12-11, DES-4 leg-2 residual): in the canonical `<subject> — <value>` form an ISO date is the final component (subject = everything before the last ` — `), while an amount takes the earliest ` — $` boundary whose tail is canonical (empty or ` per <unit>`) — so a job title or material name that itself contains the separator (or, for amounts, an internal newline), or a custom unit containing the separator (`box — $3`), still binds to its admitted claim instead of being skipped and read as invented. Admission is unchanged: only claims built from sections stamped with the requesting organization enter the gate, and a fabricated price or date for the same subject is still withheld. No section builds `fact` claims yet except the document section: since AIE-011 (2026-12-04) the `knowledgeEngine` provider also returns admitted document passages (`documents`, full rows in-process, never over HTTP) and the claim builder admits them as `fact` claims with `"document"` evidence (sourceId = passage_id, sourceVersion = revision_id, sourceHash = passage_sha256, orgId null, expiry from the passage's own recheck clock). Since AIE-006 (2026-12-05, design `docs/athena/roadmap/aie-006-source-authority-registry-design.md`) the Source Authority Registry is the first source for non-document facts — the kernel builds one per reviewed registry entry governing a resolved code/permit reference (`<citation> — <official URL>`, field `sourceAuthority`, `reviewed-registry` evidence) on the code-reference tool path, not from a context section, so registry fact claims ride the result's claim set and not `contextUsed` (no code-references provider section exists to attach them to). Since AIE-020 (2026-12-02) the claim/evidence shapes are catalogued as contract C013 (`docs/athena/contracts/README.md`) and runtime-validated (`assertValidAthenaClaim` / `assertValidEvidenceSource`, `app/modules/athena-kernel/resultValidation.ts`); the kernel validates every claim after `buildClaims` and the plan with `assertValidAthenaPlan` (C004) before any step executes, so a malformed claim or plan fails the request closed instead of shipping an undocumented shape. Since Slice 4 (AIE-005, 2026-12-02) each `contextUsed` entry carries the claims built from its section (`claims: { claimId, state }[]`, attached by the kernel after `buildClaims`; provider-section counts stay, and a section that yielded no claims omits the field), and the gate fails closed on source coverage: an asserted value whose matched claim carries zero evidence sources re-derives as `unknown` and the draft is refused. The D1/D2 decisions the tags depend on

were made by the founder 2026-12-02: 90 days for supplier-influenced
materials, 12 months for labor rates, a dated claim with no `asOfDate`
caps at `unverified`; `unverified` claims are shown labelled "unverified
— reference data, confirm before quoting".

Chat uses the final Truth Protocol ledger to display the distinct matched claims
in a delivered draft by response-time evidence state. The summary excludes
unused context and refused drafts. The existing `contextUsed.claims` field
continues to describe claims at assembly time.

A pricing lookup that also explicitly asks about the caller’s preferences
requests the existing actor-scoped memory context along with Knowledge Engine
and Costbook. A bare “remember” or a recognized mutation keyword in the same
pricing request does not add memory context. The memory provider continues
to use the authenticated organization and requesting actor.

Since the stated-total path (fix-list item 17, part 2, 2026-12-04) the
Truth Protocol also admits a third user-supplied fact kind, `amount`
(beside `measurement` and `date`), with a new evidence kind
`owner-stated`: a contractor-stated total and its per-line amounts are
admitted as `unverified` claims labelled "Contractor-stated — confirm
before quoting", never as verified prices. `buildOwnerStatedFacts`
(`claims.ts`) builds one claim per line amount plus one for the stated
total, bound to their clauses (`estimate:<id>:clause-<n>`), with the
statement date as `asOfDate`; D1 staleness applies (12 months, labor).
In contractor chat an asserted owner-stated amount downgrades the draft
with the qualifier; at the `customer-estimate` destination it refuses
the draft unless the owner-stated gate holds — DES-10-F2 review
checklist complete AND stated-total variance $0 — in which case the
draft passes with a `truth_protocol_owner_stated_label` warning. Since
the send-path implementation (2026-12-04, design PR #1278) that gate is
the unified `assertSendGate`, not the stated-total-only
`assertOwnerStatedSendGate`: `buildSendClaimsForEstimate`
(`app/modules/proposals/sendClaims.ts`) rebuilds the claims from the
stored estimate record at proposal send, offline acceptance, and resend
— catalog lines against the DB catalog (org-scoped; an edited price is
drift and refuses), owner-stated lines via the #1276 rebuild, no-ref
lines and range endpoints + allowances as contractor-stated — and
verifies them against `customer-estimate`, with the `reviewedGate`
exception letting catalog `unverified`/`stale` amounts pass labelled
once the checklist is complete. On pass the verified snapshot
(`SendSnapshot`: lines with per-line labels, total + total label, range
labels, allowances) is frozen into the transition's delivery-event
`metadataJson.verifiedSnapshot`, and the portal + PDF render it instead
of the live rows. A stated
total is also extractable from chat ("Total labor: $700" /
"Contractor total: $700" / "Total: $700", never a bare `$700`) as an
`owner-stated` fact. The extractor pattern is `STATED_TOTAL_PATTERN`
in `claims.ts`.

For “Price check on …” and “What’s … running these days?”, Knowledge Engine
and Costbook search the named subject while the assembly keeps the original
query.

Direct estimate-line removal requests use the change route with no read-context
intents. Questions about a proposed removal can still request estimate and
Costbook context.

Direct permit-filing requests also use the change route with no read-context
intents. Advisory permit questions retain their reviewed-reference route.

The kernel threads the user's message through as the assembly query
(`AthenaContextAssemblyRequest.query`, included in the provider cache key so
one question never reuses another question's rows). The knowledge provider
adds query-matched reference results (`searchCostItems`/`searchAssemblies`)
on top of its stats/trades summary; the costbook provider extracts catalog
search terms from the question and searches the org catalog by name/SKU
(`listMaterialsPage`) instead of returning the first five materials. The router classifier emits the intents that activate those
providers: knowledge questions request `knowledge_lookup` + `costbook_lookup`,
estimate questions request `estimate_review` + `costbook_lookup` (plus
`memory_preferences` when the question also asks about preferences), memory
questions request `memory_preferences` — checked after the mutation match so
"approve this estimate" stays a mutation.

## Context Minimization

The Context Engine defaults to least context. It should pass references,
summaries, and scoped facts instead of full records whenever possible. Providers
must enforce:

- selected customer/project/job/page scope before loading tenant data;
- role, capability, object-level, and denied-field filtering before returning
  data;
- per-section `maxItems`, `maxBytes`, and estimated-token budgets;
- sensitivity classification and redaction before model, telemetry, memory, or
  plugin exposure;
- omission metadata when useful data exists but is withheld by policy, budget,
  or freshness.
- document passages never evict a section's base payload: when admitted
  passages would push a section over the provider aggregate budget, the
  assembler refetches the section without documents and records
  `documents` in `omittedFields` instead of omitting the whole section
  (AIE-011, CodeRabbit round 5 on PR #1280).

High-PII sections such as customers, dispatch, invoices, notifications,
calendar, and memory-backed preferences are lazy and intent-gated by default.
They are not included merely because they exist in the organization.

A14's `mobile` provider is intentionally smaller than normal dispatch/customer
context. It delegates selected-job lookup to `JobsService`, preserving existing
actor scope and RLS. It may expose job identity/status/priority, city/state,
schedule windows, and selected page, while omitting customer email/phone, full
street address, and assignment identity. A missing selected job does not trigger
broad hydration.

## Selected Scope

Every context snapshot includes a selected scope derived from server-trusted UI,
route, conversation, or workflow state. Examples include `customerId`,
`projectId`, `jobId`, `estimateId`, `invoiceId`, and current page. Providers
must treat selected scope as a narrowing constraint, not authorization by
itself. Application services remain responsible for proving the actor can see
the selected record.

The contractor-facing web workspace may send these selected-scope identifiers
through the existing authenticated `POST /api/v1/athena/chat` contract after
client-side shape validation. That browser input is still untrusted narrowing
context: it cannot choose an organization, grant a role or permission, approve
an action, or bypass provider/service object checks. The authenticated
`GET /api/v1/athena/capabilities` route reports only whether the Athena kernel
feature is enabled for navigation gating (configuration-only, mounted before
`databaseSession` since S094, still authenticated); it does not hydrate business context
or widen the Context Engine scope.

The Google Gemini model adapter renders the minimal A1 snapshot into a compact
prompt block — role, selected-scope ids, current page, and safe channel
metadata only; no organization or user ids, no permission list, no
request/telemetry ids — and truncates that block to
`ATHENA_CONTEXT_BUDGET.maxEstimatedTokens` (32,768, at ~4 chars per token). If
truncation would remove a scope id, the call fails closed instead of answering
with silently narrowed context. These budgets are gate-enforced by
`npm run athena:perf` (Volume 12, "Performance budgets — athena:perf"),
which measures the real assembler against the provider aggregate budget
(98,304 bytes / 24,576 estimated tokens / 4 providers) and fails closed
when a budget is exceeded.

## Provider Contract

Context providers implement [C010 Context Provider](../contracts/README.md#c010-context-provider-v100).
Each provider declares owner, freshness, cache key, criticality, permissions,
timeout, and failure behavior.

Providers also declare activation mode:

- `eager_minimal`: safe low-PII metadata needed for nearly every request;
- `lazy_intent`: loaded only after router/planner intent requests it;
- `explicit_only`: loaded only after deterministic policy or user action asks
  for the section.

Provider output follows [C001 AI Context](../contracts/README.md#c001-ai-context-v100)
and includes status, source, sensitivity, freshness evidence, omitted fields,
size limits, and truncation reason where applicable.

## Freshness And Caching

| Freshness | Use |
| --- | --- |
| `live` | Required for approvals, permissions, pricing commits, invoices, contracts |
| `fresh` | Recently loaded and safe for summaries or drafts |
| `stale` | May inform questions but cannot drive consequential writes |
| `unavailable` | Provider failed or was denied; Athena must not fabricate facts |

Context snapshots include provider status and freshness per section. A later
tool execution that needs stronger freshness must revalidate through the
application service or policy layer.

Freshness evidence includes `fetchedAt`, `expiresAt`, `ttlMs`, `cacheHit`,
`sourceVersion` or `sourceHash`, and `revalidatedAt` when a tool strengthens a
snapshot for execution. Cached tenant data must be keyed by organization, actor
or service principal, permission snapshot, provider version, selected scope, and
input. Sensitive sections fail closed rather than using fallback cache unless
the cache key proves the same tenant, actor, scope, and permission snapshot.

## Partial And Degraded Context

Partial context is allowed for low-risk drafting, summaries, and questions when
missing data is named. It is not allowed for final pricing, contracts, invoices,
permission changes, deletion, refunds, or customer-visible legal/commercial
communications.

## Provider Failure Behavior

- Critical provider failure stops planning for dependent actions.
- Non-critical provider failure produces warnings and follow-ups.
- Permission-denied providers disclose only that access is unavailable.
- Timeout uses fallback cache only when freshness policy allows it.
- A provider or request timeout is terminal, not retryable (Fluid PR-3):
  the kernel marks `athena_provider_timeout` / `athena_deadline_exceeded`
  `retryable: false` and the web client offers no "Retry safely" on a 504,
  so a timed-out draft never re-runs context assembly via an invited retry.
  Context assembly itself is unchanged and read-only; the request deadline
  (`ATHENA_REQUEST_DEADLINE_MS`, default 15,000 ms) still bounds context
  gathering plus the provider wait, and the provider fetch is additionally
  capped at the provider deadline (`ATHENA_PROVIDER_DEADLINE_MS`, default
  12,000 ms, raised from 8,000 ms on 2026-12-11 staging evidence) so a hung
  socket cannot outlive the race. Inside that deadline the Gemini adapter
  retries a transient 429/500/502/503/504 or transport failure once when at
  least 2,000 ms would remain after the backoff; a timeout outcome itself is
  never retried, and the upstream status/attempt count are recorded on the
  model telemetry span, never in the client envelope.
- Provider errors are logged with correlation IDs and redacted inputs.
- Provider failures never cause Athena to fabricate facts or silently widen
  scope to find substitute data.

## A12.1 transaction-boundary note

A12.1 does not widen or alter context acquisition. The transactional wrappers for the required canonical business events (the original six, plus `CrewAssigned` for the `assign-crew` tool since 2026-12-14) reuse the same server-derived actor, organization, permissions, and selected resource scope already established before tool/service execution; the Context Engine neither starts those business transactions nor treats event persistence as authorization evidence. Crew assignment state is `org-record` evidence read from the assignment rows; no new context section or provider was added for it. Chat planner discovery for `assign-crew`/`assign-technician` (2026-12-14) likewise adds no context acquisition: the crew/technician and job identifiers come from a deterministic exact parse of the message itself (`app/modules/athena-router/assignRequest.ts`, explicit GUIDs only; "this job" reads the already-validated `selectedScope.jobId`), never from assembled context, provider sections, or model output, and name-based resolution against context records is not wired — an unparseable mutate request stays denied. Stated-total estimate discovery (2026-12-17, §10/#1276) is the same shape: project, total, and numbered line amounts come from a deterministic exact parse of the message (`app/modules/athena-router/statedTotalRequest.ts`; "this project" reads `selectedScope.projectId`), never from assembled context or model output, and variance ≠ $0 discovers nothing. The selected scope still only narrows/requests context; it authorizes nothing, and each discovered tool executes under the same server-derived actor, org, confirmation, and RLS scope as any other tool step, with its own declared permission — `dispatch.manage` for the assignment tools, `billing.write` for create-stated-total-estimate. Fluid PR-4 likewise does not widen context acquisition: on the chat route, context assembly runs inside its own short RLS session opened from the controller's validated actor, so context providers still read only the actor's org-scoped rows under forced RLS; the Context Engine neither starts that session nor treats it as authorization evidence. Fluid PR-5 does not change what context assembly reads or returns — the context telemetry span it emits is now buffered with the kernel's other spans and flushed once in a batch after the response is determined, with the same sanitization; a process crash before the flush loses the span, not the context decision.

## Approval expiry read boundary

Approval list/detail normalization is not Context Engine behavior: the approval service uses the already server-derived organization scope to atomically persist overdue `pending` approvals as `expired` before those reads, without widening context acquisition or authorization.

## Action idempotency boundary

Durable A6 idempotency is also downstream of context assembly. The Context Engine may carry an idempotency seed/reference in request context, but it does not claim or persist action keys. The Action Engine derives the final tool/version-qualified key after planning and policy, while the production idempotency store binds the database claim to the server-derived organization and current RLS actor inside the same scoped transaction as tool execution. Context freshness or model output never grants ownership of an idempotency record. Failure-path completion of that record is best-effort downstream of context assembly too: it cannot replace or mask the dispatch error (for example a domain 409 duplicate assignment), the reservation rolls back with the failed tool transaction, and a same-key retry re-executes and re-derives the failure; success-path completion remains strict. Context assembly neither observes nor alters that outcome.

## S043 security-event boundary

Security-event recording is downstream of context assembly. The Context Engine
does not choose the organization, actor, outcome, or security reason and does
not persist prompts or context payloads. The kernel supplies server-derived
correlation IDs and fixed security metadata to the existing Athena audit store
after permission and security decisions; querying those records remains an
owner/admin, organization-scoped observability concern.

## Generation persistence boundary

S025 persists generation metadata after the kernel provider returns through a
separate application-service seam. Context assembly remains read-only and does
not persist raw prompts, model output, tool arguments, or tool results; review
provenance cannot authorize a business write outside the existing application
services.

The generation-run ledger is also the daily Gemini spend-cap ledger:
`app/modules/athena-kernel/spendCap.ts` sums `AthenaGenerationRun` rows with
status `succeeded` or `failed` (failed rows only when they carry a non-null
`estimatedUsd` — a safety-blocked response still consumed input tokens) for
the current UTC day, per organization, and the kernel pauses real drafts at
`ATHENA_DAILY_SPEND_CAP_USD` (default $1.00). The sum is read through the
`public.athena_org_daily_spend_usd` SECURITY DEFINER function, not a plain
query, because the generation-runs SELECT policy is actor-scoped: a plain
read would give non-admin actors a per-actor budget instead of the org-wide
one. The kernel checks the ledger before generating a draft. Reaching a
positive cap pauses drafts for the current UTC day. A configured zero cap
blocks real drafts after the day rolls over as well. Context assembly stays
read-only.

The Gemini adapter estimates spend from reported usage. The stateless adapter sends no tools. If Gemini omits the candidate and thinking counts, the adapter can derive output from the total minus the prompt count.

The optional monthly guard uses the same scoped spend ledger with UTC calendar-month bounds. Context assembly stays read-only. The provider call continues after the spend lookup transaction has closed.

The personal Memory view reads saved values directly through A7. Opening it requests no context assembly and sends no values to a model.

## S028 boundary

Estimate-to-proposal verification in PR #338 uses the existing authenticated Athena context, permission, and audit/event seams. It does not authorize autonomous AI writes, provider changes, or cross-tenant context expansion.

## A14 channel boundary

The request context may now carry safe interaction metadata for `text`,
`mobile`, or `voice` channels. Channel metadata is descriptive context only and
never a permission grant. Voice availability and voice tool narrowing are
handled outside context assembly. Raw audio is not part of C001 and is not
persisted by the A14 backend contract.

The A14 post-merge correctness repair keeps `mobile` explicit-only in practice:
ordinary `text` requests do not activate or hydrate the mobile provider, while
`mobile` and `voice` requests may request it deliberately. Once assembled, the
same bounded immutable context snapshot is forwarded to downstream tool
execution and the model-provider seam rather than being gathered and then
dropped. These changes do not widen provider authorization, selected scope, or
PII exposure.
## Context identifier validation compatibility

Contextual tool identifiers continue to accept the same UUID-shaped values after the Zod 4 security upgrade, using `z.guid()` rather than the newly stricter UUID validator. This is parser compatibility, not expanded retrieval authority: organization scoping, provider permissions and record-level access still govern context. No provider registration, projection or context policy changes. See `docs/architecture/API_VALIDATION_RUNTIME_UPGRADE.md` for dependency versions, verification and rollback.

## Today routine follow-up recovery (2026-10-27)

The existing `tradeos.athena.tools.office.create-follow-up` tool now advertises
optional action-engine idempotency. Previously its `not_supported` metadata
bypassed reservation even when the Workspace supplied a stable retry key, so
an ambiguous-response retry could create a second task. Keyed calls now reuse
the existing durable receipt scoped by tenant, actor, tool and version, with
canonical validated-input binding. A changed input under the same key fails
closed. Unkeyed legacy callers retain their previous behavior.

This repairs execution recovery for an existing low-risk internal task tool;
it does not send customer messages or grant new permissions. `crm.write`,
resource/service tenant checks, RLS, audits and all approval policies remain
unchanged. High-risk confirmation/resume is still a separate contract; this
change does not turn an approval state into success or resubmit restricted
actions. Action-engine dispatch is required for receipt guarantees; calling
the service or tool handler directly does not provide deduplication.

## Estimator update-estimate result reports the saved unit (2026-12-09)

The `tradeos.athena.tools.estimator.update-estimate` tool is v1.1.0 (additive,
from v1.0.0; draft PR #1363). Its result summary now reports the saved unit
and flags a requested-vs-saved difference for catalog lines, so the context
assembled from the tool result carries the unit actually saved instead of the
unit Athena proposed — the Dec 9 staging walkthrough's 1 HR → 1 EA flip was
invisible to the model precisely because the old summary never mentioned the
unit. The new optional inputs (`unitOfMeasure`, trimmed 1–40 chars; `unitCost`,
≥ 0) are tool arguments, not context: no provider registration, projection,
or context policy changes.

## Draft-refusal routing (2026-11-25)

The `dispatch_overview` intent now also matches the read-only phrases "my
schedule" and "active jobs", so questions like "What's on my schedule
today?" and "How many active jobs do I have today?" activate the dispatch
provider (and the intent-matched dispatch tools) instead of being
misclassified as mutations. No provider changed: the dispatch provider
still returns the same actor-scoped job list, still omits customer contact
details, and still degrades rather than failing the request when the
provider itself fails.

## Code and permits research tool boundary (draft 2026-11-08)

No new contextual provider or automatic jurisdiction resolution was introduced. A registered read-only Costbook tool can return curated official Code & Permits references for an explicitly supplied state/county and topic. Athena receives source citations and warnings rather than a verified permit, zoning district, structural design, code edition or inspection approval. Do not infer jurisdiction from untrusted message text as an authoritative parcel match. This is a draft feature requiring hosted contract and authenticated acceptance evidence.

## Reviewed code reference evidence

Code-reference lookup uses the jurisdiction explicitly written in the request.
It does not infer jurisdiction from project or mobile context. Citations come
from the governed Costbook tool result and therefore do not appear as
`contextUsed` provider entries.

### Photo context

A photo stays outside the assembled organization context and claim set. The kernel applies the existing draft-response policy without running the planner or tools; the JPEG travels only as a separate Gemini input part. Photo-derived observations do not become stored context.


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): Athena approval `:approvalId` path parameters are UUID-gated at the router and return `400 Validation failed` when malformed, instead of reaching the database layer. No context, approval, or tool-execution behavior changes for well-formed IDs.


Note (2026-12-16): interrogative dispatch questions ("when is the dispatch …?", "what time is the dispatch …?") activate the dispatch context provider on both the router/planner path and the policy-only path (`ATHENA_ROUTER_PLANNER_ENABLED=false`); a project GUID named in the message scopes the provider read when no job/project scope is attached, so the requested project is not limited to the first page of organization jobs. Imperative dispatching remains a denied mutation, except explicit-ID assignment. See docs/athena/README.md.


Note (2026-12-17): dispatch context claims now also present through dispatch-noun draft openings — "The dispatch is scheduled to start …" binds to the sole admitted job's verified `scheduledStart` in the truth protocol's subjectless-continuation whitelist, closing the Dec 17 staging 12b PARTIAL where the verified date was stripped as "(no matching record)". A named unadmitted job still refuses — in the opening or later in the sentence — and the dispatch/scheduled-start openings bind dates only, never amounts. See docs/athena/README.md.

Note (2026-12-19, bug-class audit Step 3): kernel claim/plan validation failures and audit/telemetry flush failures now server-log the sanitized cause with org/request context before the unchanged safe validation error or best-effort swallow. Context assembly, admission, and claim semantics are unchanged, and no prompt/response or customer content is logged. See docs/CURRENT_STATE.md.

Note (2026-12-23, durable multi-turn, dark): conversation turns can now persist org+user-scoped (`athena_conversation_turns`, forced RLS) behind `ATHENA_CONVERSATIONS_ENABLED`, and `buildContextWindow()` in `app/modules/athena-transport/service.ts` bounds provider context to the newest 20 turns / 12,000 chars with truncation reported. The kernel does not consume the window yet — `/chat` still sees a single message until the chat-integration slice. See docs/athena/roadmap/athena-voice-photo-conversation-transport-design.md. Update 2026-12-25 (local, dark): chat integration consumes the window — history reaches only the provider draft prompt as labelled continuity (router/tool parsers see the raw message), loaded in a short RLS transaction while `ATHENA_CONVERSATIONS_ENABLED` is on.

Note (2026-12-24, web-research Slices S-A + S-B, dark): S-A policy (`app/modules/athena-kernel/webResearchPolicy.ts`) plus S-B research tool — Gemini grounding client, citation validation against grounding metadata, publisher-domain tier post-filter, PII-redacted server-built queries, injection/price rejection, org-scoped forced-RLS finding store (`athena_web_research_findings`), and D4 ledger attribution — behind `ATHENA_WEB_RESEARCH_ENABLED` (default OFF) and per-org `allowWebResearch` opt-in (default OFF). The tool is not registered or routed; S-C UX and S-D eval/staging evidence remain, and nothing is enabled in production. See docs/athena/roadmap/athena-web-research-design.md.

<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1629 | feat(athena): wire talk-through into workspace, dark, no discount bypass |
| #1634 | fix(sec,perf): owner/admin money gates, brand URL schemes, list caps (lane5 quality) |
Note (2026-12-27, audit finding 14, dark): tool `confirmationPolicy` declarations (contextual/always on the mutating tools) were registry-validated but consulted by no text-channel gate, and every registered tool is risk `low`, so approval could never trigger. The declaration is now wired through `athena-permissions/policy.ts`, `athena-action-engine/engine.ts`, and `athena-tool-registry/{policy,dispatcher}.ts` behind `ATHENA_CONFIRMATION_POLICY_ENABLED` (default OFF). Off/absent preserves the armed no-approval behavior exactly (founder decision 2026-12-04); only explicit enablement makes contextual/always tools require a verified bound approval, failing closed on a missing/invalid declaration. Tool risk/confirmation declarations were not reclassified (voice channel already consults them). Nothing is enabled in any environment.
Note (2026-12-24, issue #518 assembly advisory, dark): the takeoff-line assembly advisory is a deterministic catalog lookup, not a context provider — it adds nothing to assembled kernel context and `/chat` behavior is unchanged. Suggestions are ask-first, D2-labelled reference data behind `ATHENA_ASSEMBLY_ADVISORY_ENABLED`.
Note (2026-12-27, draft PR #1681): customer context reads are unaffected in shape for Athena — scalar `notes` is again plain text on the customer read and the comment thread is `customerNotes`; tools that need recent notes continue to call `listNotes()` explicitly. No context assembly or admission change.

Note (2026-12-28, Athena honesty lane, held draft): Costbook lookup/recommend-price/analyze-margin now carry per-price D1/D2 freshness (`priceFreshness`: current/stale/unverified, price date, age, labels — material 90 days, labor 12 months; undated or non-documented reference pricing is "unverified — reference data, confirm before quoting"). Indiana plumbing passages from the pre-LSA-#26-128 corpus (675 IAC 16-1.4, effective before 2026-11-27) are stale-labelled with that D2 label and expire 2026-11-27 until recollection; source dates are never refreshed to clear it. The daily Gemini cap ($1/day default, unchanged) is now reserve-before-call/settle-after (migration `20261228120000_add_athena_spend_reservation`): an atomic $0.01 reservation row counts against the cap while in flight, settlement replaces it with actuals, non-chargeable failures release it, abandoned reservations expire after 15 minutes. Armed tool behavior, permissions, and confirmation policy are unchanged; nothing is enabled, merged, or deployed by this note.
Note (2026-12-25, web-research Slice S-D eval, dark, local unpushed): `app/modules/athena-eval/webResearchEval.ts` adds 55 deterministic recorded fixtures across trigger discipline, tier discard, injection, invented citation, PII redaction, cap/flag/opt-in refusals, and the estimate-render block, each category and overall gated at floor 1.0 and run by `npm run athena:eval` (measured 55/55). No live web, model spend, or database in the eval. Staging evidence (synthetic TEST Org denial legs, migrations, RLS, signed-in proof) still gates any flag flip; nothing is enabled in production. See docs/athena/roadmap/athena-web-research-design.md.


Tier 2 follow-up (2026-12-29): Athena conversation persistence stores the actual reply text; invoice idempotent replay is rechecked after the project billing lock. Flags unchanged, nothing enabled.

Note (2026-12-29, Athena trust rail, held draft, dark): the Athena Workspace right rail (Figma 289:2 CONTEXT USED / TRUST / NOT IN THIS RESPONSE) is built behind `ATHENA_TRUST_RAIL_ENABLED` (default OFF, reported as `transport.trustRailEnabled` on `GET /api/v1/athena/capabilities`). Display-only over existing response metadata — `contextUsed` providers, `draftEvidence` counts (falling back to per-provider claim states), and budget-withheld providers under Not in this response; sections with no metadata hide, and the canonical frame's example exclusions (Inventory, Live location) are not rendered because no server metadata backs them. While the flag is off the workspace keeps its two-column layout, left-rail Context used, and static Trust card unchanged. Nothing is enabled, sent, or written by this note.

> Dark-gate clearance fixes #1756 (2026-12-29, rebased 2026-12-30): not enabled, flags OFF; enablement gated on staging proof and Billy's word per feature.

Note (2026-12-30, Billy electrical labelling decision): transition-verify — 2009 Indiana Electrical Code governs until 2027-05-17 (IDHS); Register lists 675 IAC 17-1.9 effective 2026-11-22. New-edition electrical passages are labelled unverified/transition and yield unverified Athena claims until 2027-05-17, never verified/Current as governing law; source dates untouched, nothing marked fresh or published.

Note (2026-12-31, S086/S087 dark cores): no context-engine provider, budget, or claim behavior changes. The governed estimate action plan consumes caller-supplied Costbook references/provenance only and reads no context; the operational certification matrix evaluates caller-supplied tool descriptors/evidence only. Both dark and unwired.

- 2026-12-31: Athena spend settlement casts Prisma-bound numbers to integer/numeric; uncast JS numbers bind as bigint and Postgres rejects the settlement function signature (42883), failing chat after the provider call on staging.

- 2026-12-31: Athena web-research grounding rejections now capture provider status (429 -> `grounding_quota_exhausted`, logged `athena_web_research.grounding_rejected`; budget/finalize failures logged too) instead of folding into "temporarily unavailable" — staging diagnosis: Google Search grounding 429s on a free-tier Gemini key while ungrounded chat succeeds, so grounding needs a billed Gemini project (Billy billing click, not code). Talk-through scope dumps now parse natural dictated form (comma/and/period clauses, word-number rates like "thirty dollars an hour", stated total in the dump) instead of one garbled $0 line; honesty rules unchanged.
- 2026-12-31: Google Search Suggestions display (dark): `searchEntryPoint.renderedContent` is now parsed unmodified, persisted on the finding row (`search_suggestions_html`, migration `20261231233000_add_athena_search_suggestions_html`, guard-trigger pinned, manifest 135), serialized as `searchSuggestionsHtml`, and rendered only in a scriptless sandboxed srcDoc iframe (no allow-scripts/allow-same-origin) in FindingCard and the chat ResultCard, as Google requires alongside grounded results. Present-but-unusable suggestions reject the finding whole; absent/null renders claim-only; the HTML never enters a prompt. Migration not applied by the lane (staging under standing governance, production with Billy's approval); CSP-enforce srcDoc-inheritance caveat recorded in `web/src/lib/csp.ts`; signed-in staging proof still owed (Gemini billing). Nothing enabled in production.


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

Note (2027-01-01, UX-2): corpus freshness totals apply the same plumbing/electrical passage overrides as citation labels; aggregates and labels share constants.

Note (2027-01-01, lane J): knowledge-engine provider excerpts long public-regulation passages to exact quotable subsections ("(excerpt)" locator, hash over excerpt) instead of dropping them; manufacturer guidance never excerpted.

Note (2027-01-02, Crew Plan tools, dark): the context engine gains no provider, budget, or claim behavior. The new flag-gated `read-crew-plan`/`adjust-crew-plan` estimator tools (`crm.read`/`crm.write`, `estimate-crew-plan` required feature flag from `ESTIMATE_CREW_PLAN_ENABLED`) read and merge only the estimate's internal saved crew plan and deterministic recommendation through the Estimate Engine service; they consume no retrieved context, cite nothing, and expose no customer-facing surface. Dark by default; nothing enabled in production by this change.
