/**
 * athena:perf runner — measures the kernel/planner against the performance
 * budgets in budgets.ts on fixture/recorded runs. Deterministic, offline:
 * no network, no live model calls, no database, no randomness.
 *
 * What is measured, and where the enforcement lives:
 * - Context: the real `assembleAthenaContext` with fixture providers.
 *   The aggregate budget is enforced by the assembler itself (an
 *   over-budget section is omitted, never admitted) — the gate verifies
 *   that enforcement holds and that the admitted totals stay inside the
 *   provider aggregate budget.
 * - Planner: the real `buildAthenaPlan` with fixture tools. The
 *   max-tool-call-steps budget is runtime-enforced by the planner
 *   (fail-closed throw) — the gate verifies the throw at 9 and at the
 *   21-tool production count, and that the recorded per-intent discovery
 *   fanout plans inside the budget. Round trips are enforced by the
 *   lifecycle (`nextRoundTripCount` throws past the cap).
 * - Model: the real `selectBudgetAdmittedSections` with a probe-calibrated
 *   context (admission stays inside the provider aggregate budget and
 *   withholds past it), the pinned model constants, the spend-cap parse
 *   (pure — the DB-backed `getDailySpendStatus` read is covered by the
 *   spend-cap integration suite, not here), the message-length budget,
 *   and the Fake provider (the gate's own proof it runs without a key:
 *   the draft resolves with fetch replaced by a throwing stub).
 * - Budgets: the recorded table matches the code's constants (BUD-001).
 *   A silent change to any budget number fails the gate.
 *
 * Rates follow the AIE-032 methodology: the compliance rate is passed /
 * total cases, a binomial rate reported with n and a 95% Wilson interval
 * (reused from app/modules/athena-eval/scorer.ts — never a model judge).
 * The gate verdict is all-cases-pass; the interval is the honest
 * statement at this n (15/15 is 95% CI [0.7961, 1.0000], not certainty).
 */
import { assembleAthenaContext } from "../athena-context-engine/assembler";
import { ATHENA_CONTEXT_BUDGET, ATHENA_PROVIDER_AGGREGATE_BUDGET } from "../athena-context-engine/budget";
import { createTestContextProvider, type TestContextProviderOverrides } from "../athena-context-engine/fixtures/testContextProvider";
import { createAthenaContextRegistry } from "../athena-context-engine/registry";
import type {
  AthenaContextAssemblyRequest,
  AthenaContextAssemblyResult,
  AthenaContextSectionName,
} from "../athena-context-engine/types";
import { AthenaRoundTripBudgetExceededError, getMaxRoundTrips, nextRoundTripCount } from "../athena-kernel/lifecycle";
import {
  FakeAthenaProvider,
  GEMINI_DEFAULT_MODEL,
  GEMINI_MAX_OUTPUT_TOKENS,
  resolveAthenaProvider,
  selectBudgetAdmittedSections,
} from "../athena-kernel/provider";
import type { AthenaAIContext, AthenaProviderSection } from "../athena-kernel/types";
import { ATHENA_MAX_MESSAGE_LENGTH } from "../athena-kernel/service";
import { ATHENA_DEFAULT_DAILY_SPEND_CAP_USD, parseDailySpendCapUsd } from "../athena-kernel/spendCap";
import { AthenaPlannerError } from "../athena-planner/errors";
import { ATHENA_MAX_PLAN_TOOL_CALL_STEPS, buildAthenaPlan } from "../athena-planner/planner";
import { assertValidAthenaPlan } from "../athena-planner/resultValidation";
import { createAthenaToolRegistry } from "../athena-tool-registry/registry";
import { createEchoFixtureTool } from "../athena-tool-registry/fixtures/echoFixtureTool";
import { rateReport, type RateReport } from "../athena-eval/scorer";
import { PERF_BUDGETS } from "./budgets";
import {
  PERF_AGGREGATE_OVERFLOW_DATA_BYTES,
  PERF_AGGREGATE_OVERFLOW_PROVIDER_MAX_BYTES,
  PERF_BASELINE_CONTEXT_SECTIONS,
  PERF_MODEL_ADMISSION_HEADROOM_BYTES,
  PERF_MODEL_ADMISSION_OVERAGE_BYTES,
  PERF_MODEL_ADMISSION_PROBE_DESCRIPTION_LENGTH,
  PERF_OVERFLOW_CONTEXT_SECTIONS,
  PERF_PRODUCTION_TOOL_COUNT,
  PERF_RECORDED_INTENT_FANOUT,
  PERF_SMALL_DATA,
  PERF_TOKEN_ONLY_SECTION_BYTES,
} from "./fixtures";

