---
status: current
owner: platform
last_verified: 2026-09-11
source_of_truth: true
related_docs:
  - ../TRADEOS_BIBLE.md
  - ../ARCHITECTURE.md
  - ../RBAC_MATRIX.md
  - ../modules/ai-estimate-assist.md
  - ../modules/activity-and-intelligence.md
  - ../../app/modules/knowledge-runtime/README.md
---

# Athena Platform Bible

Settings → Athena → Personal memory displays the member’s active user-scope memories and source kinds through the existing A7 service. See [Memory](08-memory/README.md).

Action-engine error surfacing: a domain conflict from an executed tool (for
example a duplicate technician assignment) returns a clean conflict result
with a plain summary instead of an unknown-error failure.

Athena is the AI operating system for TradeOS: one assistant that dynamically
adopts the capabilities needed to help contractors sell, schedule, execute,
invoice, and retain work without making users re-enter information the business
already knows.

This Bible is the durable source of truth for Athena platform doctrine,
contracts, runtime design, safety rules, roadmap, and contribution standards. It
does not claim that Athena is fully implemented. Current implementation truth
still belongs to [Current State](../CURRENT_STATE.md), current TradeOS doctrine
still begins at [TradeOS Bible](../TRADEOS_BIBLE.md), and detailed module truth
still belongs in [modules](../modules/).

Current Athena core implementation still lives in `app/modules/**`, with the
HTTP entrypoint in `app/backend/controllers/athena.controller.ts`.
`packages/athena/` remains the canonical future ownership boundary per
repository governance and ADR-005; it is not the current source layout.

PR #202 is merged repository state, not an active production-readiness slice.
It landed durable approval and audit persistence, operator approval routes/UI,
resource-aware permission context, and first-party context providers as merge
commit `e373dfd0bbb19d175d6d8122817d061831efef5c`. Later merged work has added
A6 durable action idempotency, A12.1 canonical-event transaction reliability,
S043 security-event auditing, and additional bounded Athena capabilities. All
of those capabilities remain subject to Athena feature flags and deployment
controls; repository merge state does not by itself mean Athena is enabled in
production.

## Athena organization draft policy

Workspace administrators can pause model-backed drafts under Settings → Athena → Organization policy. A pause applies to the next draft attempt. The read uses a short organization-scoped database session before the provider call. Deployment configuration and the daily spend guard still apply.

## Athena deployment configuration

The deployment configuration resolver in `app/modules/athena-kernel/configuration.ts` defines a versioned, server-only snapshot. It reports whether deployment configuration permits real or fake model drafts and uses the same flag and spend-cap parsers as the live kernel.

The runtime adapter factory and draft capability use one provider decision. Google reads `ATHENA_GEMINI_MODEL` and defaults to `gemini-3.5-flash-lite` when unset or blank. Google without a configured key resolves to the disabled adapter. Fake mode remains deployment-selected.

## Chat rate limit (dark, 2026-12-27)

`POST /api/v1/athena/chat` carries a per-user (`orgId:userId`) rate limiter, inert unless `ATHENA_CHAT_RATE_LIMIT_ENABLED` is exactly `"true"` (default 30 requests / 5 minutes when enabled). It bounds request rate against the Gemini spend surface; the daily spend cap is unchanged and spend reservation remains a follow-up after the #1631 enable stack. Not enabled in any environment.

## Binding Decisions

1. Athena is one assistant that dynamically adopts different capabilities.
2. Athena may automatically perform low-risk actions when policy permits.
3. High-risk or consequential actions require explicit approval.
4. Athena remembers user and organization preferences long-term with
   administrative retention and deletion controls.
5. Internal planning, routing, orchestration, tool selection, and subagents stay
   invisible to users.
6. Third-party developers may eventually register tools through a governed
   Athena plugin and tool registry.
7. Athena is proactive: it surfaces risks, opportunities, and recommended
   actions without waiting for explicit questions.
8. Business logic must never live inside the LLM.
9. Athena must never access the database directly.
10. Athena operates only through stable tools, application services, domain
    logic, and infrastructure.
11. Important business changes emit events.
12. Every major action is auditable, permission-aware, and observable.

## Architecture Rule

All business execution follows this boundary:

```text
Athena -> Tool -> Application Service -> Domain Logic -> Infrastructure
```

The LLM must not directly query the database, mutate records, bypass
authorization, call infrastructure internals, infer hidden permissions, or
replace service-owned lifecycle rules.

## Volume Index

- [Summary](SUMMARY.md)
- [Roadmap](roadmap.md)
- [01 Vision](01-vision/README.md)
- [02 Product](02-product/README.md)
- [03 User Journeys](03-user-journeys/README.md)
- [04 System Architecture](04-system-architecture/README.md)
- [05 Runtime](05-runtime/README.md)
- [06 Tool Registry](06-tool-registry/README.md)
- [07 Context Engine](07-context-engine/README.md)
- [08 Memory](08-memory/README.md)
- [09 Security](09-security/README.md)
- [10 Events](10-events/README.md)
- [11 Plugin SDK](11-plugin-sdk/README.md)
- [12 Testing](12-testing/README.md)
- [13 Deployment](13-deployment/README.md)
- [14 ADRs](14-adrs/README.md)
- [15 Contributor Guide](15-contributor-guide/README.md)
- [Contracts](contracts/README.md)
- [Diagrams](diagrams/README.md)
- [Examples](examples/README.md)
- [Appendices](appendices/README.md)

## Contractor workspace and operator observability

The web product has two distinct Athena surfaces:

- `/athena` is the authenticated contractor-facing Workspace. It uses the existing kernel chat endpoint and selected-scope contract; it is not an observability dashboard and does not grant new business permissions.
- Operator observability is four owner/admin tabs: `/athena/operations`, `/athena/approvals`, `/athena/traces`, and `/athena/models`. Overview, Events & DLQ, and Tool health are views inside Operations (`?view=overview|events|tools`, beside the default Recovery view); the legacy `/athena/ops`, `/athena/events`, and `/athena/tools` routes redirect to the matching view, window preserved. Each tab calls `getAthenaOperatorContext()` once and only the selected Operations view loads its data. The approvals queue is review/audit only — the kernel submits approvals; there is no manual submit form.

The reusable browser client lives at `web/src/lib/athena-client.ts` and supports only the public chat contract: message, optional conversation id, optional selected scope, safe interaction metadata, and optional idempotency key. The current contractor workspace deliberately does not generate a `conversationId`, because the platform does not yet have a durable contractor conversation/session lifecycle behind that reference; visible turns are page-local UI history. The workspace renders only fields present in `AthenaKernelResult`. It does not infer hidden planner steps, tool arguments, provider payloads, or business-state changes.

