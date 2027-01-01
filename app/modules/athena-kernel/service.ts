import { randomUUID } from "node:crypto";
import { normalizeRole } from "../../domain";
import { errorLogFields, logError, logWarn } from "../../backend/logging";
import type { DomainPermission } from "../../domain";
import { basePrisma } from "../../db/client";
import { runInDatabaseTransaction } from "../../db/requestSession";
import type { AthenaAuditStore } from "../athena-audit/types";
import { buildAthenaSecurityAuditEvent } from "../athena-audit/securityEvents";
import type { AthenaAuditEvent, AthenaAuditEventType, AthenaSecurityAuditEventType, AthenaSecurityAuditOutcome } from "../athena-audit/types";
import { assembleAthenaContext } from "../athena-context-engine/assembler";
import type { AthenaContextRegistry } from "../athena-context-engine/registry";
import type { AthenaContextSectionName } from "../athena-context-engine/types";
import type { AthenaApprovalVerifier } from "../athena-action-engine/approval";
import { executeAthenaAction } from "../athena-action-engine/engine";
import type { AthenaActionOutcome } from "../athena-action-engine/types";
import type { AthenaIdempotencyStore } from "../athena-action-engine/idempotency";
import type { AthenaMemoryService } from "../athena-memory/service";
import type { AthenaMemoryCandidateExtractor } from "../athena-memory/types";
import { evaluateAthenaChannelToolPolicy } from "../athena-mobile/policy";
import { buildAthenaPlan } from "../athena-planner/planner";
import { assertValidAthenaPlan } from "../athena-planner/resultValidation";
import type { AthenaPlanCandidateTool } from "../athena-planner/types";
import { evaluateAthenaPermission } from "../athena-permissions/policy";
import { parseAssignCrewRequest, parseAssignTechnicianRequest } from "../athena-router/assignRequest";
import { parseStatedTotalEstimateRequest } from "../athena-router/statedTotalRequest";
import { parseFormulaRequest } from "../athena-router/formulaRequest";
import { FORMULA_D2_LABEL, FORMULA_SAFETY_BANNER } from "../formula-registry/types";
import { isInterrogativeDispatchQuestion, parseDispatchQuestionProjectId } from "../athena-router/dispatchQuestion";
import { parseCodeReferenceQuery } from "../athena-router/codeReferences";
import { jurisdictionKeysForLocation } from "../knowledge-runtime/documentSearch";
import { routeAthenaRequest, toAthenaRouterResult } from "../athena-router/router";
import { buildAthenaSecurityAuditMetadata } from "../athena-security/audit";
import { evaluateAthenaSecurityRisk } from "../athena-security/riskEngine";
import { createAthenaToolRegistry } from "../athena-tool-registry/registry";
import type { AthenaToolRegistry } from "../athena-tool-registry/registry";
import { buildMinimalAthenaContext } from "./context";
import { createLiveAthenaContextRegistry } from "./contextRegistry";
import * as executionStore from "./executionStore";
import type { PersistTelemetryInput } from "./executionStore";
import { AthenaKernelError, athenaValidationError, normalizeAthenaError } from "./errors";
import { athenaToolFeatureFlags, getAthenaFlags } from "./flags";
import { assertTransition, getMaxRoundTrips, isTerminalState, nextRoundTripCount } from "./lifecycle";
import type { AthenaOrganizationPolicy } from "./organizationPolicy";
import { classifyAthenaCapability, evaluateAthenaPolicy } from "./policy";
import { AthenaProviderAdapter, GEMINI_DEFAULT_MODEL, GoogleGeminiAthenaProvider, resolveAthenaProvider, selectBudgetAdmittedSections } from "./provider";
import { attachClaimsToContextUsed, buildClaims, buildRegistryFactClaimsFromToolData, extractUserSuppliedFacts } from "./claims";
import { COSTBOOK_CODE_REFERENCES_TOOL_ID } from "../athena-tools/costbook/codeReferences.tool";
import { assertValidAthenaClaim } from "./resultValidation";
import { ATHENA_SPEND_RESERVATION_USD, getMonthlySpendStatus, reserveDailySpend, settleSpendReservation } from "./spendCap";
import { resolveAthenaConfiguration, type AthenaMonthlySpendConfiguration } from "./configuration";
import { assertValidTelemetryRecord, buildTelemetryRecord } from "./telemetry";
import { summarizeDraftEvidence, verifyDraftClaims } from "./truthprotocol";
import { AthenaActorContext, AthenaAIContext, AthenaCancellationReason, AthenaClaim, AthenaContextUsedEntry, AthenaDraftEvidence, AthenaKernelRequest, AthenaKernelResult, AthenaKernelState, AthenaSelectedScope, AthenaTelemetryCost, AthenaToolError, AthenaVoiceConfirmationChallenge } from "./types";
import { runWebResearch, WEB_RESEARCH_TOOL_ID, type WebResearchInput, type WebResearchOutcome } from "./webResearchService";
import { createWebResearchDependenciesForScope } from "./webResearchStore";
import { classifyWebResearchTrigger, deriveCorpusOutcome, renderAutomaticWebResearchFinding, webResearchOutcomeWarning, type WebResearchTrigger } from "./webResearchTrigger";

export const ATHENA_MAX_MESSAGE_LENGTH = 4_000;
const DEFAULT_REQUEST_DEADLINE_MS = 15_000;
// 12 s, raised from 8 s on 2026-12-11 staging evidence: with assembled
// context (router-planner path) successful drafts took 3–7 s end to end
// and roughly a quarter of consecutive turns died at the 8 s provider
// deadline or on a transient upstream error with no retry. The provider
// deadline is still capped by the remaining request deadline, so the
// 15 s request bound is unchanged; a slow-but-healthy draft now finishes
// inside it instead of failing at 8 s.
const DEFAULT_PROVIDER_DEADLINE_MS = 12_000;

interface ZodLikeToolInputSchema {
  safeParse(input: unknown): { success: true; data: unknown } | { success: false };
}

function parseToolInput(schema: unknown, value: unknown): { success: true; data: unknown } | { success: false } {
  if (!schema || typeof (schema as { safeParse?: unknown }).safeParse !== "function") return { success: false };
  return (schema as ZodLikeToolInputSchema).safeParse(value);
}

function safeInteraction(request: AthenaKernelRequest): AthenaAIContext["request"]["interaction"] {
  const interaction = request.interaction;
  if (!interaction) return undefined;
  return {
    channel: interaction.channel,
    platform: interaction.platform,
    viewportClass: interaction.viewportClass,
    connectivity: interaction.connectivity,
  };
}

// DES-4 D3: an explicitly selected record scope is itself a context
// request. The router classifies the message text only, so a job-scoped
// turn like "Summarize this job" matched no keyword intent, assembly was
// skipped entirely, and the model received bare scope UUIDs with no job
// facts — CONTEXT USED truthfully reported that no provider ran. Derive
// the provider-activating intents from the attached scope and union them
// with the router's: jobId activates dispatch (+ customer) providers,
// estimateId activates estimate (+ customer/costbook), and a bare
// customerId activates the customer provider. Provider permission checks
// and RLS scoping in the assembler are unchanged.
//
// Review repair (Codex P2s, PR #1384): scope-derived intents are passed
// to the assembler as enrichmentIntents, not merged into the router's
// requestedIntents — a provider activated only by the attached scope
// is admitted after every provider the user's message requested, so
// scope enrichment cannot evict requested context (e.g. Knowledge
// Engine on a job-scoped price question) from the provider budget.
// And the customer provider no longer falls back to the org customer
// directory for a record-scoped turn without a customerId, so scoped
// turns never pull unrelated customers' contact details into context.
function scopeDerivedContextIntents(selectedScope: AthenaSelectedScope): string[] {
  const intents: string[] = [];
  if (selectedScope.jobId) intents.push("dispatch_overview");
  if (selectedScope.estimateId) intents.push("estimate_review");
  if (selectedScope.customerId && !selectedScope.jobId && !selectedScope.estimateId) intents.push("customer_summary");
  return intents;
}