export interface PerfCaseResult {
  id: string;
  family: "context" | "planner" | "model" | "tool-fanout" | "budgets";
  passed: boolean;
  detail: string;
}

export interface PerfReport {
  cases: PerfCaseResult[];
  families: Record<"context" | "planner" | "model" | "tool-fanout" | "budgets", { passed: number; total: number; report: RateReport }>;
  /** Overall budget compliance: passed cases / total cases, with n + 95% Wilson interval. */
  compliance: RateReport;
  passed: boolean;
}

/**
 * One fixture provider per section. The registry rejects a second provider
 * with the same id@version, and the test fixture's default id is fixed —
 * so each provider in a multi-provider assembly gets its own id.
 */
function perfProvider(section: AthenaContextSectionName, overrides: TestContextProviderOverrides = {}) {
  return createTestContextProvider({ id: `tradeos.athena.fixture.perf.${section.toLowerCase()}`, section, ...overrides });
}

function buildAssemblyRequest(overrides: Partial<AthenaContextAssemblyRequest> = {}): AthenaContextAssemblyRequest {
  return {
    orgId: "org-1",
    actor: { userId: "user-1", role: "owner" },
    permissions: [],
    selectedScope: {},
    featureFlags: [],
    requestedIntents: [],
    explicitSections: [],
    ...overrides,
  };
}

/** Assemble the given sections, each carrying a blob payload of the given length. */
async function assembleBlobSections(
  sections: readonly AthenaContextSectionName[],
  blobLengths: readonly number[],
): Promise<AthenaContextAssemblyResult> {
  const registry = createAthenaContextRegistry();
  sections.forEach((section, index) => {
    registry.register(
      perfProvider(section, {
        data: { blob: "x".repeat(blobLengths[index] ?? 0) },
        maxBytes: PERF_AGGREGATE_OVERFLOW_PROVIDER_MAX_BYTES,
      }),
    );
  });
  return assembleAthenaContext(registry, buildAssemblyRequest());
}

/** Same estimator the assembler uses (serialized section bytes, ~4 chars per token). */
function measureAssembly(result: AthenaContextAssemblyResult): { providers: number; bytes: number; tokens: number } {
  const available = Object.values(result.sections).filter(
    (section): section is AthenaProviderSection => section?.status === "available",
  );
  const bytes = available.reduce((sum, section) => sum + Buffer.byteLength(JSON.stringify(section), "utf8"), 0);
  const tokens = available.reduce((sum, section) => sum + (section.estimatedTokens ?? 0), 0);
  return { providers: available.length, bytes, tokens };
}

function countSections(result: AthenaContextAssemblyResult, status: string): number {
  return Object.values(result.sections).filter((section) => section?.status === status).length;
}

function omissionReasons(result: AthenaContextAssemblyResult): string[] {
  return Object.values(result.sections)
    .filter((section) => section?.status === "omitted")
    .map((section) => section?.truncationReason ?? "")
    .filter(Boolean);
}

