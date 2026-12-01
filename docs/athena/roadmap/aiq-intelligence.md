---
status: current
owner: platform
last_verified: 2026-12-01
source_of_truth: false
---

# Athena Intelligence Upgrade

Source inspected: TradeOS main at `1d298cbd766aad7ac7b689a567c153a3f09d510e`. The matrix separates reachable code from deployment and acceptance evidence. Test paths identify coverage to run. The existence of a test is not a pass result.

## AIQ-01 capability matrix

| Capability | Classification | Runtime and test evidence | Dependency or gap |
| --- | --- | --- | --- |
| Kernel and lifecycle | Implemented but unverified | [Chat controller](../../../app/backend/controllers/athena.controller.ts) validates input and supplies authenticated actor to `AthenaKernelService.handleRequest` in [service.ts](../../../app/modules/athena-kernel/service.ts). [Lifecycle tests](../../../app/tests/athena-kernel.lifecycle.test.ts) cover transitions. | Authenticated entry uses scoped DB transactions around persistence and application actions. Verify installed flags, API identity and chat behavior at staging. |
| Provider and model selection | Partially implemented | [provider.ts](../../../app/modules/athena-kernel/provider.ts), `resolveAthenaProvider`, Gemini adapter, fake and disabled adapters. [Gemini tests](../../../app/tests/athena-kernel.gemini-provider.test.ts). | Environment selection and model override. No benchmark-driven per-request model routing. [Spend cap](../../../app/modules/athena-kernel/spendCap.ts) applies to Gemini. |
| Prompt composition | Partially implemented | `GEMINI_SYSTEM_PROMPT` and request composition in [provider.ts](../../../app/modules/athena-kernel/provider.ts). [Provider tests](../../../app/tests/athena-kernel.gemini-provider.test.ts). | Text generation sees minimal scope and interaction metadata. No general evidence composer, tool calling or conversation transcript in this adapter. |
| Context assembly and relevance | Partially implemented | [contextRegistry.ts](../../../app/modules/athena-kernel/contextRegistry.ts) registers Customer, Dispatch, Estimate, Knowledge Engine, Memory, Costbook and Mobile Field. [assembler.ts](../../../app/modules/athena-context-engine/assembler.ts), `assembleAthenaContext`, applies activation, permission, budget and cache rules. [Assembler tests](../../../app/tests/athena-context-engine.assembler.test.ts). | Intent and scope drive provider selection. The Knowledge Engine context provider supplies stats and trades. Contradiction resolution and model evidence use remain unverified. |
| Attribution | Partially implemented | [Kernel](../../../app/modules/athena-kernel/service.ts) returns `contextUsed`. [Workspace tests](../../../web/src/components/athena/athena-workspace-contract.test.ts) cover rendering. | Counts describe admitted provider sections. See the acceptance and dependency evidence still owed below. |
| Tool registry and execution | Implemented but unverified | `createProductionAthenaToolRegistry` in [registry.ts](../../../app/modules/athena-tools/registry.ts) registers estimating, dispatch, field, office and Costbook tools. [Dispatcher tests](../../../app/tests/athena-tool-registry.dispatcher.test.ts). | Registered tools are subject to discovery, flags and action policy. Registration alone does not establish contractor chat reachability. |
| Router and planner | Partially implemented | [classifier.ts](../../../app/modules/athena-router/classifier.ts), `classifyAthenaIntent`, and [planner.ts](../../../app/modules/athena-planner/planner.ts), `buildAthenaPlan`. [Planner tests](../../../app/tests/athena-planner.builder.test.ts). | Keyword intents and bounded tool selection. No verified adaptive multi-step reasoning and result verification loop. |
| Knowledge Engine | Partially implemented | [KnowledgeRuntimeService](../../../app/modules/knowledge-runtime/service.ts) uses the loaded catalog through [repository.ts](../../../app/modules/knowledge-runtime/repository.ts) and deterministic [matcher.ts](../../../app/modules/knowledge-runtime/matcher.ts). [Service tests](../../../app/tests/knowledge-runtime.service.test.ts). | Keyword search, trade/type filters, provenance, and scope warnings exist. Authoritative document ingestion, jurisdiction and effective-date filtering, and hybrid retrieval lack verified runtime paths. |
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