function parsePositiveIntEnv(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

async function persistGenerationWithinDeadline(
  persist: () => Promise<void>,
  deadline: Date,
  signal: AbortSignal,
  abort: (reason: AthenaCancellationReason) => void,
  getCancellationReason: () => AthenaCancellationReason | undefined
): Promise<void> {
  if (signal.aborted) throw new AthenaAbortedError(getCancellationReason() ?? "shutdown");

  let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
  let rejectCancellation: ((reason?: unknown) => void) | undefined;
  const onAbort = () => rejectCancellation?.(new AthenaAbortedError(getCancellationReason() ?? "shutdown"));
  const cancellationPromise = new Promise<never>((_, reject) => { rejectCancellation = reject; });
  signal.addEventListener("abort", onAbort, { once: true });
  const deadlinePromise = new Promise<never>((_, reject) => {
    const remainingMs = Math.max(0, deadline.getTime() - Date.now());
    timeoutTimer = setTimeout(() => {
      abort("deadline_exceeded");
      reject(new AthenaAbortedError("deadline_exceeded"));
    }, remainingMs);
  });

  try {
    await Promise.race([persist(), cancellationPromise, deadlinePromise]);
  } finally {
    clearTimeout(timeoutTimer);
    signal.removeEventListener("abort", onAbort);
  }
}

class AthenaAbortedError extends Error {
  constructor(public readonly reason: AthenaCancellationReason) {
    super(`Athena kernel execution aborted: ${reason}`);
  }
}

// Fluid PR-4 follow-up (Codex P1 on PR #1168): executeAthenaAction()
// converts tool exceptions into failed outcomes instead of rejecting, so
// without this check the short transaction wrapping a tool action would
// commit a partial business write (e.g. a draft estimate whose required
// event persist failed). The kernel throws this sentinel inside the
// transaction when the outcome is failed/expired/cancelled, rolling the
// tool's writes — and the idempotency reservation/completion recorded
// inside the same transaction — back, and recovers the outcome below so
// the existing failure handling still runs. A retry with the same
// idempotency key therefore re-executes instead of replaying the cached
// failure. Denied/awaiting_approval outcomes never execute the tool, so
// they commit nothing and are left alone.
class AthenaFailedActionRollbackError extends Error {
  constructor(public readonly outcome: AthenaActionOutcome<unknown>) {
    super("athena_action_failed_rollback");
    this.name = "AthenaFailedActionRollbackError";
  }
}

function buildApprovalActionId(toolId: string, toolVersion: string, planId: string | undefined, stepId: string | undefined, idempotencyKey: string | undefined): string {
  return [toolId, toolVersion, planId ?? "unknown-plan", stepId ?? "unknown-step", idempotencyKey ?? "missing-key"].join(":");
}

// Discovery is restricted to intent-matched tools. Dispatch tools accept
// empty input. Code references require an explicit state and optionally a
// county. Mutate discovery (assign-crew / assign-technician, follow-up to
// #1428; create-stated-total-estimate, §10/#1276) requires an
// exactly-parsed explicit-identifier request (athena-router/
// assignRequest.ts, athena-router/statedTotalRequest.ts) - anything else
// stays on the denied mutate path. Discovered mutate candidates still
// pass the unchanged per-step permission, security-risk, confirmation,
// and action-engine gates below. Explicit candidateTools remain
// available to orchestration callers.
const CODE_REFERENCES_TOOL_ID = "tradeos.athena.tools.costbook.code.references";
const ASSIGN_CREW_TOOL_ID = "tradeos.athena.tools.scheduling.assign-crew";
const ASSIGN_TECHNICIAN_TOOL_ID = "tradeos.athena.tools.dispatcher.assign-technician";
const CREATE_STATED_TOTAL_ESTIMATE_TOOL_ID = "tradeos.athena.tools.estimator.create-stated-total-estimate";
const FORMULA_TOOL_ID = "tradeos.athena.tools.calculator.evaluate-formula";
const DISPATCH_OVERVIEW_TOOL_IDS: readonly string[] = [
  "tradeos.athena.tools.dispatcher.optimize-day",
  "tradeos.athena.tools.dispatcher.active-jobs",
];

function selectDiscoveredCandidateTools(
  intent: string,
  toolRegistry: Pick<AthenaToolRegistry, "discover">,
  actor: AthenaActorContext,
  codeQuery: ReturnType<typeof parseCodeReferenceQuery>,
  mutateRequest?: { toolId: string; input: Record<string, unknown> } | null,
  formulaRequest?: { formulaId: string; inputs: Record<string, number>; inputsConfirmed: boolean } | null,
): AthenaPlanCandidateTool[] {
  const toolIds = codeQuery
    ? [CODE_REFERENCES_TOOL_ID]
    : intent === "dispatch_overview"
      ? DISPATCH_OVERVIEW_TOOL_IDS
      : intent === "mutate_business_record" && mutateRequest
        ? [mutateRequest.toolId]
        : intent === "formula_calculation" && formulaRequest
          ? [FORMULA_TOOL_ID]
          : [];
  if (toolIds.length === 0) return [];
  return toolRegistry
    .discover({ role: actor.role, featureFlags: athenaToolFeatureFlags() })
    .filter((tool) => toolIds.includes(tool.id))
    .map((tool) => ({ toolId: tool.id, toolVersion: tool.version, summary: tool.description, input: codeQuery
          ? // City scopes document retrieval/claims only; the
            // code-reference tool contract is state/county/topic.
            { state: codeQuery.state, ...(codeQuery.county ? { county: codeQuery.county } : {}), ...(codeQuery.topic ? { topic: codeQuery.topic } : {}) }
          : mutateRequest?.input ?? (formulaRequest ? { formulaId: formulaRequest.formulaId, inputs: formulaRequest.inputs, inputsConfirmed: formulaRequest.inputsConfirmed } : {}) }));
}

export interface AthenaKernelHandleInput {
  readOrganizationPolicy?: () => Promise<AthenaOrganizationPolicy>;
  request: AthenaKernelRequest;
  actor: AthenaActorContext;
  requestId: string;
  clientSignal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  provider?: AthenaProviderAdapter;
  contextRegistry?: AthenaContextRegistry;
  toolRegistry?: Pick<AthenaToolRegistry, "discover" | "resolve">;
  candidateTools?: AthenaPlanCandidateTool[];
  approvalId?: string;
  idempotencyKey?: string;
  approvalVerifier?: AthenaApprovalVerifier;
  idempotencyStore?: AthenaIdempotencyStore;
  auditStore?: AthenaAuditStore;
  memoryService?: Pick<AthenaMemoryService, "remember">;
  memoryCandidateExtractor?: AthenaMemoryCandidateExtractor;
  /**
   * Q3 automatic web-research runner override (tests). Production default
   * is runWebResearch over createWebResearchDependenciesForScope, which
   * fails closed without a matching ambient session actor. Only ever
   * invoked while ATHENA_WEB_RESEARCH_ENABLED is on, the corpus missed,
   * and every service gate (org opt-in, PII-safe query, atomic D4
   * reservation) passes.
   */
  runWebResearchAutomatic?: (input: WebResearchInput) => Promise<WebResearchOutcome>;
}

export class AthenaKernelService {
  async handleRequest(input: AthenaKernelHandleInput): Promise<AthenaKernelResult> {
    const env = input.env ?? process.env;
    const { flags, dailySpendCapUsd, monthlySpend } = resolveAthenaConfiguration(env);
    const executionId = randomUUID();
    const traceId = randomUUID();
    const canonicalRole = normalizeRole(input.actor.role);
    const actor: AthenaActorContext = { ...input.actor, role: canonicalRole };
    const kernelStart = Date.now();
    // Audit Step 3 (findings 4/8): identifiers already in scope for every
    // error-conversion / best-effort-swallow log in this request. Never
    // message, prompt, response, or customer content.
    const logContext = { orgId: actor.orgId, requestId: input.requestId, traceId, executionId };

    const requestDeadlineMs = parsePositiveIntEnv(env.ATHENA_REQUEST_DEADLINE_MS, DEFAULT_REQUEST_DEADLINE_MS);
    const providerDeadlineMs = parsePositiveIntEnv(env.ATHENA_PROVIDER_DEADLINE_MS, DEFAULT_PROVIDER_DEADLINE_MS);
    const deadline = new Date(kernelStart + requestDeadlineMs);

    const controller = new AbortController();
    let cancellationReason: AthenaCancellationReason | undefined;
    const abort = (reason: AthenaCancellationReason) => {
      cancellationReason = cancellationReason ?? reason;
      controller.abort();
    };
    const deadlineTimer = setTimeout(() => abort("deadline_exceeded"), requestDeadlineMs);
    const onClientAbort = () => abort("client_closed");
    input.clientSignal?.addEventListener("abort", onClientAbort);
    if (input.clientSignal?.aborted) abort("client_closed");

    let state: AthenaKernelState = "created";
    let roundTrips = 0;
    // Fluid PR-5 (Lever 3 write coalescing): intermediate lifecycle hops
    // are kept in memory only — the state machine (assertTransition) is
    // unchanged — and summarized on the one persisted terminal transition
    // (see applyTransition). Telemetry spans and audit events are likewise
    // buffered and flushed once each in the finally block, after the
    // response is determined, instead of one write per span/event. A
    // successful draft-only request therefore performs at most 8 Prisma
    // writes; the audit minimum (execution create, terminal transition,
    // terminal audit event, generation record) is never cut. Buffered
    // writes are best-effort, like the immediate writes they replace: a
    // flush failure never fails the draft, and a process crash before the
    // finally loses the buffered spans/events (the persisted execution and
    // generation records still stand).
    const transitionTrail: Array<{ fromState: AthenaKernelState; toState: AthenaKernelState; reasonCode: string }> = [];
    const spanBuffer: PersistTelemetryInput[] = [];
    const auditBuffer: AthenaAuditEvent[] = [];

    const recordAudit = async (
      eventType: AthenaAuditEventType,
      metadata: Record<string, unknown>,
      extras: { actionId?: string; approvalId?: string } = {}
    ) => {
      if (!input.auditStore) return;
      auditBuffer.push({
        id: randomUUID(),
        timestamp: new Date(),
        actor: { userId: actor.userId, role: actor.role },
        organization: actor.orgId,
        eventType,
        metadata,
        requestId: input.requestId,
        traceId,
        executionId,
        actionId: extras.actionId,
        approvalId: extras.approvalId,
      });
    };

    const recordSecurityAudit = async (
      eventType: AthenaSecurityAuditEventType,
      outcome: AthenaSecurityAuditOutcome,
      metadata: Record<string, unknown> = {},
      extras: { actionId?: string; approvalId?: string } = {}
    ) => {
      if (!input.auditStore) return;
      auditBuffer.push(
        buildAthenaSecurityAuditEvent({
          eventType,
          organization: actor.orgId,
          actor: { userId: actor.userId, role: actor.role },
          outcome,
          metadata,
          requestId: input.requestId,
          traceId,
          executionId,
          actionId: extras.actionId,
          approvalId: extras.approvalId,
        })
      );
    };

    const applyTransition = async (to: AthenaKernelState, reasonCode: string, metadata?: Record<string, unknown>) => {
      assertTransition(state, to);
      const fromState = state;
      // Fluid PR-5: only a terminal transition is persisted (the initial
      // "created" row is written with the execution create). Intermediate
      // hops are recorded on transitionTrail and summarized on the terminal
      // row's metadata, so the forensic trail survives in compressed form.
      // needs_clarification is a request-ending state — the kernel returns
      // immediately after entering it — so it persists like a terminal
      // state. The in-memory state advances only after a successful
      // persist, so a persist failure still leaves the previous state for
      // the catch block's terminal retry (PR-4 partial-failure shape).
      if (isTerminalState(to) || to === "needs_clarification") {
        await executionStore.recordTransition({
          executionId,
          orgId: actor.orgId,
          fromState,
          toState: to,
          reasonCode,
          metadata: { ...(metadata ?? {}), transitionTrail: [...transitionTrail] },
          roundTrips,
        });
      }
      transitionTrail.push({ fromState, toState: to, reasonCode });
      state = to;
    };

    const enterRoundTripState = async (to: "needs_clarification" | "degraded", reasonCode: string) => {
      roundTrips = nextRoundTripCount(roundTrips, getMaxRoundTrips(env));
      await applyTransition(to, reasonCode);
    };

    const throwIfAborted = () => {
      if (controller.signal.aborted) throw new AthenaAbortedError(cancellationReason ?? "shutdown");
    };

    const emitSpan = async (spanType: "kernel" | "context" | "model" | "approval" | "action" | "memory", status: "ok" | "error" | "denied" | "degraded", durationMs: number, metadata: Record<string, unknown>, cost?: AthenaTelemetryCost) => {
      // Fluid PR-5: spans are validated and sanitized exactly as before
      // (buildTelemetryRecord strips prompt-shaped keys and redacts
      // secrets; assertValidTelemetryRecord enforces the C011 shape), then
      // buffered for one createMany flush in the finally block instead of
      // one persist per span. A malformed span is still dropped silently
      // and never fails the draft.
      try {
        const record = buildTelemetryRecord({ orgId: actor.orgId, requestId: input.requestId, traceId, executionId, spanType, status, durationMs, metadata, cost });
        assertValidTelemetryRecord(record);
        if (!getAthenaFlags(env).telemetryEnabled) return;
        spanBuffer.push({
          executionId: record.executionId,
          orgId: record.orgId,
          requestId: record.requestId,
          traceId: record.traceId,
          spanType: record.spanType,
          status: record.status,
          durationMs: record.durationMs,
          redaction: record.redaction,
          cost: record.cost,
          metadata: record.metadata,
        });
      } catch (error) {
        // Best-effort span drop stays; now visible at warn (finding 8).
        logWarn("athena_kernel.telemetry_span_dropped", { ...logContext, spanType, status, ...errorLogFields(error) });
      }
    };

    // Fluid PR-5: one bounded write per collection, after the response is
    // determined. Both flushes are best-effort — a failure is swallowed,
    // like the immediate writes they replace. The audit flush prefers the
    // store's batch path and falls back to one record() per event for
    // stores without one.
    const flushAuditEvents = async () => {
      if (!input.auditStore || auditBuffer.length === 0) return;
      const events = auditBuffer.splice(0, auditBuffer.length);
      try {
        if (input.auditStore.recordMany) await input.auditStore.recordMany(events);
        else for (const event of events) await input.auditStore.record(event);
      } catch (error) {
        // Audit gaps must not be invisible (finding 8); swallow preserved.
        logWarn("athena_kernel.audit_flush_failed", { ...logContext, eventCount: events.length, ...errorLogFields(error) });
      }
    };

    const flushTelemetrySpans = async () => {
      if (spanBuffer.length === 0) return;
      const spans = spanBuffer.splice(0, spanBuffer.length);
      try {
        await executionStore.persistTelemetryRecords(spans);
      } catch (error) {
        logWarn("athena_kernel.telemetry_flush_failed", { ...logContext, spanCount: spans.length, ...errorLogFields(error) });
      }
    };

    try {
      await executionStore.createExecutionRecord({ executionId, orgId: actor.orgId, requestId: input.requestId, traceId, actorUserId: actor.userId, canonicalRole, requestSource: input.request.requestSource });
      await recordAudit("request_received", { requestSource: input.request.requestSource, selectedScope: input.request.selectedScope ?? null });

      const message = input.request.message.trim();
      if (message.length === 0) throw athenaValidationError("A message is required.");
      if (message.length > ATHENA_MAX_MESSAGE_LENGTH) throw athenaValidationError(`Messages must be ${ATHENA_MAX_MESSAGE_LENGTH} characters or fewer.`);

      throwIfAborted();
      await applyTransition("context_building", "context_assembly_started");
      const contextStart = Date.now();
      let contextUsed: AthenaContextUsedEntry[] = [];
      // AIE-003 Slice 1: the claim set built from the budget-admitted
      // sections, attached alongside contextUsed on the draft and
      // tool-combined results. Empty when no context was assembled.
      let claims: AthenaClaim[] = [];      let context = buildMinimalAthenaContext({ requestId: input.requestId, traceId, executionId, actor, request: input.request });
      await emitSpan("context", "ok", Date.now() - contextStart, {
        sectionsIncluded: ["request", "organization", "user", "permissions", "selectedScope", "telemetry", ...(context.conversation ? ["conversation"] : [])],
        sectionsOmitted: ["weather", "calendar", "dispatch", "customers", "costbook", "knowledgeEngine", "inventory", "notifications", "mobile"],
        maxBytes: context.budget.maxBytes,
      });
      await recordAudit("context_gathered", { sectionsIncluded: ["request", "organization", "user", "permissions", "selectedScope", "telemetry", ...(context.conversation ? ["conversation"] : [])] });

      throwIfAborted();
      await applyTransition("routing", "context_ready");

      if (message.length < 3) {
        await enterRoundTripState("needs_clarification", "message_too_short");
        const clarification = this.buildClarificationResult(executionId, traceId);
        await executionStore.finalizeExecutionRecord({ executionId, safeSummary: clarification.summary });
        return clarification;
      }

      // 2026-12-16 Row 12b (PR #1455 review): an interrogative dispatch
      // question ("When is the dispatch scheduled to start for project
      // <guid>?") must be answered from the authorized dispatch context
      // on BOTH paths. The policy-only path (router/planner flag off,
      // the default) previously allowed the question but assembled no
      // context, so the model had no schedule to answer from; and a
      // project GUID named in the message was ignored, so the provider
      // read only the first page of organization jobs. Carry the named
      // project into the selected scope (an attached job/project scope
      // still wins) — the provider resolves it through JobsService +
      // RLS, so a project the actor cannot see yields no jobs.
      const dispatchQuestion = !input.request.photo && isInterrogativeDispatchQuestion(message);
      const messageProjectId = dispatchQuestion ? parseDispatchQuestionProjectId(message) : null;
      if (messageProjectId && !context.selectedScope.projectId && !context.selectedScope.jobId) {
        context = { ...context, selectedScope: { ...context.selectedScope, projectId: messageProjectId } };
      }

      // Shared context assembly for the router/planner path and the
      // policy-only dispatch-question path above, so both assemble the
      // same authorized snapshot the same way (A14: one snapshot for
      // tools and model generation; Fluid PR-4: reads run in their own
      // short RLS session, never inside the provider wait).
      const assembleRequestedContext = async (
        requestedIntents: string[],
        enrichmentIntents: string[],
        explicitSections: AthenaContextSectionName[],
        spanMetadata: Record<string, unknown> = {},
      ): Promise<void> => {
        throwIfAborted();
        const liveContextStart = Date.now();
        const contextRegistry = input.contextRegistry ?? createLiveAthenaContextRegistry();
        const assemblyResult = await runInDatabaseTransaction(basePrisma, () =>
          assembleAthenaContext(contextRegistry, {
            orgId: actor.orgId,
            actor: { userId: actor.userId, role: actor.role },
            permissions: [...actor.permissions],
            selectedScope: context.selectedScope,
            interaction: safeInteraction(input.request),
            featureFlags: athenaToolFeatureFlags(),
            requestedIntents,
            enrichmentIntents,
            explicitSections,
            clientSignal: controller.signal,
            // AIE-002: thread the user's message through so query-aware
            // providers (knowledge, costbook) return rows for this
            // question instead of an unfiltered first page.
            query: message,
          })
        );
        context = { ...context, ...assemblyResult.sections };
        contextUsed = assemblyResult.contextUsed;
        await emitSpan("context", assemblyResult.stoppedByCriticalFailure ? "degraded" : "ok", Date.now() - liveContextStart, {
          sectionsIncluded: Object.keys(assemblyResult.sections),
          requestedIntents: [...new Set([...requestedIntents, ...enrichmentIntents])],
          explicitSections,
          ...spanMetadata,
        });
      };

      // AIE-003 Slice 1 — build the claim set after assembly, before
      // generateDraft (design §3.2). One budget decision, made once
      // (§3.1): the same budget-admitted set goes to `buildClaims` and
      // (inside the provider) to the renderer, so a budget-withheld
      // section contributes zero claims and Gate 2 can never accept a
      // value the model never received. Admission measures the untagged
      // rendering (Slice 2), so the claim tags the provider adds never
      // change the admitted set. The builder also receives the
      // request's user-supplied facts. Claims are computed and attached
      // only — not yet rendered or enforced.
      const buildContextClaims = (codeQuery: ReturnType<typeof parseCodeReferenceQuery> | null): void => {
        const { admitted } = selectBudgetAdmittedSections(context);
        claims = buildClaims({
          sections: Object.fromEntries(admitted.map((entry) => [entry.key, entry.section])),
          orgId: actor.orgId,
          userFacts: extractUserSuppliedFacts(message, input.requestId),
          // AIE-011 jurisdiction (CodeRabbit round on PR #1280): the
          // claim builder re-checks applicability against the same
          // location the provider searched under, so a passage from
          // another jurisdiction cannot become a fact claim even if a
          // section assembled outside the provider carried it. Only
          // code-reference turns have a parsed location; other turns
          // stay unscoped.
          ...(codeQuery
            ? { jurisdictions: jurisdictionKeysForLocation(codeQuery.state, codeQuery.county, codeQuery.city) }
            : {}),
        });
        // AIE-020 (C013) — the claim set is serialized on the kernel result,
        // so it is validated here, before it reaches the client or Gate 2.
        // A malformed claim fails closed as a validation error instead of
        // shipping an undocumented shape. The validator's message names the
        // malformed field, so it stays internal: the client sees only the
        // fixed safe summary, never athena_unknown_error for a contract
        // failure (C013 documents a safe validation error).
        try {
          for (const claim of claims) assertValidAthenaClaim(claim);
        } catch (error) {
          // Validator detail stays internal (client sees the safe summary);
          // the cause goes to the server log (finding 4, validators).
          logError("athena_kernel.claim_validation_failed", { ...logContext, ...errorLogFields(error) });
          throw athenaValidationError("Athena could not validate the response before sending it.");
        }
        // AIE-005 Slice 4 — `contextUsed` upgrade (design §9): each entry
        // carries the claims built from its section (`claims:
        // { claimId, state }[]`); provider-section counts stay, and a
        // section that yielded no claims keeps its existing shape. Both
        // result paths below (tool-combined and draft) return this same
        // `contextUsed`, so the attachment happens once, here.
        contextUsed = attachClaimsToContextUsed(contextUsed, claims);
      };

      // Q3 automatic in-chat web research (dark): set only while the
      // global flag is on and the turn is a researchable technical
      // question on a draft/knowledge path. Setting it also forces a
      // corpus search (knowledge_lookup) so the miss is proven, never
      // assumed; a corpus hit then produces zero research calls.
      let webResearchTrigger: WebResearchTrigger | null = null;

      if (!flags.routerPlannerEnabled || input.request.photo) {
        const capability = input.request.photo ? "draft_response" : classifyAthenaCapability(message);
        throwIfAborted();
        await applyTransition("planning", "capability_classified", { capability });
        throwIfAborted();
        await applyTransition("policy_check", "plan_ready");
        const policyStart = Date.now();
        const decision = evaluateAthenaPolicy({ rawRole: input.actor.role, orgId: actor.orgId, userId: actor.userId, capability });
        await emitSpan("approval", decision.decision === "allow" ? "ok" : "denied", Date.now() - policyStart, {
          capability: decision.capability, reasonCode: decision.reasonCode, decision: decision.decision, deniedFields: decision.deniedFields,
        });
        if (decision.decision !== "allow") {
          await recordSecurityAudit("privilege_denied", "denied", { capability, decision: decision.decision, reasonCode: decision.reasonCode });
          await applyTransition("denied", decision.reasonCode);
          const denied = this.buildDeniedResult(executionId, traceId, decision.reasonCode);
          await executionStore.finalizeExecutionRecord({ executionId, safeSummary: denied.summary, safeErrorCode: denied.error?.code });
          return denied;
        }
        // Row 12b: with the router/planner flag off, an allowed dispatch
        // question still gets its authorized dispatch context (scoped to
        // a project named in the message when present) instead of a
        // context-free draft. No tools run on this path.
        if (dispatchQuestion) {
          await assembleRequestedContext(["dispatch_overview"], [], []);
          buildContextClaims(null);
        } else if (flags.webResearchEnabled && !input.request.photo && capability === "draft_response") {
          webResearchTrigger = classifyWebResearchTrigger(message);
          if (webResearchTrigger) {
            await assembleRequestedContext(["knowledge_lookup"], [], []);
            buildContextClaims(null);
          }
        }
      } else {
        const routing = routeAthenaRequest(message);
        const routerDecision = routing.decision;
        const routerResult = toAthenaRouterResult(routerDecision);
        const codeLookup = routerResult.intent === "code_references";
        const codeQuery = codeLookup ? parseCodeReferenceQuery(message) : null;
        const assignCrew = routerResult.intent === "mutate_business_record" ? parseAssignCrewRequest(message, input.request.selectedScope?.jobId) : null;
        const assignTechnician =
          routerResult.intent === "mutate_business_record" && !assignCrew
            ? parseAssignTechnicianRequest(message, input.request.selectedScope?.jobId)
            : null;
        const statedTotal =
          routerResult.intent === "mutate_business_record" && !assignCrew && !assignTechnician
            ? parseStatedTotalEstimateRequest(message, input.request.selectedScope?.projectId)
            : null;
        const mutateRequest = assignCrew
          ? { toolId: ASSIGN_CREW_TOOL_ID, input: { ...assignCrew } }
          : assignTechnician
            ? { toolId: ASSIGN_TECHNICIAN_TOOL_ID, input: { ...assignTechnician } }
            : statedTotal
              ? { toolId: CREATE_STATED_TOTAL_ESTIMATE_TOOL_ID, input: { ...statedTotal } }
              : null;
        // Formula planner routing (Lane 6, dark): exactly-parsed asks
        // only. While ATHENA_FORMULA_REGISTRY_ENABLED is off the tool
        // stays undiscoverable (requiredFeatureFlags), so no candidate
        // is offered and the turn keeps today's draft behavior. A
        // sizing ask with the flag on gets the deterministic banner
        // refusal below — never a model-sized wire/beam/footing/pier.
        const parsedFormula = routerResult.intent === "formula_calculation" ? parseFormulaRequest(message) : null;
        if (parsedFormula?.kind === "sizing_refusal" && flags.formulaRegistryEnabled) {
          const refusal = this.buildClarificationResult(
            executionId,
            traceId,
            null,
            `I can't size a ${parsedFormula.subject} from the formula registry. ${FORMULA_SAFETY_BANNER} (${FORMULA_D2_LABEL})`,
          );
          await enterRoundTripState("needs_clarification", "formula_sizing_refused");
          await executionStore.finalizeExecutionRecord({ executionId, safeSummary: refusal.summary });
          return refusal;
        }
        const formulaRequest = parsedFormula?.kind === "formula" ? parsedFormula : null;
        const toolRegistry = input.toolRegistry ?? createAthenaToolRegistry();
        // Row 12b: a dispatch start-time question is answered by the
        // draft from the assembled dispatch context (which carries each
        // job's scheduledStart). The discovered dispatch-overview tools
        // return general count/status summaries and, when they succeed,
        // the kernel returns those summaries instead of drafting — so
        // they are not discovered for this question. General dispatch
        // overview questions keep the tool path; explicitly supplied
        // candidateTools are still honored as-is. The suppression is
        // scoped to the read-only question: an exactly-parsed mutate
        // request (e.g. a stated-total line that mentions dispatch
        // scheduling) is a mutation, not a dispatch question, and its
        // discovered candidate must not be zeroed by the phrase match.
        const candidateTools = input.candidateTools ?? (dispatchQuestion && !mutateRequest ? [] : selectDiscoveredCandidateTools(routerResult.intent, toolRegistry, actor, codeQuery, mutateRequest, formulaRequest));

        if (codeLookup && (!codeQuery || !flags.actionEngineEnabled || candidateTools.length === 0)) {
          const reason = !codeQuery ? "code_reference_location_required" : "code_reference_lookup_unavailable";
          const clarification = !codeQuery
            ? this.buildClarificationResult(executionId, traceId, "Which state is the job in? Include the county if you know it, for example Vigo County, IN.")
            : this.buildClarificationResult(executionId, traceId, null, "Reviewed code references are unavailable for this request.");
          await enterRoundTripState("needs_clarification", reason);
          await executionStore.finalizeExecutionRecord({ executionId, safeSummary: clarification.summary });
          return clarification;
        }

        // A14: assemble all requested context before planning/execution so the
        // exact same authorized snapshot reaches tools and model generation.
        // Mobile is explicit-only and is requested only for mobile/voice
        // channels, so normal text dispatch requests do not pay for it.
        if (
          flags.webResearchEnabled &&
          !input.request.photo &&
          !dispatchQuestion &&
          !mutateRequest &&
          !formulaRequest &&
          (routerResult.intent === "draft_response" || routerResult.intent === "knowledge_lookup")
        ) {
          webResearchTrigger = classifyWebResearchTrigger(message);
        }
        const mobileInteraction = input.request.interaction?.channel === "mobile" || input.request.interaction?.channel === "voice";
        // DES-4 D3: an attached job/estimate/customer grounds the turn
        // even when the message text matches no keyword intent. The
        // scope-derived intents ride as enrichment (admitted after the
        // router's requested intents — see scopeDerivedContextIntents),
        // while the union still drives the assembly gate and telemetry.
        const enrichmentContextIntents = scopeDerivedContextIntents(context.selectedScope).filter(
          (intent) => !routerResult.requestedContextIntents.includes(intent)
        );
        const requestedContextIntents = [...new Set([...routerResult.requestedContextIntents, ...enrichmentContextIntents])];
        if (requestedContextIntents.length > 0 || mobileInteraction || webResearchTrigger) {
          await assembleRequestedContext(
            webResearchTrigger && !routerResult.requestedContextIntents.includes("knowledge_lookup")
              ? [...routerResult.requestedContextIntents, "knowledge_lookup"]
              : routerResult.requestedContextIntents,
            enrichmentContextIntents,
            mobileInteraction ? ["mobile"] : [],
            { routingStrategy: routerDecision.strategyId, fallbackApplied: routerDecision.fallbackApplied },
          );
        }

        buildContextClaims(codeQuery);

        throwIfAborted();
        await applyTransition("planning", "intent_classified", { intent: routerResult.intent, routingStrategy: routerDecision.strategyId, fallbackApplied: routerDecision.fallbackApplied });

        const plan = buildAthenaPlan({ routerResult, candidateTools, toolRegistry });
        // AIE-020 (C004) — the planner contracts test names this validator
        // as the one buildAthenaPlan()'s callers should validate against;
        // the kernel is the only production caller and never did. A
        // malformed plan fails closed here instead of silently skipping
        // unknown steps in the loop below — as a validation error, with the
        // validator's detail kept internal (same translation as the claim
        // validator above).
        try {
          assertValidAthenaPlan(plan);
        } catch (error) {
          logError("athena_kernel.plan_validation_failed", { ...logContext, planId: plan.planId, ...errorLogFields(error) });
          throw athenaValidationError("Athena could not validate the response before sending it.");
        }
        await recordAudit("tools_considered", { intent: routerResult.intent, toolIds: candidateTools.map((tool) => tool.toolId), planId: plan.planId, stepCount: plan.steps.length });

        throwIfAborted();
        await applyTransition("policy_check", "plan_ready", { planId: plan.planId, planStatus: plan.status });
        const policyStart = Date.now();
        // 2026-11-25 (Codex P2): several dispatch_overview tools can
        // succeed for one question (optimize-day + active-jobs). Every
        // successful result is kept and combined below - returning only
        // the last one let the active-job list overwrite the day's
        // schedule summary.
        const successfulToolResults: Pick<AthenaKernelResult, "summary" | "warnings" | "followUps">[] = [];
        // AIE-006: code-reference tool results feed the first `fact`
        // claims (the tool's `data` envelope, collected per successful
        // call — the tool may run more than once in a plan).
        const codeReferenceToolData: unknown[] = [];

        if (plan.status === "needs_clarification") {
          const decision = evaluateAthenaPolicy({ rawRole: input.actor.role, orgId: actor.orgId, userId: actor.userId, capability: "mutate_business_record" });
          await emitSpan("approval", "denied", Date.now() - policyStart, { capability: decision.capability, reasonCode: decision.reasonCode, decision: decision.decision, deniedFields: decision.deniedFields, planId: plan.planId });
          await recordSecurityAudit("privilege_denied", "denied", { capability: decision.capability, decision: decision.decision, reasonCode: decision.reasonCode, planId: plan.planId });
          await applyTransition("denied", decision.reasonCode);
          const denied = this.buildDeniedResult(executionId, traceId, decision.reasonCode);
          await executionStore.finalizeExecutionRecord({ executionId, safeSummary: denied.summary, safeErrorCode: denied.error?.code });
          return denied;
        }

        for (const step of plan.steps) {
          if (step.kind !== "tool_call") continue;

          const resolution = toolRegistry.resolve(step.toolId, step.toolVersion);
          if (resolution.outcome !== "found") {
            const reasonCode = "athena_tool_call_step_unresolvable";
            await recordSecurityAudit("privilege_denied", "denied", { reasonCode, planId: plan.planId, stepId: step.stepId, toolId: step.toolId, toolVersion: step.toolVersion });
            await emitSpan("approval", "denied", Date.now() - policyStart, { planId: plan.planId, stepId: step.stepId, toolId: step.toolId, toolVersion: step.toolVersion, reasonCode });
            await applyTransition("denied", reasonCode);
            const denied = this.buildDeniedResult(executionId, traceId, reasonCode);
            await executionStore.finalizeExecutionRecord({ executionId, safeSummary: denied.summary, safeErrorCode: denied.error?.code });
            return denied;
          }

          const tool = resolution.definition;
          const resourceEntityId = tool.resourceScope?.getEntityId(step.input);
          const resourceRequest = tool.resourceScope && resourceEntityId ? { entityType: tool.resourceScope.entityType, entityId: resourceEntityId } : undefined;
          const stepDecision = await evaluateAthenaPermission({
            rawRole: input.actor.role,
            orgId: actor.orgId,
            userId: actor.userId,
            grantedPermissions: actor.permissions as DomainPermission[],
            request: { kind: "tool", id: step.toolId, requiredPermissions: tool.permissions as DomainPermission[], risk: tool.risk, confirmationPolicy: tool.confirmationPolicy, confirmationPolicyEnabled: flags.confirmationPolicyEnabled, ...(resourceRequest ? { resourceRequest } : {}) },
          });

          if (stepDecision.decision === "deny") {
            await recordSecurityAudit("privilege_denied", "denied", { decision: stepDecision.decision, reasonCode: stepDecision.reasonCode, planId: plan.planId, stepId: step.stepId, toolId: step.toolId });
            await emitSpan("approval", "denied", Date.now() - policyStart, { planId: plan.planId, stepId: step.stepId, toolId: step.toolId, decision: stepDecision.decision, reasonCode: stepDecision.reasonCode });
            await applyTransition("denied", stepDecision.reasonCode);
            const denied = this.buildDeniedResult(executionId, traceId, stepDecision.reasonCode);
            await executionStore.finalizeExecutionRecord({ executionId, safeSummary: denied.summary, safeErrorCode: denied.error?.code });
            return denied;
          }

          if (!flags.actionEngineEnabled) {
            if (stepDecision.decision === "approval_required") {
              const reasonCode = "athena_approval_required_no_action_engine";
              await recordAudit("approval_requested", { toolId: step.toolId, planId: plan.planId, stepId: step.stepId, reasonCode }, { actionId: buildApprovalActionId(step.toolId, step.toolVersion, plan.planId, step.stepId, input.idempotencyKey), approvalId: input.approvalId });
              await emitSpan("approval", "degraded", Date.now() - policyStart, { planId: plan.planId, stepId: step.stepId, toolId: step.toolId, decision: stepDecision.decision, reasonCode });
              await recordSecurityAudit("sensitive_action_attempted", "denied", { decision: stepDecision.decision, reasonCode, planId: plan.planId, stepId: step.stepId, toolId: step.toolId, toolVersion: step.toolVersion, riskLevel: tool.risk }, { approvalId: input.approvalId });
              await applyTransition("denied", reasonCode);
              const denied = this.buildDeniedResult(executionId, traceId, reasonCode);
              await executionStore.finalizeExecutionRecord({ executionId, safeSummary: denied.summary, safeErrorCode: denied.error?.code });
              return denied;
            }
            await emitSpan("approval", "ok", Date.now() - policyStart, { planId: plan.planId, stepId: step.stepId, toolId: step.toolId, decision: stepDecision.decision, reasonCode: stepDecision.reasonCode });
            continue;
          }

          await emitSpan("approval", stepDecision.decision === "allow" ? "ok" : "degraded", Date.now() - policyStart, { planId: plan.planId, stepId: step.stepId, toolId: step.toolId, decision: stepDecision.decision, reasonCode: stepDecision.reasonCode });

          const securityStart = Date.now();
          const securityDecision = evaluateAthenaSecurityRisk({
            orgId: actor.orgId,
            tool: { id: tool.id, owner: tool.owner, risk: tool.risk, deprecated: tool.deprecated },
            toolInput: step.input,
            permissionDecision: { decision: stepDecision.decision, reasonCode: stepDecision.reasonCode },
          });
          await emitSpan("approval", securityDecision.decision === "allow" ? "ok" : "denied", Date.now() - securityStart, { planId: plan.planId, stepId: step.stepId, toolId: step.toolId, layer: "athena_security_risk_engine", ...buildAthenaSecurityAuditMetadata(securityDecision) });
          await recordSecurityAudit("security_decision", securityDecision.decision === "allow" ? "allowed" : "denied", {
            decision: securityDecision.decision, layer: "athena_security_risk_engine", planId: plan.planId, stepId: step.stepId, toolId: step.toolId, toolVersion: step.toolVersion, riskLevel: securityDecision.riskLevel, securityDecision: securityDecision.decision, securityReasons: securityDecision.reasons, securityRequiredControls: securityDecision.requiredControls,
          });

          if (securityDecision.decision === "deny") {
            const reasonCode = securityDecision.reasons[0];
            const securityEventType = reasonCode === "athena_security_denied_cross_tenant_reference" ? "tenant_access_denied" : "sensitive_action_attempted";
            await recordSecurityAudit(securityEventType, "denied", { reasonCode, planId: plan.planId, stepId: step.stepId, toolId: step.toolId, toolVersion: step.toolVersion, riskLevel: securityDecision.riskLevel });
            await recordAudit("failure", { toolId: step.toolId, planId: plan.planId, stepId: step.stepId, reasonCode, security: buildAthenaSecurityAuditMetadata(securityDecision) });
            await applyTransition("denied", reasonCode);
            const denied = this.buildDeniedResult(executionId, traceId, reasonCode);
            await executionStore.finalizeExecutionRecord({ executionId, safeSummary: denied.summary, safeErrorCode: denied.error?.code });
            return denied;
          }

          // A14 voice confirmation is a kernel round-trip, not a successful
          // action. Resolve it after A4/A11 but before A6 so no idempotency
          // reservation or action-success audit can be created for a no-op.
          if (input.request.interaction?.channel === "voice") {
            const parsed = parseToolInput(tool.inputSchema, step.input);
            if (!parsed.success) {
              throw athenaValidationError("Athena could not validate the input for this action.", "athena_action_invalid_input");
            }
            const channelDecision = evaluateAthenaChannelToolPolicy({ interaction: input.request.interaction, tool, validatedInput: parsed.data, env });
            if (channelDecision.decision === "deny") {
              await recordSecurityAudit("security_decision", "denied", { layer: "athena_channel_policy", reasonCode: channelDecision.reasonCode, toolId: tool.id, toolVersion: tool.version, planId: plan.planId, stepId: step.stepId });
              await applyTransition("denied", channelDecision.reasonCode);
              const denied = this.buildDeniedResult(executionId, traceId, channelDecision.reasonCode);
              await executionStore.finalizeExecutionRecord({ executionId, safeSummary: denied.summary, safeErrorCode: denied.error?.code });
              return denied;
            }
            if (channelDecision.decision === "confirm") {
              await emitSpan("approval", "degraded", Date.now() - policyStart, { layer: "athena_channel_policy", reasonCode: channelDecision.reasonCode, toolId: tool.id, toolVersion: tool.version, planId: plan.planId, stepId: step.stepId });
              await enterRoundTripState("needs_clarification", channelDecision.reasonCode);
              const confirmation = this.buildVoiceConfirmationResult(executionId, traceId, channelDecision.challenge);
              await executionStore.finalizeExecutionRecord({ executionId, safeSummary: confirmation.summary });
              return confirmation;
            }
          }

          throwIfAborted();
          const actionAuditId = buildApprovalActionId(step.toolId, step.toolVersion, plan.planId, step.stepId, input.idempotencyKey);
          await recordAudit("action_attempted", {
            toolId: step.toolId, planId: plan.planId, stepId: step.stepId, permissionDecision: stepDecision.decision, permissionReasonCode: stepDecision.reasonCode, permissionContext: stepDecision.permissionContext,
          }, { actionId: actionAuditId, approvalId: input.approvalId });
          await recordSecurityAudit("sensitive_action_attempted", "attempted", { decision: stepDecision.decision, reasonCode: stepDecision.reasonCode, planId: plan.planId, stepId: step.stepId, toolId: step.toolId, toolVersion: step.toolVersion, riskLevel: tool.risk }, { actionId: actionAuditId, approvalId: input.approvalId });

          const actionStart = Date.now();
          // Fluid PR-4: reserve, tool mutation, and complete share one short
          // RLS session — the reservation still guards the mutation it
          // reserves, and no provider wait happens inside it. A failed,
          // expired, or cancelled outcome rolls the transaction back (see
          // AthenaFailedActionRollbackError): the tool's partial writes must
          // not commit, and the kernel's failure handling below still runs
          // on the recovered outcome.
          const actionOutcome = await runInDatabaseTransaction(basePrisma, async () => {
            const outcome = await executeAthenaAction(
              { toolRegistry, approvalVerifier: input.approvalVerifier, idempotencyStore: input.idempotencyStore, confirmationPolicyEnabled: flags.confirmationPolicyEnabled },
              {
                planId: plan.planId,
                stepId: step.stepId,
                requestId: input.requestId,
                traceId,
                executionId,
                orgId: actor.orgId,
                actor: { type: "user", id: actor.userId },
                role: actor.role,
                toolId: step.toolId,
                toolVersion: step.toolVersion,
                input: step.input,
                aiContext: context,
                permissionDecision: stepDecision,
                approvalId: input.approvalId,
                idempotencyKey: input.idempotencyKey,
                // Global-flag working default: the formula tool's
                // required feature flag is granted only while
                // ATHENA_FORMULA_REGISTRY_ENABLED is on (default OFF =
                // dispatch-blocked). No other tool declares required
                // flags, so this is a no-op for the rest of the registry.
                featureFlags: athenaToolFeatureFlags(env),
                clientSignal: controller.signal,
              }
            );
            if (outcome.result.state === "failed" || outcome.result.state === "expired" || outcome.result.state === "cancelled") {
              throw new AthenaFailedActionRollbackError(outcome);
            }
            return outcome;
          }).catch((error: unknown) => {
            if (error instanceof AthenaFailedActionRollbackError) return error.outcome;
            throw error;
          });

          const actionState = actionOutcome.result.state;
          const actionStatus: "ok" | "error" | "denied" = actionState === "succeeded" ? "ok" : actionState === "denied" || actionState === "awaiting_approval" ? "denied" : "error";
          await emitSpan("action", actionStatus, Date.now() - actionStart, { planId: plan.planId, stepId: step.stepId, toolId: step.toolId, toolName: actionOutcome.result.name, toolVersion: step.toolVersion, actionId: actionOutcome.result.actionId, state: actionState, reasonCode: actionOutcome.audit.reasonCode });

          if (actionState !== "succeeded") {
            const toolError = actionOutcome.result.toolResult.error ?? normalizeAthenaError(new Error("athena_action_failed"), traceId);
            await recordSecurityAudit("sensitive_action_completed", actionState === "denied" || actionState === "awaiting_approval" ? "denied" : "failed", {
              decision: stepDecision.decision, reasonCode: toolError.code, planId: plan.planId, stepId: step.stepId, toolId: step.toolId, toolVersion: step.toolVersion, riskLevel: tool.risk,
            }, { actionId: actionAuditId, approvalId: input.approvalId });
            if (actionState === "denied" || actionState === "awaiting_approval") {
              if (actionState === "awaiting_approval") {
                await recordAudit("approval_requested", { toolId: step.toolId, planId: plan.planId, stepId: step.stepId, reasonCode: toolError.code }, { actionId: actionAuditId, approvalId: input.approvalId });
              } else {
                await recordAudit("failure", { toolId: step.toolId, planId: plan.planId, stepId: step.stepId, reasonCode: toolError.code }, { actionId: actionAuditId, approvalId: input.approvalId });
              }
              await applyTransition("denied", toolError.code);
              const denied = this.buildDeniedResult(executionId, traceId, toolError.code);
              await executionStore.finalizeExecutionRecord({ executionId, safeSummary: denied.summary, safeErrorCode: denied.error?.code });
              return denied;
            }
            const finalState: AthenaKernelState = actionState === "expired" ? "expired" : actionState === "cancelled" ? "cancelled" : "failed";
            await recordAudit("failure", { toolId: step.toolId, planId: plan.planId, stepId: step.stepId, reasonCode: toolError.code, finalState }, { actionId: actionAuditId, approvalId: input.approvalId });
            await applyTransition(finalState, toolError.code);
            const failure = this.buildErrorResult(executionId, traceId, finalState, toolError);
            await executionStore.finalizeExecutionRecord({ executionId, safeSummary: failure.summary, safeErrorCode: failure.error?.code });
            return failure;
          }

          successfulToolResults.push(actionOutcome.result.toolResult);
          if (step.toolId === COSTBOOK_CODE_REFERENCES_TOOL_ID) {
            codeReferenceToolData.push(actionOutcome.result.toolResult.data);
          }
          await recordAudit("execution_completed", { toolId: step.toolId, planId: plan.planId, stepId: step.stepId, summary: actionOutcome.result.toolResult.summary });
          await recordSecurityAudit("sensitive_action_completed", "succeeded", { decision: stepDecision.decision, planId: plan.planId, stepId: step.stepId, toolId: step.toolId, toolVersion: step.toolVersion, riskLevel: tool.risk }, { actionId: actionAuditId, approvalId: input.approvalId });

          if (input.memoryCandidateExtractor && input.memoryService) {
            const memoryStart = Date.now();
            const memoryService = input.memoryService;
            try {
              const candidates = await input.memoryCandidateExtractor({
                orgId: actor.orgId,
                actor: { orgId: actor.orgId, userId: actor.userId, role: actor.role },
                action: { actionId: actionOutcome.result.actionId, toolId: step.toolId, toolVersion: step.toolVersion, state: actionState, data: actionOutcome.result.toolResult.data },
              });
              // Fluid PR-4: memory writes share one short RLS session.
              await runInDatabaseTransaction(basePrisma, async () => {
                for (const candidate of candidates) await memoryService.remember(candidate);
              });
              await emitSpan("memory", "ok", Date.now() - memoryStart, { planId: plan.planId, stepId: step.stepId, candidateCount: candidates.length });
            } catch (error) {
              logWarn("athena_kernel.memory_extraction_failed", { ...logContext, planId: plan.planId, stepId: step.stepId, toolId: step.toolId, ...errorLogFields(error) });
              await emitSpan("memory", "degraded", Date.now() - memoryStart, { planId: plan.planId, stepId: step.stepId });
            }
          }
        }

        await emitSpan("approval", "ok", Date.now() - policyStart, { planId: plan.planId, planStatus: plan.status, intent: plan.intent });

        if (successfulToolResults.length > 0) {
          // AIE-006 — first `fact` claims: the code-reference tool's
          // rendered references resolve against the governed registry
          // and append as `reviewed-registry` fact claims on the
          // result's claim set (C013-validated here, like the
          // section-built claims above). They do NOT join `contextUsed`
          // — no code-references provider section exists to attach
          // them to — and Gate 2 does not run on this path: the tool
          // text is deterministic tool output, not a model draft. The
          // claims are the audit surface AIE-005 enforcement builds on.
          const registryFactClaims = codeReferenceToolData.flatMap((data) =>
            buildRegistryFactClaimsFromToolData(data, new Date())
          );
          if (registryFactClaims.length > 0) {
            try {
              for (const claim of registryFactClaims) assertValidAthenaClaim(claim);
            } catch (error) {
              logError("athena_kernel.registry_claim_validation_failed", { ...logContext, ...errorLogFields(error) });
              throw athenaValidationError("Athena could not validate the response before sending it.");
            }
            claims.push(...registryFactClaims);
          }
          const combined: AthenaKernelResult = {
            success: true,
            executionId,
            traceId,
            state: "succeeded",
            summary: successfulToolResults.map((result) => result.summary).join("\n"),
            message: successfulToolResults.map((result) => result.summary).join("\n"),
            warnings: successfulToolResults.flatMap((result) => result.warnings),
            followUps: successfulToolResults.flatMap((result) => result.followUps),
            contextUsed,
            claims,
            telemetry: { traceId, executionId },
          };
          await applyTransition("succeeded", "tool_action_completed");
          await executionStore.finalizeExecutionRecord({ executionId, safeSummary: combined.summary });
          return combined;
        }
      }

      if (Date.now() > deadline.getTime() || controller.signal.aborted) throw new AthenaAbortedError(cancellationReason ?? "deadline_exceeded");

      // Q3 automatic trigger: corpus miss + researchable technical
      // question + flag on => research runs without a tap (Billy D-1).
      // A finding returns deterministically (the model never paraphrases
      // untrusted web text, and no draft spend follows). Any refusal /
      // rejection / unavailability falls through to the normal draft
      // with a warning that the answer is not web-verified — orgs that
      // never opted in keep today's Athena, they just do not get
      // research. Budget failure is fail-closed inside the service:
      // no reservation, no dispatch.
      let webResearchWarning: string | null = null;
      if (webResearchTrigger && flags.webResearchEnabled && actor.permissions.includes("costbook.read")) {
        const corpusOutcome = deriveCorpusOutcome(
          context.knowledgeEngine?.data,
          context.knowledgeEngine !== undefined,
        );
        const remainingMs = deadline.getTime() - Date.now();
        if (corpusOutcome === "miss" || corpusOutcome === "low_confidence") {
          if (remainingMs < 5_000) {
            webResearchWarning =
              "Not in my corpus, and there was not enough time left in this request to research it; this answer is not web-verified.";
          } else {
            const researchStart = Date.now();
            await recordAudit("action_attempted", {
              toolId: WEB_RESEARCH_TOOL_ID,
              questionClass: webResearchTrigger.questionClass,
              corpusOutcome,
              automatic: true,
            });
            const runner =
              input.runWebResearchAutomatic ??
              ((researchInput: WebResearchInput) =>
                runWebResearch(
                  researchInput,
                  createWebResearchDependenciesForScope({
                    orgId: actor.orgId,
                    actorUserId: actor.userId,
                  }),
                ));
            let outcome: WebResearchOutcome;
            try {
              outcome = await runner({
                orgId: actor.orgId,
                actorUserId: actor.userId,
                requestId: input.requestId,
                traceId,
                question: webResearchTrigger.question,
                questionClass: webResearchTrigger.questionClass,
                corpusOutcome,
                signal: controller.signal,
                // Reserve time for the fallback draft if research fails.
                deadline: new Date(deadline.getTime() - 3_000),
              });
            } catch {
              outcome = { status: "unavailable", reason: "web_research_unavailable" };
            }
            await emitSpan(
              "action",
              outcome.status === "finding" ? "ok" : outcome.status === "refused" ? "denied" : "degraded",
              Date.now() - researchStart,
              {
                toolId: WEB_RESEARCH_TOOL_ID,
                questionClass: webResearchTrigger.questionClass,
                corpusOutcome,
                outcome: outcome.status,
                ...(outcome.status === "refused" || outcome.status === "rejected"
                  ? { reasonCode: outcome.reason }
                  : {}),
              },
            );
            if (outcome.status === "finding") {
              const rendered = renderAutomaticWebResearchFinding(outcome.finding);
              await recordAudit("execution_completed", {
                toolId: WEB_RESEARCH_TOOL_ID,
                questionClass: webResearchTrigger.questionClass,
                corpusOutcome,
                findingId: outcome.finding.id ?? null,
              });
              await applyTransition("succeeded", "web_research_finding_completed");
              await executionStore.finalizeExecutionRecord({ executionId, safeSummary: rendered });
              return {
                success: true,
                executionId,
                traceId,
                state: "succeeded",
                summary: rendered,
                message: rendered,
                warnings: [
                  {
                    code: "athena_web_research_unverified",
                    message: `Web research finding: ${outcome.finding.label}.`,
                  },
                ],
                followUps: [],
                contextUsed,
                claims,
                webResearch: {
                  status: "finding",
                  findingId: outcome.finding.id ?? null,
                  label: outcome.finding.label,
                  expiresAt: outcome.finding.expiresAt,
                  confirmationRequired: true,
                  searchSuggestionsHtml: outcome.finding.searchSuggestionsHtml,
                },
                telemetry: { traceId, executionId },
              };
            }
            webResearchWarning = webResearchOutcomeWarning(outcome);
          }
        }
        if (corpusOutcome === "not_searched") {
          // E1: corpus-search failure is surfaced as a failure, not
          // converted into research spend or masked as a miss.
          webResearchWarning =
            "Web research was not run: the knowledge corpus could not be searched, so this answer is not web-verified.";
        }
        // corpus hit / not_searched: zero research calls by construction.
      }

      const draftResult = await this.produceDraftResponse({
        message,
        photo: input.request.photo,
        context,
        claims,
        flags,
        orgId: actor.orgId,
        executionId,
        requestId: input.requestId,
        traceId,
        dailySpendCapUsd,
        monthlySpend,
        readOrganizationPolicy: input.readOrganizationPolicy,
        provider: input.provider ?? resolveAthenaProvider(env),
        signal: controller.signal,
        deadline,
        providerDeadlineMs,
        generationRetentionDays: parsePositiveIntEnv(env.ATHENA_GENERATION_RETENTION_DAYS, 90),
        abort,
        getCancellationReason: () => cancellationReason,
        emitSpan,
        persistGeneration: async (generation) => executionStore.persistGenerationRecord({ ...generation, orgId: actor.orgId, actorUserId: actor.userId, executionId, requestId: input.requestId, traceId }),
      });

      await applyTransition("succeeded", "draft_response_completed");
      await executionStore.finalizeExecutionRecord({ executionId, safeSummary: draftResult.summary });
      const withheldProviders = new Set(draftResult.withheldContextProviderIds);
      const reportedContext = contextUsed.map((entry): AthenaContextUsedEntry =>
        withheldProviders.has(entry.providerId) ? { ...entry, modelInput: "withheld-budget" } : entry,
      );
      return {
        success: true,
        executionId,
        traceId,
        state: "succeeded",
        summary: draftResult.summary,
        message: draftResult.message,
        warnings: webResearchWarning
          ? [{ code: "athena_web_research_not_verified", message: webResearchWarning }, ...draftResult.warnings]
          : draftResult.warnings,
        followUps: [],
        contextUsed: draftResult.message === null ? [] : reportedContext,
        claims: draftResult.message === null ? [] : claims,
        ...(draftResult.draftEvidence ? { draftEvidence: draftResult.draftEvidence } : {}),
        telemetry: { traceId, executionId },
      };
    } catch (error) {
      if (error instanceof AthenaAbortedError) {
        const isExpired = error.reason === "deadline_exceeded";
        const finalState: AthenaKernelState = isExpired ? "expired" : "cancelled";
        const toolError: AthenaToolError = {
          code: isExpired ? "athena_deadline_exceeded" : `athena_${error.reason}`,
          category: "timeout",
          // Terminal: every abort reason here (deadline_exceeded,
          // provider_timeout, client_closed, shutdown) already consumed
          // its full wait. A retry would re-spend it, so none is invited.
          retryable: false,
          safeSummary: isExpired ? "Athena did not have time to respond. Please try again." : "This Athena request was cancelled.",
          correlationId: traceId,
        };
        await this.safeApplyTerminal(applyTransition, finalState, error.reason, logContext);
        await executionStore.finalizeExecutionRecord({ executionId, safeSummary: toolError.safeSummary, safeErrorCode: toolError.code });
        return this.buildErrorResult(executionId, traceId, finalState, toolError);
      }
      if (!(error instanceof AthenaKernelError)) {
        // Finding 4: unknown errors collapse to athena_unknown_error for
        // the caller/audit; log the original cause first. Known kernel
        // errors already carry their code into telemetry/finalize.
        logError("athena_kernel.unexpected_error", { ...logContext, reasonCode: "athena_unknown_error", ...errorLogFields(error) });
      }
      const toolError = normalizeAthenaError(error, traceId);
      const finalState: AthenaKernelState = "failed";
      await this.safeApplyTerminal(applyTransition, finalState, toolError.code, logContext);
      await executionStore.finalizeExecutionRecord({ executionId, safeSummary: toolError.safeSummary, safeErrorCode: toolError.code });
      return this.buildErrorResult(executionId, traceId, finalState, toolError);
    } finally {
      clearTimeout(deadlineTimer);
      input.clientSignal?.removeEventListener("abort", onClientAbort);
      const finalRecord = await executionStore.getExecutionRecord(executionId).catch((error: unknown) => {
        logWarn("athena_kernel.execution_record_lookup_failed", { ...logContext, ...errorLogFields(error) });
        return null;
      });
      const finalState = (finalRecord?.state as AthenaKernelState | undefined) ?? state;
      const kernelStatus: "ok" | "error" | "denied" = finalState === "denied" ? "denied" : finalState === "succeeded" || finalState === "needs_clarification" ? "ok" : "error";
      await emitSpan("kernel", kernelStatus, Date.now() - kernelStart, { finalState, requestSource: input.request.requestSource, canonicalRole });
      // Fluid PR-5: buffered audit events and telemetry spans flush once
      // each, after the response is determined — one bounded write per
      // collection. The controller's terminal-audit check runs after this
      // function returns, so it still sees the kernel's terminal event.
      await flushAuditEvents();
      await flushTelemetrySpans();
    }
  }

  private async safeApplyTerminal(
    applyTransition: (to: AthenaKernelState, reasonCode: string) => Promise<void>,
    to: AthenaKernelState,
    reasonCode: string,
    logContext: { orgId: string; requestId: string; traceId: string; executionId: string }
  ): Promise<void> {
    try {
      await applyTransition(to, reasonCode);
    } catch (error) {
      // Finding 8: terminal-transition persist failure stays swallowed
      // (the error result still returns) but is now visible at warn.
      logWarn("athena_kernel.terminal_transition_failed", { ...logContext, toState: to, reasonCode, ...errorLogFields(error) });
    }
  }

  private buildClarificationResult(
    executionId: string,
    traceId: string,
    question: string | null = "Can you share more detail about what you'd like help with?",
    summary = "Athena needs more detail before it can help.",
  ): AthenaKernelResult {
    return {
      success: true,
      executionId,
      traceId,
      state: "needs_clarification",
      summary,
      message: null,
      warnings: [],
      contextUsed: [],
      followUps: question ? [{ kind: "question", label: question }] : [],
      telemetry: { traceId, executionId },
    };
  }

  private buildVoiceConfirmationResult(executionId: string, traceId: string, challenge: AthenaVoiceConfirmationChallenge): AthenaKernelResult {
    return {
      success: true,
      executionId,
      traceId,
      state: "needs_clarification",
      summary: challenge.prompt,
      message: null,
      contextUsed: [],
      warnings: [{ code: "athena_voice_confirmation_required", message: "No business change was made. Explicit voice confirmation is required." }],
      followUps: [{ kind: "action", label: `Confirm ${challenge.toolId}@${challenge.toolVersion}` }],
      telemetry: { traceId, executionId },
      voiceConfirmation: challenge,
    };
  }

  private buildDeniedResult(executionId: string, traceId: string, reasonCode: string): AthenaKernelResult {
    const error: AthenaToolError = { code: reasonCode, category: "authorization", retryable: false, safeSummary: "Athena can't perform that action yet.", correlationId: traceId };
    return { success: false, executionId, traceId, state: "denied", summary: error.safeSummary, message: null, warnings: [], contextUsed: [], followUps: [{ kind: "question", label: "Ask Athena a question instead of requesting a change." }], telemetry: { traceId, executionId }, error };
  }

  private buildErrorResult(executionId: string, traceId: string, state: AthenaKernelState, error: AthenaToolError): AthenaKernelResult {
    return { success: false, executionId, traceId, state, summary: error.safeSummary, message: null, warnings: [], contextUsed: [], followUps: [], telemetry: { traceId, executionId }, error };
  }

  private async produceDraftResponse(input: {
    message: string;
    photo?: string;
    context: AthenaAIContext;
    /**
     * AIE-003 Slice 2: the claim set built from the same budget-admitted
     * sections as `context` — passed through to the provider so the
     * renderer tags each rendered priced row with its claim state.
     */
    claims: AthenaClaim[];
    flags: ReturnType<typeof getAthenaFlags>;
    orgId: string;
    executionId: string;
    requestId: string;
    traceId: string;
    dailySpendCapUsd: number;
    readOrganizationPolicy?: AthenaKernelHandleInput["readOrganizationPolicy"];
    monthlySpend: AthenaMonthlySpendConfiguration;
    provider: AthenaProviderAdapter;
    signal: AbortSignal;
    deadline: Date;
    providerDeadlineMs: number;
    generationRetentionDays: number;
    abort: (reason: AthenaCancellationReason) => void;
    getCancellationReason: () => AthenaCancellationReason | undefined;
    emitSpan: (spanType: "model", status: "ok" | "error", durationMs: number, metadata: Record<string, unknown>, cost?: AthenaTelemetryCost) => Promise<void>;
    persistGeneration: (generation: {
      provider: string;
      model: string;
      providerVersion?: string;
      status: "succeeded" | "failed";
      failureCode?: string;
      inputTokens?: number;
      outputTokens?: number;
      estimatedUsd?: number;
      latencyMs: number;
      provenance?: Record<string, unknown>;
      retentionExpiresAt: Date;
      completedAt: Date;
    }) => Promise<void>;
  }): Promise<{
    summary: string;
    message: string | null;
    warnings: { code: string; message: string }[];
    withheldContextProviderIds?: string[];
    draftEvidence?: AthenaDraftEvidence;
  }> {
    if (!input.flags.draftResponsesEnabled) {
      return { summary: "Athena acknowledged your request. Draft responses are disabled in this environment.", message: null, warnings: [{ code: "athena_draft_responses_disabled", message: "Draft responses are disabled in this environment." }] };
    }

    const policy = await input.readOrganizationPolicy?.();
    if (input.signal.aborted || Date.now() >= input.deadline.getTime()) {
      throw new AthenaAbortedError(input.getCancellationReason() ?? "deadline_exceeded");
    }
    if (policy?.allowModelDrafts === false) {
      const message = "Your organization has paused Athena model drafts.";
      return { summary: message, message: null, warnings: [{ code: "athena_organization_drafts_disabled", message }] };
    }

    if (input.photo && !(input.provider instanceof GoogleGeminiAthenaProvider)) {
      throw athenaValidationError("Photo analysis requires the configured Gemini provider.");
    }

    // Spend reservation (audit Dec 27 A3): set when the daily cap
    // reservation lands; persistGeneration then settles that row with
    // actuals instead of inserting a second ledger row.
    let spendReservationId: string | null = null;
    const persistGeneration = async (generation: Parameters<typeof input.persistGeneration>[0]) => {
      if (spendReservationId) {
        const settled = await settleSpendReservation({
          reservationId: spendReservationId,
          status: generation.status,
          model: generation.model,
          failureCode: generation.failureCode,
          providerVersion: generation.providerVersion,
          inputTokens: generation.inputTokens,
          outputTokens: generation.outputTokens,
          estimatedUsd: generation.estimatedUsd,
          latencyMs: generation.latencyMs,
          provenance: generation.provenance,
          completedAt: generation.completedAt,
        });
        if (settled) {
          spendReservationId = null;
          return;
        }
        // Reservation already settled/expired: fall through to a plain
        // insert so chargeable usage is never lost from the ledger.
      }
      await input.persistGeneration(generation);
      spendReservationId = null;
    };
    const releaseSpendReservation = async () => {
      if (!spendReservationId) return;
      const id = spendReservationId;
      spendReservationId = null;
      try {
        await settleSpendReservation({ reservationId: id, status: "cancelled", latencyMs: 0, completedAt: new Date() });
      } catch (releaseError) {
        // Abandoned reservations stop counting after 15 minutes; a
        // failed release must never mask the response path.
        logWarn("athena_kernel.spend_reservation_release_failed", { orgId: input.orgId, ...errorLogFields(releaseError) });
      }
    };

    // Daily Gemini spend cap (founder-approved 2026-11-26): enforced before
    // EVERY real provider attempt. The kernel never re-fires generateDraft
    // inside one request, so each client-level retry is a fresh
    // produceDraftResponse call and re-checks recorded spend. (The Gemini
    // adapter's one bounded retry on a transient 429/5xx/transport failure
    // happens inside that single generateDraft call; the failed attempt
    // returns no usage and is not billed.) In-flight
    // usage can still exceed the threshold. The fake provider never spends,
    // so it is never capped. On a trip, the pause is recorded as a
    // model/error telemetry span (errorCode athena_daily_spend_cap_reached)
    // so it is visible in observability alongside the cost-spike alert.
    if (input.provider instanceof GoogleGeminiAthenaProvider) {
      const now = new Date();
      // Reserve-before-call: atomic check+insert, so concurrent attempts
      // count each other's reservations (no check-then-act overshoot).
      spendReservationId = await reserveDailySpend({
        orgId: input.orgId,
        executionId: input.executionId,
        requestId: input.requestId,
        traceId: input.traceId,
        provider: "google",
        model: GEMINI_DEFAULT_MODEL,
        capUsd: input.dailySpendCapUsd,
        retentionExpiresAt: new Date(now.getTime() + input.generationRetentionDays * 24 * 60 * 60 * 1000),
        now,
      });
      if (spendReservationId === null) {
        const message = input.dailySpendCapUsd === 0
          ? "Athena draft responses are paused because the configured daily budget is zero."
          : "Athena draft responses are paused because the daily budget has been reached. The budget resets at midnight UTC.";
        await input.emitSpan("model", "error", 0, {
          errorCode: "athena_daily_spend_cap_reached",
          dailySpendCapUsd: input.dailySpendCapUsd,
        });
        // An expired request must not be recorded as a paused draft that
        // succeeded: if the client disconnected while the pause was being
        // recorded, surface the cancellation instead.
        if (input.signal.aborted) throw new AthenaAbortedError(input.getCancellationReason() ?? "shutdown");
        return {
          summary: message,
          message: null,
          warnings: [{ code: "athena_daily_spend_cap_reached", message }],
        };
      }

      const monthly = input.monthlySpend;
      try {
      if (monthly.state !== "unconfigured") {
        // Re-read the clock here: the daily lookup above awaits a DB read,
        // so a UTC month boundary crossed during it must not apply the
        // previous month's exhausted budget to the new month.
        const monthlyLookupNow = new Date();
        let monthlyStatus = monthly.state === "configured" && monthly.capUsd > 0
          ? await getMonthlySpendStatus({ orgId: input.orgId, capUsd: monthly.capUsd, now: monthlyLookupNow })
          : null;
        // The monthly lookup itself awaits a DB read: if a UTC month
        // boundary crossed during it, repeat the lookup with the new
        // month's bounds instead of pausing on the previous month's
        // exhausted budget.
        const afterMonthlyLookup = new Date();
        if (
          monthlyStatus !== null &&
          monthly.state === "configured" &&
          (afterMonthlyLookup.getUTCFullYear() !== monthlyLookupNow.getUTCFullYear() ||
            afterMonthlyLookup.getUTCMonth() !== monthlyLookupNow.getUTCMonth())
        ) {
          monthlyStatus = await getMonthlySpendStatus({ orgId: input.orgId, capUsd: monthly.capUsd, now: afterMonthlyLookup });
        }
        // Exclude this request's own $0.01 reservation from monthly
        // admission: it is an estimate, not settled spend, and must not
        // trip the monthly cap by itself.
        if (monthlyStatus !== null && monthly.state === "configured") {
          const settledUsd = Math.max(0, Math.round((monthlyStatus.spentUsd - ATHENA_SPEND_RESERVATION_USD) * 1e6) / 1e6);
          monthlyStatus = { ...monthlyStatus, spentUsd: settledUsd, reached: settledUsd >= monthly.capUsd };
        }
        if (monthlyStatus === null || monthlyStatus.reached) {
          await releaseSpendReservation();
          const message = monthly.state === "invalid"
            ? "Athena draft responses are paused because the deployment monthly budget is invalid."
            : monthlyStatus === null
              ? "Athena draft responses are paused because the configured monthly budget is zero."
              : "Athena draft responses are paused because the monthly budget has been reached. The budget resets at the start of the next UTC month.";
          const code = monthly.state === "invalid" ? "athena_monthly_spend_cap_invalid" : "athena_monthly_spend_cap_reached";
          await input.emitSpan("model", "error", 0, {
            errorCode: code,
            monthlySpendUsd: monthlyStatus?.spentUsd,
            monthlySpendCapUsd: monthly.state === "configured" ? monthly.capUsd : undefined,
          });
          // Same expired-request rule as the daily pause above.
          if (input.signal.aborted) throw new AthenaAbortedError(input.getCancellationReason() ?? "shutdown");
          return { summary: message, message: null, warnings: [{ code, message }] };
        }
      }
      } catch (monthlyError) {
        await releaseSpendReservation();
        throw monthlyError;
      }
    }

    const providerDeadline = new Date(Math.min(input.deadline.getTime(), Date.now() + input.providerDeadlineMs));
    const modelStart = Date.now();
    let providerTimeoutTimer: ReturnType<typeof setTimeout> | undefined;
    const providerTimeoutPromise = new Promise<never>((_, reject) => {
      const remainingMs = Math.max(0, providerDeadline.getTime() - Date.now());
      providerTimeoutTimer = setTimeout(() => {
        input.abort("provider_timeout");
        reject(new AthenaAbortedError("provider_timeout"));
      }, remainingMs);
    });

    try {
      const result = await Promise.race([input.provider.generateDraft({ message: input.message, photo: input.photo, context: input.context, claims: input.claims, signal: input.signal, deadline: providerDeadline }), providerTimeoutPromise]);
      clearTimeout(providerTimeoutTimer);
      providerTimeoutTimer = undefined;
      const cost: AthenaTelemetryCost | undefined = input.flags.costTrackingEnabled
        ? { provider: result.provider, model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens, estimatedUsd: result.estimatedUsd }
        : undefined;
      // AIE-004 Slice 3 — Truth Protocol Gate 2 (design §5.2): verify the
      // draft against the attached claims before it reaches the
      // contractor. A refusal replaces the draft with the "say what is
      // missing" response; a downgrade appends the claim's qualifier and
      // a warning. The verdict rides on the model span and on the
      // generation record's provenance (Gate 3 ledger, §5.3) — claim ids
      // + states, verdict, evidence source ids; no raw draft text.
      const verification = verifyDraftClaims(result.text, input.claims, { destination: "contractor-chat" });
      await input.emitSpan("model", "ok", Date.now() - modelStart, { provider: result.provider, model: result.model, truthProtocolVerdict: verification.verdict, truthProtocolCheckedClaims: input.claims.length, ...(result.providerAttempts && result.providerAttempts > 1 ? { providerAttempts: result.providerAttempts } : {}) }, cost);
      await persistGenerationWithinDeadline(
        () => persistGeneration({
          provider: result.provider,
          model: result.model,
          providerVersion: result.providerVersion,
          status: "succeeded",
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          estimatedUsd: result.estimatedUsd,
          latencyMs: Date.now() - modelStart,
          provenance: { source: "athena_kernel", executionState: "succeeded", truthProtocol: verification.ledger },
          retentionExpiresAt: new Date(Date.now() + input.generationRetentionDays * 24 * 60 * 60 * 1000),
          completedAt: new Date(),
        }),
        input.deadline,
        input.signal,
        input.abort,
        input.getCancellationReason
      );
      if (input.signal.aborted) throw new AthenaAbortedError(input.getCancellationReason() ?? "shutdown");
      return {
        summary: verification.verdict === "refused" ? "Athena couldn't verify that draft against your records." : "Athena prepared a draft response.",
        message: verification.text,
        warnings: verification.warnings,
        withheldContextProviderIds: result.withheldContextProviderIds,
        draftEvidence: summarizeDraftEvidence(verification.ledger),
      };
    } catch (error) {
      const errorCode = error instanceof AthenaAbortedError ? `athena_${error.reason}` : error instanceof AthenaKernelError ? error.code : "unknown";
      // Upstream status/attempts ride the span (internal telemetry only,
      // never the client envelope) so a provider failure stays diagnosable:
      // Gemini 429 (quota) vs 503 (overloaded) vs a transport failure with
      // no status at all.
      await input.emitSpan("model", "error", Date.now() - modelStart, {
        errorCode,
        ...(error instanceof AthenaKernelError && error.providerStatus !== undefined ? { providerStatus: error.providerStatus } : {}),
        ...(error instanceof AthenaKernelError && error.providerAttempts !== undefined ? { providerAttempts: error.providerAttempts } : {}),
      });
      // Chargeable failed attempt (Codex P2 on PR #1144): a safety-blocked
      // or empty Gemini response still consumed input tokens, and the
      // provider carries that usage on the thrown error. Persist it as a
      // 'failed' generation row so the daily spend cap counts it — otherwise
      // repeated blocked attempts would burn spend the breaker cannot see.
      // Best-effort only: a persist failure must never mask the provider
      // error itself, so it is swallowed here (the error span above already
      // recorded the failure).
      if (error instanceof AthenaKernelError && error.estimatedUsd !== undefined && error.estimatedUsd > 0 && input.provider instanceof GoogleGeminiAthenaProvider) {
        try {
          await persistGenerationWithinDeadline(
            () =>
              persistGeneration({
                provider: "google",
                model: error.model ?? GEMINI_DEFAULT_MODEL,
                status: "failed",
                failureCode: error.code,
                inputTokens: error.inputTokens,
                outputTokens: error.outputTokens,
                estimatedUsd: error.estimatedUsd,
                latencyMs: Date.now() - modelStart,
                provenance: { source: "athena_kernel", executionState: "failed" },
                retentionExpiresAt: new Date(Date.now() + input.generationRetentionDays * 24 * 60 * 60 * 1000),
                completedAt: new Date(),
              }),
            input.deadline,
            input.signal,
            input.abort,
            input.getCancellationReason
          );
        } catch (persistError) {
          // Swallowed deliberately: see the comment above. Warn-logged so
          // a lost chargeable-usage row is visible (finding 8 shape).
          logWarn("athena_kernel.generation_persist_failed", { orgId: input.orgId, failureCode: error.code, ...errorLogFields(persistError) });
        }
      }
      // Nothing chargeable persisted above (or settlement already
      // consumed the reservation): release any still-open reservation
      // so a failed call does not hold budget for 15 minutes.
      await releaseSpendReservation();
      if (error instanceof AthenaAbortedError) throw error;
      if (input.signal.aborted) throw new AthenaAbortedError(input.getCancellationReason() ?? "shutdown");
      throw error;
    } finally {
      clearTimeout(providerTimeoutTimer);
    }
  }
}