async function runContextCases(): Promise<PerfCaseResult[]> {
  const cases: PerfCaseResult[] = [];

  // CTX-001 — baseline: 4 providers at the budget, all admitted inside it.
  {
    const registry = createAthenaContextRegistry();
    for (const section of PERF_BASELINE_CONTEXT_SECTIONS) {
      registry.register(perfProvider(section, { data: PERF_SMALL_DATA }));
    }
    const result = await assembleAthenaContext(registry, buildAssemblyRequest());
    const measured = measureAssembly(result);
    const passed =
      measured.providers === PERF_BASELINE_CONTEXT_SECTIONS.length &&
      measured.bytes <= ATHENA_PROVIDER_AGGREGATE_BUDGET.maxBytes &&
      measured.tokens <= ATHENA_PROVIDER_AGGREGATE_BUDGET.maxEstimatedTokens;
    cases.push({
      id: "CTX-001",
      family: "context",
      passed,
      detail: `providers=${measured.providers}/${ATHENA_PROVIDER_AGGREGATE_BUDGET.maxProviderCount} bytes=${measured.bytes}/${ATHENA_PROVIDER_AGGREGATE_BUDGET.maxBytes} tokens=${measured.tokens}/${ATHENA_PROVIDER_AGGREGATE_BUDGET.maxEstimatedTokens}`,
    });
  }

  // CTX-002 — per-provider maxBytes: an oversized section is omitted with
  // its reason, and contributes no data (never fabricated).
  {
    const registry = createAthenaContextRegistry();
    registry.register(
      createTestContextProvider({ maxBytes: 10, data: { big: "x".repeat(1000) } }),
    );
    const result = await assembleAthenaContext(registry, buildAssemblyRequest());
    const section = result.sections.knowledgeEngine;
    const passed =
      section?.status === "omitted" &&
      section.truncationReason === "max_bytes_exceeded" &&
      section.data === null;
    cases.push({
      id: "CTX-002",
      family: "context",
      passed,
      detail: `status=${section?.status ?? "missing"} reason=${section?.truncationReason ?? "none"} data=${section?.data === null ? "null" : "present"}`,
    });
  }

  // CTX-003 — provider-count overflow: the 5th provider is omitted, the
  // admitted count never exceeds the aggregate provider budget.
  {
    const registry = createAthenaContextRegistry();
    for (const section of PERF_OVERFLOW_CONTEXT_SECTIONS) {
      registry.register(perfProvider(section, { data: PERF_SMALL_DATA }));
    }
    const result = await assembleAthenaContext(registry, buildAssemblyRequest());
    const measured = measureAssembly(result);
    const reasons = omissionReasons(result);
    const passed =
      measured.providers === ATHENA_PROVIDER_AGGREGATE_BUDGET.maxProviderCount &&
      countSections(result, "omitted") === 1 &&
      reasons.includes("aggregate_context_provider_limit_exceeded");
    cases.push({
      id: "CTX-003",
      family: "context",
      passed,
      detail: `providers=${measured.providers}/${ATHENA_PROVIDER_AGGREGATE_BUDGET.maxProviderCount} omitted=${countSections(result, "omitted")} reasons=[${reasons.join(", ")}]`,
    });
  }

  // CTX-004 — aggregate-bytes overflow: providers that would push the
  // admitted total past the aggregate budget are omitted, never admitted.
  {
    const registry = createAthenaContextRegistry();
    for (const section of PERF_BASELINE_CONTEXT_SECTIONS) {
      registry.register(
        perfProvider(section, {
          data: { blob: "x".repeat(PERF_AGGREGATE_OVERFLOW_DATA_BYTES) },
          maxBytes: PERF_AGGREGATE_OVERFLOW_PROVIDER_MAX_BYTES,
        }),
      );
    }
    const result = await assembleAthenaContext(registry, buildAssemblyRequest());
    const measured = measureAssembly(result);
    const reasons = omissionReasons(result);
    const passed =
      measured.providers === 2 &&
      measured.bytes <= ATHENA_PROVIDER_AGGREGATE_BUDGET.maxBytes &&
      measured.tokens <= ATHENA_PROVIDER_AGGREGATE_BUDGET.maxEstimatedTokens &&
      countSections(result, "omitted") === 2 &&
      reasons.includes("aggregate_context_budget_exceeded");
    cases.push({
      id: "CTX-004",
      family: "context",
      passed,
      detail: `providers=${measured.providers} bytes=${measured.bytes}/${ATHENA_PROVIDER_AGGREGATE_BUDGET.maxBytes} tokens=${measured.tokens}/${ATHENA_PROVIDER_AGGREGATE_BUDGET.maxEstimatedTokens} omitted=${countSections(result, "omitted")} reasons=[${reasons.join(", ")}]`,
    });
  }

  // CTX-005 — aggregate-token overflow, independent of the byte limit:
  // two sections whose serialized sizes sum exactly to the aggregate byte
  // budget but whose separately rounded token estimates sum past the token
  // budget. Bytes alone would admit both; only the token guard can omit
  // the second section.
  {
    const sections = PERF_BASELINE_CONTEXT_SECTIONS.slice(0, 2);
    const [firstTarget, secondTarget] = PERF_TOKEN_ONLY_SECTION_BYTES;
    // Probe-calibrate the blob length per section: the serialized section
    // carries fixed metadata, so measure a probe assembly and grow each
    // blob by the exact byte delta to its target serialized size (one
    // blob character is exactly one serialized byte).
    const probeLength = 40_000;
    const probe = await assembleBlobSections(sections, [probeLength, probeLength]);
    const lengths = sections.map((section, index) => {
      const serialized = Buffer.byteLength(JSON.stringify(probe.sections[section] ?? {}), "utf8");
      return probeLength + (PERF_TOKEN_ONLY_SECTION_BYTES[index] - serialized);
    });
    // Verify the calibration landed: each section alone serializes to its
    // target size before the two-section assembly relies on it.
    const firstAlone = await assembleBlobSections([sections[0]], [lengths[0]]);
    const secondAlone = await assembleBlobSections([sections[1]], [lengths[1]]);
    const firstBytes = Buffer.byteLength(JSON.stringify(firstAlone.sections[sections[0]] ?? {}), "utf8");
    const secondBytes = Buffer.byteLength(JSON.stringify(secondAlone.sections[sections[1]] ?? {}), "utf8");
    const firstTokens = Math.ceil(firstBytes / 4);
    const secondTokens = Math.ceil(secondBytes / 4);
    const result = await assembleBlobSections(sections, lengths);
    const measured = measureAssembly(result);
    const reasons = omissionReasons(result);
    const passed =
      firstBytes === firstTarget &&
      secondBytes === secondTarget &&
      firstBytes + secondBytes <= ATHENA_PROVIDER_AGGREGATE_BUDGET.maxBytes &&
      firstTokens + secondTokens > ATHENA_PROVIDER_AGGREGATE_BUDGET.maxEstimatedTokens &&
      measured.providers === 1 &&
      countSections(result, "omitted") === 1 &&
      reasons.includes("aggregate_context_budget_exceeded");
    cases.push({
      id: "CTX-005",
      family: "context",
      passed,
      detail: `sectionBytes=${firstBytes}+${secondBytes}=${firstBytes + secondBytes}/${ATHENA_PROVIDER_AGGREGATE_BUDGET.maxBytes} tokens=${firstTokens}+${secondTokens}=${firstTokens + secondTokens}/${ATHENA_PROVIDER_AGGREGATE_BUDGET.maxEstimatedTokens} providers=${measured.providers} omitted=${countSections(result, "omitted")} reasons=[${reasons.join(", ")}]`,
    });
  }

  return cases;
}

