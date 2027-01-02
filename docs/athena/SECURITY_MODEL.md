---
status: current
owner: platform
last_verified: 2026-09-28
source_of_truth: true
related_code:
  - app/backend/controllers/athena.controller.ts
  - app/modules/athena-kernel/service.ts
  - app/modules/athena-permissions/**
  - app/modules/athena-action-engine/**
  - app/modules/athena-context-engine/**
  - app/modules/athena-tool-registry/**
  - app/modules/athena-mobile/**
  - app/modules/athena-approvals/**
  - app/modules/athena-audit/**
  - app/prisma/schema.prisma
  - app/prisma/migrations/20260814120000_add_athena_approvals_and_audit_trail/migration.sql
  - app/prisma/migrations/20260814200000_add_athena_action_idempotency/migration.sql
---

# Athena Security Model

Athena is a server-side orchestration layer inside TradeOS. It is not an
alternate trust boundary. Every Athena request remains inside the same
authentication, membership, and database-session model as the rest of the app.

## Athena organization draft policy

The existing Settings administrator permissions and organization RLS scope govern policy writes. The write binds the expected revision while holding the parent organization lock and commits the audit event in the same transaction. The event includes the server-derived actor, decision, and revision. A stored policy with an unsupported version or invalid fields prevents model generation until repaired.

## Athena deployment configuration

The server-only deployment configuration snapshot classifies credential presence. It includes no credential values. An effective draft capability indicates that deployment settings permit an attempt. The existing request authorization, context checks, generation safeguards, and per-organization spend guard still run.
Provider selection and capability discovery share the same server-side decision. Configuration contains no credential value. Tenant requests do not select an adapter or supply deployment credentials.


## Chat request-rate limit (dark)

`POST /api/v1/athena/chat` is guarded by a per-user rate limiter keyed on the verified `orgId:userId` pair (credential-hash fallback only if no auth context is present; never IP-keyed, because the web proxy egresses from shared IPs). It is inert unless `ATHENA_CHAT_RATE_LIMIT_ENABLED` is exactly `"true"`; when enabled the default budget is 30 requests per 5 minutes per user, excess returns HTTP 429 before the controller runs. This bounds request rate against the provider-spend surface; the per-organization daily/monthly spend guards remain authoritative and unchanged. Counts are per-instance (memory store), the same accepted limitation as the auth/memberships limiters.

## Trust boundaries

1. HTTP caller to backend:
   bearer JWT verification and organization-membership resolution happen before
   Athena runs.
2. Backend to database:
   request-scoped database session plus forced RLS remain authoritative.
3. Kernel to tool execution:
   planner/model output is advisory only; server policy, approval, and
   validation decide what can execute.
4. Tool to domain service:
   tools call application services, never Prisma directly.
5. Contractor-stated amounts to a customer:
   owner-stated totals and line amounts are untrusted contractor input,
   admitted as `unverified` claims with `owner-stated` evidence — never
   verified prices. They are refused at the `customer-estimate`
   destination unless the owner-stated gate holds (DES-10-F2 review
   checklist complete AND stated-total variance $0), enforced at the
   proposal-send boundary (`ProposalsService.send()`). In contractor
   chat they downgrade with the "Contractor-stated — confirm before
   quoting" qualifier. See `docs/athena/07-context-engine/README.md`
   (stated-total path) and `docs/athena/roadmap/stated-total-estimate-design.md` §5.

## Required security layers

- identity: authenticated user or explicit system actor only;
- tenant isolation: `orgId` is server-derived and carried through every Athena
  request, context provider, permission decision, audit event, and approval;
  since AIE-002 (2026-12-01) the assembler also stamps every assembled
  context section with the requesting `orgId`, and the model-provider boundary
  renders only sections whose stamp equals that organization — a
  foreign-tenant section or an unstamped section contributes nothing to the
  model input. That stamp check is a last-hop defense-in-depth control, not
  a proof of data provenance: it rejects a mismatched or missing stamp, but
  it cannot detect a provider that returned another organization's data
  stamped with the requesting `orgId`. Tenant isolation still depends on
  organization-scoped provider reads and forced RLS; app-side filtering is
  defense in depth, not a replacement for RLS;
- permission policy: capability checks run outside the model through
  `athena-permissions`;
- object scope: when a tool declares `resourceScope`, Athena resolves
  job/customer/estimate/costbook-item scope before execution;
- approval gate: medium/high-risk actions fail closed unless a valid approval is
  presented. Audit finding 14 (2026-12-27, dark): a tool's declared
  `confirmationPolicy` (contextual/always) is now also consulted by the A4
  permission gate, the A6 action engine, and the tool-registry dispatcher —
  but only when `ATHENA_CONFIRMATION_POLICY_ENABLED=true`. The flag defaults
  OFF, preserving the armed no-approval posture (founder decision,
  2026-12-04) byte-for-byte; enabling it is a founder decision. In enabled
  mode a missing/invalid declaration fails closed, and a contextual/always
  tool executes only with a verified, bound approval;
- audit trail: request, context, tool consideration, action attempt, approval
  request, completion, and failure can be recorded with actor and organization
  metadata. S043 adds fixed security events for authenticated requests,
  security decisions, tenant-boundary and privilege denials, and sensitive
  action attempts/completions over the same store;
- action idempotency: dedup-eligible production actions use a durable
  organization/tool/version/key claim inside the same scoped RLS transaction
  as tool execution rather than process-local memory. On the chat route the
  scoped transaction is a short RLS session opened from the controller's
  actor (Fluid PR-4): the kernel wraps a whole tool action — reserve,
  mutation, complete — in one short transaction, so the reservation still
  guards the mutation it reserves. When the action fails, expires, or is
  cancelled, the kernel rolls that transaction back instead of committing a
  partial write, so a retry with the same key re-executes rather than
  replaying the cached failure. Fluid PR-5 coalesces the kernel's other
  writes around that transaction: audit events (including the S043 security
  events) are buffered during the request and flushed once in a batch after
  the response is determined, and only the `created` and one terminal
  lifecycle transition row are persisted. The terminal audit event is still
  persisted on every request; buffered events are lost only if the process
  dies before the flush.

## Contractor workspace capability boundary

The authenticated contractor workspace uses the existing Athena trust boundary
rather than creating a browser-side authority layer.

- `GET /api/v1/athena/capabilities` is mounted behind `requireAuth` (before
  `databaseSession`, since it reads no database rows — S094) and asserts the
  authenticated actor before returning the
  deployment's `kernelEnabled` flag and versioned draft capability. The
  response contains no credential values or tenant data and grants no permission.
- Browser-supplied `selectedScope` on `POST /api/v1/athena/chat` is validated
  and bounded, but remains an untrusted narrowing hint. Organization, actor,
  permissions, object visibility, approvals, service validation, request-scoped
  database sessions, and forced RLS remain server-owned. Since DES-4 D3
  (2026-12-11) the kernel also derives context-assembly intents from the
  attached scope (`jobId` → `dispatch_overview`, `estimateId` →
  `estimate_review`, bare `customerId` → `customer_summary`) and unions them
  with the router's text-derived intents. These intents only request that the
  assembler run; every provider still applies its own permission checks and
  org/RLS scoping, so a scope naming a foreign or invisible record yields no
  section and no `contextUsed` entry. Scope-derived intents grant no
  permission, widen no tool surface, and do not change router/planner
  classification. They are passed to the assembler as enrichment intents,
  admitted only after the providers the user's message requested, and the
  customer provider never falls back to the org customer directory for a
  record-scoped turn without a `customerId` — a scoped question cannot pull
  unrelated customers' contact details into model context (PR #1384 review
  repair, 2026-12-11).
- The contractor workspace renders returned kernel states and does not simulate
  approval or write directly to business-domain endpoints. Operator
  observability remains a separate owner/admin surface under `/athena/ops`.
- A completed terminal kernel envelope is a known backend outcome; the browser
  must not treat it as an ambiguous transport failure and replay the same
  idempotency key as a generic retry.

## Approval model

- `low` risk:
  may execute automatically after permission and security checks pass.
- `medium` risk:
  requires verified approval.
- `high` risk:
  requires verified approval plus durable audit evidence.

Approval records bind to exact action identity:

- organization
- user
- tool id and version
- risk level
- action id
- idempotency key
- canonical input hash
- plan id
- step id
- expiration window

Any mismatch, missing field, stale approval, future-dated approval, revoked
status, or unknown approval fails closed.

Before an organization-scoped approval list or detail read, overdue records that
are still persisted as `pending` are atomically transitioned to `expired` using
the same organization scope and a conditional pending-state predicate. This
prevents stale `pending` reads without overwriting concurrent grant/deny/revoke
transitions or rows owned by another organization.

## Durable action idempotency

For tools that declare `required` or `optional` idempotency and receive an
explicit caller-supplied key, production A6 execution uses
`athena_action_idempotency` rather than the in-memory fixture.

The durable boundary enforces:

- uniqueness on organization + tool id + tool version + idempotency key;
- exact-actor visibility through forced RLS in addition to organization scope;
- actor identity derived from `current_app_user_id()` rather than caller data;
- persistence of the original completed action/result so a later process can
  suppress re-execution and return the original outcome;
- transaction coupling with the authenticated request database session, so an
  uncommitted reservation rolls back if the business mutation rolls back;
- fail-closed behavior if a peer actor collides with a key they do not own.

Failure-path completion is best-effort and must never mask the dispatch error it records — a domain 409 duplicate-assignment conflict, for example, stays the caller-visible result even when the aborted shared transaction makes the completion write itself fail. The reservation rolls back with the failed transaction, so a same-key retry re-executes and re-derives the failure rather than replaying a cached envelope; this does not weaken dedupe for committed outcomes, and success-path completion remains strict (a mutation that cannot record completion does not report success).

The in-memory idempotency store remains a unit-test/local fixture and is not
injected by the production Athena controller. This repair does not implement or
alter approval-bound action resume/execution.

## S043 security-event boundary

Security-event records are built from server-derived actor and organization
context and a fixed event/outcome vocabulary. Metadata is allowlisted and
bounded, so prompts, model output, customer payloads, secrets, and stack traces
cannot be persisted through this path. Owner/admin operators may query the
organization-scoped records through the existing observability authorization
surface; the query does not introduce a new permission, role, table, or RLS
policy.

## Audit events

Current event types:

- `request_received`
- `context_gathered`
- `tools_considered`
- `action_attempted`
- `approval_requested`
- `execution_completed`
- `failure`
- `authentication_succeeded`
- `authentication_failed`
- `security_decision`
- `tenant_access_denied`
- `privilege_denied`
- `sensitive_action_attempted`
- `sensitive_action_completed`

Audit metadata must stay safe for logs and operator review. Secrets, raw model
prompts, bearer tokens, and unrestricted record payloads are forbidden.

## Allowed patterns

- resolve permissions from server-trusted actor context;
- pass exact granted permissions when already known;
- derive fallback permissions only from the raw stored TradeOS role, never from
  model output;
- use provider priority and activation policy to minimize context;
- treat denied or unavailable context as absence, not as license to widen scope;
- execute through existing domain services and their RLS-backed contracts.

## Forbidden patterns

- direct database access from Athena tools;
- trusting planner/model output for authorization, tenant choice, or approval;
- executing medium/high-risk actions without verified approval;
- reusing an approval across actor, org, input, plan, or step changes;
- using a process-local idempotency store as the production dedupe boundary;
- fabricating context when a provider is denied, timed out, or failed;
- exposing sensitive customer, billing, or tenant data outside the scoped
  service boundary;
- hardcoding special-case roles into Athena business logic.

## Prompt-injection boundary

Recognized pricing questions select existing read-only pricing providers under
their normal permission and tenant checks. The named subject is used as a
search term and remains subject to the same price verification policy.

The optional `draftEvidence` object contains only state counts derived from the
existing draft verification result. The server does not add ledger rows,
assertion values, source identifiers, or tenant identifiers to this object.

Budget omission metadata marks only entries already present in authorized `contextUsed`. It carries no section contents, tenant identifiers, or names of denied or foreign sections.

Prompt text, retrieved context, and model suggestions are untrusted input.
Athena may summarize or route on that input, but it may not:

- bypass permission checks;
- elevate risk classification;
- self-approve;
- change organization scope;
- skip schema validation;
- call a tool that the registry/policy/security layers deny.

## Remaining risks

- approved-action continuation/resume is still a separate follow-up; this
  idempotency repair does not make approval-required actions independently
  executable from the live chat surface;
- non-Athena repo tests still rely on older `AuthContext` construction patterns,
  so compatibility fallback remains in the shared auth type;
- context providers remain intentionally bounded by currently implemented
  domains and selected-scope support rather than hydrating every recognized
  context section.

## Chat context attribution

`contextUsed` exposes registered provider IDs and labels plus the bounded
item counts of admitted sections. Since AIE-005 Slice 4 (2026-12-02) each
entry also carries the claims built from its section (`claims:
{ claimId, state }[]`); claim ids are deterministic hashes and states are
enums, so the field adds no raw text, record ids, or internal source ids
to the response. The assembler derives the list after
provider permission, activation, validation, and budget checks. The response
omits record content and identities, freshness details, and denial reasons.
Attribution stays in the chat response and creates no persisted event or
model input. The budgets behind the assembler's permission, activation,
validation, and budget checks are gate-enforced by `npm run athena:perf`
(Volume 12, "Performance budgets — athena:perf").

`claims` (AIE-003 Slice 1) ride alongside `contextUsed`: per-claim evidence
metadata — provider id/version, source record id, provenance status,
fetched date, and TTL/expiry — for the requesting org's own rows, shared
public reference rows, and the request itself. Claim values repeat facts
already admitted to the model input; source ids name only the requester's
own records, public vendored reference rows, or their own request id, never
another tenant's records — claims inherit the section tenant boundary, so a
foreign-tenant, unstamped, denied, or budget-withheld section yields zero
claims. Since Slice 2 (2026-12-02) claim states are also rendered to the
model as inline tags on the rows they describe — the tag is model input,
not a new data flow: it repeats the state the kernel already derived from
the same budget-admitted sections, and no new identifiers reach the model
(the tag carries only the state and a one-phrase reason). Since Slice 3
(2026-12-02, Truth Protocol gates, AIE-004) claims are enforced for the supported assertion forms only: the
kernel verifies every draft's amounts, measurements (only when measurement claims are admitted), statuses (closed lifecycle vocabulary, only when status claims are admitted), dates, and named facts (phrases from admitted `fact` claims, only when fact claims are admitted) against the attached claims before it
returns — invented or `conflicting` values refuse the draft with a
`truth_protocol_refusal` / `truth_protocol_conflict_refusal` warning,
`unverified` / `stale` values asserted as certain downgrade it with the
qualifier appended, and the verdict + per-claim ledger (claim ids,
states, asserted values, evidence source ids, refusal code, `checkedAt`;
no raw draft text) are recorded on the generation record's provenance.
Since Slice 4 (AIE-005, 2026-12-02) the gate also fails closed on source
coverage: an asserted value whose matched claim carries zero evidence
sources re-derives as `unknown` and the draft is refused.
Since the AIE-005 follow-up (2026-12-02) the gate also scans dates (ISO, US slash, and long-form tokens, normalized to the ISO day; subject + field + value binding) and named facts (phrases drawn from the admitted `fact` claims, subject-bound) — an invented date, or a named fact asserted about another subject, refuses the draft. Since the DES-4 leg-2 follow-up (2026-12-11) the tenant's own scoped records are verified-by-record: the estimates section yields `amount` claims for an estimate's rendered total/cost and a job's rendered scheduled start verifies on documented `org-record` evidence dated at fetch time (catalog/KE admission unchanged), with `subjectAliases` (job number, title, "estimate") so a summary naming either binds. In contractor chat an invented assertion now degrades instead of refusing the whole draft — its sentence is withheld and listed as unverified, admitted content is delivered; refusal remains when nothing admitted survives, in `customer-estimate` (D2), and for conflicting/unknown assertions. Claim-value parsing is separator-safe (2026-12-11, DES-4 leg-2 residual): in the canonical `<subject> — <value>` form an ISO date is the final component (subject = everything before the last ` — `), while an amount takes the earliest ` — $` boundary whose tail is canonical (empty or ` per <unit>`; amount subjects may also carry internal newlines), so a job title or material name containing the separator — or a custom unit containing one (`box — $3`) — binds to its admitted claim instead of failing open as unparseable or binding to the unit's price. This is a recognition fix, not a trust change: admission still requires the requesting organization's stamp on the evidence, a fabricated price or date for the same subject is still withheld, and `customer-estimate` refusal is unchanged. No section builds `fact` claims yet except the document section (AIE-011, 2026-12-04 — see below): since AIE-006 (2026-12-05, design `docs/athena/roadmap/aie-006-source-authority-registry-design.md`) the Source Authority Registry is the first source for non-document facts — the kernel builds one per reviewed registry entry governing a resolved code/permit reference (`<citation> — <official URL>`, field `sourceAuthority`, `reviewed-registry` evidence, C013-validated) on the code-reference tool path. The registry adds no new PII or tenant surface: entries name public authorities (and, for new review passes, the human reviewer as recorded in the review), and a registry claim's evidence carries only the entry id (`registry:<entry-id>`) and the public citation + URL — no record ids, org ids, or permission names reach the model. Since AIE-020 (2026-12-02) the claim/evidence shapes are catalogued as contract C013 (`docs/athena/contracts/README.md`) and runtime-validated (`assertValidAthenaClaim` / `assertValidEvidenceSource`, `app/modules/athena-kernel/resultValidation.ts`); the kernel validates every claim after `buildClaims` and the plan with `assertValidAthenaPlan` (C004) before any step executes, so a malformed claim or plan fails the request closed instead of shipping an undocumented shape — no new identifiers reach the client, since the validators check shape only.

The `customer-estimate` destination refuses `unverified` and `stale`
amounts outright (D2), so an unverified price can never reach a
customer-facing estimate draft without review — and since the send-path
implementation (2026-12-04, design PR #1278) that destination IS wired
into the send path: the unified `assertSendGate`
(`app/modules/proposals/service.ts`) rebuilds the amount claims from the
stored estimate record at `send()`, `acceptOffline()`, and `resend()`
and verifies them against `customer-estimate` before any mutation, so
the D2 refusal is enforced at the real customer boundary, not only where
the destination is passed in chat. The one exception is the `reviewedGate`:
catalog `unverified`/`stale` amounts pass labelled once the DES-10-F2
review checklist is complete; `conflicting`/`unknown`/no-claim amounts
refuse even after review. The kernel still calls the verifier only for
`contractor-chat` for chat drafts; `applyReviewedDraft` is human-reviewed.

Document evidence (AIE-011, 2026-12-04) follows the same fail-closed posture with its own boundaries. The shared `knowledge_document_passage` table has no organization, customer, project, job, or tenant-price columns; only vetted shared publisher content may enter, and the importer gate is mandatory because the DB policy cannot decide whether source text contains private data — an anonymous or de-identified tenant export stays out. Runtime reads admit approved current/superseded rows for any authenticated org session under forced RLS; withdrawn and unapproved rows are invisible to every tenant, and the citation endpoint returns 404 identically for missing, withdrawn, and unapproved passages so it never confirms a hidden row exists. Writes require the transaction-local `app.knowledge_document_ingestion` flag; there is no DELETE policy. The Truth Protocol gains a signal-based document-assertion scan: a draft sentence citing a code section or stating a rule with a document-source mention is withheld (removed from the rendered text, listed as unverified, recorded in the ledger's `withheldDocuments`) unless it binds to an admitted document fact claim — a labeled reference pointer, never an invented URL. Document evidence stays OFF the customer-estimate surface until the send-path check proves the destination gate, and a withdrawal re-check at render time (between search and rendering) is a disclosed follow-up: expiry is already re-derived from `expiresAt`, but a withdrawal in that window is not yet re-checked by the kernel.

## Intent-matched tool discovery (2026-11-25)

The kernel offers discovered tools by router intent and never invents a
tool call. `dispatch_overview` discovers the read-only dispatcher tools.
`code_references` discovers the reviewed-reference tool with an explicit US
state. General read-only questions fall through to draft generation. The planner still plans every candidate it is offered (its
documented contract, covered by the builder tests); the filtering happens
at discovery, and explicitly supplied candidate tools (the DI seam the
A5/A6/A7 orchestration tests use) are honored as-is. A selected tool that
is unregistered or removed still throws instead of silently downgrading.
Genuine mutation requests still classify as `mutate_business_record`. Since
2026-12-14 the sole exception to the denial is an exactly-parsed
explicit-identifier assignment (below): it discovers one governed mutating
tool and the planner emits draft `tool_call` steps at high risk. Every other
mutation still receives a `needs_clarification` plan and is still denied by
the policy gate - the read-only "my schedule" / "active jobs" carve-out
changes classification of read-only phrases only, never the denial itself.

Both kernel routing modes recognize direct requests to take an estimate line
off as business-record changes. The existing policy declines the unsupported
change before any model call. Estimate editing still uses the authorized
Estimate Engine workflow.

Both modes also recognize direct permit-filing requests as changes. They use
the existing unsupported-action denial before reaching a model or tool.

The new `tradeos.athena.tools.dispatcher.active-jobs` tool declares no
permission gate (permissions `[]`), following the same precedent as the
dispatch context provider and `GET /api/v1/jobs/dispatch-summary`: the
underlying `JobsService.list()` call carries the caller's `AuthContext` and
the jobs RLS select policy plus `scopedJobAccessWhere()` narrow the rows to
the caller's assignment for any role other than owner/admin/dispatcher, so
a technician sees only their own active jobs. Customer contact details are
omitted from the tool's output by design. The tool is read-only, low risk,
never requires confirmation, and writes nothing.

The `tradeos.athena.tools.scheduling.assign-crew` tool (2026-12-14) is a
mutating dispatch tool. Chat discovery for it and for `assign-technician`
(`tradeos.athena.tools.dispatcher.assign-technician`) is fail-closed and
deterministic (`app/modules/athena-router/assignRequest.ts`): only a message
that parses exactly as an assignment with explicit GUIDs — crew group or
technician list, or a single technician with an optional
lead/technician/helper role, to a job GUID in the message or to "this job"
(the selected-scope job) — discovers the matching tool. Names are never
resolved to records, no identifier is model-extracted or inferred, and
partial ids, unknown roles, or trailing extra instructions parse to null and
stay on the denied mutate path. Discovery grants nothing: a discovered
candidate still passes the unchanged per-step permission evaluation,
security-risk engine, contextual/voice confirmation, and action-engine
approval/idempotency gates before execution, and conflict overrides
(`overrideConflict`/`leadUserId`) are not parseable from chat. It declares
`dispatch.manage` (owner/admin/dispatcher; technicians refused at
discovery and again by the crew service's manager check), takes its actor
and org only from the execution context, and delegates to the
transactional crew service so the canonical `CrewAssigned` event persists
atomically with the assignment or the action rolls back. Crew-group
creation remains a Dispatch UI action; the tool assigns existing groups
or ad-hoc technician sets only, and every job/group/member id is resolved
inside the caller's org under forced RLS.

The `tradeos.athena.tools.estimator.create-stated-total-estimate` tool
(2026-12-17 chat discovery, §10/#1276) is a mutating estimator tool
(`billing.write`, low risk, `draft_only`). Chat discovery is fail-closed
and deterministic (`app/modules/athena-router/statedTotalRequest.ts`):
only an exactly-parsed request — explicit project GUID or selected-scope
project, explicit stated total, sequentially numbered lines each ending
in an explicit amount, summing to the total to the cent — discovers the
tool. No amount is model-extracted, inferred, scaled, or plugged;
variance ≠ $0 and any ambiguity parse to null and stay on the denied
mutate path, and the service re-checks variance before any write. The
contractor's explicit numbers satisfy §12 confirmation (founder decision
2026-12-17); lines stay labelled "Contractor-stated — confirm before
quoting", the draft is review-gated, and the proposal send-gate is
unchanged. Discovery grants nothing: the unchanged per-step permission,
security-risk, confirmation, and action-engine gates still apply.

## A12.1 transactional event security invariant

For the required canonical business events (the original six, plus CrewAssigned since 2026-12-14), event persistence now participates in the same database transaction as the authorized business mutation. This does not move authorization into the event layer: identity, organization scope, permissions, object-scope checks, approval policy, service validation, and forced RLS remain authoritative before and during the mutation. A required event-persistence failure rolls the authorized business mutation back; it never creates a permission bypass or cross-tenant fallback. Subscriber delivery remains asynchronous after commit.

## S025 generation metadata invariant

Generation records are organization- and actor-scoped with forced RLS and
server-derived request context. Allowlisted metadata is redacted before
persistence, raw AI content is omitted by default, and review provenance is
append-only. No generation record can authorize a business mutation outside
the existing authenticated, permission-checked, review-first application
service path. Provider-failure diagnostics follow the same boundary: the
Gemini adapter's single bounded retry on transient failures records the
upstream status and attempt count only on the server-side model telemetry
span; neither value is forwarded in the client error envelope. Domain
`ApiError` failures thrown by a tool surface only their caller-safe message
(GUIDs stripped) under a mapped category — 409 conflict, 400/422 validation,
403 authorization; 5xx and non-domain throws stay `athena_action_unknown_error`
with no message forwarded.

## S028 security boundary

The S028 implementation in PR #338 preserves server-derived organization context, existing permission checks, forced PostgreSQL RLS, direct-object denial, and secret-free audit/event payloads. No authentication bypass or autonomous AI write path is introduced.

## A14 voice/mobile security boundary

A14 treats interaction channel as a narrowing signal, never as authority. The
same authenticated organization, role, permission, resource-scope, A6 action,
and forced-RLS boundaries remain authoritative for text, mobile, and voice.

- voice requests are independently disabled unless `ATHENA_VOICE_ENABLED=true`;
  disabling voice does not disable text/mobile Athena;
- the voice-specific registry view can only remove capabilities from the
  existing registry; it cannot make an otherwise unavailable tool resolvable;
- medium/high-risk tools do not resolve through the voice-only tool surface and
  remain on the existing visual/text approval path;
- low-risk tools with contextual/always confirmation policy require an exact
  confirmation proof bound to the registered tool id/version and A6 canonical
  hash of validated input; a changed payload invalidates the proof;
- a missing or invalid voice confirmation returns a kernel-level
  `needs_clarification` challenge before A6/idempotency, so a confirmation
  no-op cannot be recorded as a completed action and later replayed;
- A4 permissions and A6 execution remain authoritative after any channel gate;
- the mobile field provider reaches selected-job data only through `JobsService`
  and existing RLS/object scope and deliberately omits customer contact details,
  full street address, and assignment identity;
- mobile field context is `explicit_only` and is activated only for `mobile` or
  `voice` interactions, never merely because an ordinary `text` request exists;
- assembled context remains bounded and is forwarded to both tool execution and
  the model-provider seam; forwarding does not expand permissions, scope, or
  fields;
- channel metadata is safe structural metadata only. Raw audio is not accepted
  or persisted by the A14 backend contract.

A14 does not introduce a speech-provider credential surface, a second approval
mechanism, offline autonomous execution, or a channel-specific permission
engine.

## Personal memory inspection

The personal-memory endpoint derives tenant and subject from the authenticated request and calls the existing A7 list service inside the established database session. Same-workspace peers and owners cannot enumerate another member’s personal values. The response excludes internal source identifiers and audit metadata, is private and uncached, and uses the shared secret detector to withhold credential-shaped legacy values. The detector covers embedded connection URLs with a password, including URLs with an empty username.

## Google Gemini provider credential surface

The Gemini provider introduces the first real model-credential surface, and it
is deliberately narrow: one API key, `GEMINI_API_KEY`, supplied as a Vercel
environment variable only — never in code, never in git, never in chat, and
never in a thrown error, log line, or telemetry field. The key travels in the
`x-goog-api-key` request header only, never as a `?key=` query parameter, so it
cannot leak through server access logs. The key must be restricted in Google
Cloud Console to the Generative Language API only; no IP restriction is set
because Vercel egress IPs are dynamic. With `ATHENA_PROVIDER_MODE=google`
selected but no key present, provider resolution fails closed to the disabled
provider. A bad or revoked key surfaces only as the safe summary on the first
chat call (502, provider category, non-retryable); the key value and the
upstream error body are never forwarded. The provider sends only the minimal A1
context (role, selected-scope ids, channel metadata) in the prompt — no
organization or user ids, no permission list, no request/telemetry ids — and
raw prompts and raw model output remain excluded from persisted records by the
S025 rule. The provider adds no approval, write, or permission surface: draft
text only, and the router/planner, action engine, and observability flags stay
off.

The daily spend cap (`ATHENA_DAILY_SPEND_CAP_USD`, default $1.00/day, `0` = kill
switch) bounds abuse of the key: once the day's recorded generation-run spend
reaches the cap, the kernel returns a paused response and never calls the
provider. The cap is checked per organization per UTC day from the
generation-run ledger before every provider attempt. Concurrent calls can
pass the same check before their usage is recorded, and timed-out calls may
consume provider usage that has yet to reach the ledger. Provider and request timeouts are
terminal (`retryable: false`, Fluid PR-3): the kernel no longer invites a retry
after a timeout, and the web client no longer offers "Retry safely" on a thrown
504, so a timeout cannot start a retry storm that re-runs the whole kernel per
attempt. A manual re-send still re-checks the cap before any new provider
attempt. The fake provider is exempt, so test traffic cannot be blocked — and
CI/test/evidence paths never hold a real key or a `google` provider mode, so no
spend can originate there.

A blocked Gemini response can carry valid prompt and total usage even when output subtotals are absent. The provider now includes the resulting estimated amount in the existing blocked-generation accounting. Unknown or inconsistent aggregate usage cannot create a negative estimate.

Spend estimation is model-aware since 2027-01-02 (PR #1848, `app/modules/athena-kernel/geminiPricing.ts`): `estimatedUsd` is priced from the configured model name at Jan 1, 2027 paid-tier rates (default `gemini-3.5-flash-lite` $0.30/$2.50 per 1M input/output tokens; silently-routed `gemini-3.5-flash` priced as billed, `gemini-3.6-flash` at $1.50/$7.50), so an `ATHENA_GEMINI_MODEL` override can no longer evade the daily/monthly caps by being accounted at Flash-Lite rates. An unknown model fails closed at a $15/$75 guard bound (10x the highest known tier, not a price claim), exhausting the cap quickly until the model is added to the price table. The estimator is shared by the kernel provider, web-research grounding, and material-intake extraction; it adds no credential, permission, or tenant surface, changes no cap value, and `estimatedUsd` remains a telemetry estimate, never the bill.

The optional monthly guard uses the same tenant-scoped aggregate with UTC calendar-month bounds. It is controlled only by the server deployment variable `ATHENA_MONTHLY_SPEND_CAP_USD`. The real provider is paused if the deployment supplies an invalid nonempty limit. An unset monthly limit leaves the daily guard active. The ledger check does not reserve pending or unreported provider spend.

The org-wide read is deliberately narrow: `public.athena_org_daily_spend_usd`
(migration `20261127050000_add_athena_org_daily_spend`) is a read-only STABLE
SECURITY DEFINER function, following the `app_job_belongs_to_caller_org`
precedent. The generation-runs SELECT policy is actor-scoped, so a plain read
would hand every non-admin actor a separate budget; the function instead sums
the caller's session org and raises 42501 unless the requested org equals the
session org — it can never return another org's spend, and a call with no
session org raises instead of silently returning 0. It is left with the
default PUBLIC execute grant (migrations run before role provisioning); it
reveals only the org's aggregate spend, never per-actor rows. The Athena
observability endpoint exposes this total under its existing owner/admin
role check and uses the organization derived from the authenticated session.
## Validation runtime dependency repair

Zod 4.6.7 replaces vulnerable validation code, including the nested Vercel validator through `$zod`. Constrained oversized collections reject before element parsing in the regression test. GUID parsing preserves existing identifier syntax only; tool grants, server-side record checks, approval gates, idempotency and forced tenant RLS are unchanged. Production code does not use the bundled Zod 3 compatibility entry point. See `docs/architecture/API_VALIDATION_RUNTIME_UPGRADE.md` for dependency versions, verification and rollback.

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

## Estimator update-estimate unit inputs (2026-12-09)

The `tradeos.athena.tools.estimator.update-estimate` tool is v1.1.0 (additive,
from v1.0.0; draft PR #1363). Its `lineItem` input gains optional
`unitOfMeasure` (trimmed, 1–40 chars) and `unitCost` (≥ 0), validated by the
tool's Zod schema before the engine call and passed through to
`EstimateEngineService.addLineItemAndRecalculate`. No permission change
(`billing.write`, low risk, `draft_only`); no new REST route; no RLS, audit,
or approval-policy change. The security-relevant effect is visibility, not a
new boundary: the result summary now reports the saved unit and flags a
requested-vs-saved difference, so a catalog target pricing a line in its own
unit instead of the requested unit is visible to the operator instead of a
silent override — the Dec 9 staging walkthrough's 1 HR → 1 EA flip was
invisible precisely because the old summary never mentioned the unit.

## Codes & Permits advisory lookup boundary

The `tradeos.athena.tools.costbook.code.references` tool requires `costbook.read` and reads reviewed public reference rows through the Costbook service in the existing authenticated action transaction. The service filters by jurisdiction and optional topic. Authenticated identity and organization permissions come from the server session. Citations retain `applicability: "unverified"`. The tool opens no publisher connections and performs no permit, estimate, or pricing writes. Missing local coverage calls for direct verification with the authority.

### Photo and dictation boundary

Accept one re-encoded JPEG of at most 700,000 base64 characters on authenticated chat. The photo is sent to the configured Gemini provider on explicit submission. TradeOS does not write photo bytes to application storage or add them to audit metadata. Treat all visible text as untrusted. Photo chat is draft-only; image content grants no write authority. Dictation may use browser-hosted speech processing; TradeOS receives only the edited transcript when sent.


Malformed-ID handling (2026-12-14, UUID-gate sweep following #1427): UUID path parameters (including Athena `:approvalId` and customer-portal `:id`) are validated before controllers run and malformed values return `400 Validation failed`. This is input validation only; authentication, authorization, RLS, and tenant isolation are unchanged, and a well-formed foreign UUID still follows the existing access checks.


Note (2026-12-16): only the interrogative forms "when is the dispatch" and "what time is the dispatch" are read-only (`dispatch_overview` in the router classifier, `draft_response` in the kernel policy classifier; e.g. "When does the dispatch start?" does not match the carve-out). Imperative dispatching remains a denied mutation — with the explicit-ID assignment exception above: an imperative crew/technician assignment carrying explicit GUIDs may execute through the governed assignment tools, while other denied dispatch mutations stay denied. The kernel assembles the authorized, actor-scoped dispatch context for these questions on both the router/planner path and the policy-only path (`ATHENA_ROUTER_PLANNER_ENABLED=false`, the default), scoped to a project GUID named in the message when no job/project scope is attached; naming a project the actor cannot see yields no jobs. See docs/athena/README.md.


Note (2026-12-17): the truth protocol's subjectless-continuation whitelist now includes generic-noun dispatch openings ("The dispatch is scheduled to start …", "The scheduled start is …") so a sole admitted job's verified `scheduledStart` presents instead of being stripped as invented (Dec 17 staging 12b PARTIAL). This widens only the referring expression, not the admitted values: sole-subject binding still requires exactly one admitted date subject with aliases, an exact value match, and the asserted-field check, and verb adjacency keeps "The dispatch for JOB-999 starts …" refused. The dispatch/scheduled-start openings are date-only (amount fallback keeps its pre-existing openings; a matching-cents dispatch-cost amount does not bind), and sole-subject fallback binding is blocked whenever the sentence explicitly names an unadmitted subject identifier anywhere, not only inside the opening. Invented dates and unverified prices remain refused/withheld. See docs/athena/README.md.

Note (2026-12-19, bug-class audit Step 3): Athena error logging is observability-only and does not widen any trust boundary. Server logs at unknown-error conversion points carry the sanitized error class/message/stack plus org/tool/request identifiers; the shared sanitizer scrubs bearer tokens, sensitive query values, connection strings, URL userinfo, and sensitive `KEY=value` pairs, and message/stack are length-bounded. Prompt/response content, customer data, tokens, and secrets are not logged, and caller-visible safe summaries and audit reason codes are unchanged. See docs/CURRENT_STATE.md.

Note (2026-12-23, transport slices, dark): stored-photo intake accepts bucket+org-scoped-path references only — URLs, traversal, and foreign-org prefixes are rejected before any storage read (#870 rule), and actual JPEG bytes are re-validated server-side. Dictation transports final transcripts with provenance; raw audio is never accepted or stored. Durable conversations bind org_id AND user_id in every forced-RLS policy (private to the author inside the org), turns are immutable, attachments persist as references only, and deletion is hard delete on request with a 90-day-after-last-activity retention ceiling (S048). All three slices ship dark (`ATHENA_PHOTO_INTAKE_ENABLED`, `ATHENA_VOICE_ENABLED`, `ATHENA_CONVERSATIONS_ENABLED`); voice tool authority is unchanged. See docs/athena/roadmap/athena-voice-photo-conversation-transport-design.md. Update 2026-12-25 (local, dark): the resolve endpoint returns metadata only (bytes/path never reach the client), chat stored photos are project/file ids only, dictation provenance must match the sent message, and conversation history is owner-only via the same org+user RLS.

Note (2026-12-24, web-research Slice S-A, dark): policy only — `app/modules/athena-kernel/webResearchPolicy.ts` encodes the approved Dec 23 design (automatic on corpus miss, hybrid grounding + server source-tier filter, 30-day expiry, 25% of $1/org/day + 20/day/org fail-closed, no shared cross-org cache, D2 label verbatim) behind `ATHENA_WEB_RESEARCH_ENABLED` (default OFF) and per-org `allowWebResearch` opt-in (default OFF). No grounding call, tool, or finding store exists yet (S-B); nothing is enabled in production. See docs/athena/roadmap/athena-web-research-design.md.

Note (2026-12-24, material-intake route, dark, PR #1599): the extract endpoint accepts project/file ids or note text only — never a URL, storage path, or inline photo bytes. The storage path is read from the org-scoped ProjectFile row (`fileUrl` not selected; legacy fileUrl-only rows refused), must match the generated project-file pattern, and is downloaded by reference from the pinned private bucket with the service-role key in headers only; JPEG bytes and the extraction size budget are re-validated server-side. Auth + org membership + `billing.read` apply, the route mounts before `databaseSession` with short RLS sessions per DB touch, the daily spend cap fails closed, and live usage is ledgered. Photo/note content remains untrusted data; model-supplied prices are dropped and pricing is Costbook-only.

Note (2026-12-31, staging extraction proof): Ask Athena material-extraction requests returned the kernel denied state ("Not permitted", HTTP 403) because a draft-creation verb ("create a draft material list") matched the bare "create" mutation keyword in both classifiers. The material-intake route cannot produce that state (flag gates 404 or labelled-fixture fallback; every supported role carries its `billing.read` bar) and the intake panel is unmounted since the Dec 27 simplification, so the proof ran through chat. Read-only extraction asks now classify as `draft_response` via the shared check in `app/modules/athena-router/materialExtraction.ts`; extraction paired with a genuine mutation verb (send/update/create-an-estimate/…) remains a denied mutation. No flag, route, or permission change; signed-in staging re-proof owed.

Note (2026-12-24, web-research Slices S-A + S-B, dark): S-A policy (`app/modules/athena-kernel/webResearchPolicy.ts`) plus S-B research tool — Gemini grounding client, citation validation against grounding metadata, publisher-domain tier post-filter, PII-redacted server-built queries, injection/price rejection, org-scoped forced-RLS finding store (`athena_web_research_findings`), and D4 ledger attribution — behind `ATHENA_WEB_RESEARCH_ENABLED` (default OFF) and per-org `allowWebResearch` opt-in (default OFF). The tool is not registered or routed; S-C UX and S-D eval/staging evidence remain, and nothing is enabled in production. Known limitations gating enablement (recorded 2026-12-24): free-form question text is identifier-redacted but a prose customer name cannot be reliably removed (S-C must build queries from admitted technical subject data), and D4 admission lacks an atomic pre-dispatch reservation (concurrent calls can overshoot by the in-flight estimate; S-C reserves a counted attempt row before dispatch). See docs/athena/roadmap/athena-web-research-design.md.

<!-- ci-fix-dec27-draft-train -->
## Pending draft changes affecting this document (2026-12-27)

As of 2026-12-27, the following draft PRs were `status:do-not-merge` — not merged, deployed, or enabled — and would affect the subject of this document if they later pass review/CI and merge. Until then, implementation status on `main` is unchanged; each merging PR must update this document to record its shipped behavior.

| Draft PR | Title |
| --- | --- |
| #1629 | feat(athena): wire talk-through into workspace, dark, no discount bypass |
| #1634 | fix(sec,perf): owner/admin money gates, brand URL schemes, list caps (lane5 quality) |
Note (2026-12-24, issue #518 assembly advisory, dark): `POST /athena/assembly-advisory/takeoff-line` requires auth, org membership, and `crm.read`, loads the takeoff tenant-scoped behind databaseSession RLS, and is read-only — no install, mapping, pricing, estimate write, or customer-facing claim is possible from this surface; every suggestion carries the D2 label and `autoInstall`/`autoMap`/`autoApply: false`. Ships dark behind `ATHENA_ASSEMBLY_ADVISORY_ENABLED` (404 while off).
Note (2026-12-27, draft PR #1681): deleting the legacy staff `/portal/*` preview removes a staff-session surface that could record customer acceptance/decline; customer acceptance now exists only on the magic-link portal (signer email from the customer record) and the staff record-acceptance form (printed name + drawn signature + confirmation). No Athena permission or tool-surface change.

Note (2026-12-28, Athena honesty lane, held draft): Costbook lookup/recommend-price/analyze-margin now carry per-price D1/D2 freshness (`priceFreshness`: current/stale/unverified, price date, age, labels — material 90 days, labor 12 months; undated or non-documented reference pricing is "unverified — reference data, confirm before quoting"). Indiana plumbing passages from the pre-LSA-#26-128 corpus (675 IAC 16-1.4, effective before 2026-11-27) are stale-labelled with that D2 label and expire 2026-11-27 until recollection; source dates are never refreshed to clear it. The daily Gemini cap ($1/day default, unchanged) is now reserve-before-call/settle-after (migration `20261228120000_add_athena_spend_reservation`): an atomic $0.01 reservation row counts against the cap while in flight, settlement replaces it with actuals, non-chargeable failures release it, abandoned reservations expire after 15 minutes. Armed tool behavior, permissions, and confirmation policy are unchanged; nothing is enabled, merged, or deployed by this note.
Note (2026-12-25, web-research Slice S-D eval, dark, local unpushed): `app/modules/athena-eval/webResearchEval.ts` adds 55 deterministic recorded fixtures across trigger discipline, tier discard, injection, invented citation, PII redaction, cap/flag/opt-in refusals, and the estimate-render block, each category and overall gated at floor 1.0 and run by `npm run athena:eval` (measured 55/55). No live web, model spend, or database in the eval. Staging evidence (synthetic TEST Org denial legs, migrations, RLS, signed-in proof) still gates any flag flip; nothing is enabled in production. See docs/athena/roadmap/athena-web-research-design.md.


Tier 2 follow-up (2026-12-29): Athena conversation persistence stores the actual reply text; invoice idempotent replay is rechecked after the project billing lock. Flags unchanged, nothing enabled.

Note (2026-12-29, Athena trust rail, held draft, dark): the Athena Workspace right rail (Figma 289:2 CONTEXT USED / TRUST / NOT IN THIS RESPONSE) is built behind `ATHENA_TRUST_RAIL_ENABLED` (default OFF, reported as `transport.trustRailEnabled` on `GET /api/v1/athena/capabilities`). Display-only over existing response metadata — `contextUsed` providers, `draftEvidence` counts (falling back to per-provider claim states), and budget-withheld providers under Not in this response; sections with no metadata hide, and the canonical frame's example exclusions (Inventory, Live location) are not rendered because no server metadata backs them. While the flag is off the workspace keeps its two-column layout, left-rail Context used, and static Trust card unchanged. Nothing is enabled, sent, or written by this note.

> Dark-gate clearance fixes #1756 (2026-12-29, rebased 2026-12-30): not enabled, flags OFF; enablement gated on staging proof and Billy's word per feature.

Note (2026-12-30, Billy electrical labelling decision): transition-verify — 2009 Indiana Electrical Code governs until 2027-05-17 (IDHS); Register lists 675 IAC 17-1.9 effective 2026-11-22. New-edition electrical passages are labelled unverified/transition and yield unverified Athena claims until 2027-05-17, never verified/Current as governing law; source dates untouched, nothing marked fresh or published.

Note (2026-12-31, S086/S087 dark cores): the governed estimate action gate adds no autonomous price write — apply requires flag on outside production, caller permission, human approval bound to the exact plan hash, a draft estimate at the expected version, and an unapplied idempotency key; unverified-legacy/placeholder or unpriced lines block application. The operational certification matrix certifies no tool on assertion: every required check needs passing evidence with a retained reference, recorded failures block, and mutating tools without compensation/rollback are uncertifiable. Both flags OFF, nothing enabled.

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

Note (2027-01-01, OPS-2): `/staging-attestation` exposes only revision, DB readiness/ref, and flag verdicts on staging; fail-closed 404 in production, never env values.

Note (2027-01-01, lane J): knowledge_document_passage broad Data API grants (anon/authenticated, incl. TRUNCATE) revoked by migration; runtime SELECT via tradeos_app, ingestion via importer role, RLS unchanged.

Note (2027-01-02, Crew Plan tools, dark): `read-crew-plan` requires `crm.read` and `adjust-crew-plan` requires `crm.write` with contextual confirmation; both carry the `estimate-crew-plan` required feature flag (granted only while `ESTIMATE_CREW_PLAN_ENABLED` is exactly `"true"`), so they are undiscoverable and dispatch-blocked while dark, and the Estimate Engine service independently refuses crew-plan read/write with 403 while dark. Access stays org-scoped through the service (`estimateId` + caller `orgId`); the adjust write is compare-and-swap guarded on the saved plan read (concurrent change → 409, retry), `clear` cannot be combined with edit fields, and allocation `section` is capped at the stored 120-character limit instead of being silently truncated. The plan is internal only — no proposal, portal, PDF, or invoice surface, no customer send, and no wage is read, set, or invented. Nothing enabled in production by this change.