The workspace's **Context used** section shows the latest response's
`contextUsed` provider labels and item counts. For Gemini sections withheld
by the renderer’s context budget, the panel shows the omission reason. An empty or older response
with no attribution shows “No additional context used.” The job route
reuses the same section in its desktop rail and compact mobile sheet. See
[Context used in chat responses](07-context-engine/README.md#context-used-in-chat-responses)
for how the kernel derives the list. Since DES-4 D3 (2026-12-11) an attached
selected scope is itself a context request: the kernel unions scope-derived
intents (`jobId` → `dispatch_overview`, `estimateId` → `estimate_review`, bare
`customerId` → `customer_summary`) with the router's text-derived intents, so a
job-scoped "Summarize this job" turn assembles dispatch context even when the
message matches no keyword intent. Provider permissions and RLS scoping are
unchanged; see
[Scope-derived context intents](07-context-engine/README.md#scope-derived-context-intents-des-4-d3-2026-12-11).
The response also carries a `claims`
set (AIE-003 Slice 1): per-fact evidence claims built from the
budget-admitted sections. Since AIE-003 Slice 2 (2026-12-02) the model
input tags each rendered priced row that has a claim with its claim state (`[claim:
verified]`, or `[claim: <state> — <one-phrase reason>]`), and the system
prompt tells the model to repeat a tagged number only as shown with its tag and
never upgrade an `unverified` or `stale` claim. Since AIE-003 Slice 3
(2026-12-02, Truth Protocol gates) the prompt is a backstop, not the
enforcement: the kernel verifies every draft's supported assertions (amounts; measurements only when measurement claims are admitted; statuses from the closed lifecycle vocabulary only when status claims are admitted) against the attached claims
before it returns — invented or `conflicting` values refuse the draft,
`unverified` / `stale` values asserted as certain downgrade it with the
claim's qualifier appended — and records the verdict + per-claim ledger
on the generation record. Since the send-path implementation (2026-12-04, design PR #1278) the `customer-estimate` destination is also enforced at the real customer boundary: the unified `assertSendGate` (`app/modules/proposals/service.ts`) rebuilds amount claims from the stored estimate record at proposal send, offline acceptance, and resend (`buildSendClaimsForEstimate`, `app/modules/proposals/sendClaims.ts`) and verifies them against `customer-estimate` before any mutation, with the `reviewedGate` exception letting catalog `unverified`/`stale` amounts pass labelled once the DES-10-F2 review checklist is complete. Since AIE-005 Slice 4 (2026-12-02) each
`contextUsed` entry also carries the claims built from its section
(`claims: { claimId, state }[]`; provider-section counts stay), and the
gate fails closed on source coverage: an asserted value whose matched
claim carries zero evidence sources re-derives as `unknown` and the draft
is refused. Since the AIE-005 follow-up (2026-12-02) the gate also scans dates (ISO, US slash, and long-form tokens, normalized to the ISO day; subject + field + value binding) and named facts (phrases drawn from the admitted `fact` claims, subject-bound) — an invented date, or a named fact asserted about another subject, refuses the draft. Since the DES-4 leg-2 follow-up (2026-12-11) the tenant's own scoped records are verified-by-record: the estimates section yields `amount` claims for an estimate's rendered total/cost and a job's rendered scheduled start verifies on documented `org-record` evidence dated at fetch time (catalog/KE admission unchanged), with `subjectAliases` (job number, title, "estimate") so a summary naming either binds. In contractor chat an invented assertion now degrades instead of refusing the whole draft — its sentence is withheld and listed as unverified, admitted content is delivered; refusal remains when nothing admitted survives, in `customer-estimate` (D2), and for conflicting/unknown assertions. The gate parses claim values separator-safely (2026-12-11, DES-4 leg-2 residual): in the canonical `<subject> — <value>` form an ISO date is read as the final component (subject = everything before the last ` — `), while an amount takes the earliest ` — $` boundary whose tail is canonical (empty or ` per <unit>`), so a job title or material name containing the separator itself (or, for amounts, an internal newline), or a custom unit containing the separator (`box — $3`), binds to its admitted claim rather than being skipped and treated as invented. This widens only which admitted claims are recognized — fabricated values for the same subject are still withheld, and the tenant org-stamp and `customer-estimate` refusal boundaries are untouched. No section builds `fact` claims: no admitted section carries a canonical named fact in a renderer-allowlisted field. Since AIE-006 (2026-12-05, design `docs/athena/roadmap/aie-006-source-authority-registry-design.md`) the Source Authority Registry is the first source of `fact` claims — the kernel builds one per reviewed registry entry governing a resolved code/permit reference (`<citation> — <official URL>`, field `sourceAuthority`, `reviewed-registry` evidence, C013-validated) on the code-reference tool path, where they are C013-validated audit metadata attached to the tool result — the Truth Protocol gate (`verifyDraftClaims`) does not run on that path, because the tool text is deterministic tool output rather than a model draft (the gate scans them like any other admitted claim when they are admitted to a model draft). The seeded code/permit entries (Vigo UZO, Indiana DHS, INDOT; reviewed 2026-11-08) yield `verified` fact claims while inside their 365-day revalidation window; the seeded catalog families (ABC, BLS PPI/OEWS, INDOT unit prices) are `pending` and build no claims. Since AIE-020 (2026-12-02) the claim/evidence shapes are catalogued as contract C013 (`docs/athena/contracts/README.md`) and runtime-validated (`assertValidAthenaClaim` / `assertValidEvidenceSource`, `app/modules/athena-kernel/resultValidation.ts`); the kernel validates every claim after `buildClaims` and the plan with `assertValidAthenaPlan` (C004) before any step executes, so a malformed claim or plan fails the request closed instead of shipping an undocumented shape. The workspace does not
render claim states yet (AIE-029 evidence-aware UX); the field is present
in `AthenaKernelResult` for later slices.

Chat presents Truth Protocol warnings under **Evidence notes**. Warnings about
request handling, such as a budget pause or a provider fallback, appear under
**Request notices**. Both use the kernel’s existing safe summaries.

Chat recognizes “Price check on …” and “What’s … running these days?” and
searches the named subject through Knowledge Engine and the existing authorized
Costbook provider.

Chat recognizes a direct “Take the … line off the estimate” request as an
estimate change and declines unsupported execution. Use the estimate workspace
to edit the line.

Chat declines direct requests to file permits. Contractors can still ask
Athena for advisory permit requirements and reviewed sources.

**Claims checked in this draft** shows verified, unverified, and stale counts for
distinct claims the Truth Protocol matched at delivery. Chat omits the section
when the draft was refused or no claims matched. Claim-level source attribution
remains a separate follow-up.

An `awaiting_approval` envelope reports that confirmation is required and
points authorized users to the approvals queue. A future contractor
approval execution flow must bind to the durable approval, risk, and
idempotency contract.

Clarification follows the product behavior contract: when the kernel returns `needs_clarification`, the workspace presents one question at a time.

## Relationship To Existing TradeOS AI

Athena extends existing TradeOS seams rather than replacing them:

- AI Estimate Assist remains review-first and routes accepted estimate changes
  through the existing Estimate Engine.
- Knowledge Runtime remains read-only and does not mutate Prisma, Supabase, or
  Knowledge Engine source files.
- Activity and Intelligence primitives remain the natural home for events,
  notifications, recents, saved views, and search-oriented context.
- Auth, organization membership, permission checks, and forced RLS remain
  outside the LLM and outside Athena prompt text.

If this Bible conflicts with verified implementation truth, stop and identify
the owning source-of-truth layer before editing. Do not silently duplicate or
override TradeOS canonical docs.

## A12.1 canonical event reliability

A12.1 strengthens decision 11 without introducing another event system: the six required production canonical events reuse the existing A8 event store and now persist atomically with their corresponding estimate, job, or proposal mutation. Subscriber dispatch, retry, dead-letter, and replay remain asynchronous concerns after commit. This is a service transaction-boundary repair, not a new Athena framework, permission model, tool registry, or event bus. The Athena `assign-crew` tool (`tradeos.athena.tools.scheduling.assign-crew`, `dispatch.manage`, low risk) joins that posture as the seventh required event: `CrewAssigned` (17th canonical catalog event) persists atomically with the crew assignment through the transactional crew service, on top of the per-member `TechnicianAssigned` events; crew-group creation remains a Dispatch UI action in v1. Since 2026-12-14 the chat planner auto-discovers `assign-crew` and `assign-technician` (`tradeos.athena.tools.dispatcher.assign-technician`) from exactly-parsed explicit-identifier mutate requests (`app/modules/athena-router/assignRequest.ts`: crew-group/technician GUIDs in the message, job GUID in the message or the selected-scope job via "this job"); the planner emits draft `tool_call` steps at high risk and execution still passes the unchanged per-step `dispatch.manage` permission, security-risk, contextual/voice confirmation, and action-engine gates. Name-based crew/technician/job resolution is not wired — a request that does not parse exactly keeps the prior `needs_clarification` plan and policy denial. Since 2026-12-17 the same exact-parse discovery covers `create-stated-total-estimate` (§10/#1276, `app/modules/athena-router/statedTotalRequest.ts`): explicit project, stated total, and sequentially numbered line amounts summing to the total; the contractor's numbers are the §12 confirmation, the draft is review-gated and labelled, and anything unparseable or off-sum stays denied.

## Security event audit trail

The S043 implementation reuses `AthenaAuditEvent` for fixed security events:
authenticated Athena requests, security decisions, tenant-boundary denials,
privilege denials, and sensitive action attempts/completions. Records carry
server-derived organization and actor context, request/trace/execution/action
correlation when available, and an allowlisted outcome/reason vocabulary. The
operator query at `/api/v1/athena/observability/security-events` is restricted
to existing owner/admin observability access and organization scope; raw
prompts, model output, customer payloads, secrets, and stack traces are not
representable in its metadata.

## Approval expiry read normalization

Before organization-scoped approval list or detail reads, the approval application service atomically transitions only overdue approvals that are still persisted as `pending` to `expired`; concurrent terminal changes and approvals from other organizations are not overwritten.

## Durable action idempotency

A6 production action execution no longer relies on process-local memory for deduplication when a caller supplies an idempotency key. The production Athena controller injects a PostgreSQL-backed idempotency store that opens its own short RLS session from the controller's validated actor (Fluid PR-4: the chat route runs outside the request-scoped RLS transaction so the Gemini wait holds no pool connection), persists completed action/result envelopes, and uses a unique organization/tool/version/key claim to serialize concurrent requests across API instances. The kernel wraps a whole tool action — reserve, mutation, complete — in one short transaction, so the reservation still shares a transaction with the mutation it guards. When the action fails, expires, or is cancelled, the kernel rolls that transaction back instead of committing a partial write, so the reservation and completion roll back with the mutation and a retry with the same key re-executes rather than replaying the cached failure. Recording that failure outcome is best-effort: the completion write must never replace or mask the dispatch error (for example a domain 409 duplicate-assignment conflict), since a database-caused tool failure can leave the shared transaction aborted so the completion write itself fails; the reservation rolls back with the failed transaction either way, so a same-key retry re-executes and re-derives the failure. Success-path completion stays strict — a mutation that cannot record its completion must not report success. Idempotency rows are additionally exact-actor scoped by forced RLS so a peer user cannot recover another actor's persisted action result. The in-memory implementation remains a test/local fixture only.

## Write coalescing (Fluid PR-5)

The kernel's per-request write fan-out is coalesced without changing the action transaction above: the in-memory lifecycle state machine is unchanged, but only the `created` and one terminal transition row are persisted per execution (intermediate hops are summarized as `transitionTrail` on the terminal row), and telemetry spans and audit events are buffered during the request and flushed once each in a batch after the response is determined — a successful draft performs 8 kernel Prisma writes (21 before). The audit minimum is intact: execution create, terminal transition, terminal audit event, and generation record. Buffered spans/events are lost if the process dies before the flush.

## S025 generation persistence

S025 implementation PR #331 merged as
`cffc92697196fea22b144424fd9fec4d8865aa44`. The landed implementation stores
metadata-first generation records and append-only review provenance with
organization/actor isolation and forced RLS. Provider/model usage is retained
only when supplied; raw prompts, raw output, tool arguments, and tool results
remain excluded by default.

## S028 boundary

S028 implementation PR #338 merged as
`dcc72796c1bfd945de1f8303062103c8e8c4690c`. It verifies estimate metadata
persistence and proposal handoff through existing Athena-aware service
boundaries. Review-first AI behavior, organization context, permission checks,
and audit evidence remain unchanged.

## A14 voice and mobile readiness

A14 adds a governed interaction envelope for `text`, `mobile`, and `voice`
requests without creating a second Athena runtime. Voice requests are disabled
independently unless `ATHENA_VOICE_ENABLED=true`. The request-scoped voice view
of the existing tool registry exposes low-risk tools only; medium/high-risk
operations remain on the visual/text approval path. Low-risk actions whose tool
metadata requires confirmation use the existing A6 canonical input hash so a
voice confirmation is bound to the exact tool id, tool version, and validated
input and becomes invalid if that payload changes.

Mobile field context is provided through the existing C010 context-provider
architecture and delegates selected-job access to `JobsService`, preserving the
current actor scope and forced-RLS boundary. That minimized context includes job
identity/status/priority, city/state, schedule windows, and selected page while
omitting customer contact details, full street address, and assignment identity.
The backend A14 contract accepts text plus safe channel metadata; it does not
accept or persist raw audio. A14 is readiness infrastructure, not a production
speech provider integration or an offline execution engine.

The A14 post-merge correctness repair tightens the runtime to match those
contracts: a voice action that still needs confirmation returns a kernel-level
`needs_clarification` challenge before A6/idempotency so a confirmation no-op is
never persisted as a completed action; mobile field context remains
`explicit_only` and is requested only for `mobile`/`voice`, not ordinary
`text`; and the assembled bounded context is forwarded into both downstream
tool execution and the model-provider seam. These are correctness fixes inside
the existing A14 architecture, not a new milestone or broader authority grant.

## Google Gemini model provider

`GoogleGeminiAthenaProvider` (`app/modules/athena-kernel/provider.ts`) is the
first real model behind the `AthenaProviderAdapter` seam, selected by
`ATHENA_PROVIDER_MODE=google`. It calls the Google AI Studio API
(`POST /v1beta/models/{model}:generateContent`) with global `fetch` and no new
dependency; the default model is `gemini-3.5-flash-lite` (override with
`ATHENA_GEMINI_MODEL`). A real answer needs two flags, not one:
`ATHENA_KERNEL_ENABLED=true` and `ATHENA_DRAFT_RESPONSES_ENABLED=true` — the
kernel short-circuits before any provider call without the second. With
`google` selected but no `GEMINI_API_KEY`, resolution fails closed to the
disabled provider; there is no startup crash and no partial answer. The adapter
is draft-only: one stateless `generateContent` call per kernel request (plus
one bounded adapter-internal retry on a transient 429/5xx/transport failure,
inside the same provider deadline), no conversation history, no tools, no
streaming, and no approval/action path —
the DEV-17 S12 findings on the unconnected approval/write path are unchanged.
The fetch itself is capped at the provider deadline
(`AbortSignal.timeout` at `ATHENA_PROVIDER_DEADLINE_MS`, default 12,000 ms,
combined with the kernel signal via `AbortSignal.any`), so a hung socket
cannot outlive the kernel's provider-timeout race. Provider and request
timeouts are terminal, not retryable: `athena_provider_timeout` and
`athena_deadline_exceeded` carry `retryable: false`, and the web client no
longer offers "Retry safely" on a thrown 504 — a timed-out draft already
spent its full deadline, and a retry would re-run the whole kernel (auth +
context + another provider wait) and re-burn the Fluid CPU the timeout just
burned. Transport 5xx from the provider stays retryable
(`athenaProviderError`), and the adapter itself retries a transient
429/500/502/503/504 or transport failure once (400 ms backoff, or the
provider's `Retry-After`) when at least 2,000 ms of provider deadline would
remain after the wait; the upstream status and attempt count ride the model
telemetry span (internal only) so quota (429) is distinguishable from
overload (503) after the fact. The provider deadline default was raised
8,000 → 12,000 ms on 2026-12-11 staging evidence (assembled-context drafts
took 3–7 s end to end and roughly a quarter of consecutive turns died at
the 8 s deadline or on a transient upstream error); it remains capped by
the 15,000 ms request deadline. Lowering
`ATHENA_PROVIDER_DEADLINE_MS` (12,000 → ~5,000 ms) and
`ATHENA_REQUEST_DEADLINE_MS` (15,000 → ~10,000 ms) is a follow-up gated on
staging draft latency p95 < 5,000 ms on ~20 requests; `app/vercel.json` sets
no `functions.maxDuration`, and with Fluid Compute the platform default
(300 s) is far above either deadline, so the platform cap is not the binding
constraint.
The prompt is rendered from the minimal A1 context first (role, selected-scope
ids, channel metadata), then — since AIE-002 (2026-12-01) — the admitted
provider sections in a fixed order (customers, estimates, costbook, dispatch,
knowledge, memory, field), each with a provenance/freshness header (provider
id and version, freshness status, fetched time, source hash). Sections are
admitted whole or skipped, never truncated mid-section, and share the
`ATHENA_CONTEXT_BUDGET` with the minimal block while also staying inside the
provider aggregate budget; scope ids are never silently dropped. The
classifier now emits estimate, costbook, and memory intents where the question
warrants them, and the kernel threads the user's message through as the
assembly query, so the knowledge provider returns query-matched reference
results and the costbook provider searches the org catalog by name/SKU
instead of the first five materials. Tenant boundary at the provider: the
assembler stamps every section with the requesting `orgId`, and the adapter
renders only sections whose stamp equals that organization — a foreign-tenant
or unstamped section contributes nothing to the model input. Token counts come
from the response `usageMetadata` only, and since 2027-01-02 (PR #1848)
`estimatedUsd` is a model-aware telemetry estimate
(`app/modules/athena-kernel/geminiPricing.ts`, `estimateGeminiUsd`), never
the bill: the configured model name selects the Jan 1, 2027 paid-tier
standard rates (USD per 1M input/output tokens) — `gemini-3.5-flash-lite`
$0.30/$2.50, `gemini-3.5-flash` $1.50/$7.50 billed as `gemini-3.6-flash`,
`gemini-3.6-flash` $1.50/$7.50, `gemini-3.7-flash` $1.50/$7.50 billed as
`gemini-3.8-flash`, `gemini-3.8-flash` $1.50/$7.50, `gemini-3-flash-preview`
$0.50/$3.00 — replacing the previously hardcoded Flash-Lite rates that
undercounted an `ATHENA_GEMINI_MODEL` override. An unknown model fails
closed at $15/$75 (10x the highest known tier, a guard bound, not a price
claim), and missing usage still yields `undefined`. The same estimator
feeds web-research grounding and material-intake extraction; no model,
config, or cap value changes.
`GET /api/v1/athena/capabilities` reports kernel state and versioned draft
configuration. It is configuration-only and mounts before `databaseSession`
(S094), still behind `requireAuth`. A missing Google key reports an unconfigured draft capability.
A configured key can still fail on a chat request, which returns a safe error
summary. Staging-first verification with a real Gemini call is required before any
production env change; the API key is a Vercel env var only, supplied by the
founder via the Secure Vault.

## Athena daily spend visibility

The owner/admin Models & Cost page shows recorded daily spend, the circuit-breaker trigger, and the UTC reset boundary. Concurrent in-flight requests can add spend. The panel follows the deployment provider configuration and does not change the spending check.

## Daily Gemini spend cap (2026-11-26)

The kernel enforces a daily spend cap on real Gemini drafts before any provider
call (`app/modules/athena-kernel/spendCap.ts`, founder-approved 2026-11-26):
`ATHENA_DAILY_SPEND_CAP_USD`, default $1.00/day (~500 drafts at ~$0.002/call).
Spend is read from the generation-run ledger (`AthenaGenerationRun`, status
`succeeded` or `failed` with non-null `estimatedUsd`) for the current UTC
calendar day, per organization — the ledger is written unconditionally, unlike
telemetry cost rows, which require the telemetry and cost-tracking flags.

Gemini usage accounting uses the reported candidate and thinking counts when available and falls back to a consistent aggregate when they are absent. The same estimate feeds usage reporting and the daily spend guard. See the [Gemini API usage fields](https://ai.google.dev/api/generate-content#UsageMetadata).

The read goes through `public.athena_org_daily_spend_usd` (migration
`20261127050000_add_athena_org_daily_spend`), a read-only STABLE SECURITY
DEFINER function: the generation-runs SELECT policy is actor-scoped, so a
plain read would give every non-admin actor a separate budget, and the
function instead sums the whole org from the caller's session org, raising
42501 unless the requested org equals the session org. Failed rows count too:
a safety-blocked or empty Gemini response still consumes input tokens, and
the kernel persists those as failed rows with their usage, so blocked
attempts cannot burn spend the cap cannot see. When the day's spend reaches
the cap, the kernel returns a succeeded response with a null message and an
`athena_daily_spend_cap_reached` warning ("Athena draft responses are paused for
today — the daily budget has been reached. They resume tomorrow.") and never calls
the provider; a `0` cap is a kill switch that blocks all real drafts. The fake
provider (`ATHENA_PROVIDER_MODE=fake`) is never capped, so tests and evidence
traffic cannot block on spend. A cap trip also emits a model/error telemetry span
with `errorCode: "athena_daily_spend_cap_reached"` and feeds the
`daily_spend_cap_reached` observability alert rule (severity `high`); the
cost-spike rule (`ATHENA_ALERT_COST_SPIKE_USD_THRESHOLD`, default $10) is
unchanged. Note: the alert evaluation pipeline is currently unscheduled (no
workflow or cron runs `run-athena-observability-alerts.ts`), so the in-request
telemetry span is the live cap-trip signal until that pipeline is scheduled. The
cap check runs inside `produceDraftResponse` before every provider attempt.
Provider and request timeouts are terminal (`retryable: false`). A manual
resend checks the recorded total again before calling Gemini. A timed-out call
may have incurred charges whose usage Athena did not receive. Concurrent calls
can also pass the check before their usage reaches the ledger. The threshold
therefore stops new calls once recorded estimates reach it. A hard spending
limit would require atomic admission and accounting for unknown usage. CI,
unit tests, preview smoke checks, and evidence workflows incur no real
provider spend (no workflow sets `GEMINI_API_KEY` or `ATHENA_PROVIDER_MODE`;
the provider resolves to `disabled` in CI). The single live draft in staging
acceptance (S071/S069) checks the recorded threshold before calling Gemini.

## Patched tool input validation

Athena tool inputs now use the API’s patched Zod 4 runtime. UUID-shaped inputs preserve their former accepted shapes through `z.guid()`; malformed IDs remain invalid. Explicit record schemas retain plugin metadata/action dictionary semantics. Tool permissions, confirmation policy, idempotency, audit and domain ownership remain unchanged. See `docs/architecture/API_VALIDATION_RUNTIME_UPGRADE.md` for dependency versions, verification and rollback.

## Draft-refusal regression fix (2026-11-25)

Turning the deeper Athena flags on in production (router/planner, action engine, observability) exposed a regression: plain read-only questions were refused. "What's on my schedule today?" and "Draft a short summary of my schedule today for me to review." were denied ("Athena can't perform that action yet"), and "How many active jobs do I have today?" failed input validation. Two deterministic root causes, no model involved: the router classifier and kernel policy treated the bare word "schedule" as a mutation keyword, so read-only schedule questions classified as `mutate_business_record` and the policy gate denied them; and the planner emitted a tool-call step for every discovered tool with empty input for any non-mutation intent, so once A12 registered real tools the first step's schema validation failed for every plain question.

The fix: "my schedule" / "active jobs" are read-only phrases in both classifiers (genuine scheduling verbs still classify as mutations and are still denied); the kernel now offers discovered tools by intent — `dispatch_overview` discovers `optimize-day` and `active-jobs`, while general read-only questions fall through to the draft path (explicitly supplied candidate tools, the DI seam the A5/A6/A7 orchestration tests use, are honored as-is). The new `tradeos.athena.tools.dispatcher.active-jobs` tool reports the `getDispatchSummary` active-jobs count plus the first page of `JobsService.list` filtered to non-terminal/non-archived jobs, with customer contact details omitted. The `optimize-day` summary now leads with the active-jobs count. The estimate-handoff side effect is fixed in the same change: typed Athena messages no longer auto-append to the estimate notes (the three refused questions had landed there as notes 1–3); notes are added only by an explicit "Add to estimate notes" tap, and verbatim starters can never be added. No flag rollback, no migration, no write tools. Authenticated live draft re-check is owed after merge + deploy.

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

## Estimator update-estimate preserves the proposed unit (2026-12-09)

The `tradeos.athena.tools.estimator.update-estimate` tool is v1.1.0 (additive,
from v1.0.0; draft PR #1363), fixing a silent unit flip found in the Dec 9
staging walkthrough: Athena proposed a labor line as 1 HR and the estimate
saved it as 1 EA with no notice, because the tool had no way to carry a unit
or a rate. Its `lineItem` input now accepts optional `unitOfMeasure`
(trimmed, 1–40 chars) and `unitCost` (≥ 0), passed through to
`EstimateEngineService.addLineItemAndRecalculate`, so a custom line is saved
in the proposed unit; catalog lines are still priced in the target's unit,
and the result summary reports the saved unit and flags a requested-vs-saved
difference instead of hiding the override. No permission change
(`billing.write`, low risk, `draft_only`); no new REST route; no engine or
schema change. Regression coverage: two new cases in
`app/tests/athena-tools.estimator.update-estimate.contracts.test.ts`.

## Codes & Permits source research (proposed, 2026-11-08)

The Costbook domain exposes a new static, read-only `tradeos.athena.tools.costbook.code.references` capability through the existing production Athena tool registry. Input: required two-letter state, optional county, `signage|permits|electrical|structural|right-of-way` topic and search text. Output contains official source citations, source/review dates, jurisdiction, a required verification action and `applicability:"unverified"`. Permission is `costbook.read`, risk low, no confirmation, no persistence, no external calls, no estimate/permit/price mutation. An omitted county gets a separate warning that local sources were excluded; an explicitly selected county with no indexed local sources gets a distinct warning based on unfiltered county coverage. **Not a legal compliance decision or automatically current code.** The branch is draft/unreleased; see `docs/architecture/COSTBOOK_CODES_PERMITS_PILOT.md`.


## Reviewed code and permit references

Ask Athena “What permits do I need for a deck in Vigo County, IN?” with the
state or county and state at the end of the request. With the existing router
and action flags enabled, chat uses the reviewed Costbook registry and returns
advisory citations and official URLs. A missing state yields one question.
Applicability still requires confirmation with the authority.
[API contract](../API_REFERENCE.md#athena-reviewed-code-and-permit-references)

## Evaluation baseline

`npm run athena:eval` (from `app/`) runs the deterministic AIE-031
evaluation baseline: `app/tests/athena-eval.test.ts` executes the fixtures in
`app/modules/athena-eval/` against the real deterministic seams — Knowledge
Runtime retrieval (`searchKnowledgeRecords`), the #1236 reference search over
the vendored Knowledge Engine snapshot, per-clause scope parsing
(`scopeItems`), assembly matching (`KnowledgeRuntimeService.matchScope`), the
estimate formulas, and the stated-total path (`parseScopeItemsForStatedTotal`,
the pure `buildStatedTotal` variance core, and the Truth Protocol
owner-stated review gate) — and the AIE-011 document seams (the pure
document search over the shared fixture corpus, and the Truth Protocol
document-assertion scan on the §5 worked case) — and prints the aggregate
plus a per-case breakdown. No network, no live model calls, no randomness.
The suite also runs inside the full backend suite (`npm test`), so CI
covers it the same way it runs locally.

Metric definitions (`app/modules/athena-eval/scorer.ts`, `runner.ts`):

- Retrieval is judged-sets-only. True positive = retrieved ∩ mustFind;
  false positive = retrieved ∩ mustNotFind; false negative = mustFind −
  retrieved. Retrieved ids in neither set are unjudged: reported, never
  scored. Precision and recall are micro-averaged across cases (sums of
  TP/FP/FN, not means of per-case rates). A 0/0 rate is 1 (vacuous).
- Every retrieval case also asserts its provenance contract: fixture-corpus
  rows carry `unverified-legacy` + source `knowledge-engine`; reference
  rows carry source `knowledge-reference`, a known provenance status
  (`documented` / `unverified-legacy` / `placeholder` — since Dec 3, 2026
  the seven founder-rate punch-list lines are `documented`), `orgId:
  null`, and a `knowledge:` id.
- Reference rows are never verified matches. The Costbook provenance
  vocabulary (documented / unverified-legacy / placeholder) has no verified
  status, so the runner's verified-status set is deliberately empty and
  verified true positives must stay 0; every true positive in this eval is
  a reference true positive — `documented` only claims a traceable source,
  never current verified pricing.
- Estimate accuracy is passed cases / total cases. Every numeric comparison
  is exact-match-first after round2 (Truth Protocol policy).
- Aggregate = (retrieval micro-F1 + estimate accuracy) / 2 — equal weight
  to finding the right records and pricing the right lines.
- Documents (AIE-011) are a separate section with their own micro-F1
  (judged the same way, against the shared fixture corpus through the
  pure document search path) and their own floor, 1.0. Document
  precision/recall are reported separately from Costbook results and
  never enter the aggregate — but the overall verdict requires the
  document floor to hold. The §5 worked case runs as a
  `document-truth-protocol` estimate case (DOC-TP-001): the admitted
  OSHA rule renders, the unsupported permit sentence is withheld.
  Known gap, measured not hidden: paraphrases whose terms do not
  appear verbatim fail under AND term matching (e.g. "workers" for
  "employee") — the AIE-010 decision (synonym/alias map first), not a
  case this eval pretends to cover.

Uncertainty intervals and sample sizes (AIE-032): every aggregate rate in
the report carries its sample size `n` and a 95% Wilson score interval
(z = 1.96), computed deterministically from the counts in
`app/modules/athena-eval/scorer.ts` (`wilsonInterval`, `rateReport`) —
never from a model judge, and no live-model scoring is involved.

- Precision, recall, and estimate accuracy are binomial rates, so each
  gets a Wilson interval over its own denominator: precision n = TP + FP,
  recall n = TP + FN, accuracy n = total estimate cases. The printed
  report shows `n` and the interval next to each rate.
- F1 and the aggregate are derived statistics, not binomial rates, so they
  have no direct Wilson interval. F1 is monotone in precision and recall
  and the aggregate is monotone in F1 and accuracy, so each derived
  interval maps its components' interval endpoints through the same
  formula; the printed report labels these "derived range". Joint coverage
  is only bounded below (Bonferroni: at least 90% for F1, which uses
  precision and recall, and at least 85% for the aggregate, which uses
  precision, recall, and accuracy), so no 95% level is claimed for a
  derived range.
- n = 0 carries no information: the interval spans [0, 1] while the point
  rate keeps the vacuous-1 convention, so a vacuous 1 never reads as
  certain. The same small-n honesty applies to the baseline itself: with
  only 14 judged retrieval outcomes and 17 estimate cases, the intervals
  are wide — precision/recall 1.0 (n=14) is 95% CI [0.7847, 1.0000] and
  accuracy 1.0 (n=17) is 95% CI [0.8157, 1.0000], so the aggregate
  1.0 carries a derived range of [0.8002, 1.0000]. Document precision/
  recall 1.0 (n=9) is 95% CI [0.7008, 1.0000]. Do not quote a
  point rate from this eval without its n and interval.

Regression floors (set Dec 2, 2026 from the baseline measured on origin/main
`b8ea90b3`): retrieval micro-F1 1.0, estimate accuracy 0.875 (7/8),
aggregate 0.9375. Measured Dec 2, 2026 after the AM-003 fix: retrieval
micro-F1 1.0, estimate accuracy 1.0 (8/8), aggregate 1.0 — above the
floors, which were unchanged at the time; raising a floor is a separate
decision. Measured Dec 4, 2026 after the stated-total path landed (fix-list item
17, part 2): estimate accuracy 1.0 (16/16 — the 8 original cases plus
ST-001–ST-008, Crowell scope + $700 with plug, variance, no-total,
materials, and Truth Protocol destination fixtures), aggregate 1.0.
Floors raised Dec 4, 2026 to retrieval micro-F1 1.0, estimate accuracy
1.0, aggregate 1.0 (founder decision: Billy, "use your recommendation
for most" — Forge's recommendation was to raise, since the evals measured
1.0 across the board: retrieval 1.0, estimate accuracy 1.0, aggregate
1.0, routing 40/40).
Measured Dec 4, 2026 after AIE-011 landed: estimate accuracy 1.0
(17/17 — plus DOC-TP-001, the §5 worked case), document micro-F1 1.0
(9 judged TPs, 0 FP, 0 FN), aggregate 1.0.
Any later run below a floor fails: the eval is a regression gate, not a
vibe check. Raising or lowering a floor requires recording the new numbers
here with the reason. The floors are duplicated in the test file and in
`runner.ts` (`EVAL_RETRIEVAL_F1_FLOOR`, `EVAL_ESTIMATE_ACCURACY_FLOOR`,
`EVAL_AGGREGATE_FLOOR`); if they ever drift apart, the test fails loudly.

Routing baseline (AIE-019, measured Dec 3, 2026): the incumbent keyword
router is scored on 40 contractor messages (RO-001–RO-040 in
`app/modules/athena-eval/fixtures.ts`) with pinned intent, risk hint, and
requested context intents. Intent accuracy 1.0 (40/40, n=40, 95% CI
[0.9124, 1.0000]); risk-hint accuracy also 1.0 (40/40, same interval).
Context-intents accuracy is 0.95 (38/40, n=40, 95% CI [0.8350, 0.9862]),
reported but not gated: RO-037/RO-038 pin the incumbent's known gap —
a priced question that also asks about a preference never activates the
memory provider, because the knowledge branch returns before the memory
branch (the AIE-002 repair added the memory provider to the estimate
branch only). Routing intent accuracy
carries its own floor, `EVAL_ROUTING_ACCURACY_FLOOR` 1.0, duplicated in
the test file. Routing is NOT part of the aggregate — the aggregate stays
(retrieval micro-F1 + estimate accuracy) / 2 — so a routing change can
never move the release targets. The candidate comparison (incumbent
keyword classifier vs a model-routed candidate), the decision rule, and
the live-scoring design are recorded in Volume 12
(`docs/athena/12-testing/README.md`, "Model evaluation / routing —
AIE-019"); no live-model scoring ran in that lane, and live scoring is
supplemental only, inside the existing Gemini $1/day cap, never the gate.

Former gap, closed Dec 2, 2026 (AM-003): "Install new windows and repair
roof flashing" expects trade Windows and a window assembly in the top 5.
Two matcher fixes closed it — a clause-aware near-tie break in
`classifyScope` (the secondary roof-flashing repair no longer outvotes the
lead window work) and name/category-only keyword scoring in
`searchKnowledgeRecords` (a "Remodel" grab-bag package no longer matches
on linked-item keywords, and plural-insensitive matching lets "windows"
meet "window"). The AIE-005 date/named-fact
scanning follow-up is gated on measured precision from this baseline; a
model-judge, if ever added, is supplemental scoring only, never a
replacement for the deterministic gate.

Release targets for this eval are recorded in Volume 12
(`docs/athena/12-testing/README.md`, "Release targets — AIE-033"): retrieval
micro-F1 1.0, estimate accuracy 1.0 (8/8), aggregate 1.0, verified true
positives 0, every quoted rate with its n and 95% interval, and the named
Athena gates green on the release candidate. The baseline meets the
retrieval, provenance, reporting, estimate-accuracy, and aggregate targets
— AM-003 closed RT-2/RT-3 on Dec 2, 2026.

Performance budgets (`npm run athena:perf`, Dec 3, 2026, RT-6): the gate
enforces the context, planner, model, and tool fanout budgets in
`app/modules/athena-perf/` (budgets, fixtures, runner) with
`app/tests/athena-perf.test.ts`, deterministic and offline — no live model
calls, no key, no network. Measured on the release candidate: 15/15
budget cases pass, compliance 1.0 (n=15, 95% CI [0.7961, 1.0000]).
Context 131,072 bytes / 32,768 tokens / 4 providers (provider aggregate
98,304 / 24,576 / 4); round trips 2; model 1,024 max output tokens,
`gemini-3.5-flash-lite`, $1/day spend cap default, 4,000-char message cap.
Max plan tool-call steps is 8, PROPOSED — no number exists in repo docs;
the reasoning is recorded in `budgets.ts` and Volume 12 ("Performance
budgets — athena:perf"), and a founder may correct it with the reason.
The full budget table, sources, and measured values live in Volume 12.

### Jobsite photos and dictation

The shared Today, job, and Athena composers support one photo with a local preview and browser dictation into the editable draft. Send requires an explicit tap. An unanswered photo defaults to a request to describe visible conditions. Photo requests are draft-only and require Gemini. Dictation uses the browser’s speech service and submits the edited text through the ordinary chat contract.

## Monthly spend guard

The optional `ATHENA_MONTHLY_SPEND_CAP_USD` environment setting is owned by deployment operators. Its default is unset. Gemini’s draft path reads the organization-scoped recorded cost ledger for the UTC calendar month after the daily check passes. Zero or invalid nonempty values fail closed for real drafts. The legacy `OrganizationSettings.settingsJson.aiMonthlyBudget` value remains compatible storage. Token reporting, provider pricing, and approval rules keep their existing consumers. Concurrent requests can pass both ledger checks before recording usage. The monthly total covers retained generation rows. Shorter generation retention can remove usage before the month ends.

The owner/admin Models & Cost panel displays recorded monthly estimates and the configured trigger.

## Source review status

Owners and admins can view the deployed Source Authority Registry’s review state, data date and revalidation dates in Athena Ops. The panel uses the registry’s evidence freshness calculation and makes no source network requests.


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): Athena approval `:approvalId` path parameters are UUID-gated at the router and return `400 Validation failed` when malformed, instead of reaching the database layer. No approval or tool-execution behavior changes for well-formed IDs.


2026-12-16 staging acceptance (Row 12b) found the same family once more: "When is the dispatch scheduled to start for project …?" was denied 403 with empty `contextUsed` because bare "dispatch" is a mutation keyword and no read-only phrase matched. The interrogative forms "when is the dispatch" and "what time is the dispatch" (shared check in `app/modules/athena-router/dispatchQuestion.ts`) are now read-only: the router classifier returns `dispatch_overview` and the kernel policy classifier returns `draft_response`. Imperatives containing the same words ("Cancel the dispatch scheduled for tomorrow", "Dispatch scheduled crew at 7") and create-estimate requests remain denied mutations, except the explicit-ID crew/technician assignment exception described in docs/athena/SECURITY_MODEL.md. The kernel assembles the authorized dispatch context for these questions on both the router/planner path and the policy-only path (`ATHENA_ROUTER_PLANNER_ENABLED=false`, the default), scoping the provider to a project GUID named in the message when no job/project scope is attached; the draft answers from that context (including each job's `scheduledStart`) instead of the general dispatch-tool summaries, which still serve general overview questions. Guardrails unchanged: invented dates refused, unverified prices withheld/labelled.


2026-12-17 staging re-proof of #1455 (Row 12b) was PARTIAL: classification and context fixed, verified `scheduledStart` claim present, but the answer withheld the verified date as "(no matching record)". The draft echoed the question's noun — "The dispatch is scheduled to start …" — which was not a whitelisted subjectless-continuation opening in `app/modules/athena-kernel/truthprotocol.ts`, so the sole-subject binding fallback never fired and the date read as invented. The whitelist now folds `dispatch` into the generic-noun opening ("the job/project/dispatch starts/is/…") and adds "the scheduled start is/was …". Verb adjacency is load-bearing: "The dispatch for JOB-999 starts …" does not match and stays refused (unadmitted-subject rule preserved), and the fallback still requires exactly one admitted date subject with aliases, an exact ISO-date match, and the asserted-field check — "The dispatch ends <start-date>" stays refused. Review hardening on the same PR: the dispatch/scheduled-start openings are date-only — the amount scanner keeps its pre-existing openings, so "The dispatch cost is $1,100.00." at matching cents does not bind the estimate `subtotalCost` — and sole-subject fallback binding (every subjectless opening, amounts and dates) is blocked when the sentence explicitly names an unadmitted subject identifier anywhere ("The dispatch is scheduled to start on <admitted date> for JOB-999" refuses; naming the admitted job still binds). Guardrails unchanged: invented dates refused, unverified prices withheld/labelled.

Note (2026-12-19, bug-class audit Step 3, findings 4/8): Athena no longer discards original errors at its conversion layers. The tool dispatcher, action engine, and kernel (including claim/plan validators) log the sanitized error class/message/stack with org/tool/request context before collapsing to the safe reason code that caller and audit keep; audit/telemetry flush, span-drop, terminal-transition, memory-extraction, generation-persist, and idempotency-completion failures warn-log with the cause while preserving best-effort swallow behavior. Prompt/response and customer content are never logged. See docs/CURRENT_STATE.md.

Note (2026-12-23, voice/photo transport + durable multi-turn, dark): `app/modules/athena-transport/` adds three flag-gated slices — stored-photo reference validation/resolution into material-intake extraction input (bucket+path only, URLs rejected per #870, `ATHENA_PHOTO_INTAKE_ENABLED`), a final-transcript dictation envelope with provenance and no audio storage (voice sends still pass the athena-mobile policy under `ATHENA_VOICE_ENABLED`), and org+user-scoped durable conversations (`athena_conversations`/`athena_conversation_turns`, forced RLS, S048 delete-on-request + 90-day retention ceiling, `ATHENA_CONVERSATIONS_ENABLED`, routes 404 while dark). `GET /athena/capabilities` reports the three transport flags. `/chat` behavior is unchanged; web voice wiring, the storage reader, and chat-turn persistence are follow-up slices. Design + staging proof shape: docs/athena/roadmap/athena-voice-photo-conversation-transport-design.md. Update 2026-12-25 (local, dark, unpushed): those follow-ups are built — Supabase stored-photo reader + resolve endpoint, capabilities-gated web voice sends, and chat history/persistence — all behind the same flags, staging proof owed.

Note (2026-12-24, web-research Slice S-A, dark): policy only — `app/modules/athena-kernel/webResearchPolicy.ts` encodes the approved Dec 23 design (automatic on corpus miss, hybrid grounding + server source-tier filter, 30-day expiry, 25% of $1/org/day + 20/day/org fail-closed, no shared cross-org cache, D2 label verbatim) behind `ATHENA_WEB_RESEARCH_ENABLED` (default OFF) and per-org `allowWebResearch` opt-in (default OFF). No grounding call, tool, or finding store exists yet (S-B); nothing is enabled in production. See docs/athena/roadmap/athena-web-research-design.md.

Note (2026-12-24, material-intake route/UI slice, dark, PR #1599): `POST /api/v1/athena/material-intake/extract` + the project-intake `MaterialIntakePanel` wire the Q2 live extractor end to end. Two-flag posture: `ATHENA_PHOTO_INTAKE_ENABLED` gates the surface (404 + hidden panel while off), `ATHENA_MATERIAL_INTAKE_LIVE_EXTRACTION_ENABLED` gates the live Gemini call; surface-on/live-off returns the labelled fixture sample. Stored project photos resolve by project/file ids only (#870; legacy `fileUrl`-only rows refused), spend cap is fail-closed via `getDailySpendStatus`, live usage persists to the generation-run ledger, and the draft is review-only with no estimate write. Capabilities report `transport.materialIntakeLiveExtractionEnabled`. No flag enabled in any environment; staging proof with Billy watching is next. Design: docs/athena/roadmap/athena-material-intake-live-extraction-design.md §9.

Note (2026-12-31, staging extraction proof): Ask Athena material-extraction requests returned the kernel denied state ("Not permitted", HTTP 403) because a draft-creation verb ("create a draft material list") matched the bare "create" mutation keyword in both classifiers. The material-intake route cannot produce that state (flag gates 404 or labelled-fixture fallback; every supported role carries its `billing.read` bar) and the intake panel is unmounted since the Dec 27 simplification, so the proof ran through chat. Read-only extraction asks now classify as `draft_response` via the shared check in `app/modules/athena-router/materialExtraction.ts`; extraction paired with a genuine mutation verb (send/update/create-an-estimate/…) remains a denied mutation. No flag, route, or permission change; signed-in staging re-proof owed.

Note (2026-12-24, web-research Slices S-A + S-B, dark): S-A policy (`app/modules/athena-kernel/webResearchPolicy.ts`) plus S-B research tool — Gemini grounding client, citation validation against grounding metadata, publisher-domain tier post-filter, PII-redacted server-built queries, injection/price rejection, org-scoped forced-RLS finding store (`athena_web_research_findings`), and D4 ledger attribution — behind `ATHENA_WEB_RESEARCH_ENABLED` (default OFF) and per-org `allowWebResearch` opt-in (default OFF). The tool is not registered or routed; S-C UX and S-D eval/staging evidence remain, and nothing is enabled in production. See docs/athena/roadmap/athena-web-research-design.md.

<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1629 | feat(athena): wire talk-through into workspace, dark, no discount bypass |
| #1634 | fix(sec,perf): owner/admin money gates, brand URL schemes, list caps (lane5 quality) |
Note (2026-12-27, audit finding 14, dark): tool `confirmationPolicy` declarations (contextual/always on the mutating tools) were registry-validated but consulted by no text-channel gate, and every registered tool is risk `low`, so approval could never trigger. The declaration is now wired through `athena-permissions/policy.ts`, `athena-action-engine/engine.ts`, and `athena-tool-registry/{policy,dispatcher}.ts` behind `ATHENA_CONFIRMATION_POLICY_ENABLED` (default OFF). Off/absent preserves the armed no-approval behavior exactly (founder decision 2026-12-04); only explicit enablement makes contextual/always tools require a verified bound approval, failing closed on a missing/invalid declaration. Tool risk/confirmation declarations were not reclassified (voice channel already consults them). Nothing is enabled in any environment.
Note (2026-12-24, issue #518 assembly advisory, dark): `app/modules/athena-assembly-advisory/` suggests Assembly Catalog recipes for a stored takeoff line (`POST /athena/assembly-advisory/takeoff-line`, `ATHENA_ASSEMBLY_ADVISORY_ENABLED`, 404 while dark). Ask-first only, D2 label verbatim, never silent-apply, never customer-facing without the reviewed install/mapping/takeoff-review/application flow; phase 6000 excluded (out of scope v1).
Note (2026-12-27, draft PR #1681): the summarize-customer office tool's contract comment now matches the corrected CRM read — `getCustomer()` returns scalar `notes` plus the thread as `customerNotes`; the tool still calls `listNotes()` itself for the recent-notes summary. No tool behavior, permission, or registration change.

Note (2026-12-28, Athena honesty lane, held draft): Costbook lookup/recommend-price/analyze-margin now carry per-price D1/D2 freshness (`priceFreshness`: current/stale/unverified, price date, age, labels — material 90 days, labor 12 months; undated or non-documented reference pricing is "unverified — reference data, confirm before quoting"). Indiana plumbing passages from the pre-LSA-#26-128 corpus (675 IAC 16-1.4, effective before 2026-11-27) are stale-labelled with that D2 label and expire 2026-11-27 until recollection; source dates are never refreshed to clear it. The daily Gemini cap ($1/day default, unchanged) is now reserve-before-call/settle-after (migration `20261228120000_add_athena_spend_reservation`): an atomic $0.01 reservation row counts against the cap while in flight, settlement replaces it with actuals, non-chargeable failures release it, abandoned reservations expire after 15 minutes. Armed tool behavior, permissions, and confirmation policy are unchanged; nothing is enabled, merged, or deployed by this note.
Note (2026-12-25, web-research Slice S-D eval, dark, local unpushed): `app/modules/athena-eval/webResearchEval.ts` adds 55 deterministic recorded fixtures across trigger discipline, tier discard, injection, invented citation, PII redaction, cap/flag/opt-in refusals, and the estimate-render block, each category and overall gated at floor 1.0 and run by `npm run athena:eval` (measured 55/55). No live web, model spend, or database in the eval. Staging evidence (synthetic TEST Org denial legs, migrations, RLS, signed-in proof) still gates any flag flip; nothing is enabled in production. See docs/athena/roadmap/athena-web-research-design.md.


Tier 2 follow-up (2026-12-29): Athena conversation persistence stores the actual reply text; invoice idempotent replay is rechecked after the project billing lock. Flags unchanged, nothing enabled.

Note (2026-12-29, Athena trust rail, held draft, dark): the Athena Workspace right rail (Figma 289:2 CONTEXT USED / TRUST / NOT IN THIS RESPONSE) is built behind `ATHENA_TRUST_RAIL_ENABLED` (default OFF, reported as `transport.trustRailEnabled` on `GET /api/v1/athena/capabilities`). Display-only over existing response metadata — `contextUsed` providers, `draftEvidence` counts (falling back to per-provider claim states), and budget-withheld providers under Not in this response; sections with no metadata hide, and the canonical frame's example exclusions (Inventory, Live location) are not rendered because no server metadata backs them. While the flag is off the workspace keeps its two-column layout, left-rail Context used, and static Trust card unchanged. Nothing is enabled, sent, or written by this note.

> Dark-gate clearance fixes #1756 (2026-12-29, rebased 2026-12-30): not enabled, flags OFF; enablement gated on staging proof and Billy's word per feature.

Note (2026-12-30, Billy electrical labelling decision): transition-verify — 2009 Indiana Electrical Code governs until 2027-05-17 (IDHS); Register lists 675 IAC 17-1.9 effective 2026-11-22. New-edition electrical passages are labelled unverified/transition and yield unverified Athena claims until 2027-05-17, never verified/Current as governing law; source dates untouched, nothing marked fresh or published.

Note (2026-12-31, S086/S087 dark cores): governed estimate action plan/apply gate (`app/modules/athena-tools/estimator/governedEstimateActionPlan.ts`, `ATHENA_GOVERNED_ESTIMATE_ACTIONS_ENABLED` OFF + production-fenced; documented+priced lines only, hash-bound human approval, explicit denials, no price write, Estimate Engine authoritative) and operational action certification matrix (`app/modules/athena-operational-certification/certification.ts`, `ATHENA_OPERATIONAL_ACTION_CERTIFICATION_ENABLED` OFF; per-risk-class checks, referenced-evidence-only certification). Neither is registered, routed, or enabled; browser/staging certification and Billy's enablement word remain post-hoc.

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

Note (2027-01-01, ARCH-1): `ATHENA_GOVERNED_ESTIMATE_ACTIONS_ENABLED` is scaffolding-unwired — no caller, excluded from enablement until wired + staging-proven. Knowledge freshness aggregates (UX-2) now count plumbing/electrical overrides like citation labels.

Note (2027-01-01, lane J): retrieval probes (ladder, fall protection, silica, local permit) pinned as regression tests; city-form locations scope municipal passages.

Note (2027-01-02, Crew Plan tools, dark): Athena registers `tradeos.athena.tools.estimator.read-crew-plan` (`crm.read`) and `tradeos.athena.tools.estimator.adjust-crew-plan` (`crm.write`, contextual confirmation) in `app/modules/athena-tools/estimator/crewPlan.tool.ts`, gated by the `estimate-crew-plan` required feature flag, granted only while `ESTIMATE_CREW_PLAN_ENABLED` is exactly `"true"` — undiscoverable and dispatch-blocked while dark, and the Estimate Engine service additionally refuses read/write with 403. Adjust merges helper count/days/notes/per-line lead/helper hours onto the saved plan or the deterministic recommendation, `clear` removes the saved plan (rejected in combination with edit fields), and the write is compare-and-swap guarded on the plan read, so a concurrent adjustment fails 409 for retry instead of silently overwriting. Internal only — the plan never reaches proposal, portal, PDF, or invoice, and no wage is read, set, or invented. Coverage: `app/tests/athena-crew-plan-tool.test.ts`. Nothing enabled in production by this change.