function buildPlannerRegistry(toolCount: number) {
  const registry = createAthenaToolRegistry();
  const candidates = [];
  for (let i = 0; i < toolCount; i += 1) {
    const toolId = `tradeos.athena.fixture.perf-${String(i + 1).padStart(2, "0")}`;
    registry.register(createEchoFixtureTool({ id: toolId }));
    candidates.push({ toolId, toolVersion: "1.0.0", summary: `Perf fixture tool ${i + 1}.`, input: { message: "perf" } });
  }
  return { registry, candidates };
}

function runPlannerCases(): PerfCaseResult[] {
  const cases: PerfCaseResult[] = [];

  // PLN-001 — recorded production fanout: one plan per router intent with
  // the discovered-tool count the kernel actually offers today. Every
  // plan stays inside the max-steps budget.
  {
    let worstToolCalls = 0;
    const perIntent: string[] = [];
    let allInside = true;
    for (const recorded of PERF_RECORDED_INTENT_FANOUT) {
      const { registry, candidates } = buildPlannerRegistry(recorded.discoveredToolCalls);
      const plan = buildAthenaPlan({
        routerResult: { intent: recorded.intent, riskHint: recorded.riskHint },
        candidateTools: candidates,
        toolRegistry: registry,
      });
      const toolCalls = plan.steps.filter((step) => step.kind === "tool_call").length;
      const questions = plan.steps.filter((step) => step.kind === "clarifying_question").length;
      worstToolCalls = Math.max(worstToolCalls, toolCalls);
      perIntent.push(`${recorded.intent}=${toolCalls} tool + ${questions} question`);
      if (
        toolCalls !== recorded.discoveredToolCalls ||
        questions !== recorded.clarifyingQuestions ||
        toolCalls > ATHENA_MAX_PLAN_TOOL_CALL_STEPS
      ) {
        allInside = false;
      }
    }
    cases.push({
      id: "PLN-001",
      family: "planner",
      passed: allInside,
      detail: `worst tool_call steps=${worstToolCalls}/${ATHENA_MAX_PLAN_TOOL_CALL_STEPS} (${perIntent.join("; ")})`,
    });
  }

  // PLN-002 — at the budget: 8 candidates build an 8-step draft plan.
  {
    const { registry, candidates } = buildPlannerRegistry(ATHENA_MAX_PLAN_TOOL_CALL_STEPS);
    const plan = buildAthenaPlan({
      routerResult: { intent: "dispatch_overview", riskHint: "low" },
      candidateTools: candidates,
      toolRegistry: registry,
    });
    let valid = true;
    try {
      assertValidAthenaPlan(plan);
    } catch {
      valid = false;
    }
    const toolCalls = plan.steps.filter((step) => step.kind === "tool_call").length;
    cases.push({
      id: "PLN-002",
      family: "tool-fanout",
      passed: toolCalls === ATHENA_MAX_PLAN_TOOL_CALL_STEPS && plan.status === "draft" && valid,
      detail: `tool_call steps=${toolCalls}/${ATHENA_MAX_PLAN_TOOL_CALL_STEPS} status=${plan.status} valid=${valid}`,
    });
  }

  // PLN-003 — over the budget: 9 candidates, and the 21-tool production
  // count, both fail closed in the planner instead of building a plan.
  {
    const attempts: string[] = [];
    let threw = true;
    for (const count of [ATHENA_MAX_PLAN_TOOL_CALL_STEPS + 1, PERF_PRODUCTION_TOOL_COUNT]) {
      const { registry, candidates } = buildPlannerRegistry(count);
      try {
        const plan = buildAthenaPlan({
          routerResult: { intent: "dispatch_overview", riskHint: "low" },
          candidateTools: candidates,
          toolRegistry: registry,
        });
        threw = false;
        attempts.push(`${count}->built ${plan.steps.length} steps (NOT fail-closed)`);
      } catch (error) {
        attempts.push(`${count}->${error instanceof AthenaPlannerError ? "AthenaPlannerError" : "other error"}`);
        if (!(error instanceof AthenaPlannerError)) threw = false;
      }
    }
    cases.push({
      id: "PLN-003",
      family: "tool-fanout",
      passed: threw,
      detail: attempts.join("; "),
    });
  }

  // PLN-004 — round-trip cap: 2 round trips allowed, the 3rd throws.
  // The case pins the recorded default cap, not the deployment setting:
  // with ATHENA_MAX_LIFECYCLE_ROUND_TRIPS raised, the runtime allows more
  // round trips, but the gate still verifies the default of 2.
  {
    const cap = getMaxRoundTrips({});
    let first = -1;
    let second = -1;
    let thirdThrew = false;
    try {
      first = nextRoundTripCount(0, cap);
      second = nextRoundTripCount(1, cap);
      nextRoundTripCount(2, cap);
    } catch (error) {
      thirdThrew = error instanceof AthenaRoundTripBudgetExceededError;
    }
    cases.push({
      id: "PLN-004",
      family: "planner",
      passed: cap === 2 && first === 1 && second === 2 && thirdThrew,
      detail: `cap=${cap} round trips 0->${first} 1->${second} 2->${thirdThrew ? "AthenaRoundTripBudgetExceededError" : "no throw"}`,
    });
  }

  return cases;
}

