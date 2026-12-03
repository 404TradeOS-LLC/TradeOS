---
status: current
owner: platform
last_verified: 2026-12-02
source_of_truth: false
---

# Athena Intelligence Upgrade

Source inspected: TradeOS main at `8fafa23b62ed9c68e918e44c257aa21de12ad1e6`. The matrix separates reachable code from deployment and acceptance evidence. Test paths identify coverage to run. The existence of a test is not a pass result.

Refresh note 2026-12-02: the matrix rows above now reflect main `8fafa23b` (#1249). The Dec 1 evening merges (#1218–#1221, #1231–#1234), the AIE-002 context-delivery fix (#1241), the AIE-006 code-reference fix (#1225), the grounding fallback (#1236), and the AIE-009 remainder (#1245) are recorded in the AIE implementation queue below. Two corrections applied from the 2026-12-01 audit: "293 assemblies" is 289 real assemblies + 4 synthetic assembly-index group records (`app/modules/knowledge-runtime/repository.ts:56-60`, verified against the vendored data on current main — `costbook.json` holds 289 assemblies and 1,795 cost items, `assembly-index.json` holds 4 group records); the "293 / 1,795" counts come from the vendored Knowledge Engine dataset, and Costbook search now falls back to that dataset as reference rows (#1236) instead of reading org-scoped DB tables only.

## AIQ-01 capability matrix

| Capability | Classification | Runtime and test evidence | Dependency or gap |
| --- | --- | --- | --- |
| Kernel and lifecycle | Implemented but unverified | [Chat controller](../../../app/backend/controllers/athena.controller.ts) validates input and supplies authenticated actor to `AthenaKernelService.handleRequest` in [service.ts](../../../app/modules/athena-kernel/service.ts). [Lifecycle tests](../../../app/tests/athena-kernel.lifecycle.test.ts) cover transitions. | Authenticated entry uses scoped DB transactions around persistence and application actions. Verify installed flags, API identity and chat behavior at staging. |
| Provider and model selection | Partially implemented | [provider.ts](../../../app/modules/athena-kernel/provider.ts), `resolveAthenaProvider`, Gemini adapter, fake and disabled adapters. [Gemini tests](../../../app/tests/athena-kernel.gemini-provider.test.ts). | Environment selection and model override. No benchmark-driven per-request model routing. [Spend cap](../../../app/modules/athena-kernel/spendCap.ts) applies to Gemini. |
| Prompt composition | Partially implemented | `GEMINI_SYSTEM_PROMPT` and request composition in [provider.ts](../../../app/modules/athena-kernel/provider.ts). [Provider tests](../../../app/tests/athena-kernel.gemini-provider.test.ts). | Admitted provider sections now render into the model input with provenance and freshness metadata (AIE-002, #1241); the claim builder is the evidence composer (AIE-003 Slice 1, #1249). No tool calling or conversation transcript in this adapter. |
| Context assembly and relevance | Partially implemented | [contextRegistry.ts](../../../app/modules/athena-kernel/contextRegistry.ts) registers Customer, Dispatch, Estimate, Knowledge Engine, Memory, Costbook and Mobile Field. [assembler.ts](../../../app/modules/athena-context-engine/assembler.ts), `assembleAthenaContext`, applies activation, permission, budget and cache rules. [Assembler tests](../../../app/tests/athena-context-engine.assembler.test.ts). | Intent and scope drive provider selection. The Knowledge Engine context provider supplies stats, trades, and query-matched reference results (#1241). Contradiction resolution and model evidence use remain unverified. |
| Attribution | Partially implemented | [Kernel](../../../app/modules/athena-kernel/service.ts) returns `contextUsed`. [Workspace tests](../../../web/src/components/athena/athena-workspace-contract.test.ts) cover rendering. | Counts describe admitted provider sections; the kernel result also carries per-claim evidence from the claim builder (AIE-003 Slice 1, #1249). See the acceptance and dependency evidence still owed below. |
| Tool registry and execution | Implemented but unverified | `createProductionAthenaToolRegistry` in [registry.ts](../../../app/modules/athena-tools/registry.ts) registers estimating, dispatch, field, office and Costbook tools. [Dispatcher tests](../../../app/tests/athena-tool-registry.dispatcher.test.ts). | Registered tools are subject to discovery, flags and action policy. Registration alone does not establish contractor chat reachability. |
| Router and planner | Partially implemented | [classifier.ts](../../../app/modules/athena-router/classifier.ts), `classifyAthenaIntent`, and [planner.ts](../../../app/modules/athena-planner/planner.ts), `buildAthenaPlan`. [Planner tests](../../../app/tests/athena-planner.builder.test.ts). | Keyword intents and bounded tool selection. No verified adaptive multi-step reasoning and result verification loop. |
| Knowledge Engine | Partially implemented | [KnowledgeRuntimeService](../../../app/modules/knowledge-runtime/service.ts) uses the loaded catalog through [repository.ts](../../../app/modules/knowledge-runtime/repository.ts) and deterministic [matcher.ts](../../../app/modules/knowledge-runtime/matcher.ts). [Service tests](../../../app/tests/knowledge-runtime.service.test.ts). | Keyword search with a stopword list and whole-word/phrase matching (#1245), trade/type filters, provenance, and scope warnings exist. Authoritative document ingestion, jurisdiction and effective-date filtering, and hybrid retrieval lack verified runtime paths. |
| Memory and persistence | Partially implemented | [Memory service](../../../app/modules/athena-memory/service.ts), `createAthenaMemoryService`, and [writePolicy.ts](../../../app/modules/athena-memory/writePolicy.ts). [Service tests](../../../app/tests/athena-memory.service.test.ts) and [RLS suite](../../../app/tests/athena-memory.rls.integration.ts). | Verify per-scope review, correction, deletion and retention journeys before expanding automatic memory. |
| Conversation persistence | Missing | `conversationId` is accepted and carried in [kernel types](../../../app/modules/athena-kernel/types.ts). [Workspace contract](../../../web/src/components/athena/athena-workspace-contract.test.ts) expects no conversation ID in the workspace chat request. | Execution and generation records exist in [Prisma](../../../app/prisma/schema.prisma). This chat route lacks a durable contractor-visible conversation and transcript replay path. |
| Estimating intelligence | Partially implemented | [AIEstimateAssistService](../../../app/modules/ai-estimate-assist/service.ts), [StructuredAIEstimatorService](../../../app/modules/ai-estimate-assist/structuredEstimator.ts), `scopeClarificationQuestion` in [scopeClarification.ts](../../../app/modules/ai-estimate-assist/scopeClarification.ts), and [Estimate Engine formulas](../../../app/modules/estimate-engine/formulas.ts). [Assist tests](../../../app/tests/ai-estimate-assist.service.test.ts). | Review-first estimate generation and a single deck-footing question exist. Full iPhone photo-to-reviewed-estimate acceptance remains blocked on approved nonproduction evidence. |
| Costbook | Partially implemented | [Costbook provider](../../../app/modules/athena-context-engine/providers/costbookProvider.ts), [lookup tool](../../../app/modules/athena-tools/costbook/lookup.tool.ts), and [tool contract test](../../../app/tests/athena-tools.costbook.lookup.contracts.test.ts). | Browse and pricing capabilities do not establish that chat used current, approved costs for a specific proposal. |
| Supplier integration | Partially implemented | `runFullCatalogImport` in [ABC catalog import](../../../app/modules/supplier-integration/abcCatalogImport.ts) and `probeAbcSandboxPricing` in [pricing probe](../../../app/modules/supplier-integration/abcPricingProbe.ts). [Probe tests](../../../app/tests/supplier-integration.abc-pricing-probe.test.ts). | Catalog and account pricing are distinct. The shared catalog import handoff does not establish a current tenant quote or an Athena retrieval path. See [handoff](../../SESSION_HANDOFF.md). |
| Events and proactive intelligence | Partially implemented | `createAthenaEventService` in [event service](../../../app/modules/athena-events/service.ts) supports delivery and replay. [Dispatch tests](../../../app/tests/athena-events.dispatch.test.ts). | The default service has an empty subscriber list. Verify proposed consumers against existing Today readiness signals before adding notifications. |
| Approvals and action verification | Partially implemented | `executeAthenaAction` in [engine.ts](../../../app/modules/athena-action-engine/engine.ts) uses permissions, approvals and idempotency. [Engine tests](../../../app/tests/athena-action-engine.engine.test.ts). | Current chat maps awaiting approval to denial. Exercise the approvals queue as its own flow. |
| Observability | Implemented but unverified | [Execution store](../../../app/modules/athena-kernel/executionStore.ts) persists transitions, spans and generation records. [Trace service](../../../app/modules/athena-observability/traceService.ts) and [trace tests](../../../app/tests/athena-observability.traceService.test.ts). | Verify trace completeness, cost estimates and deployment identity under authorized requests before comparing provider performance. |
| Voice and vision | Partially implemented | [Mobile policy](../../../app/modules/athena-mobile/policy.ts), channel and voice confirmation types in [kernel types](../../../app/modules/athena-kernel/types.ts), and [mobile tests](../../../app/tests/athena-mobile.contracts.test.ts). | Mobile and voice policy accepts channel metadata. The chat adapter accepts text and has no photo or audio interpretation path. |
| Evaluation and testing | Partially implemented | [Backend scripts](../../../app/package.json) implement `athena:contracts` and `athena:smoke`. [Testing volume](../12-testing/README.md) defines the target eval and performance gates. | The audited source has no `athena:eval` script, cross-domain scenario scorecard, or measured model-quality baseline. |
| Outcome-based learning | Missing | [Estimate Engine service](../../../app/modules/estimate-engine/service.ts) and [memory service](../../../app/modules/athena-memory/service.ts) provide existing seams. | No verified estimate-to-actual reconciliation and reviewed production-rate recommendation loop was found in Athena. |

## DES-4 reconciliation

[#1204](https://github.com/404TradeOS-LLC/TradeOS/pull/1204) landed as
`d1b4604aabe685a66bc89a2e1bd3e7f19a1cc360`. [#1209](https://github.com/404TradeOS-LLC/TradeOS/pull/1209)
landed as `1402570ec70d571e73d0ba79a1cb518aa86d494d` and recorded follow-up
evidence requirements. Verify authenticated two-tenant and lower-privilege
metadata behavior, deployed wire and workspace behavior, count semantics
including the mobile/voice channel distinction, approval contract wording,
and the app lockfile change independently. [Follow-up risk record](../../operations/PR_1204_FOLLOW_UP_RISKS.md)

## Dependency order

| AIQ | Existing owner and next evidence |
| --- | --- |
| 01 Audit | This matrix. Refresh from source, exact-head test results, and authenticated observations. |
| 02 Benchmark | [Volume 12](../12-testing/README.md). Build deterministic fixture coverage first. Track live accuracy, latency and spend in a separately budgeted opt-in suite. |
| 03 Knowledge | Existing Knowledge Runtime and A3 context provider. Measure lexical precision before adding governed document metadata and retrieval. |
| 04 Context | A3/A5 and DES-4. Close attribution evidence, measure relevance, then govern model-visible evidence. |
| 05 Estimator | A12, DES-10 and S053. Keep Scope → Items → Price → Review and exercise structured draft/apply in approved nonproduction. |
| 06 Memory | A7. Verify company, user and project lifecycle and separate proven facts from assumptions. |
| 07 Learning | A7/A8 and estimating service. Compare verified actuals and route recommendations through review. |
| 08 Multimodal | A14. Attach source evidence and contractor corrections to structured extractions. |
| 09 Proactive intelligence | A8/A10 and Today. Prioritize and deduplicate recommendations derived from verified events. |
| 10 Model routing | A1/A5. Compare task-level accuracy, latency, capabilities and bounded cost before routing. |
| 11 Autonomy | A4/A6/A12. Expand through existing service contracts and approval controls. |
| 12 Trade packs | A3/A9 and the Assembly Catalog (#518). Start with evidenced remodeling workflows and reviewed artifacts. |

AIQ is a founder-directed workstream. It does not promote numbered sprints.
S053 remains an authenticated acceptance dependency. Track the approved
nonproduction candidate and tenant fixtures in [#759](https://github.com/404TradeOS-LLC/TradeOS/issues/759).

## AIE implementation queue — audit of 2026-12-01

Audited against main `a21043da` (Dec 1, 2026) by a three-track read-only audit
(startup/repo state, kernel + context with AIE-002 re-verification,
knowledge/costbook/estimating/memory). Statuses use the brief's ledger states
and are not conflated: Implemented means code is on main; Verified locally /
in CI / in staging / Released are separate states a slice earns only with
that evidence. "Pending" means no implementation exists; "Missing" in the
matrix means the same thing for a capability.

Grounding lane delivered as PR #1236, merged Dec 2 as `7f95e688` — branch `fix/costbook-knowledge-reference-fallback` — the item #5 retrieval fallback, Billy's word Dec 1 ~19:06 EST ("Grounding first"). It was the highest-priority implementation task at the time; the queue below starts after it.

### Actual runtime data flow (verified, not intended architecture)

```mermaid
flowchart TB
  U[Contractor — web /athena, job sheet] --> P[Next.js proxy /api/proxy/athena/chat]
  P --> CH[POST /api/v1/athena/chat — requireAuth, before databaseSession]
  CH --> K[AthenaKernelService.handleRequest]
  K --> F{Flags: ATHENA_KERNEL_ENABLED default false}
  F --> R[Deterministic router/classifier — keyword/regex only]
  R --> PL[Deterministic planner — tool selection]
  PL --> A[Context assembler — 7 providers, short RLS tx]
  A --> M[AthenaAIContext sections merged]
  M --> S{Spend cap $1/day/org}
  S --> G[GoogleGeminiAthenaProvider.generateDraft]
  G --> RB[renderGeminiContextBlock — minimal block + admitted sections with provenance/freshness (AIE-002, #1241)]
  RB --> LLM[Single stateless generateContent — gemini-3.5-flash-lite, temp 0.3, 1024 tokens, thinking LOW]
  LLM --> D[Draft text — returned, not stored]
  D --> T[Telemetry + generation ledger — no raw prompts/outputs]
  PL --> T2[Tools: planner-selected only, action engine, dormant by default]
  T2 --> AP[Approvals / idempotency / rollback]
  M --> T2
  subgraph DET[Separate deterministic path — no LLM]
    EA[Estimate assist generateDraft] --> KR[Knowledge Runtime — vendored JSON, in-memory linear scan]
    EA --> DB[Org DB pricing — getUnitCost]
    KR --> DL[Draft lines]
    DB --> DL
    DL --> HR[Human review — HMAC tokens, idempotency keys]
  end
  KR -.->|counts only| CH
```

The gap the diagram used to make visible is closed: the assembler builds seven provider sections and `renderGeminiContextBlock` now renders the admitted ones into the model input with provenance and freshness metadata (AIE-002, #1241), and the kernel attaches per-claim evidence from the claim builder (AIE-003 Slice 1, #1249). The remaining gap is budget: sections that do not fit the context budget are withheld, and the "withheld" note is not yet surfaced in `contextUsed` (follow-up recorded in #1241).

### Priority 0 — establish truth and fix existing intelligence

| AIE | Title | Status | Dependencies | Branch / PR | Verification evidence | Next action |
| --- | --- | --- | --- | --- | --- | --- |
| AIE-001 | Complete intelligence inventory | Implemented | — | Audit (2026-12-01, main `a21043da`); matrix refresh to main `8fafa23b` (this PR) | Three-track audit; "293 assemblies" relabeled as 289 real + 4 synthetic assembly-index group records, verified against the vendored data on current main | Re-refresh on the next audit base; no open items |
| AIE-002 | Repair context delivery | Implemented | AIE-001 | Merged: #1241 (`e6c1db02`) | Renderer renders admitted sections after the minimal block in fixed order with provenance/freshness headers; assembler stamps sections with the requesting orgId and the renderer renders only matching-org sections; classifier emits estimate/costbook/memory intents; knowledge provider returns query-matched reference results, costbook provider searches by name/SKU | Follow-up: surface the "withheld (context budget)" note in `contextUsed` metadata |
| AIE-009 | Query-driven Knowledge Runtime | Implemented | AIE-001 | Merged: #1220 (`2f136080`), #1231 (`aaba4dc7`), #1233 (`86517377`), #1236 (`7f95e688`), #1245 (`d1d6a161`) | Stopword list added to `searchKnowledgeRecords` (#1245: function/question words never score as matched keywords); `matcher.ts` rerank and `scoreNameMatch` now whole-word / whole-phrase only (shared `nameMatching.ts`); duplicated scope-parse copies in `structuredEstimator.ts` deleted in favor of `scopeItems.ts`; Costbook search falls back to vendored reference rows (#1236) | None — audit remainder complete; further retrieval work tracks under AIE-010 / AIE-031 |
| AIE-003 | Evidence contracts | Implemented (Slices 1–4) | AIE-002, AIE-009 | Slice 1 merged: #1249 (`8fafa23b`); Slice 2 merged: #1254 (`6ec20f72`); Slice 3 merged: #1256 (`e51904c5`); Slice 4 merged: #1257 (`b8ea90b3`); design [Merged design #1243](aie-003-evidence-contracts-design.md) (`f9d79dc1`) | Slice 1: `EvidenceSource` / `AthenaClaim` / `ClaimState` types + pure `buildClaims` in `app/modules/athena-kernel/claims.ts`, wired into the kernel after assembly and attached to the kernel result alongside `contextUsed`; `app/tests/athena-evidence-contracts.test.ts` (22 tests: documented org row → verified-capable, KE reference row → unverified cap, denied/foreign/unstamped/omitted → zero claims, conflicts, user-supplied cap, budget exclusion, real provider-to-builder path); full backend suite 403 suites / 4296 tests pass, `athena:contracts` 47 suites / 443 tests pass. Slice 2 (2026-12-02): per-row claim tags in the section renderers (`provider.ts`, `formatClaimTag` in `claims.ts`), KE reference rows now render their reference unit cost with the tag, one additive system-prompt sentence (§3.3); D1/D2 DECIDED by Billy 2026-12-02 — D1: 90 days for supplier-influenced materials, 12 months for labor rates, dated claim with no `asOfDate` caps at `unverified`; D2(a): `unverified` shown labelled "unverified — reference data, confirm before quoting", never in a customer-facing estimate draft without review. Slice 3 merged 2026-12-02 as #1256 (`e51904c5`): `verifyDraftClaims` + `TRUTH_PROTOCOL_DECISION_TABLE` in `app/modules/athena-kernel/truthprotocol.ts`, wired into the kernel after `generateDraft` (Gate 2) with the verdict on the generation record's `provenanceJson` (Gate 3 ledger); `app/tests/athena-truth-protocol.test.ts` (33 tests at merge; 50 with Slice 4). Slice 4 merged 2026-12-02 as #1257 (`b8ea90b3`): per-claim source coverage (fail closed) + `contextUsed` claim attachment | Slice 4 merged. Staging evidence (a staging chat call showing the tag on a reference price; a staging chat/estimate call exercising a gate; a staging chat answer's `contextUsed` listing claim ids/states) owed after merge + promotion. See post-merge implementation risks |
| AIE-004 | Truth Protocol | Implemented | AIE-003 | Merged: #1256 (`e51904c5`); [Merged design #1243](aie-003-evidence-contracts-design.md) (`f9d79dc1`) | Truth Protocol gates implemented in Slice 3 (2026-12-02): `verifyDraftClaims` + decision table in `app/modules/athena-kernel/truthprotocol.ts`, wired into the kernel draft path; Gate 3 ledger on the generation record. Merged #1256 (`e51904c5`). | Wire the `customer-estimate` destination into the estimate/proposal send path (the kernel calls the verifier only for `contractor-chat` today); staging evidence owed. Gate 2 policy and freshness risks resolved by Slice 4 controlled-clock tests |
| AIE-005 | Claim-level verification | In progress | AIE-003, AIE-004 | Slice 4 merged: #1257 (`b8ea90b3`); follow-up in progress on branch `feat/aie-005-date-fact-scanning` (draft PR #1259, queue owns the merge) | Per-claim source coverage in `verifyDraftClaims` (a matched claim with zero evidence sources re-derives `unknown`, fail closed — including derived claims via their inputs); response-time freshness re-check proven by controlled-clock tests for verified, unverified, and derived claims (Slice 3's `rederiveEffectiveStates` needed no rewrite); `contextUsed` entries carry `claims: { claimId, state }[]` per entry (provider-section counts kept; `app/tests/athena-truth-protocol.test.ts` 50 tests). Follow-up: Gate 2 scans dates (ISO/slash/long-form, subject + field + value binding) and named facts (phrases from admitted `fact` claims, subject-bound); dispatch/mobile `scheduledStart` yields `date` claims and the extractor yields user-supplied `date` claims; no section builds `fact` claims yet (AIE-006 reviewed registry is the first source); `app/tests/athena-truth-protocol.test.ts` 64 tests | Staging evidence (a staging chat answer's `contextUsed` listing claim ids/states) owed after merge + promotion — still owed, not marked done by this follow-up. Follow-up staging evidence (invented date refused; dispatch start repeated) owed after merge + promotion; model-judge, if ever added, is supplemental only |
| AIE-031 | Expand contractor benchmark | Implemented | AIE-001 | Merged: #1219 (`55dd4c6e`), #1221 (`ad74c7d0`); Merged: #1258 (`960def78`) | `athena-contractor-benchmark.test.ts`, ~17 deterministic scenarios; `app/modules/athena-eval/` (fixtures, scorer, runner) + `app/tests/athena-eval.test.ts` (13 tests) + `npm run athena:eval` script. Baseline measured Dec 2, 2026 on main `b8ea90b3`: 11 retrieval cases (fixture + reference-items + reference-assemblies corpora), judged-sets-only micro-averaged precision/recall; 8 estimate cases (2 scope-parse, 3 assembly-match, 3 line-total); retrieval micro-F1 1.0, estimate accuracy 0.875 (7/8 — AM-003 window/roof-flashing gap), aggregate 0.9375. No live-model scoring; reference rows never counted as verified (verified true positives 0 by construction). Metric definitions in `docs/athena/README.md` ("Evaluation baseline") | AIE-032 implemented (uncertainty intervals + sample-size reporting on this baseline). AIE-005 date/fact scanning now unblocked on measured precision |
| AIE-032 | Evaluation methodology | Implemented | AIE-031 | Merged: #1261 (`c713fd63`) | Same benchmark as AIE-031, now with uncertainty intervals + sample-size reporting: 95% Wilson score intervals (z = 1.96) on precision (n = TP+FP), recall (n = TP+FN), and estimate accuracy (n = total cases); F1 and aggregate intervals derived from component endpoints (monotone mapping, labelled "derived"); n = 0 spans [0, 1]. Baseline run: precision/recall 1.0 (n=14, 95% CI [0.7847, 1.0000]), accuracy 0.875 (n=8, 95% CI [0.5291, 0.9776]), aggregate 0.9375 (derived range [0.6569, 0.9888]). `app/tests/athena-eval.test.ts` (20 tests). No model judge | None — methodology defined; AIE-019 model evaluation is unblocked on AIE-031 + AIE-032 |
| AIE-033 | Release targets | Implemented | AIE-031 | Branch `feat/aie-033-release-targets` (draft PR #1262, queue owns the merge) | Targets RT-1–RT-7 recorded in Volume 12 (`docs/athena/12-testing/README.md`, "Release targets — AIE-033"), grounded in the AIE-031 baseline + AIE-032 methodology; no numeric targets existed in repo docs before this record. RT-1 F1 1.0 met; RT-2 accuracy 1.0 not met (0.875, AM-003); RT-3 aggregate 1.0 not met (0.9375); RT-4 verified TPs 0 met; RT-5 n + interval reporting met; RT-6 gates partial (`athena:perf` not implemented); RT-7 assessed on benchmark as run. Athena README "Evaluation baseline" points at Volume 12 | None — targets recorded; AM-003 (AIE-009/AIE-010) closes RT-2/RT-3; `athena:perf` closes RT-6 |
| AIE-034 | Adversarial / regression testing | Partially implemented | AIE-031 | Merged: #1221 (SEC-001/002, KNW-003) | Permissions/tenant-isolation + wall/wallpaper cases only; no adversarial corpus | Build adversarial fixtures from the brief's list (wrong SKUs, fabricated code sections, stale quotes, poisoned knowledge, foreign-tenant records) |

### Priority 1 — acquire and maintain knowledge

| AIE | Title | Status | Dependencies | Branch / PR | Verification evidence | Next action |
| --- | --- | --- | --- | --- | --- | --- |
| AIE-006 | Source Authority Registry | Implemented | AIE-009 | Merged: #1225 (`930efe11`) | #1225 connects code/permit questions to the reviewed Costbook registry (state + optional county → advisory citations + official URLs, read-only tool, `costbook.read`); ABC catalog schema + import exist; BLS/INDOT static ingestions exist | Cross-source governed registry (beyond the reviewed Costbook registry) remains open follow-up |
| AIE-007 | Construction taxonomy | Partially implemented | — | None | Trade taxonomy exists in Knowledge Engine (`trade-taxonomy/taxonomy.md`); UNSPSC never evaluated | Evaluate UNSPSC vs existing classifications before adding another taxonomy |
| AIE-008 | Relationship intelligence | Pending | AIE-007 | None | No relationship graph or typed-relation store found | Unsequenced in the brief's Section 16 order (30 numbered items for 36 AIE tasks; AIE-008 is the one not placed) — sequenced here in Priority 1 after AIE-007 as its natural neighbor; design on existing relational infrastructure, graph infra only on measured need |
| AIE-010 | Hybrid retrieval | Pending | AIE-009, AIE-031 | None | Plans only (`retrieval/semantic-search.md`, `vector-search-plan.md`); zero embeddings/pgvector in `app/modules/*`; `settings.embeddingsModel` field unused | Benchmark the lexical baseline first; evaluate pgvector only on measured gaps |
| AIE-011 | Document intelligence | Pending | AIE-010 | None | `documents/` generates PDFs only; no extraction | Ingestion fixtures with tables, footnotes, diagrams |
| AIE-012 | Research orchestration | Pending | AIE-014 (isolation first) | None | Provider has no tools; no workflow exists | Design the bounded workflow; do not enable before AIE-014 is verified |
| AIE-013 | Research providers | Pending | AIE-012 | None | No `googleSearch` / `urlContext` / web fetch in Athena (grep: zero hits) | Verify Gemini Search grounding / URL Context capabilities against current official docs |
| AIE-014 | Research isolation | Partially implemented | — | None | `athena-security/promptInjection.ts` exists; SSRF protections, payload limits, audit trails not verified in this audit | Verify isolation controls; add adversarial fixtures |
| AIE-015 | Knowledge lifecycle management | Pending | AIE-006 | None | Vendored JSON frozen at deploy; no refresh pipeline | Design Discover → Acquire → Validate → Compare → Review → Index → Activate → Revalidate |
| AIE-016 | Freshness policies | Partially implemented | AIE-003 | None | `priceResolver.ts` freshness tiers exist but are NOT wired into estimate pricing (`getUnitCost` ignores them); KE data has no dates | Wire freshness into estimate pricing, or record the gap as a product decision |
| AIE-017 | Source health dashboard | Partially implemented | AIE-006 | None | `athena-observability/` + alert rules exist (dark by default); no per-source health view | Expose source availability / staleness in the observability UI |

### Priority 2 — become an expert operating partner

| AIE | Title | Status | Dependencies | Branch / PR | Verification evidence | Next action |
| --- | --- | --- | --- | --- | --- | --- |
| AIE-018 | Calculation engine | Implemented (Verified in CI) | — | Merged via benchmark #1219/#1221 | `estimate-engine/formulas.ts`; benchmark EST-001–006; model never calculates — deterministic code does | None, except edge-case fixtures as found |
| AIE-019 | Model evaluation / routing | Partially implemented | AIE-031, AIE-032 | None | Single provider (Gemini); fake/disabled adapters; no per-request routing; router is a deterministic keyword classifier | Evaluate candidates on contractor tasks before routing |
| AIE-020 | Structured response contracts | Implemented | AIE-003 | Merged: #1260 (`5a11f722`) | C013 Evidence Claim catalogued (`docs/athena/contracts/README.md`); `assertValidAthenaClaim` / `assertValidEvidenceSource` (`app/modules/athena-kernel/resultValidation.ts`) + kernel enforcement for claims and plans (C004 `assertValidAthenaPlan` now called in `service.ts`) | None — contracts for claims, plans, evidence are catalogued, runtime-validated, and enforced at the kernel boundary |
| AIE-021 | Working memory | Missing | AIE-006 (memory controls, A7) | None | No conversation/thread store; `conversationId` is a label, never reloaded | Durable transcript + replay design |
| AIE-022 | Contractor-specific intelligence | Missing | AIE-021, AIE-024 (full activation only — the AIE-024 bootstrap slice lands first) | None | Zero production `remember()` callers (kernel hook only, tests only); no learning loop | Wire a single verified writer behind review, gated by the AIE-024 bootstrap slice |
| AIE-023 | Estimate-vs-actual learning | Missing | Actual-cost persistence (outside Athena) | None | `intelligence/financialSummary.ts:119-121` states actuals unavailable | Blocked on actual-cost capture — do not start until jobs persist actuals |
| AIE-024 | Correction governance | Partially implemented | — (bootstrap slice is independent of AIE-022; it governs test/synthetic writers first, then the AIE-022 learning writer) | None | `writePolicy.ts` (confidence + trusted-source gating) exists; no candidate-state machine (Captured → Approved → Active → Superseded) | Bootstrap slice first: implement candidate states + the regression-test rule against the existing `writePolicy.ts` gating; full governance then gates the AIE-022 writer |
| AIE-025 | Photo / document understanding | Missing | AIE-020 | None | Text-only adapter; no attachment fields; no OCR/extraction (grep: zero hits) | Provider image parts + upload path design |
| AIE-026 | Troubleshooting intelligence | Missing | AIE-006, AIE-025 | None | No diagnostics engine | Symptom → cause → test → conclusion flow on reviewed docs |
| AIE-027 | Project intelligence | Partially implemented | AIE-006 | None | `athena-events/` service + dispatcher tools exist; action engine dormant by default; no proactive recommendations wired | Verify event consumers vs Today signals before adding notifications |
| AIE-028 | Business intelligence | Partially implemented | AIE-023 | None | `intelligence/financialSummary.ts` exists; actuals unavailable | Metrics only from verified records; no projections from incomplete data |
| AIE-029 | Evidence-aware UX | Partially implemented | AIE-003, AIE-004 | Merged: #1204 (`d1b4604a`) | `contextUsed` attribution + Trust Rail; claim evidence is available in the kernel result (#1249) but no evidence status / source / freshness UI renders it yet | Progressive-disclosure design after AIE-003/AIE-004 |
| AIE-030 | Research / degraded states | Partially implemented | AIE-029 | None | Error handling + degraded states exist (503s, warnings); no designed research states | Honest state designs per AIE-029 |
| AIE-035 | Intelligence telemetry | Implemented | — | None | `telemetry.ts`, generation ledger, observability module, alert rules; observability dark by default (flags) | Verify trace completeness / cost under authorized requests |
| AIE-036 | Resource optimization | Partially implemented | AIE-035 | None | $1/day spend cap (`spendCap.ts`), context budgets, KE snapshot cache; no duplicate-retrieval avoidance measured | Measure first, then optimize |

### Top next task after grounding: AIE-002 — DONE

AIE-002 is implemented and merged via #1241 (`e6c1db02`). The failing-test-first plan this section used to carry was executed by that lane: the renderer now renders admitted sections, the classifier emits the intents providers need, and providers select by query. The plan text is retained in git history (main `a21043da`) and is not repeated here.

Current top next task: AIE-019 (model evaluation / routing) — evaluate candidates on contractor tasks before routing, now unblocked on AIE-031 + AIE-032. AIE-033 implemented on branch `feat/aie-033-release-targets` (draft PR #1262, queue owns the merge): release targets RT-1–RT-7 recorded in Volume 12; estimate accuracy (0.875) and aggregate (0.9375) do not yet meet their 1.0 targets — the gap is AM-003. AIE-032 merged as #1261 (`c713fd63`): precision/recall 1.0 (n=14, 95% CI [0.7847, 1.0000]), accuracy 0.875 (n=8, 95% CI [0.5291, 0.9776]), aggregate 0.9375 (derived range [0.6569, 0.9888]). AIE-031 baseline merged as #1258 (`960def78`): retrieval micro-F1 1.0, estimate accuracy 0.875, aggregate 0.9375 on main `b8ea90b3`. AIE-005 follow-up (date + named-fact scanning in Gate 2) merged as #1259 (`12861e41`). AIE-020 merged as #1260 (`5a11f722`). D1/D2 as decided by Billy Dec 2 ~05:07 EST (see the AIE-003 queue row).