function makePerfContext(overrides: Partial<AthenaAIContext> = {}): AthenaAIContext {
  return {
    version: "1.0.0",
    request: {
      requestId: "req-perf",
      traceId: "trace-perf",
      executionId: "exec-perf",
      requestSource: "test",
      receivedAt: new Date().toISOString(),
      interaction: { channel: "text", platform: "web", viewportClass: "regular", connectivity: "online" },
    },
    organization: { orgId: "org-123" },
    user: { userId: "user-123", role: "owner" },
    permissions: { role: "owner", permissions: ["crm.read", "estimates.write"] },
    selectedScope: { jobId: "job-456", page: "/dashboard" },
    budget: {
      maxBytes: ATHENA_CONTEXT_BUDGET.maxBytes,
      maxEstimatedTokens: ATHENA_CONTEXT_BUDGET.maxEstimatedTokens,
      maxProviderCount: ATHENA_CONTEXT_BUDGET.maxProviderCount,
    },
    telemetry: { traceId: "trace-perf", executionId: "exec-perf" },
    ...overrides,
  };
}

function makePerfSection(overrides: Partial<AthenaProviderSection> & { data: Record<string, unknown> }): AthenaProviderSection {
  const { data, ...rest } = overrides;
  return {
    status: "available",
    freshness: { status: "live", fetchedAt: "2026-12-01T00:00:00.000Z", cacheHit: false },
    sensitivity: "internal",
    source: { providerId: "test-provider", providerVersion: "1" },
    data,
    omittedFields: [],
    maxItems: 10,
    maxBytes: 10_000,
    orgId: "org-123",
    ...rest,
  };
}

function keSectionWithDescription(descriptionLength: number): AthenaProviderSection {
  return makePerfSection({
    sensitivity: "public",
    source: { providerId: "tradeos.athena.context.knowledge-engine", providerVersion: "1.0.0" },
    data: {
      results: [
        {
          id: "ke-perf",
          type: "costItem",
          name: "Perf Fixture Stud",
          category: "Framing",
          trade: "Carpentry",
          unitOfMeasure: "LF",
          description: "x".repeat(descriptionLength),
          confidence: 0.9,
          matchedKeywords: ["perf"],
          rationale: "perf fixture",
          metadata: { totalUnitCost: 1.98 },
          provenanceStatus: "unverified-legacy",
        },
      ],
    },
  });
}

function costbookSection(): AthenaProviderSection {
  return makePerfSection({
    source: { providerId: "tradeos.athena.context.costbook", providerVersion: "1.0.0" },
    data: {
      materials: [
        {
          materialId: "mat-perf",
          name: "Perf Fixture Pipe",
          unitOfMeasure: "ft",
          unitCost: 8.25,
          provenanceStatus: "documented",
          lastPriceUpdate: "2026-11-20T00:00:00.000Z",
        },
      ],
    },
  });
}

async function runModelCases(): Promise<PerfCaseResult[]> {
  const cases: PerfCaseResult[] = [];

  // MDL-001 — pinned model constants (the live adapter enforces the
  // output-token cap per request; the gate pins the number — no live call).
  cases.push({
    id: "MDL-001",
    family: "model",
    passed: GEMINI_MAX_OUTPUT_TOKENS === 1_024 && GEMINI_DEFAULT_MODEL === "gemini-3.5-flash-lite",
    detail: `maxOutputTokens=${GEMINI_MAX_OUTPUT_TOKENS} model=${GEMINI_DEFAULT_MODEL}`,
  });

  // MDL-002 — spend-cap parse: $1 default, 0 is the kill switch, bad input
  // falls back to the default instead of spending uncapped.
  {
    const parsed = {
      unset: parseDailySpendCapUsd({}),
      zero: parseDailySpendCapUsd({ ATHENA_DAILY_SPEND_CAP_USD: "0" }),
      invalid: parseDailySpendCapUsd({ ATHENA_DAILY_SPEND_CAP_USD: "abc" }),
      negative: parseDailySpendCapUsd({ ATHENA_DAILY_SPEND_CAP_USD: "-5" }),
      override: parseDailySpendCapUsd({ ATHENA_DAILY_SPEND_CAP_USD: "2.5" }),
    };
    cases.push({
      id: "MDL-002",
      family: "model",
      passed:
        ATHENA_DEFAULT_DAILY_SPEND_CAP_USD === 1 &&
        parsed.unset === 1 &&
        parsed.zero === 0 &&
        parsed.invalid === 1 &&
        parsed.negative === 1 &&
        parsed.override === 2.5,
      detail: `default=$${ATHENA_DEFAULT_DAILY_SPEND_CAP_USD} unset=$${parsed.unset} zero=$${parsed.zero} invalid=$${parsed.invalid} negative=$${parsed.negative} override=$${parsed.override}`,
    });
  }

  // MDL-003 — pinned message-length budget.
  cases.push({
    id: "MDL-003",
    family: "model",
    passed: ATHENA_MAX_MESSAGE_LENGTH === 4_000,
    detail: `maxMessageLength=${ATHENA_MAX_MESSAGE_LENGTH} chars`,
  });

  // MDL-004 — the gate runs without a key: the Fake provider resolves
  // and drafts with fetch replaced by a throwing stub, so no network and
  // no live-model call can happen on this path.
  {
    const originalFetch = global.fetch;
    let resolvedFake = false;
    let draftText = "";
    let draftModel = "";
    let hasUsage = false;
    let networkTouched = false;
    try {
      const adapter = resolveAthenaProvider({ ATHENA_PROVIDER_MODE: "fake" });
      resolvedFake = adapter instanceof FakeAthenaProvider;
      (global as { fetch?: unknown }).fetch = async () => {
        networkTouched = true;
        throw new Error("network call during athena:perf");
      };
      const result = await adapter.generateDraft({
        message: "perf fixture draft",
        signal: new AbortController().signal,
        deadline: new Date(Date.now() + 5_000),
      });
      draftText = result.text;
      draftModel = result.model ?? "";
      hasUsage = result.inputTokens !== undefined || result.outputTokens !== undefined || result.estimatedUsd !== undefined;
    } finally {
      global.fetch = originalFetch;
    }
    cases.push({
      id: "MDL-004",
      family: "model",
      passed:
        resolvedFake && draftModel === "athena-fake-v1" && draftText.length > 0 && !hasUsage && !networkTouched,
      detail: `provider=fake model=${draftModel} usage/cost fields=${hasUsage ? "present" : "absent"} network=${networkTouched ? "touched" : "untouched"}`,
    });
  }

  // MDL-005 — model-input budget admission: a probe-calibrated context
  // lands just under the aggregate budget (both sections admitted), then
  // the same section grown past it is withheld, never admitted over.
  {
    const maxBytes = ATHENA_PROVIDER_AGGREGATE_BUDGET.maxBytes;
    const probe = makePerfContext({ costbook: costbookSection(), knowledgeEngine: keSectionWithDescription(PERF_MODEL_ADMISSION_PROBE_DESCRIPTION_LENGTH) });
    const probeAdmitted = selectBudgetAdmittedSections(probe).admitted;
    const costbookBytes = Buffer.byteLength(probeAdmitted.find((entry) => entry.key === "costbook")?.rendered ?? "", "utf8");
    const keBytes = Buffer.byteLength(probeAdmitted.find((entry) => entry.key === "knowledgeEngine")?.rendered ?? "", "utf8");
    const targetKeBytes = maxBytes - costbookBytes - PERF_MODEL_ADMISSION_HEADROOM_BYTES;
    const underLength = PERF_MODEL_ADMISSION_PROBE_DESCRIPTION_LENGTH + (targetKeBytes - keBytes);
    const overLength = underLength + PERF_MODEL_ADMISSION_OVERAGE_BYTES;

    const under = makePerfContext({ costbook: costbookSection(), knowledgeEngine: keSectionWithDescription(underLength) });
    const underResult = selectBudgetAdmittedSections(under);
    const underBytes = underResult.admitted.reduce((sum, entry) => sum + Buffer.byteLength(entry.rendered, "utf8"), 0);

    const over = makePerfContext({ costbook: costbookSection(), knowledgeEngine: keSectionWithDescription(overLength) });
    const overResult = selectBudgetAdmittedSections(over);
    const overBytes = overResult.admitted.reduce((sum, entry) => sum + Buffer.byteLength(entry.rendered, "utf8"), 0);

    const passed =
      underLength > PERF_MODEL_ADMISSION_PROBE_DESCRIPTION_LENGTH &&
      underResult.admitted.length === 2 &&
      underResult.withheld === 0 &&
      underBytes <= maxBytes &&
      overResult.withheld === 1 &&
      overResult.admitted.some((entry) => entry.key === "costbook") &&
      overBytes <= maxBytes &&
      overResult.admitted.every((entry) => entry.key !== "knowledgeEngine");
    cases.push({
      id: "MDL-005",
      family: "model",
      passed,
      detail: `under: admitted=${underResult.admitted.length} withheld=${underResult.withheld} bytes=${underBytes}/${maxBytes}; over: admitted=${overResult.admitted.length} withheld=${overResult.withheld} bytes=${overBytes}/${maxBytes}`,
    });
  }

  return cases;
}

function runBudgetCases(): PerfCaseResult[] {
  const mismatches = PERF_BUDGETS.filter((budget) => budget.documented !== budget.code).map(
    (budget) => `${budget.id}: documented ${budget.documented} != code ${budget.code}`,
  );
  return [
    {
      id: "BUD-001",
      family: "budgets",
      passed: mismatches.length === 0,
      detail:
        mismatches.length === 0
          ? `${PERF_BUDGETS.length} budgets recorded, all match the code (${PERF_BUDGETS.filter((b) => b.status === "proposed").length} proposed)`
          : mismatches.join("; "),
    },
  ];
}

function familyReport(cases: PerfCaseResult[], family: PerfCaseResult["family"]): { passed: number; total: number; report: RateReport } {
  const familyCases = cases.filter((c) => c.family === family);
  const passed = familyCases.filter((c) => c.passed).length;
  return { passed, total: familyCases.length, report: rateReport(passed, familyCases.length) };
}

export function perfReportPasses(passed: number, total: number): boolean {
  return total > 0 && passed === total;
}

export async function runAthenaPerf(): Promise<PerfReport> {
  const cases: PerfCaseResult[] = [];
  // A throwing case must not take the report down with it: capture the
  // failure as a failed case (with its family and the error), keep running
  // the remaining families, and still fail the gate — the report prints,
  // and the command exits non-zero on the failed case.
  const familyRunners: Array<{
    family: PerfCaseResult["family"];
    prefix: string;
    run: () => Promise<PerfCaseResult[]> | PerfCaseResult[];
  }> = [
    { family: "context", prefix: "CTX", run: runContextCases },
    { family: "planner", prefix: "PLN", run: runPlannerCases },
    { family: "model", prefix: "MDL", run: runModelCases },
    { family: "budgets", prefix: "BUD", run: runBudgetCases },
  ];
  for (const { family, prefix, run } of familyRunners) {
    try {
      cases.push(...(await run()));
    } catch (error) {
      cases.push({
        id: `${prefix}-ERR`,
        family,
        passed: false,
        detail: `runner threw: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }
  const passedCount = cases.filter((c) => c.passed).length;
  return {
    cases,
    families: {
      context: familyReport(cases, "context"),
      planner: familyReport(cases, "planner"),
      model: familyReport(cases, "model"),
      "tool-fanout": familyReport(cases, "tool-fanout"),
      budgets: familyReport(cases, "budgets"),
    },
    compliance: rateReport(passedCount, cases.length),
    passed: perfReportPasses(passedCount, cases.length),
  };
}

function formatNumber(value: number): string {
  return value.toFixed(4);
}

function formatInterval(interval: { lower: number; upper: number }): string {
  return `[${formatNumber(interval.lower)}, ${formatNumber(interval.upper)}]`;
}

const FAMILY_LABELS: Record<PerfCaseResult["family"], string> = {
  context: "Context",
  planner: "Planner",
  model: "Model",
  "tool-fanout": "Tool fanout",
  budgets: "Budget table",
};

export function formatPerfReport(report: PerfReport): string {
  const proposed = PERF_BUDGETS.filter((b) => b.status === "proposed").length;
  const lines: string[] = [
    "athena:perf performance-budget gate (deterministic, no live model calls, no network, no database)",
    `Budgets: ${PERF_BUDGETS.length} recorded (${proposed} proposed: max plan tool-call steps ${ATHENA_MAX_PLAN_TOOL_CALL_STEPS})`,
    `Compliance: ${formatNumber(report.compliance.rate)} (${report.compliance.n === 0 ? 0 : report.cases.filter((c) => c.passed).length}/${report.cases.length}, n=${report.compliance.n}, 95% CI ${formatInterval(report.compliance.interval)})`,
  ];
  for (const family of ["context", "planner", "model", "tool-fanout", "budgets"] as const) {
    const entry = report.families[family];
    lines.push(
      `${FAMILY_LABELS[family]}: ${formatNumber(entry.report.rate)} (${entry.passed}/${entry.total}, n=${entry.report.n}, 95% CI ${formatInterval(entry.report.interval)})`,
    );
  }
  for (const c of report.cases) {
    lines.push(`  ${c.id} [${c.family}] — ${c.passed ? "PASS" : "FAIL"} (${c.detail})`);
  }
  lines.push(`Result: ${report.passed ? "PASS" : "FAIL"}`);
  return lines.join("\n");
}
