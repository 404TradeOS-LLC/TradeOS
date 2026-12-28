interface FakeExecutionRow {
  id: string;
  orgId: string;
  actorUserId: string;
  canonicalRole: string;
  state: string;
  safeSummary?: string | null;
  safeErrorCode?: string | null;
  roundTrips?: number;
}

interface FakeGenerationRow {
  id: string;
  orgId: string;
  actorUserId: string;
  executionId?: string;
  requestId: string;
  traceId: string;
  provider: string;
  model: string;
  providerVersion?: string;
  status: string;
  failureCode?: string;
  inputTokens?: number;
  outputTokens?: number;
  estimatedUsd?: { toNumber(): number } | null;
  latencyMs: number;
  toolNamesJson: unknown;
  provenanceJson: unknown;
  retentionExpiresAt: Date;
  createdAt: Date;
  completedAt?: Date | null;
}

type FakeGenerationCreateData = Omit<FakeGenerationRow, "createdAt">;


const executions = new Map<string, FakeExecutionRow>();
const transitions: Array<{ executionId: string; fromState: string; toState: string; reasonCode: string }> = [];
const telemetryRows: Array<{ orgId: string; executionId: string; spanType: string; status: string; redaction: string; metadataJson: unknown; costJson: unknown }> = [];
const generationRows: FakeGenerationRow[] = [];

const athenaExecutionCreate = jest.fn(async ({ data }: { data: FakeExecutionRow }) => {
  executions.set(data.id, { ...data });
});
const athenaExecutionUpdate = jest.fn(async ({ where, data }: { where: { id: string }; data: Partial<FakeExecutionRow> }) => {
  const existing = executions.get(where.id);
  if (existing) executions.set(where.id, { ...existing, ...data });
});
const athenaExecutionFindFirst = jest.fn(async ({ where }: { where: { id: string } }) => executions.get(where.id) ?? null);
const athenaExecutionTransitionCreate = jest.fn(async ({ data }: { data: { executionId: string; fromState: string; toState: string; reasonCode: string } }) => {
  transitions.push(data);
});
const athenaTelemetryRecordCreate = jest.fn(async ({ data }: { data: (typeof telemetryRows)[number] }) => {
  telemetryRows.push(data);
});
// Fluid PR-5: the kernel buffers spans and flushes them in one createMany.
const athenaTelemetryRecordCreateMany = jest.fn(async ({ data }: { data: Array<(typeof telemetryRows)[number]> }) => {
  telemetryRows.push(...data);
  return { count: data.length };
});
const athenaGenerationRunCreate = jest.fn(async ({ data }: { data: FakeGenerationCreateData }) => {
  const row: FakeGenerationRow = { ...data, createdAt: new Date() };
  generationRows.push(row);
  return row;
});
// Sums the in-memory generation rows the way the SECURITY DEFINER function
// would (org + chargeable statuses + UTC-day window + non-null
// estimatedUsd), so the cap tests exercise the service against a faithful
// ledger. The SQL values arrive as [orgId, dayStart, dayEnd].
const athenaSpendQueryRaw = jest.fn(async (sql: { sql?: string; values: unknown[] }) => {
  const sumWindow = (orgId: string, start: Date, end: Date): number => {
    let sum = 0;
    for (const row of generationRows) {
      if (row.orgId !== orgId) continue;
      if (row.status !== "succeeded" && row.status !== "failed" && row.status !== "reserved") continue;
      if (!(row.createdAt >= start && row.createdAt < end)) continue;
      if (row.estimatedUsd == null) continue;
      sum += row.estimatedUsd.toNumber();
    }
    return sum;
  };
  if (sql.sql?.includes("athena_reserve_daily_spend")) {
    const [orgId, executionId, requestId, traceId, provider, model, reserveUsd, capUsd, start, end, retention] =
      sql.values as [string, string | null, string, string, string, string, number, number, Date, Date, Date];
    if (sumWindow(orgId, start, end) >= capUsd) return [{ reservation_id: null }];
    const id = `res-${generationRows.length}`;
    generationRows.push({
      id, orgId, actorUserId: "user-1", executionId: executionId ?? undefined,
      requestId, traceId, provider, model, status: "reserved",
      estimatedUsd: { toNumber: () => reserveUsd }, latencyMs: 0,
      toolNamesJson: [], provenanceJson: {}, retentionExpiresAt: retention, createdAt: new Date(),
    });
    return [{ reservation_id: id }];
  }
  if (sql.sql?.includes("athena_settle_spend_reservation")) {
    const [id, status, model, failureCode, providerVersion, inputTokens, outputTokens, estimatedUsd, latencyMs, , completedAt] =
      sql.values as [string, string, string | null, string | null, string | null, number | null, number | null, number | null, number, string | null, Date];
    const row = generationRows.find((r) => r.id === id && r.status === "reserved");
    if (!row) return [{ settled: false }];
    row.status = status;
    if (model) row.model = model;
    row.failureCode = failureCode ?? undefined;
    row.providerVersion = providerVersion ?? undefined;
    row.inputTokens = inputTokens ?? undefined;
    row.outputTokens = outputTokens ?? undefined;
    row.estimatedUsd = status === "cancelled" || estimatedUsd == null ? null : { toNumber: () => estimatedUsd };
    row.latencyMs = latencyMs;
    row.completedAt = completedAt;
    return [{ settled: true }];
  }
  const [orgId, start, end] = sql.values as [string, Date, Date];
  return [{ spend_usd: { toNumber: () => sumWindow(orgId, start, end) } }];
});

const fakeTx = {
  athenaExecution: { create: athenaExecutionCreate, update: athenaExecutionUpdate, findFirst: athenaExecutionFindFirst },
  athenaExecutionTransition: { create: athenaExecutionTransitionCreate },
  athenaTelemetryRecordRow: { create: athenaTelemetryRecordCreate, createMany: athenaTelemetryRecordCreateMany },
  athenaGenerationRun: { create: athenaGenerationRunCreate },
  $queryRaw: jest.fn(async () => []),
};

jest.mock("../db/client", () => ({
  prisma: {
    athenaExecution: { create: athenaExecutionCreate, update: athenaExecutionUpdate, findFirst: athenaExecutionFindFirst },
    athenaExecutionTransition: { create: athenaExecutionTransitionCreate },
    athenaTelemetryRecordRow: { create: athenaTelemetryRecordCreate, createMany: athenaTelemetryRecordCreateMany },
    athenaGenerationRun: { create: athenaGenerationRunCreate },
    $queryRaw: athenaSpendQueryRaw,
  },
  // Fluid PR-4: the Athena stores run every persist through
  // runInDatabaseTransaction(basePrisma, ...). The fake transaction just
  // invokes the callback with the fake client — the stores call the mocked
  // `prisma` proxy, not the transaction handle, so no ALS routing is needed
  // here; the instrumented transaction behavior (open/close, set_config,
  // rollback) is covered in tests/athena-chat-tx-split.test.ts.
  basePrisma: {
    $transaction: jest.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(fakeTx)),
  },
}));

import type { AthenaApprovalVerifier } from "../modules/athena-action-engine/approval";
import { createInMemoryAthenaIdempotencyStore } from "../modules/athena-action-engine/idempotency";
import { computeCanonicalInputHash } from "../modules/athena-action-engine/inputHash";
import { AthenaKernelService } from "../modules/athena-kernel/service";
import * as athenaClaims from "../modules/athena-kernel/claims";
import * as athenaPlanner from "../modules/athena-planner/planner";
import { AthenaProviderAdapter, GoogleGeminiAthenaProvider } from "../modules/athena-kernel/provider";
import { AthenaKernelError, athenaCancellationError } from "../modules/athena-kernel/errors";
import { AthenaActorContext } from "../modules/athena-kernel/types";
import { createTestContextProvider } from "../modules/athena-context-engine/fixtures/testContextProvider";
import { createAthenaContextRegistry } from "../modules/athena-context-engine/registry";
import { createDispatchProvider } from "../modules/athena-context-engine/providers/dispatchProvider";
import { createKnowledgeEngineProvider } from "../modules/athena-context-engine/providers/knowledgeEngineProvider";
import { createCustomerProvider } from "../modules/athena-context-engine/providers/customerProvider";
import { createEstimateProvider } from "../modules/athena-context-engine/providers/estimateProvider";
import { createCostbookProvider } from "../modules/athena-context-engine/providers/costbookProvider";
import { createMemoryContextProvider } from "../modules/athena-context-engine/providers/memoryProvider";
import { createMobileFieldProvider } from "../modules/athena-context-engine/providers/mobileFieldProvider";
import type { CrmService } from "../modules/crm/service";
import type { EstimateEngineService } from "../modules/estimate-engine/service";
import type { CostbookService } from "../modules/costbook/service";
import { createAthenaToolRegistry } from "../modules/athena-tool-registry/registry";
import type { AthenaToolRegistry } from "../modules/athena-tool-registry/registry";
import { createEchoFixtureTool } from "../modules/athena-tool-registry/fixtures/echoFixtureTool";
import type { AthenaRegisteredToolDefinition } from "../modules/athena-tool-registry/types";
import { createInMemoryAthenaMemoryRepository } from "../modules/athena-memory/fixtures/inMemoryRepository";
import { createAthenaMemoryService } from "../modules/athena-memory/service";
import type { AthenaMemoryService } from "../modules/athena-memory/service";
import type { AthenaMemoryCandidateExtractor } from "../modules/athena-memory/types";
import type { JobsService } from "../modules/jobs/service";
import type { DispatchSummaryDTO, JobSummaryDTO, PaginatedJobsDTO, ScheduleConflictResultDTO } from "../modules/jobs/types";
import { createOptimizeDayTool } from "../modules/athena-tools/dispatcher/optimizeDay.tool";
import { createActiveJobsTool } from "../modules/athena-tools/dispatcher/activeJobs.tool";
import { createCostbookCodeReferencesTool, COSTBOOK_CODE_REFERENCES_TOOL_ID } from "../modules/athena-tools/costbook/codeReferences.tool";
import { defineTool } from "../modules/athena-tool-sdk";
import { z } from "zod";
import { createEstimateCreateTool } from "../modules/athena-tools/estimator/createEstimate.tool";
import { createAssignCrewTool } from "../modules/athena-tools/scheduling/assignCrew.tool";
import { createAssignTechnicianTool } from "../modules/athena-tools/dispatcher/assignTechnician.tool";
import { createStatedTotalEstimateTool } from "../modules/athena-tools/estimator/createStatedTotalEstimate.tool";
import { ApiError } from "../backend/middleware/errorHandler";
import { getRolePermissions } from "../domain";

const baseEnv = { ATHENA_PROVIDER_MODE: "fake" } as NodeJS.ProcessEnv;

function actor(overrides: Partial<AthenaActorContext> = {}): AthenaActorContext {
  const role = overrides.role ?? "owner";
  return {
    userId: "user-1",
    orgId: "org-1",
    role,
    permissions: overrides.permissions ?? [...getRolePermissions(role)],
    ...overrides,
  };
}

describe("AthenaKernelService", () => {
  beforeEach(() => {
    executions.clear();
    transitions.length = 0;
    telemetryRows.length = 0;
    generationRows.length = 0;
    jest.clearAllMocks();
  });

  it("persists actor/org/role/request-source as server-derived - never taken from message content", async () => {
    const service = new AthenaKernelService();
    const result = await service.handleRequest({
      request: { message: "What is the status of this project?", requestSource: "http" },
      actor: actor({ userId: "user-42", orgId: "org-42", role: "dispatcher" }),
      requestId: "req-42",
      env: baseEnv,
    });

    const stored = executions.get(result.executionId);
    expect(stored?.actorUserId).toBe("user-42");
    expect(stored?.orgId).toBe("org-42");
    expect(stored?.canonicalRole).toBe("dispatcher");
  });

  it("normalizes an unrecognized/legacy role before it reaches persistence or policy", async () => {
    const service = new AthenaKernelService();
    const result = await service.handleRequest({
      request: { message: "What is the status of this project?", requestSource: "http" },
      actor: actor({ role: "estimator" as unknown as AthenaActorContext["role"] }),
      requestId: "req-legacy",
      env: baseEnv,
    });

    expect(executions.get(result.executionId)?.canonicalRole).toBe("dispatcher");
  });

  it("returns a safe no-op success when ATHENA_DRAFT_RESPONSES_ENABLED is unset (default false)", async () => {
    const service = new AthenaKernelService();
    const result = await service.handleRequest({
      request: { message: "What is the status of this project?", requestSource: "http" },
      actor: actor(),
      requestId: "req-1",
      env: baseEnv,
    });

    expect(result.success).toBe(true);
    expect(result.state).toBe("succeeded");
    expect(result.message).toBeNull();
    expect(result.warnings.some((w) => w.code === "athena_draft_responses_disabled")).toBe(true);
  });

  it("produces a draft message through the fake provider when draft responses are enabled", async () => {
    const service = new AthenaKernelService();
    const result = await service.handleRequest({
      request: { message: "What is the status of this project this week?", requestSource: "http" },
      actor: actor(),
      requestId: "req-2",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
    });

    expect(result.success).toBe(true);
    expect(result.state).toBe("succeeded");
    expect(result.message).not.toBeNull();
    expect(telemetryRows.some((row) => row.spanType === "model")).toBe(true);
  });

  it("honors an organization draft pause before calling a provider", async () => {
    const generateDraft = jest.fn(async () => ({ text: "Fixture draft", provider: "fake", model: "test" }));
    const readOrganizationPolicy = jest.fn(async () => ({
      version: 1 as const, revision: 1, allowModelDrafts: false, allowWebResearch: false,
    }));

    const result = await new AthenaKernelService().handleRequest({
      request: { message: "What is the status of this project this week?", requestSource: "http" },
      actor: actor(),
      requestId: "req-org-pause",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" },
      provider: { generateDraft },
      readOrganizationPolicy,
    });

    expect(result.message).toBeNull();
    expect(result.warnings).toEqual([
      { code: "athena_organization_drafts_disabled", message: "Your organization has paused Athena model drafts." },
    ]);
    expect(readOrganizationPolicy).toHaveBeenCalledTimes(1);
    expect(generateDraft).not.toHaveBeenCalled();
  });

  it("uses the configured generation retention window", async () => {
    const before = Date.now();
    const service = new AthenaKernelService();
    const result = await service.handleRequest({
      request: { message: "What is the status of this project this week?", requestSource: "http" },
      actor: actor(),
      requestId: "req-2-retention",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_GENERATION_RETENTION_DAYS: "7" } as NodeJS.ProcessEnv,
    });

    expect(result.success).toBe(true);
    const retentionExpiresAt = generationRows[0]?.retentionExpiresAt.getTime();
    expect(retentionExpiresAt).toBeGreaterThanOrEqual(before + 7 * 24 * 60 * 60 * 1000);
    expect(retentionExpiresAt).toBeLessThanOrEqual(Date.now() + 7 * 24 * 60 * 60 * 1000 + 1_000);
  });


  it.each(["0.5", "0", "-1", "not-a-number"])("falls back to the default retention window for invalid value %s", async (retentionDays) => {
    const before = Date.now();
    const service = new AthenaKernelService();
    const result = await service.handleRequest({
      request: { message: "What is the status of this project this week?", requestSource: "http" },
      actor: actor(),
      requestId: `req-invalid-retention-${retentionDays}`,
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_GENERATION_RETENTION_DAYS: retentionDays } as NodeJS.ProcessEnv,
    });

    expect(result.success).toBe(true);
    const retentionExpiresAt = generationRows[0]?.retentionExpiresAt.getTime();
    expect(retentionExpiresAt).toBeGreaterThanOrEqual(before + 90 * 24 * 60 * 60 * 1000);
    expect(retentionExpiresAt).toBeLessThanOrEqual(Date.now() + 90 * 24 * 60 * 60 * 1000 + 1_000);
  });

  it("expires instead of succeeding when generation persistence exceeds the request deadline", async () => {
    athenaGenerationRunCreate.mockImplementationOnce(async ({ data }: { data: FakeGenerationCreateData }) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const row: FakeGenerationRow = { ...data, createdAt: new Date() };
      generationRows.push(row);
      return row;
    });

    const service = new AthenaKernelService();
    const result = await service.handleRequest({
      request: { message: "What is the status of this project this week?", requestSource: "http" },
      actor: actor(),
      requestId: "req-persistence-deadline",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_REQUEST_DEADLINE_MS: "20" } as NodeJS.ProcessEnv,
    });

    expect(result.success).toBe(false);
    expect(result.state).toBe("expired");
    expect(result.error?.code).toBe("athena_deadline_exceeded");
    // Terminal: a request-deadline timeout must not invite a retry that
    // re-spends the full deadline.
    expect(result.error?.retryable).toBe(false);
    expect(transitions.at(-1)?.toState).toBe("expired");
  });

  it("denies a mutation-shaped request without ever calling the provider", async () => {
    const provider: AthenaProviderAdapter = { generateDraft: jest.fn() };
    const service = new AthenaKernelService();
    const result = await service.handleRequest({
      request: { message: "Send the invoice to the customer now", requestSource: "http" },
      actor: actor(),
      requestId: "req-3",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
      provider,
    });

    expect(result.success).toBe(false);
    expect(result.state).toBe("denied");
    expect(result.error?.category).toBe("authorization");
    expect(provider.generateDraft).not.toHaveBeenCalled();
  });

  it("asks for clarification on an ambiguous/too-short message and tracks the round trip", async () => {
    const service = new AthenaKernelService();
    const result = await service.handleRequest({
      request: { message: "hi", requestSource: "http" },
      actor: actor(),
      requestId: "req-4",
      env: baseEnv,
    });

    expect(result.success).toBe(true);
    expect(result.state).toBe("needs_clarification");
    expect(result.contextUsed).toEqual([]);
    expect(result.followUps.length).toBeGreaterThan(0);
    expect(executions.get(result.executionId)?.roundTrips).toBe(1);
  });

  it.each(["true", "false"])("denies unsupported estimate line removal with the router flag set to %s", async (routerEnabled) => {
    const provider: AthenaProviderAdapter = { generateDraft: jest.fn() };
    const result = await new AthenaKernelService().handleRequest({
      request: { message: "Take the patio line off the estimate", requestSource: "http" },
      actor: actor(),
      requestId: "req-estimate-line-removal",
      env: { ...baseEnv, ATHENA_ROUTER_PLANNER_ENABLED: routerEnabled, ATHENA_DRAFT_RESPONSES_ENABLED: "true" },
      provider,
    });

    expect(result.state).toBe("denied");
    expect(result.contextUsed).toEqual([]);
    expect(provider.generateDraft).not.toHaveBeenCalled();
  });

  it.each(["true", "false"])("declines permit filing with the router flag set to %s", async (routerEnabled) => {
    const provider: AthenaProviderAdapter = { generateDraft: jest.fn() };
    const result = await new AthenaKernelService().handleRequest({
      request: { message: "Submit a permit in IN.", requestSource: "http" },
      actor: actor(),
      requestId: "req-permit-filing",
      env: {
        ...baseEnv,
        ATHENA_ROUTER_PLANNER_ENABLED: routerEnabled,
        ATHENA_ACTION_ENGINE_ENABLED: "true",
        ATHENA_DRAFT_RESPONSES_ENABLED: "true",
      },
      provider,
    });

    expect(result.state).toBe("denied");
    expect(result.error?.category).toBe("authorization");
    expect(result.contextUsed).toEqual([]);
    expect(provider.generateDraft).not.toHaveBeenCalled();
  });

  it("rejects an empty message as a validation failure", async () => {
    const service = new AthenaKernelService();
    const result = await service.handleRequest({
      request: { message: "   ", requestSource: "http" },
      actor: actor(),
      requestId: "req-5",
      env: baseEnv,
    });

    expect(result.success).toBe(false);
    expect(result.state).toBe("failed");
    expect(result.error?.category).toBe("validation");
  });

  it("cancels immediately when the client signal is already aborted", async () => {
    const service = new AthenaKernelService();
    const clientController = new AbortController();
    clientController.abort();

    const result = await service.handleRequest({
      request: { message: "What is the status of this project?", requestSource: "http" },
      actor: actor(),
      requestId: "req-6",
      env: baseEnv,
      clientSignal: clientController.signal,
    });

    expect(result.success).toBe(false);
    expect(result.state).toBe("cancelled");
    expect(result.error?.code).toBe("athena_client_closed");
  });

  it("expires the execution when the request deadline has already passed before provider work begins", async () => {
    const originalNow = Date.now;
    let calls = 0;
    // Deterministic simulated clock (avoids real-timer flakiness): each
    // Date.now() observation advances by 20ms, so a 50ms deadline is
    // guaranteed to have elapsed by the time the pre-provider deadline
    // check runs (several observations into the request).
    jest.spyOn(Date, "now").mockImplementation(() => 1_700_000_000_000 + calls++ * 20);

    try {
      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What is the status of this project?", requestSource: "http" },
        actor: actor(),
        requestId: "req-7",
        env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_REQUEST_DEADLINE_MS: "50" } as NodeJS.ProcessEnv,
      });

      expect(result.success).toBe(false);
      expect(result.state).toBe("expired");
      expect(result.error?.category).toBe("timeout");
      expect(result.error?.code).toBe("athena_deadline_exceeded");
      expect(result.error?.retryable).toBe(false);
    } finally {
      Date.now = originalNow;
    }
  });

  it("maps a provider-side failure to a terminal failed state without leaking the raw error", async () => {
    const provider: AthenaProviderAdapter = {
      generateDraft: jest.fn().mockRejectedValue(new Error("raw upstream provider stack trace, do not leak")),
    };
    const service = new AthenaKernelService();
    const result = await service.handleRequest({
      request: { message: "What is the status of this project?", requestSource: "http" },
      actor: actor(),
      requestId: "req-8",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
      provider,
    });

    expect(result.success).toBe(false);
    expect(result.state).toBe("failed");
    expect(result.error?.safeSummary).not.toMatch(/raw upstream/);
  });

  it("enforces the provider deadline even when the provider never resolves (non-cooperative provider)", async () => {
    // Ignores its AbortSignal entirely - the kernel's own race against
    // ATHENA_PROVIDER_DEADLINE_MS must still bound this call, not the
    // provider's cooperation.
    const neverResolvingProvider: AthenaProviderAdapter = {
      generateDraft: () => new Promise(() => undefined),
    };
    const service = new AthenaKernelService();

    const result = await service.handleRequest({
      request: { message: "What is the status of this project this week?", requestSource: "http" },
      actor: actor(),
      requestId: "req-provider-hang",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_PROVIDER_DEADLINE_MS: "20", ATHENA_REQUEST_DEADLINE_MS: "5000" } as NodeJS.ProcessEnv,
      provider: neverResolvingProvider,
    });

    expect(result.success).toBe(false);
    expect(result.state).not.toBe("succeeded");
    expect(result.state).toBe("cancelled");
    expect(result.error?.category).toBe("timeout");
    expect(result.error?.code).toBe("athena_provider_timeout");
    expect(result.contextUsed).toEqual([]);
    // Terminal: a provider timeout must not invite a retry that re-spends
    // up to another full provider deadline.
    expect(result.error?.retryable).toBe(false);
  }, 10_000);

  it("cancels mid-flight when the client disconnects during a slow provider call, reflecting client cancellation rather than the provider's own rejection reason", async () => {
    // Cooperative provider: reacts to abort, but only after a real delay -
    // giving the client a genuine window to disconnect while the provider
    // call is still in flight, rather than before it ever starts.
    const slowCooperativeProvider: AthenaProviderAdapter = {
      generateDraft: ({ signal }) =>
        new Promise((resolve, reject) => {
          const onAbort = () => reject(athenaCancellationError("Provider observed cancellation mid-flight."));
          signal.addEventListener("abort", onAbort, { once: true });
          setTimeout(() => {
            signal.removeEventListener("abort", onAbort);
            resolve({ text: "late response that should never be used", provider: "slow", model: "slow-1" });
          }, 200);
        }),
    };

    const clientController = new AbortController();
    setTimeout(() => clientController.abort(), 20);

    const service = new AthenaKernelService();
    const result = await service.handleRequest({
      request: { message: "What is the status of this project this week?", requestSource: "http" },
      actor: actor(),
      requestId: "req-client-abort-midflight",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_PROVIDER_DEADLINE_MS: "5000", ATHENA_REQUEST_DEADLINE_MS: "5000" } as NodeJS.ProcessEnv,
      provider: slowCooperativeProvider,
      clientSignal: clientController.signal,
    });

    expect(result.success).toBe(false);
    expect(result.state).toBe("cancelled");
    // The provider itself threw a cancellation-flavored AthenaKernelError,
    // but the kernel's own client-disconnect reason must win - this must
    // never surface as a generic failed result or the provider's own
    // "athena_cancelled" code.
    expect(result.state).not.toBe("failed");
    expect(result.error?.code).toBe("athena_client_closed");
    expect(result.error?.code).not.toBe("athena_cancelled");
  }, 10_000);

  it("never writes the raw message text into any persisted telemetry record", async () => {
    const service = new AthenaKernelService();
    const secretMessage = "please summarize project UNLIKELY_STRING_MARKER_12345 for me";
    await service.handleRequest({
      request: { message: secretMessage, requestSource: "http" },
      actor: actor(),
      requestId: "req-9",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
    });

    expect(telemetryRows.length).toBeGreaterThan(0);
    for (const row of telemetryRows) {
      expect(row.redaction).toBe("metadata_only");
      expect(JSON.stringify(row.metadataJson)).not.toContain("UNLIKELY_STRING_MARKER_12345");
      expect(JSON.stringify(row.costJson ?? {})).not.toContain("UNLIKELY_STRING_MARKER_12345");
    }
  });

  it("emits a kernel span and finalizes the execution record even when telemetry recording itself fails", async () => {
    // Fluid PR-5: spans flush in one createMany after the response is
    // determined, so the failure is mocked on the batch call.
    athenaTelemetryRecordCreateMany.mockRejectedValueOnce(new Error("telemetry sink unavailable"));
    const service = new AthenaKernelService();
    const result = await service.handleRequest({
      request: { message: "What is the status of this project?", requestSource: "http" },
      actor: actor(),
      requestId: "req-10",
      env: baseEnv,
    });

    expect(result.success).toBe(true);
    expect(result.state).toBe("succeeded");
  });

  describe("A5 router/planner orchestration (ATHENA_ROUTER_PLANNER_ENABLED=true)", () => {
    const routerEnv = { ...baseEnv, ATHENA_ROUTER_PLANNER_ENABLED: "true" } as NodeJS.ProcessEnv;

    function fakeJobsService(result: PaginatedJobsDTO): Pick<JobsService, "list" | "getById"> {
      return {
        async list() {
          return result;
        },
        async getById(_orgId, jobId) {
          const match = result.items.find((job) => job.id === jobId);
          if (!match) throw new Error("not found");
          return match as never;
        },
      };
    }

    it("produces the same draft_response outcome as the flag-off path for a plain question", async () => {
      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What is the status of this project?", requestSource: "http" },
        actor: actor(),
        requestId: "req-a5-1",
        env: routerEnv,
      });

      expect(result.success).toBe(true);
      expect(result.state).toBe("succeeded");
      expect(result.message).toBeNull();
      expect(result.warnings.some((w) => w.code === "athena_draft_responses_disabled")).toBe(true);
    });

    it("still denies a mutation-shaped request without ever calling the provider - identical external behavior to the flag-off path", async () => {
      const provider: AthenaProviderAdapter = { generateDraft: jest.fn() };
      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "Send the invoice to the customer now", requestSource: "http" },
        actor: actor(),
        requestId: "req-a5-2",
        env: { ...routerEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
        provider,
      });

      expect(result.success).toBe(false);
      expect(result.state).toBe("denied");
      expect(result.error?.category).toBe("authorization");
      expect(provider.generateDraft).not.toHaveBeenCalled();
    });

    it("populates context.dispatch through a real assembleAthenaContext() call for a dispatch-overview request", async () => {
      const contextRegistry = createAthenaContextRegistry();
      contextRegistry.register(createDispatchProvider({}, fakeJobsService({ items: [], page: 1, pageSize: 25, total: 0 })));

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "Show me the dispatch board", requestSource: "http" },
        actor: actor(),
        requestId: "req-a5-3",
        env: routerEnv,
        contextRegistry,
      });

      expect(result.success).toBe(true);
      expect(telemetryRows.some((row) => row.spanType === "context")).toBe(true);
    });

    it("grounds a job-scoped draft turn in dispatch context even when the message matches no keyword intent (DES-4 D3)", async () => {
      const contextRegistry = createAthenaContextRegistry();
      const job = {
        id: "job-des4-1",
        jobNumber: "JOB-2026-000001",
        title: "Walkthrough Test Project",
        status: "scheduled",
        priority: "normal",
        scheduledStart: null,
        scheduledEnd: null,
        project: { name: "Walkthrough Test Project" },
        needsAttention: false,
      };
      contextRegistry.register(createDispatchProvider({}, fakeJobsService({ items: [job] as never, page: 1, pageSize: 25, total: 1 })));

      let draftContext: { dispatch?: { data?: { jobs?: Array<{ jobNumber: string }> } } } | undefined;
      const generateDraft = jest.fn(async (input: Parameters<AthenaProviderAdapter["generateDraft"]>[0]) => {
        draftContext = input.context as typeof draftContext;
        return { text: "Grounded summary.", provider: "fixture", model: "test" };
      });

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: {
          message: "Summarize this job in one or two sentences.",
          requestSource: "http",
          selectedScope: { jobId: "job-des4-1", projectId: "project-des4-1" },
        },
        actor: actor(),
        requestId: "req-des4-d3",
        env: { ...routerEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
        contextRegistry,
        provider: { generateDraft },
      });

      expect(result.success).toBe(true);
      expect(generateDraft).toHaveBeenCalledTimes(1);
      expect(draftContext?.dispatch?.data?.jobs?.[0]?.jobNumber).toBe("JOB-2026-000001");
      expect(result.contextUsed).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ providerId: "tradeos.athena.context.dispatch", itemCount: 1 }),
        ])
      );
    });

    // DES-4 D3 review (Codex P2s, PR #1384): full live-registry
    // composition — every provider createLiveAthenaContextRegistry()
    // registers, with real priorities/allowedIntents and fakes only
    // at the service boundaries (the dispatch-only D3 fixture above
    // could not see either defect).
    function fullLiveRegistry() {
      const job = {
        id: "job-des4-1",
        jobNumber: "JOB-2026-000001",
        title: "Walkthrough Test Project",
        status: "scheduled",
        priority: "normal",
        scheduledStart: null,
        scheduledEnd: null,
        project: { name: "Walkthrough Test Project" },
        needsAttention: false,
      };
      const jobs = fakeJobsService({ items: [job] as never, page: 1, pageSize: 25, total: 1 });
      const listCustomers = jest.fn(async () => [
        { id: "customer-unrelated", name: "Unrelated Person", email: "unrelated@example.com", phone: "555-9999" },
      ] as never);
      const crmService: Pick<CrmService, "getCustomer" | "listCustomers"> = {
        async getCustomer() {
          throw new Error("unexpected getCustomer");
        },
        listCustomers,
      };
      const estimate = {
        id: "estimate-des4-1",
        projectId: "project-des4-1",
        version: 1,
        status: "draft",
        subtotalCost: 1000,
        totalPrice: 1500,
        lineItems: [{ id: "line-1" }],
      };
      const estimateService: Pick<EstimateEngineService, "getById" | "listByProject"> = {
        async getById() {
          return estimate as never;
        },
        async listByProject() {
          return [estimate] as never;
        },
      };
      const costbookService: Pick<CostbookService, "getWorkspace" | "listMaterials" | "listMaterialsPage"> = {
        async getWorkspace(auth) {
          return {
            organizationId: auth.orgId,
            initialized: true,
            status: "active",
            permissions: { canRead: true, canWrite: true, canManage: false },
            counts: { categories: 1, costItems: 1, laborRates: 1, materials: 1, equipment: 0, assemblies: 0 },
            areas: [],
          } as never;
        },
        async listMaterials() {
          return [] as never;
        },
        async listMaterialsPage() {
          return {
            items: [{ id: "material-1", name: "Copper Pipe", unitOfMeasure: "ft", unitCost: 8.25, lastPriceUpdate: null }],
            total: 1,
            nextCursor: null,
          } as never;
        },
      };
      const registry = createAthenaContextRegistry();
      registry.register(createCustomerProvider({}, crmService));
      registry.register(createDispatchProvider({}, jobs));
      registry.register(createEstimateProvider({}, estimateService));
      registry.register(createKnowledgeEngineProvider());
      registry.register(createMemoryContextProvider({}, { async list() { return []; } }));
      registry.register(createCostbookProvider({}, costbookService));
      registry.register(createMobileFieldProvider({}, jobs));
      return { registry, listCustomers };
    }

    it("never pulls the customer directory into an estimate-scoped turn without a customerId (DES-4 D3 review)", async () => {
      const { registry, listCustomers } = fullLiveRegistry();
      let draftContext: Record<string, { status?: string; data?: { customers?: unknown[]; estimates?: Array<{ estimateId: string }> } }> | undefined;
      const generateDraft = jest.fn(async (input: Parameters<AthenaProviderAdapter["generateDraft"]>[0]) => {
        draftContext = input.context as typeof draftContext;
        return { text: "Estimate summary.", provider: "fixture", model: "test" };
      });

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: {
          message: "Summarize this estimate in one or two sentences.",
          requestSource: "http",
          // The dashboard estimate picker supplies only estimate+project.
          selectedScope: { estimateId: "estimate-des4-1", projectId: "project-des4-1" },
        },
        actor: actor(),
        requestId: "req-des4-d3-customer",
        env: { ...routerEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
        contextRegistry: registry,
        provider: { generateDraft },
      });

      expect(result.success).toBe(true);
      expect(listCustomers).not.toHaveBeenCalled();
      expect(draftContext?.customers?.data?.customers).toEqual([]);
      expect(JSON.stringify(draftContext)).not.toContain("unrelated@example.com");
      expect(draftContext?.estimates?.data?.estimates?.[0]?.estimateId).toBe("estimate-des4-1");
      expect(result.contextUsed?.map((entry) => entry.providerId)).not.toContain("tradeos.athena.context.customers");
      expect(result.contextUsed?.map((entry) => entry.providerId)).toContain("tradeos.athena.context.estimates");
    });

    it("keeps requested knowledge context on a job-scoped price question within the provider budget (DES-4 D3 review)", async () => {
      const { registry, listCustomers } = fullLiveRegistry();
      let draftContext: Record<string, { status?: string }> | undefined;
      const generateDraft = jest.fn(async (input: Parameters<AthenaProviderAdapter["generateDraft"]>[0]) => {
        draftContext = input.context as typeof draftContext;
        return { text: "Copper pipe pricing.", provider: "fixture", model: "test" };
      });

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: {
          message: "What is the cost of copper pipe?",
          requestSource: "http",
          selectedScope: { jobId: "job-des4-1", projectId: "project-des4-1" },
        },
        actor: actor(),
        requestId: "req-des4-d3-budget",
        env: { ...routerEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
        contextRegistry: registry,
        provider: { generateDraft },
      });

      expect(result.success).toBe(true);
      expect(listCustomers).not.toHaveBeenCalled();
      // Requested (knowledge/costbook/estimates) plus scope enrichment
      // (dispatch) fit the 4-provider budget; the empty customer
      // section consumes no slot and evicts nothing.
      expect(draftContext?.knowledgeEngine?.status).toBe("available");
      expect(draftContext?.costbook?.status).toBe("available");
      expect(draftContext?.dispatch?.status).toBe("available");
      const usedIds = result.contextUsed?.map((entry) => entry.providerId) ?? [];
      expect(usedIds).toContain("tradeos.athena.context.knowledge-engine");
      expect(usedIds).toContain("tradeos.athena.context.costbook");
      expect(usedIds).toContain("tradeos.athena.context.dispatch");
      expect(usedIds).not.toContain("tradeos.athena.context.customers");
    });

    it("populates context.knowledgeEngine for a knowledge-lookup request using the real KnowledgeRuntimeService", async () => {
      const contextRegistry = createAthenaContextRegistry();
      contextRegistry.register(createKnowledgeEngineProvider());

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What's the cost of drywall?", requestSource: "http" },
        actor: actor(),
        requestId: "req-a5-4",
        env: routerEnv,
        contextRegistry,
      });

      expect(result.success).toBe(true);
    });

    it("attaches AIE-003 evidence claims to the draft result alongside contextUsed (Slice 1)", async () => {
      const contextRegistry = createAthenaContextRegistry();
      contextRegistry.register(createKnowledgeEngineProvider());

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What's the cost of drywall?", requestSource: "http" },
        actor: actor(),
        requestId: "req-a5-claims-1",
        env: { ...routerEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
        contextRegistry,
      });

      expect(result.success).toBe(true);
      expect(result.message).toEqual(expect.any(String));
      // Slice 4 (AIE-005): each entry also carries the claims built from
      // its section — claim id + assembly state — while the
      // provider-section counts stay for compatibility.
      expect(result.contextUsed).toEqual([
        {
          providerId: "tradeos.athena.context.knowledge-engine",
          label: "Knowledge Engine Context",
          itemCount: expect.any(Number),
          claims: (result.claims ?? []).map((claim) => ({ claimId: claim.id, state: claim.state })),
        },
      ]);
      // Claims are computed and attached, not yet rendered or enforced:
      // every KE reference row caps at unverified (unverified-legacy,
      // orgId null) in Slice 1.
      expect(result.claims).toBeDefined();
      expect(result.claims?.length).toBeGreaterThan(0);
      expect(result.claims?.every((claim) => claim.state === "unverified")).toBe(true);
      expect(result.claims?.every((claim) => claim.evidence[0]?.kind === "knowledge-reference")).toBe(true);
      expect(result.claims?.every((claim) => claim.evidence[0]?.orgId === null)).toBe(true);
    });

    it("annotates only assembled providers reported as withheld by the Gemini renderer", async () => {
      const contextRegistry = createAthenaContextRegistry();
      contextRegistry.register(createKnowledgeEngineProvider());
      const google = new GoogleGeminiAthenaProvider({ GEMINI_API_KEY: "test-key" } as NodeJS.ProcessEnv);
      jest.spyOn(google, "generateDraft").mockResolvedValue({
        text: "Check the project records.",
        provider: "google",
        model: "gemini-test",
        withheldContextProviderIds: ["tradeos.athena.context.knowledge-engine", "foreign-context"],
      });

      const result = await new AthenaKernelService().handleRequest({
        request: { message: "What's the cost of drywall?", requestSource: "http" },
        actor: actor(),
        requestId: "req-context-budget",
        env: { ...routerEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
        contextRegistry,
        provider: google,
      });

      expect(result.success).toBe(true);
      expect(result.contextUsed).toEqual([
        expect.objectContaining({ providerId: "tradeos.athena.context.knowledge-engine", modelInput: "withheld-budget" }),
      ]);
    });

    it("reports a malformed claim as a validation error, never an unknown error", async () => {
      // AIE-020 (C013): a claim that fails the runtime validator must surface
      // as the documented safe validation error — validator details stay
      // internal and the client never sees athena_unknown_error for it.
      const buildClaimsSpy = jest.spyOn(athenaClaims, "buildClaims").mockReturnValue([
        {
          id: "claim-bad",
          kind: "amount",
          subjectId: "subject-1",
          field: "unitCost",
          value: "12.50",
          evidence: [
            {
              kind: "org-record",
              providerId: "costbook",
              providerVersion: "1.0.0",
              sourceId: "mat-1",
              fetchedAt: "2026-12-02T00:00:00.000Z",
              provenanceStatus: "documented",
              orgId: "org-1",
            },
          ],
          state: "verified",
          derivedAt: "2026-12-02T00:00:00.000Z",
          undocumentedKey: true,
        } as never,
      ]);
      try {
        const service = new AthenaKernelService();
        const result = await service.handleRequest({
          request: { message: "What is the status of this project this week?", requestSource: "http" },
          actor: actor(),
          requestId: "req-bad-claim",
          env: { ...routerEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
        });

        expect(result.success).toBe(false);
        expect(result.state).toBe("failed");
        expect(result.error?.code).toBe("athena_validation_failed");
        expect(result.error?.category).toBe("validation");
        expect(result.error?.retryable).toBe(false);
        expect(result.error?.safeSummary).not.toContain("undocumentedKey");
      } finally {
        buildClaimsSpy.mockRestore();
      }
    });

    it("reports a malformed plan as a validation error, never an unknown error", async () => {
      // AIE-020 (C004): same translation on the plan validator — a malformed
      // plan fails the request closed as a validation error.
      const buildPlanSpy = jest.spyOn(athenaPlanner, "buildAthenaPlan").mockReturnValue({
        version: "1.0.0",
        planId: "plan-1",
        status: "ready",
        intent: "dispatch_overview",
        risk: "low",
        steps: [],
        requiredApprovals: [],
        assumptions: [],
        undocumentedKey: true,
      } as never);
      try {
        const service = new AthenaKernelService();
        const result = await service.handleRequest({
          request: { message: "What is the status of this project this week?", requestSource: "http" },
          actor: actor(),
          requestId: "req-bad-plan",
          env: { ...routerEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
        });

        expect(result.success).toBe(false);
        expect(result.state).toBe("failed");
        expect(result.error?.code).toBe("athena_validation_failed");
        expect(result.error?.category).toBe("validation");
        expect(result.error?.retryable).toBe(false);
        expect(result.error?.safeSummary).not.toContain("undocumentedKey");
      } finally {
        buildPlanSpy.mockRestore();
      }
    });

    it("denies a tool_call step using the resolved tool's real required permissions, never a hardcoded [] - and never calls the provider", async () => {
      const toolRegistry = createAthenaToolRegistry();
      toolRegistry.register(createEchoFixtureTool({ id: "tradeos.athena.fixture.needs-billing", permissions: ["billing.write"], risk: "low" }));
      const provider: AthenaProviderAdapter = { generateDraft: jest.fn() };

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What is the status of this project?", requestSource: "http" },
        actor: actor({ role: "technician" }), // technician does not hold billing.write (app/domain/contracts.ts)
        requestId: "req-a5-authz-missing-permission",
        env: { ...routerEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
        provider,
        toolRegistry,
        candidateTools: [{ toolId: "tradeos.athena.fixture.needs-billing", toolVersion: "1.0.0", summary: "Needs billing.write." }],
      });

      expect(result.success).toBe(false);
      expect(result.state).toBe("denied");
      expect(result.error?.category).toBe("authorization");
      expect(provider.generateDraft).not.toHaveBeenCalled();
    });

    it.each(["medium", "high"] as const)("requires approval for a %s-risk tool_call step with satisfied permissions, and never calls the provider (A6 does not exist)", async (risk) => {
      const toolRegistry = createAthenaToolRegistry();
      toolRegistry.register(createEchoFixtureTool({ id: `tradeos.athena.fixture.risky-${risk}`, permissions: [], risk }));
      const provider: AthenaProviderAdapter = { generateDraft: jest.fn() };

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What is the status of this project?", requestSource: "http" },
        actor: actor(),
        requestId: `req-a5-authz-risk-${risk}`,
        env: { ...routerEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
        provider,
        toolRegistry,
        candidateTools: [{ toolId: `tradeos.athena.fixture.risky-${risk}`, toolVersion: "1.0.0", summary: "Risky tool." }],
      });

      expect(result.success).toBe(false);
      expect(result.state).toBe("denied");
      expect(result.error?.code).toBe("athena_approval_required_no_action_engine");
      expect(provider.generateDraft).not.toHaveBeenCalled();
    });

    it("does not deny a low-risk tool_call step whose real permissions are satisfied - authorization classification only, the tool still never executes in A5", async () => {
      const toolRegistry = createAthenaToolRegistry();
      let executed = false;
      toolRegistry.register(createEchoFixtureTool({ id: "tradeos.athena.fixture.safe-tool", permissions: ["crm.read"], risk: "low", onExecuted: () => { executed = true; } }));

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What is the status of this project?", requestSource: "http" },
        actor: actor(), // owner holds crm.read
        requestId: "req-a5-authz-allowed",
        env: routerEnv,
        toolRegistry,
        candidateTools: [{ toolId: "tradeos.athena.fixture.safe-tool", toolVersion: "1.0.0", summary: "Safe tool." }],
      });

      expect(result.success).toBe(true);
      expect(result.state).toBe("succeeded");
      // No A6 action engine exists yet - A5 never calls tool.execute() even
      // for an authorized step. This assertion is about not being
      // incorrectly denied, not about execution happening.
      expect(executed).toBe(false);
    });

    it("fails closed when a plan step's tool can no longer be resolved at the kernel's authorization stage", async () => {
      const tool = createEchoFixtureTool({ id: "tradeos.athena.fixture.vanishing", permissions: [], risk: "low" }) as AthenaRegisteredToolDefinition;
      let resolveCallCount = 0;
      // Simulates the tool becoming unavailable between planning and
      // authorization (e.g. a concurrent remove()): the first resolve() call
      // is the planner's own resolve-or-throw inside buildAthenaPlan(); the
      // second is the kernel's authorization-stage resolve() this repair
      // adds. A real createAthenaToolRegistry() cannot produce this
      // divergence on its own (register()/remove() keep discover()/resolve()
      // consistent), so this exercises the defensive fail-closed branch via
      // an injected registry.
      const fakeRegistry: Pick<AthenaToolRegistry, "discover" | "resolve"> = {
        discover: () => [tool],
        resolve: () => {
          resolveCallCount += 1;
          return resolveCallCount === 1 ? { outcome: "found", definition: tool } : { outcome: "tool_removed" };
        },
      };
      const provider: AthenaProviderAdapter = { generateDraft: jest.fn() };

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What is the status of this project?", requestSource: "http" },
        actor: actor(),
        requestId: "req-a5-authz-unresolvable",
        env: { ...routerEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
        provider,
        toolRegistry: fakeRegistry,
        candidateTools: [{ toolId: "tradeos.athena.fixture.vanishing", toolVersion: "1.0.0", summary: "Vanishing tool." }],
      });

      expect(result.success).toBe(false);
      expect(result.state).toBe("denied");
      expect(result.error?.code).toBe("athena_tool_call_step_unresolvable");
      expect(provider.generateDraft).not.toHaveBeenCalled();
    });

    it("never attempts context assembly for draft_response - no requestedContextIntents means no provider call", async () => {
      const contextRegistry = createAthenaContextRegistry();
      let fetched = false;
      const spyProvider = createKnowledgeEngineProvider({
        async provide(fetchInput) {
          fetched = true;
          return createKnowledgeEngineProvider().provide(fetchInput);
        },
      });
      contextRegistry.register(spyProvider);

      const service = new AthenaKernelService();
      await service.handleRequest({
        request: { message: "What is the status of this project?", requestSource: "http" },
        actor: actor(),
        requestId: "req-a5-5",
        env: routerEnv,
        contextRegistry,
      });

      expect(fetched).toBe(false);
    });
  });

  it("denies code-reference lookup when the authenticated grant omits costbook.read", async () => {
    const tool = createCostbookCodeReferencesTool();
    const execute = jest.fn(tool.execute);
    const toolRegistry = createAthenaToolRegistry();
    toolRegistry.register({ ...tool, execute });
    const provider: AthenaProviderAdapter = { generateDraft: jest.fn() };

    const result = await new AthenaKernelService().handleRequest({
      request: { message: "What permits do I need in Vigo County, IN?", requestSource: "http" },
      actor: actor({ permissions: ["crm.read"] }),
      requestId: "codes-reference-denied",
      env: { ...baseEnv, ATHENA_ROUTER_PLANNER_ENABLED: "true", ATHENA_ACTION_ENGINE_ENABLED: "true" },
      toolRegistry,
      provider,
    });

    expect(result.state).toBe("denied");
    expect(execute).not.toHaveBeenCalled();
    expect(provider.generateDraft).not.toHaveBeenCalled();
  });

  it("attaches a verified registry fact claim on the code-reference tool path (AIE-006)", async () => {
    // The kernel keys on the tool id + the tool result's `data` shape,
    // not on the tool's internals, so a fixture tool carrying the real
    // code-references id with real-shaped data exercises the wiring
    // without a database; the real tool's data shape is covered by
    // `athena-source-registry.test.ts` (tool-data parsing) and the
    // tool's own contract tests.
    const tool = defineTool({
      id: COSTBOOK_CODE_REFERENCES_TOOL_ID,
      version: "1.0.0",
      owner: "athena-tools-costbook",
      name: "Find codes and permits references (fixture)",
      category: "costbook",
      description: "Test-only stand-in for the code-references tool.",
      permissions: ["costbook.read"],
      risk: "low",
      confirmationPolicy: "never",
      timeoutMs: 5_000,
      idempotency: "not_supported",
      compensationPolicy: "none",
      inputSchema: z.object({}).passthrough(),
      async execute(_input, _aiContext, execution) {
        return {
          success: true as const,
          summary: "Found 1 reviewed reference(s).\nVigo County UZO §16 — https://www.vigocounty.in.gov/egov/docs/1088861399_472198.pdf",
          data: {
            status: "advisory",
            disclaimer: "Source links are research leads only.",
            items: [
              {
                id: "94600003-0000-4000-8000-000000000001",
                title: "Unified Zoning Ordinance — Sign Regulation",
                issuer: "Vigo County Area Planning",
                citation: "Vigo County UZO §16",
                state: "IN",
                county: "Vigo",
                sourceUrl: "https://www.vigocounty.in.gov/egov/docs/1088861399_472198.pdf",
                sourceDate: "1996-10-21",
                reviewedAt: "2026-11-08",
                topics: ["signage", "permits"],
                summary: "The county-published ordinance includes a sign-regulation section.",
                nextAction: "Confirm with Vigo County Area Planning.",
                applicability: "unverified",
              },
            ],
            total: 1,
          },
          events: [],
          warnings: [],
          followUps: [],
          telemetry: { traceId: execution.traceId, executionId: execution.executionId },
        };
      },
    });
    const toolRegistry = createAthenaToolRegistry();
    toolRegistry.register(tool);
    const provider: AthenaProviderAdapter = { generateDraft: jest.fn() };

    // Freeze only the clock, inside the entry's 365-day review window
    // (reviewed 2026-11-08, revalidate-by 2027-11-08): the kernel
    // reads the real clock on this path, so without the freeze this
    // assertion goes stale once the window lapses. Timer functions
    // stay real — only Date is faked — and the real clock is restored
    // before the test returns.
    jest.useFakeTimers({
      doNotFake: ["clearImmediate", "clearInterval", "clearTimeout", "nextTick", "queueMicrotask", "requestAnimationFrame", "cancelAnimationFrame", "setImmediate", "setInterval", "setTimeout"],
    });
    jest.setSystemTime(new Date("2027-06-01T12:00:00.000Z"));
    let result: Awaited<ReturnType<AthenaKernelService["handleRequest"]>>;
    try {
      result = await new AthenaKernelService().handleRequest({
        request: { message: "What permits do I need in Vigo County, IN?", requestSource: "http" },
        actor: actor(),
        requestId: "codes-reference-registry-fact",
        env: { ...baseEnv, ATHENA_ROUTER_PLANNER_ENABLED: "true", ATHENA_ACTION_ENGINE_ENABLED: "true" },
        toolRegistry,
        provider,
        candidateTools: [{ toolId: COSTBOOK_CODE_REFERENCES_TOOL_ID, toolVersion: "1.0.0", summary: "Find codes and permits references.", input: { state: "IN", county: "Vigo" } }],
      });
    } finally {
      jest.useRealTimers();
    }

    expect(result.state).toBe("succeeded");
    expect(provider.generateDraft).not.toHaveBeenCalled();
    expect(result.message).toContain("Vigo County UZO §16");
    const factClaims = (result.claims ?? []).filter((claim) => claim.kind === "fact");
    expect(factClaims).toHaveLength(1);
    expect(factClaims[0]).toMatchObject({
      field: "sourceAuthority",
      value: "Vigo County UZO §16 — https://www.vigocounty.in.gov/egov/docs/1088861399_472198.pdf",
      state: "verified",
    });
    expect(factClaims[0].evidence[0]).toMatchObject({
      kind: "reviewed-registry",
      sourceId: "registry:code-permit-vigo-uzo",
      provenanceStatus: "documented",
    });
  });

  describe("context used", () => {
    const request = { message: "Show me the dispatch board", requestSource: "http" as const };
    const env = { ...baseEnv, ATHENA_ROUTER_PLANNER_ENABLED: "true", ATHENA_DRAFT_RESPONSES_ENABLED: "true" };

    it.each(["draft", "tool"] as const)("lists exactly the contributing providers on the %s path", async (path) => {
      const contextRegistry = createAthenaContextRegistry();
      const customer = createTestContextProvider({ id: "tradeos.athena.context.customers", name: "Customer Context", section: "customers", itemCount: 2, data: { customers: ["Private customer one", "Private customer two"] } });
      const dispatch = createTestContextProvider({ id: "tradeos.athena.context.dispatch", name: "Dispatch Context", section: "dispatch", itemCount: 1 });
      const emptyFetch = jest.fn();
      const failedFetch = jest.fn(async () => { throw new Error("lookup failed"); });
      const skippedFetch = jest.fn();
      contextRegistry.register(customer);
      contextRegistry.register(dispatch);
      contextRegistry.register(createTestContextProvider({ id: "tradeos.athena.context.estimates", section: "estimates", itemCount: 0, data: { estimates: [] }, onFetch: emptyFetch }));
      contextRegistry.register(createTestContextProvider({ id: "tradeos.athena.context.memory", section: "memory", provideImpl: failedFetch }));
      contextRegistry.register(createTestContextProvider({ id: "tradeos.athena.context.mobile-field", section: "mobile", activation: "explicit_only", onFetch: skippedFetch }));
      contextRegistry.register(createTestContextProvider({ id: "tradeos.athena.context.costbook", section: "costbook", maxBytes: 10 }));

      const toolRegistry = createAthenaToolRegistry();
      const toolExecuted = jest.fn();
      const tool = createEchoFixtureTool({ onExecuted: toolExecuted });
      toolRegistry.register(tool);
      const generateDraft = jest.fn(async () => ({ text: "Draft from assembled context.", provider: "fixture", model: "test" }));

      const result = await new AthenaKernelService().handleRequest({
        request,
        actor: actor(),
        requestId: "req-context-used",
        env: { ...env, ATHENA_ACTION_ENGINE_ENABLED: path === "tool" ? "true" : "false" },
        contextRegistry,
        provider: { generateDraft },
        toolRegistry,
        candidateTools: path === "tool"
          ? [{ toolId: tool.id, toolVersion: tool.version, summary: tool.description, input: { message: "hi" } }]
          : [],
      });

      expect(result.state).toBe("succeeded");
      expect(result.message).toBe(path === "tool" ? "Echoed the provided message." : "Draft from assembled context.");
      expect(toolExecuted).toHaveBeenCalledTimes(path === "tool" ? 1 : 0);
      expect(generateDraft).toHaveBeenCalledTimes(path === "draft" ? 1 : 0);
      expect(emptyFetch).toHaveBeenCalledTimes(1);
      expect(failedFetch).toHaveBeenCalledTimes(1);
      expect(skippedFetch).not.toHaveBeenCalled();
      expect(result.contextUsed).toEqual([
        { providerId: customer.id, label: customer.name, itemCount: 2 },
        { providerId: dispatch.id, label: dispatch.name, itemCount: 1 },
      ]);
    });

    it("returns an empty list for a generated draft when its only provider returned zero items", async () => {
      const contextRegistry = createAthenaContextRegistry();
      const onFetch = jest.fn();
      contextRegistry.register(createTestContextProvider({ itemCount: 0, data: [], onFetch }));

      const result = await new AthenaKernelService().handleRequest({
        request, actor: actor(), requestId: "req-context-used-empty", env, contextRegistry,
      });

      expect(onFetch).toHaveBeenCalledTimes(1);
      expect(result.message).toEqual(expect.any(String));
      expect(result.contextUsed).toEqual([]);
    });

    it("returns an empty list when providers assembled items but the draft was disabled", async () => {
      const contextRegistry = createAthenaContextRegistry();
      const onFetch = jest.fn();
      contextRegistry.register(createTestContextProvider({ onFetch }));

      const result = await new AthenaKernelService().handleRequest({
        request, actor: actor(), requestId: "req-context-used-disabled",
        env: { ...env, ATHENA_DRAFT_RESPONSES_ENABLED: "false" }, contextRegistry,
      });

      expect(onFetch).toHaveBeenCalledTimes(1);
      expect(result.message).toBeNull();
      expect(result.contextUsed).toEqual([]);
    });
  });

  describe("A6 action engine orchestration (ATHENA_ACTION_ENGINE_ENABLED=true)", () => {
    const routerOnlyEnv = { ...baseEnv, ATHENA_ROUTER_PLANNER_ENABLED: "true" } as NodeJS.ProcessEnv;
    const actionEnv = { ...baseEnv, ATHENA_ROUTER_PLANNER_ENABLED: "true", ATHENA_ACTION_ENGINE_ENABLED: "true" } as NodeJS.ProcessEnv;

    it("executes a registered low-risk tool_call step exactly once and returns a succeeded outcome", async () => {
      const toolRegistry = createAthenaToolRegistry();
      let executeCount = 0;
      toolRegistry.register(createEchoFixtureTool({ id: "tradeos.athena.fixture.a6-success", permissions: [], risk: "low", onExecuted: () => { executeCount += 1; } }));

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What is the status of this project?", requestSource: "http" },
        actor: actor(),
        requestId: "req-a6-success",
        env: actionEnv,
        toolRegistry,
        candidateTools: [{ toolId: "tradeos.athena.fixture.a6-success", toolVersion: "1.0.0", summary: "Safe tool.", input: { message: "hi" } }],
      });

      expect(executeCount).toBe(1);
      expect(result.success).toBe(true);
      expect(result.state).toBe("succeeded");
    });

    it("discovers assign-crew from an explicit-identifier mutate request and executes it through the unchanged gates", async () => {
      const jobId = "11111111-1111-4111-8111-111111111111";
      const crewGroupId = "22222222-2222-4222-8222-222222222222";
      const assignCrewToJob = jest.fn(async () => ({
        jobId,
        crewGroupId,
        crewAssignmentId: "crew-assignment-1",
        leadUserId: null,
        members: [{ userId: "tech-1", outcome: "assigned" }],
        athenaEvent: null,
      }));
      const toolRegistry = createAthenaToolRegistry();
      toolRegistry.register(createAssignCrewTool({ crewGroups: { assignCrewToJob } as never }));

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: `Assign crew ${crewGroupId} to job ${jobId}`, requestSource: "http" },
        actor: actor(),
        requestId: "req-assign-crew-discovery",
        env: actionEnv,
        toolRegistry,
      });

      expect(assignCrewToJob).toHaveBeenCalledTimes(1);
      expect(assignCrewToJob).toHaveBeenCalledWith(expect.objectContaining({ jobId, crewGroupId, orgId: "org-1" }));
      expect(result.success).toBe(true);
      expect(result.state).toBe("succeeded");
    });

    it("discovers create-stated-total-estimate from an explicit stated-total request and executes it through the unchanged gates", async () => {
      const projectId = "33333333-3333-4333-8333-333333333333";
      const createStatedTotal = jest.fn(async (input: { lines: { clauseIndex: number; description: string; quantity: number; unitOfMeasure: string; unitCost: number }[] }) => ({
        estimate: { id: "estimate-1", orgId: "org-1", projectId, version: 1, status: "draft", totalPrice: 700 },
        lines: input.lines.map((line) => ({ ...line, lineCost: line.unitCost, sourceKey: `athena:stated-total:v1:estimate-1:${line.clauseIndex}` })),
        statedTotal: { amount: 700, currency: "USD", statedBy: "user-1", statedAt: "2026-12-17T00:00:00.000Z" },
        variance: { stated: 700, sum: 700, difference: 0 },
        athenaEvent: null,
      }));
      const toolRegistry = createAthenaToolRegistry();
      toolRegistry.register(createStatedTotalEstimateTool({ estimateEngine: { createStatedTotal } as never }));

      const message = [
        `Create a stated-total estimate for project ${projectId} with a stated total of $700:`,
        "1. Bathtub deep cleaning — $120",
        "2. New flooring cleanup — $80",
        "3. Cabinet painting — $60",
        "4. Window cleaning, 11 windows inside/out — $165",
        "5. Paint touch-ups and caulking — $155",
        "6. Final detail cleaning — $80",
        "7. Garage door wall switch install — $40",
      ].join("\n");
      const result = await new AthenaKernelService().handleRequest({
        request: { message, requestSource: "http" },
        actor: actor(),
        requestId: "req-stated-total-discovery",
        env: actionEnv,
        toolRegistry,
      });

      expect(createStatedTotal).toHaveBeenCalledTimes(1);
      expect(createStatedTotal).toHaveBeenCalledWith(expect.objectContaining({
        orgId: "org-1",
        projectId,
        statedTotal: { amount: 700, currency: "USD" },
        lines: expect.arrayContaining([expect.objectContaining({ clauseIndex: 5, unitCost: 155 })]),
      }));
      expect(result.success).toBe(true);
      expect(result.state).toBe("succeeded");
      expect(result.summary).toContain("Contractor-stated — confirm before quoting");
    });

    it("still discovers create-stated-total-estimate when a line mentions dispatch scheduling", async () => {
      // Regression: interrogative-dispatch suppression zeroed candidate
      // tools for the whole message, so a parsed mutate request whose
      // line contained "when is the dispatch scheduled" was blocked.
      // Suppression is scoped to read-only dispatch questions; a parsed
      // mutation keeps its candidate.
      const projectId = "33333333-3333-4333-8333-333333333333";
      const createStatedTotal = jest.fn(async (input: { lines: { clauseIndex: number; description: string; quantity: number; unitOfMeasure: string; unitCost: number }[] }) => ({
        estimate: { id: "estimate-1", orgId: "org-1", projectId, version: 1, status: "draft", totalPrice: 700 },
        lines: input.lines.map((line) => ({ ...line, lineCost: line.unitCost, sourceKey: `athena:stated-total:v1:estimate-1:${line.clauseIndex}` })),
        statedTotal: { amount: 700, currency: "USD", statedBy: "user-1", statedAt: "2026-12-17T00:00:00.000Z" },
        variance: { stated: 700, sum: 700, difference: 0 },
        athenaEvent: null,
      }));
      const toolRegistry = createAthenaToolRegistry();
      toolRegistry.register(createStatedTotalEstimateTool({ estimateEngine: { createStatedTotal } as never }));

      const message = [
        `Create a stated-total estimate for project ${projectId} with a stated total of $700:`,
        "1. Bathtub deep cleaning — $660",
        "2. Confirm when is the dispatch scheduled to start — $40",
      ].join("\n");
      const result = await new AthenaKernelService().handleRequest({
        request: { message, requestSource: "http" },
        actor: actor(),
        requestId: "req-stated-total-dispatch-line",
        env: actionEnv,
        toolRegistry,
      });

      expect(createStatedTotal).toHaveBeenCalledTimes(1);
      expect(result.success).toBe(true);
      expect(result.state).toBe("succeeded");
    });

    it("never discovers create-stated-total-estimate when the lines do not sum to the stated total", async () => {
      const projectId = "33333333-3333-4333-8333-333333333333";
      const createStatedTotal = jest.fn(async () => {
        throw new Error("must not execute");
      });
      const toolRegistry = createAthenaToolRegistry();
      toolRegistry.register(createStatedTotalEstimateTool({ estimateEngine: { createStatedTotal } as never }));

      const message = [
        `Create a stated-total estimate for project ${projectId} with a stated total of $700:`,
        "1. Bathtub deep cleaning — $120",
        "2. Paint touch-ups and caulking — $80",
      ].join("\n");
      const result = await new AthenaKernelService().handleRequest({
        request: { message, requestSource: "http" },
        actor: actor(),
        requestId: "req-stated-total-variance",
        env: actionEnv,
        toolRegistry,
      });

      expect(createStatedTotal).not.toHaveBeenCalled();
      expect(result.success).toBe(false);
      expect(result.state).toBe("denied");
    });

    it("still denies an assign request without explicit identifiers - discovery fails closed", async () => {
      const assignCrewToJob = jest.fn(async () => {
        throw new Error("must not execute");
      });
      const toolRegistry = createAthenaToolRegistry();
      toolRegistry.register(createAssignCrewTool({ crewGroups: { assignCrewToJob } as never }));

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "Assign the framing crew to the Friday job", requestSource: "http" },
        actor: actor(),
        requestId: "req-assign-crew-no-ids",
        env: actionEnv,
        toolRegistry,
      });

      expect(assignCrewToJob).not.toHaveBeenCalled();
      expect(result.success).toBe(false);
      expect(result.state).toBe("denied");
    });

    it("surfaces a duplicate assign-technician 409 through chat even when idempotency completion fails on the aborted transaction", async () => {
      // Promotion 41 proof regression: the duplicate assignment's P2002
      // aborts the kernel's shared Postgres transaction, so the engine's
      // idempotency-complete write inside its failure path throws (25P02)
      // and used to mask the mapped domain conflict as
      // athena_action_unknown_error (HTTP 500). The store stub reproduces
      // that completion failure; the chat result must still be the 409.
      const jobId = "11111111-1111-4111-8111-111111111111";
      const technicianId = "22222222-2222-4222-8222-222222222222";
      const addAssignment = jest.fn(async () => {
        throw new ApiError(409, `User ${technicianId} already has an active assignment on this job`);
      });
      const toolRegistry = createAthenaToolRegistry();
      toolRegistry.register(createAssignTechnicianTool({ jobs: { addAssignment } as never }));
      const idempotencyStore = {
        reserve: jest.fn(async () => ({ outcome: "new" as const })),
        complete: jest.fn(async () => {
          throw new Error("current transaction is aborted, commands ignored until end of transaction block");
        }),
        release: jest.fn(async () => undefined),
      };

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: `Assign technician ${technicianId} to job ${jobId} as helper`, requestSource: "http" },
        actor: actor(),
        requestId: "req-assign-technician-duplicate",
        env: actionEnv,
        toolRegistry,
        idempotencyKey: "idem-assign-duplicate",
        idempotencyStore,
      });

      expect(addAssignment).toHaveBeenCalledTimes(1);
      expect(result.success).toBe(false);
      expect(result.state).toBe("failed");
      expect(result.error?.code).toBe("athena_action_conflict");
      expect(result.error?.category).toBe("conflict");
      expect(result.summary).toContain("already has an active assignment");
    });

    it("never executes a tool_call step when ATHENA_ACTION_ENGINE_ENABLED is false, even for an allow decision - preserves A5 behavior", async () => {
      const toolRegistry = createAthenaToolRegistry();
      let executed = false;
      toolRegistry.register(createEchoFixtureTool({ id: "tradeos.athena.fixture.a6-flag-off", permissions: [], risk: "low", onExecuted: () => { executed = true; } }));

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What is the status of this project?", requestSource: "http" },
        actor: actor(),
        requestId: "req-a6-flag-off",
        env: routerOnlyEnv,
        toolRegistry,
        candidateTools: [{ toolId: "tradeos.athena.fixture.a6-flag-off", toolVersion: "1.0.0", summary: "Safe tool.", input: { message: "hi" } }],
      });

      expect(executed).toBe(false);
      expect(result.success).toBe(true);
      expect(result.state).toBe("succeeded");
    });

    it("never calls the handler when the actor lacks the tool's required permission (A4 deny)", async () => {
      const toolRegistry = createAthenaToolRegistry();
      let executed = false;
      toolRegistry.register(createEchoFixtureTool({ id: "tradeos.athena.fixture.a6-needs-billing", permissions: ["billing.write"], risk: "low", onExecuted: () => { executed = true; } }));

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What is the status of this project?", requestSource: "http" },
        actor: actor({ role: "technician" }), // technician does not hold billing.write
        requestId: "req-a6-denied",
        env: actionEnv,
        toolRegistry,
        candidateTools: [{ toolId: "tradeos.athena.fixture.a6-needs-billing", toolVersion: "1.0.0", summary: "Needs billing.write.", input: { message: "hi" } }],
      });

      expect(executed).toBe(false);
      expect(result.success).toBe(false);
      expect(result.state).toBe("denied");
    });

    it("never executes a high-risk tool_call step when approval is required but none is supplied - never silently downgrades to allow", async () => {
      const toolRegistry = createAthenaToolRegistry();
      let executed = false;
      toolRegistry.register(createEchoFixtureTool({ id: "tradeos.athena.fixture.a6-awaiting", permissions: [], risk: "high", onExecuted: () => { executed = true; } }));

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What is the status of this project?", requestSource: "http" },
        actor: actor(),
        requestId: "req-a6-awaiting",
        env: actionEnv,
        toolRegistry,
        candidateTools: [{ toolId: "tradeos.athena.fixture.a6-awaiting", toolVersion: "1.0.0", summary: "Risky tool.", input: { message: "hi" } }],
      });

      expect(executed).toBe(false);
      expect(result.success).toBe(false);
      expect(result.state).toBe("denied");
    });

    it("executes a high-risk tool_call step once a valid, correctly-bound approval is supplied and verified", async () => {
      const toolRegistry = createAthenaToolRegistry();
      let executed = false;
      toolRegistry.register(createEchoFixtureTool({ id: "tradeos.athena.fixture.a6-approved", permissions: [], risk: "high", onExecuted: () => { executed = true; } }));
      const expectedInputHash = computeCanonicalInputHash({ message: "hi" });
      // planId/stepId are mandatory approval-binding fields (docs/athena/
      // 09-security/README.md: "A changed plan invalidates the approval"),
      // but both are generated internally via randomUUID() (buildAthenaPlan()/
      // buildAthenaPlan()'s tool_call step builder) and not predictable from
      // this test. A fake verifier - rather than
      // createInMemoryAthenaApprovalStore() - proves the kernel actually
      // threads a real, non-empty planId/stepId through to A6 (and every
      // other field correctly), without needing to guess their exact
      // values. approval.ts's own exact plan/step mismatch enforcement is
      // already covered exhaustively by athena-action-engine.engine.test.ts.
      const approvals: AthenaApprovalVerifier = {
        async verify(input) {
          expect(input.approvalId).toBe("approval-a6-1");
          expect(input.orgId).toBe("org-1");
          expect(input.userId).toBe("user-1");
          expect(input.actionId).toBe(`tradeos.athena.fixture.a6-approved:1.0.0:${input.planId}:${input.stepId}:idem-a6-1`);
          expect(input.toolId).toBe("tradeos.athena.fixture.a6-approved");
          expect(input.toolVersion).toBe("1.0.0");
          expect(input.riskLevel).toBe("high");
          expect(input.idempotencyKey).toBe("idem-a6-1");
          expect(input.inputHash).toBe(expectedInputHash);
          expect(typeof input.planId).toBe("string");
          expect(input.planId.length).toBeGreaterThan(0);
          expect(typeof input.stepId).toBe("string");
          expect(input.stepId.length).toBeGreaterThan(0);
          return { valid: true };
        },
      };

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What is the status of this project?", requestSource: "http" },
        actor: actor(),
        requestId: "req-a6-approved",
        env: actionEnv,
        toolRegistry,
        candidateTools: [{ toolId: "tradeos.athena.fixture.a6-approved", toolVersion: "1.0.0", summary: "Approved tool.", input: { message: "hi" } }],
        approvalId: "approval-a6-1",
        idempotencyKey: "idem-a6-1",
        approvalVerifier: approvals,
      });

      expect(executed).toBe(true);
      expect(result.success).toBe(true);
      expect(result.state).toBe("succeeded");
    });

    it("a duplicate submission with the same idempotency key does not execute the handler twice", async () => {
      const toolRegistry = createAthenaToolRegistry();
      let executeCount = 0;
      toolRegistry.register({ ...createEchoFixtureTool({ id: "tradeos.athena.fixture.a6-idempotent", permissions: [], risk: "low", onExecuted: () => { executeCount += 1; } }), idempotency: "required" });
      const idempotencyStore = createInMemoryAthenaIdempotencyStore();
      const buildInput = (requestId: string) => ({
        request: { message: "What is the status of this project?", requestSource: "http" as const },
        actor: actor(),
        requestId,
        env: actionEnv,
        toolRegistry,
        candidateTools: [{ toolId: "tradeos.athena.fixture.a6-idempotent", toolVersion: "1.0.0", summary: "Idempotent tool.", input: { message: "hi" } }],
        idempotencyKey: "idem-a6-dup",
        idempotencyStore,
      });

      const service = new AthenaKernelService();
      const first = await service.handleRequest(buildInput("req-a6-idem-1"));
      const second = await service.handleRequest(buildInput("req-a6-idem-2"));

      expect(executeCount).toBe(1);
      expect(first.success).toBe(true);
      expect(second.success).toBe(true);
    });
  });

  describe("A7 memory candidate hook (dormant unless both DI seams are supplied)", () => {
    const actionEnv = { ...baseEnv, ATHENA_ROUTER_PLANNER_ENABLED: "true", ATHENA_ACTION_ENGINE_ENABLED: "true" } as NodeJS.ProcessEnv;

    it("20. a succeeded action creates no memory when no extractor/memoryService is supplied - unrelated Athena actions never implicitly create memory", async () => {
      const toolRegistry = createAthenaToolRegistry();
      toolRegistry.register(createEchoFixtureTool({ id: "tradeos.athena.fixture.a7-no-hook", permissions: [], risk: "low" }));
      const repository = createInMemoryAthenaMemoryRepository();
      const memoryService = createAthenaMemoryService({ repository });

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What is the status of this project?", requestSource: "http" },
        actor: actor(),
        requestId: "req-a7-no-hook",
        env: actionEnv,
        toolRegistry,
        candidateTools: [{ toolId: "tradeos.athena.fixture.a7-no-hook", toolVersion: "1.0.0", summary: "Safe tool.", input: { message: "hi" } }],
        // Deliberately omitting memoryCandidateExtractor/memoryService.
      });

      expect(result.success).toBe(true);
      expect(await memoryService.list({ orgId: "org-1", actor: { orgId: "org-1", userId: "user-1", role: "owner" }, scope: "user", subjectId: "user-1" })).toEqual([]);
    });

    it("persists a candidate returned by an injected extractor through the real AthenaMemoryService.remember() pipeline", async () => {
      const toolRegistry = createAthenaToolRegistry();
      toolRegistry.register(createEchoFixtureTool({ id: "tradeos.athena.fixture.a7-with-hook", permissions: [], risk: "low" }));
      const repository = createInMemoryAthenaMemoryRepository();
      const memoryService = createAthenaMemoryService({ repository });
      let extractorCalls = 0;
      const extractor: AthenaMemoryCandidateExtractor = (input) => {
        extractorCalls += 1;
        return [
          {
            orgId: input.orgId,
            actor: input.actor,
            scope: "user",
            subjectId: input.actor.userId,
            kind: "workflow.last_completed_tool",
            value: input.action.toolId,
            source: { kind: "approved_action", trusted: true },
          },
        ];
      };

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What is the status of this project?", requestSource: "http" },
        actor: actor(),
        requestId: "req-a7-with-hook",
        env: actionEnv,
        toolRegistry,
        candidateTools: [{ toolId: "tradeos.athena.fixture.a7-with-hook", toolVersion: "1.0.0", summary: "Safe tool.", input: { message: "hi" } }],
        memoryCandidateExtractor: extractor,
        memoryService,
      });

      expect(result.success).toBe(true);
      expect(extractorCalls).toBe(1);
      const stored = await memoryService.recall({ orgId: "org-1", actor: { orgId: "org-1", userId: "user-1", role: "owner" }, scope: "user", subjectId: "user-1", kind: "workflow.last_completed_tool" });
      expect(stored?.value).toBe("tradeos.athena.fixture.a7-with-hook");
    });

    it("a failing memoryService.remember() call inside the hook never flips a real business result", async () => {
      const toolRegistry = createAthenaToolRegistry();
      toolRegistry.register(createEchoFixtureTool({ id: "tradeos.athena.fixture.a7-hook-failure", permissions: [], risk: "low" }));
      const failingMemoryService: Pick<AthenaMemoryService, "remember"> = {
        remember: jest.fn().mockRejectedValue(new Error("storage exploded")),
      };
      const extractor: AthenaMemoryCandidateExtractor = (input) => [
        { orgId: input.orgId, actor: input.actor, scope: "user", subjectId: input.actor.userId, kind: "workflow.last_completed_tool", value: input.action.toolId, source: { kind: "approved_action", trusted: true } },
      ];

      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What is the status of this project?", requestSource: "http" },
        actor: actor(),
        requestId: "req-a7-hook-failure",
        env: actionEnv,
        toolRegistry,
        candidateTools: [{ toolId: "tradeos.athena.fixture.a7-hook-failure", toolVersion: "1.0.0", summary: "Safe tool.", input: { message: "hi" } }],
        memoryCandidateExtractor: extractor,
        memoryService: failingMemoryService,
      });

      expect(result.success).toBe(true);
      expect(result.state).toBe("succeeded");
      expect(failingMemoryService.remember).toHaveBeenCalledTimes(1);
    });
  });

  describe("Draft-refusal regression (2026-11-25, all Athena flags on)", () => {
    const regressionEnv = {
      ...baseEnv,
      ATHENA_ROUTER_PLANNER_ENABLED: "true",
      ATHENA_ACTION_ENGINE_ENABLED: "true",
      ATHENA_DRAFT_RESPONSES_ENABLED: "true",
    } as NodeJS.ProcessEnv;

    function buildFakeDispatchSummary(): DispatchSummaryDTO {
      return {
        activeJobs: 5,
        unscheduledJobs: 0,
        scheduledToday: 3,
        overdueActionable: 0,
        needsAttention: 0,
        timezone: { source: "organization", value: "America/Chicago" },
        todayRangeUtc: { start: "2026-11-25T06:00:00.000Z", end: "2026-11-26T06:00:00.000Z" },
        weekRangeUtc: { start: "2026-11-25T06:00:00.000Z", end: "2026-12-02T06:00:00.000Z" },
        generatedAt: "2026-11-25T12:00:00.000Z",
        scope: { source: "organization", role: "owner" },
      };
    }

    // Production-shaped registry: both read-only dispatch tools (the
    // registry used to omit active-jobs, which hid the kernel dropping the
    // optimize-day schedule summary) plus the write tool whose required
    // input used to fail every plain question. The estimate tool must
    // never execute for a read-only question.
    function buildRegressionRegistry(): {
      registry: AthenaToolRegistry;
      counts: () => { optimizeDay: number; activeJobs: number; createEstimate: number };
    } {
      const registry = createAthenaToolRegistry();
      let optimizeDay = 0;
      let activeJobs = 0;
      let createEstimate = 0;
      registry.register(
        createOptimizeDayTool({
          jobs: {
            getDispatchSummary: async () => {
              optimizeDay += 1;
              return buildFakeDispatchSummary();
            },
            getScheduleConflicts: async (): Promise<ScheduleConflictResultDTO> => ({ conflicts: [], overrideAllowed: true }),
          },
        })
      );
      const fakeActiveJobs: JobSummaryDTO[] = [
        {
          id: "job-1",
          jobNumber: "JOB-2026-000001",
          title: "Furnace repair",
          jobType: "repair",
          status: "scheduled",
          priority: "medium",
          scheduledStart: "2026-11-25T14:00:00.000Z",
          scheduledEnd: "2026-11-25T16:00:00.000Z",
          archivedAt: null,
        },
        {
          id: "job-2",
          jobNumber: "JOB-2026-000002",
          title: "Roof inspection",
          jobType: "inspection",
          status: "dispatched",
          priority: "medium",
          scheduledStart: "2026-11-25T16:00:00.000Z",
          scheduledEnd: "2026-11-25T17:00:00.000Z",
          archivedAt: null,
        },
      ];
      registry.register(
        createActiveJobsTool({
          jobs: {
            getDispatchSummary: async () => {
              activeJobs += 1;
              return buildFakeDispatchSummary();
            },
            list: async (): Promise<PaginatedJobsDTO> => ({ items: fakeActiveJobs, page: 1, pageSize: 25, total: fakeActiveJobs.length }),
          },
        })
      );
      registry.register(
        createEstimateCreateTool({
          estimateEngine: {
            create: async () => {
              createEstimate += 1;
              throw new Error("create-estimate must not execute for a read-only question");
            },
          } as never,
        })
      );
      return { registry, counts: () => ({ optimizeDay, activeJobs, createEstimate }) };
    }

    function buildContextRegistry() {
      const contextRegistry = createAthenaContextRegistry();
      contextRegistry.register(
        createDispatchProvider(
          {},
          {
            async list() {
              return { items: [], page: 1, pageSize: 25, total: 0 };
            },
            async getById() {
              throw new Error("not found");
            },
          } as Pick<JobsService, "list" | "getById">
        )
      );
      return contextRegistry;
    }

    async function ask(message: string, requestId: string) {
      const { registry, counts } = buildRegressionRegistry();
      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message, requestSource: "http" },
        actor: actor(),
        requestId,
        env: regressionEnv,
        toolRegistry: registry,
        contextRegistry: buildContextRegistry(),
      });
      return { result, counts };
    }

    it("answers 'How many active jobs do I have today?' from the live dispatch tool instead of failing input validation", async () => {
      const { result, counts } = await ask("How many active jobs do I have today?", "req-regression-q2");

      expect(result.success).toBe(true);
      expect(result.state).toBe("succeeded");
      expect(result.message).toContain("5 active jobs");
      expect(counts().optimizeDay).toBe(1);
      expect(counts().createEstimate).toBe(0);
    });

    it("answers 'What's on my schedule today?' instead of denying it as a mutation", async () => {
      const { result, counts } = await ask("What's on my schedule today?", "req-regression-q1");

      expect(result.success).toBe(true);
      expect(result.state).toBe("succeeded");
      expect(result.message).toContain("5 active jobs");
      expect(counts().optimizeDay).toBe(1);
      expect(counts().createEstimate).toBe(0);
    });

    it("preserves the optimize-day schedule summary when active-jobs also runs for a schedule question", async () => {
      const { result, counts } = await ask("What's on my schedule today?", "req-regression-q1-combined");

      expect(result.success).toBe(true);
      expect(result.state).toBe("succeeded");
      // The kernel used to return only the last tool's result, so the
      // active-job list overwrote the day's schedule summary (scheduled
      // count, conflicts, warnings). Both halves must survive.
      expect(result.message).toContain("3 scheduled");
      expect(result.message).toContain("JOB-2026-000001");
      expect(counts().optimizeDay).toBe(1);
      expect(counts().activeJobs).toBe(1);
      expect(counts().createEstimate).toBe(0);
    });

    it("answers the draft-a-summary schedule question instead of denying it", async () => {
      const { result, counts } = await ask("Draft a short summary of my schedule today for me to review.", "req-regression-q3");

      expect(result.success).toBe(true);
      expect(result.state).toBe("succeeded");
      expect(result.message).toContain("5 active jobs");
      expect(counts().optimizeDay).toBe(1);
      expect(counts().createEstimate).toBe(0);
    });

    it("returns a provider draft for a plain question and executes no tool", async () => {
      const { result, counts } = await ask("What is the status of this project?", "req-regression-draft");

      expect(result.success).toBe(true);
      expect(result.state).toBe("succeeded");
      expect(result.message).toBe("This is a draft-only Athena response. No business records were changed.");
      expect(counts().optimizeDay).toBe(0);
      expect(counts().createEstimate).toBe(0);
    });
  });
});

describe("interrogative dispatch question (2026-12-16 Row 12b, PR #1455 review)", () => {
  beforeEach(() => {
    executions.clear();
    transitions.length = 0;
    telemetryRows.length = 0;
    generationRows.length = 0;
    jest.clearAllMocks();
  });

  const projectId = "e9b97cc6-77ce-4dfb-8953-730f0ec7a810";
  const message = `When is the dispatch scheduled to start for project ${projectId}?`;

  function scopedDispatchRegistry() {
    const listCalls: Array<Record<string, unknown>> = [];
    const job = {
      id: "job-row12b-1",
      jobNumber: "JOB-2026-000777",
      title: "Row 12b Project",
      status: "scheduled",
      priority: "normal",
      scheduledStart: "2026-12-20T14:00:00.000Z",
      scheduledEnd: "2026-12-20T16:00:00.000Z",
      project: { name: "Row 12b Project" },
      needsAttention: false,
    };
    const contextRegistry = createAthenaContextRegistry();
    contextRegistry.register(
      createDispatchProvider({}, {
        async list(args: Record<string, unknown>) {
          listCalls.push(args);
          return { items: [job], page: 1, pageSize: 25, total: 1 };
        },
        async getById() {
          throw new Error("not found");
        },
      } as never)
    );
    return { contextRegistry, listCalls };
  }

  function capturingProvider() {
    let draftContext: { dispatch?: { data?: { jobs?: Array<{ scheduledStart: string | null }> } } } | undefined;
    const generateDraft = jest.fn(async (input: Parameters<AthenaProviderAdapter["generateDraft"]>[0]) => {
      draftContext = input.context as typeof draftContext;
      return { text: "The dispatch start is in the schedule below.", provider: "fixture", model: "test" };
    });
    return { provider: { generateDraft }, draftContext: () => draftContext };
  }

  it("assembles project-scoped dispatch context on the policy-only path (router/planner flag off, the default)", async () => {
    const { contextRegistry, listCalls } = scopedDispatchRegistry();
    const { provider, draftContext } = capturingProvider();
    const result = await new AthenaKernelService().handleRequest({
      request: { message, requestSource: "http" },
      actor: actor(),
      requestId: "req-row12b-flag-off",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
      contextRegistry,
      provider,
    });

    expect(result.success).toBe(true);
    expect(result.state).toBe("succeeded");
    // The project named in the message scopes the provider read instead
    // of the first page of organization jobs.
    expect(listCalls).toHaveLength(1);
    expect(listCalls[0]?.projectId).toBe(projectId);
    expect(draftContext()?.dispatch?.data?.jobs?.[0]?.scheduledStart).toBe("2026-12-20T14:00:00.000Z");
    expect(result.contextUsed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ providerId: "tradeos.athena.context.dispatch", itemCount: 1 }),
      ])
    );
  });

  it("answers from assembled dispatch context instead of general tool summaries when router and action engine are on", async () => {
    const { contextRegistry, listCalls } = scopedDispatchRegistry();
    const { provider, draftContext } = capturingProvider();
    let toolCalls = 0;
    const toolRegistry = createAthenaToolRegistry();
    const summary = {
      activeJobs: 5, unscheduledJobs: 0, scheduledToday: 3, overdueActionable: 0, needsAttention: 0,
      timezone: { source: "organization", value: "America/Chicago" },
      todayRangeUtc: { start: "2026-12-16T06:00:00.000Z", end: "2026-12-17T06:00:00.000Z" },
      weekRangeUtc: { start: "2026-12-16T06:00:00.000Z", end: "2026-12-23T06:00:00.000Z" },
      generatedAt: "2026-12-16T12:00:00.000Z",
      scope: { source: "organization", role: "owner" },
    } as DispatchSummaryDTO;
    toolRegistry.register(createOptimizeDayTool({
      jobs: {
        getDispatchSummary: async () => { toolCalls += 1; return summary; },
        getScheduleConflicts: async (): Promise<ScheduleConflictResultDTO> => ({ conflicts: [], overrideAllowed: true }),
      },
    }));
    toolRegistry.register(createActiveJobsTool({
      jobs: {
        getDispatchSummary: async () => { toolCalls += 1; return summary; },
        list: async (): Promise<PaginatedJobsDTO> => ({ items: [], page: 1, pageSize: 25, total: 0 }),
      },
    }));

    const result = await new AthenaKernelService().handleRequest({
      request: { message, requestSource: "http" },
      actor: actor(),
      requestId: "req-row12b-flag-on",
      env: {
        ...baseEnv,
        ATHENA_ROUTER_PLANNER_ENABLED: "true",
        ATHENA_ACTION_ENGINE_ENABLED: "true",
        ATHENA_DRAFT_RESPONSES_ENABLED: "true",
      } as NodeJS.ProcessEnv,
      contextRegistry,
      toolRegistry,
      provider,
    });

    expect(result.success).toBe(true);
    expect(result.state).toBe("succeeded");
    // The start-time question drafts from context; the count/status
    // summary tools do not run and cannot mask the scheduled start.
    expect(toolCalls).toBe(0);
    expect(provider.generateDraft).toHaveBeenCalledTimes(1);
    expect(listCalls[0]?.projectId).toBe(projectId);
    expect(draftContext()?.dispatch?.data?.jobs?.[0]?.scheduledStart).toBe("2026-12-20T14:00:00.000Z");
  });
});

describe("daily spend cap (ATHENA_DAILY_SPEND_CAP_USD)", () => {
  beforeEach(() => {
    executions.clear();
    transitions.length = 0;
    telemetryRows.length = 0;
    generationRows.length = 0;
    jest.clearAllMocks();
  });

  function seedSpendUsd(amounts: number[], status: "succeeded" | "failed" = "succeeded", createdAt = new Date()): void {
    for (const amount of amounts) {
      generationRows.push({
        id: `gen-seed-${generationRows.length}`,
        orgId: "org-1",
        actorUserId: "user-1",
        requestId: "req-seed",
        traceId: "trace-seed",
        provider: "google",
        model: "gemini-3.5-flash-lite",
        status,
        inputTokens: 100,
        outputTokens: 50,
        estimatedUsd: { toNumber: () => amount },
        latencyMs: 100,
        toolNamesJson: [],
        provenanceJson: {},
        retentionExpiresAt: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
        createdAt,
      });
    }
  }

  function realProvider(): GoogleGeminiAthenaProvider {
    return new GoogleGeminiAthenaProvider({ GEMINI_API_KEY: "test-key" } as NodeJS.ProcessEnv);
  }

  async function askDraft(requestId: string, env: NodeJS.ProcessEnv, provider?: AthenaProviderAdapter) {
    const service = new AthenaKernelService();
    return service.handleRequest({
      request: { message: "What is the status of this project this week?", requestSource: "http" },
      actor: actor(),
      requestId,
      env,
      provider,
    });
  }

  function hasCapTripSpan(): boolean {
    return telemetryRows.some(
      (row) => row.spanType === "model" && row.status === "error" && (row.metadataJson as { errorCode?: string } | null)?.errorCode === "athena_daily_spend_cap_reached"
    );
  }

  it("pauses real drafts at the cap without calling the provider", async () => {
    seedSpendUsd([0.6, 0.5]);
    const provider = realProvider();
    const generateDraft = jest.spyOn(provider, "generateDraft");

    const result = await askDraft("req-cap-hit", {
      ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_MONTHLY_SPEND_CAP_USD: "99",
    } as NodeJS.ProcessEnv, provider);

    expect(result.success).toBe(true);
    expect(result.state).toBe("succeeded");
    expect(result.message).toBeNull();
    expect(result.warnings.some((w) => w.code === "athena_daily_spend_cap_reached")).toBe(true);
    expect(generateDraft).not.toHaveBeenCalled();
    expect(hasCapTripSpan()).toBe(true);
    expect(athenaSpendQueryRaw).toHaveBeenCalledTimes(1);
  });

  it("calls the real provider once when spend is below the cap", async () => {
    seedSpendUsd([0.5]);
    const provider = realProvider();
    const generateDraft = jest.spyOn(provider, "generateDraft").mockResolvedValue({
      text: "Here is your draft.",
      provider: "google",
      model: "gemini-3.5-flash-lite",
      inputTokens: 100,
      outputTokens: 50,
      estimatedUsd: 0.0002,
    });

    const result = await askDraft("req-cap-miss", { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv, provider);

    expect(generateDraft).toHaveBeenCalledTimes(1);
    expect(result.success).toBe(true);
    expect(result.message).toBe("Here is your draft.");
    expect(hasCapTripSpan()).toBe(false);
    // Reserve-before-call + settle-after: two ledger function calls.
    expect(athenaSpendQueryRaw).toHaveBeenCalledTimes(2);
  });

  it("honors a configured cap below the default", async () => {
    seedSpendUsd([0.5]);
    const provider = realProvider();
    const generateDraft = jest.spyOn(provider, "generateDraft");

    const result = await askDraft(
      "req-cap-custom",
      { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_DAILY_SPEND_CAP_USD: "0.10" } as NodeJS.ProcessEnv,
      provider
    );

    expect(generateDraft).not.toHaveBeenCalled();
    expect(result.message).toBeNull();
    expect(result.warnings.some((w) => w.code === "athena_daily_spend_cap_reached")).toBe(true);
  });

  it("explains that a zero cap keeps real drafts disabled after the daily reset", async () => {
    const provider = realProvider();
    const generateDraft = jest.spyOn(provider, "generateDraft");

    const result = await askDraft(
      "req-cap-zero",
      { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_DAILY_SPEND_CAP_USD: "0" } as NodeJS.ProcessEnv,
      provider
    );

    const message = "Athena draft responses are paused because the configured daily budget is zero.";
    expect(result.success).toBe(true);
    expect(result.message).toBeNull();
    expect(result.summary).toBe(message);
    expect(result.warnings).toContainEqual({ code: "athena_daily_spend_cap_reached", message });
    expect(generateDraft).not.toHaveBeenCalled();
    expect(hasCapTripSpan()).toBe(true);
  });

  it("blocks a new Gemini draft when the UTC month reaches the cap on an earlier day", async () => {
    jest.useFakeTimers({ now: new Date("2026-12-15T17:00:00Z") });
    try {
      seedSpendUsd([1.25], "failed", new Date("2026-12-14T23:59:00Z"));
      seedSpendUsd([0.75], "succeeded", new Date("2026-12-01T00:00:00Z"));
      const provider = realProvider();
      const generateDraft = jest.spyOn(provider, "generateDraft").mockResolvedValue({
        text: "Draft", provider: "google", model: "gemini-3.5-flash-lite",
      });
      const result = await askDraft("req-month-cap", {
        ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_MONTHLY_SPEND_CAP_USD: "2",
      } as NodeJS.ProcessEnv, provider);

      expect(result.success).toBe(true);
      expect(result.message).toBeNull();
      expect(result.warnings).toContainEqual(expect.objectContaining({ code: "athena_monthly_spend_cap_reached" }));
      expect(generateDraft).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it("excludes the previous UTC month from a new month's Gemini budget", async () => {
    jest.useFakeTimers({ now: new Date("2027-01-01T00:00:00Z") });
    try {
      seedSpendUsd([2], "succeeded", new Date("2026-12-31T23:59:59.999Z"));
      const provider = realProvider();
      const generateDraft = jest.spyOn(provider, "generateDraft").mockResolvedValue({
        text: "Draft", provider: "google", model: "gemini-3.5-flash-lite",
      });
      await askDraft("req-new-month", {
        ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_MONTHLY_SPEND_CAP_USD: "1",
      } as NodeJS.ProcessEnv, provider);

      expect(generateDraft).toHaveBeenCalledTimes(1);
      expect(athenaSpendQueryRaw.mock.calls[1]?.[0].values).toEqual([
        "org-1", new Date("2027-01-01T00:00:00Z"), new Date("2027-02-01T00:00:00Z"),
      ]);
    } finally {
      jest.useRealTimers();
    }
  });

  it("re-reads the clock for the monthly lookup when the daily lookup crosses a UTC month boundary", async () => {
    jest.useFakeTimers({ now: new Date("2026-12-31T23:59:59.500Z") });
    try {
      // December already spent $2.00 against a $1 monthly cap, but only
      // $0.50 of it falls on Dec 31, so the $1 daily cap is not reached.
      seedSpendUsd([0.5], "succeeded", new Date("2026-12-31T12:00:00Z"));
      seedSpendUsd([1.5], "succeeded", new Date("2026-12-01T00:00:00Z"));
      // The daily lookup's DB round-trip crosses midnight UTC.
      const spendQuery = athenaSpendQueryRaw.getMockImplementation();
      if (!spendQuery) throw new Error("expected a spend query implementation");
      athenaSpendQueryRaw.mockImplementationOnce(async (sql: { values: unknown[] }) => {
        jest.setSystemTime(new Date("2027-01-01T00:00:00.500Z"));
        return spendQuery(sql);
      });
      const provider = realProvider();
      const generateDraft = jest.spyOn(provider, "generateDraft").mockResolvedValue({
        text: "Draft", provider: "google", model: "gemini-3.5-flash-lite",
      });
      const result = await askDraft("req-month-boundary", {
        ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_MONTHLY_SPEND_CAP_USD: "1",
      } as NodeJS.ProcessEnv, provider);

      // The monthly lookup must use January's window (no spend yet), not
      // December's exhausted budget.
      expect(athenaSpendQueryRaw.mock.calls[1]?.[0].values).toEqual([
        "org-1", new Date("2027-01-01T00:00:00Z"), new Date("2027-02-01T00:00:00Z"),
      ]);
      expect(generateDraft).toHaveBeenCalledTimes(1);
      expect(result.message).toBe("Draft");
    } finally {
      jest.useRealTimers();
    }
  });

  it("re-checks the UTC month after the monthly lookup and repeats it when the boundary crossed during the lookup", async () => {
    jest.useFakeTimers({ now: new Date("2026-12-31T23:59:59.500Z") });
    try {
      // December already spent $2.00 against a $1 monthly cap, but only
      // $0.50 of it falls on Dec 31, so the $1 daily cap is not reached.
      seedSpendUsd([0.5], "succeeded", new Date("2026-12-31T12:00:00Z"));
      seedSpendUsd([1.5], "succeeded", new Date("2026-12-01T00:00:00Z"));
      // The monthly lookup's DB round-trip crosses midnight UTC.
      const spendQuery = athenaSpendQueryRaw.getMockImplementation();
      if (!spendQuery) throw new Error("expected a spend query implementation");
      athenaSpendQueryRaw.mockImplementationOnce(async (sql: { values: unknown[] }) => spendQuery(sql));
      athenaSpendQueryRaw.mockImplementationOnce(async (sql: { values: unknown[] }) => {
        jest.setSystemTime(new Date("2027-01-01T00:00:00.500Z"));
        return spendQuery(sql);
      });
      const provider = realProvider();
      const generateDraft = jest.spyOn(provider, "generateDraft").mockResolvedValue({
        text: "Draft", provider: "google", model: "gemini-3.5-flash-lite",
      });
      const result = await askDraft("req-month-boundary-after-lookup", {
        ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_MONTHLY_SPEND_CAP_USD: "1",
      } as NodeJS.ProcessEnv, provider);

      // The repeated lookup must use January's window (no spend yet), not
      // December's exhausted budget.
      expect(athenaSpendQueryRaw.mock.calls[2]?.[0].values).toEqual([
        "org-1", new Date("2027-01-01T00:00:00Z"), new Date("2027-02-01T00:00:00Z"),
      ]);
      expect(generateDraft).toHaveBeenCalledTimes(1);
      expect(result.message).toBe("Draft");
    } finally {
      jest.useRealTimers();
    }
  });

  it("cancels instead of recording a succeeded pause when the client disconnects during the monthly spend lookup", async () => {
    // Pin the clock after the seeded Dec 14 spend (same pin as the monthly
    // cap test above): on Dec 14 itself that seed falls inside the daily
    // window, the daily cap trips first, and the monthly lookup — and its
    // abort mock — never runs, leaking the mock into the next test.
    jest.useFakeTimers({ now: new Date("2026-12-15T17:00:00Z") });
    try {
      seedSpendUsd([1.25], "failed", new Date("2026-12-14T23:59:00Z"));
      seedSpendUsd([0.75], "succeeded", new Date("2026-12-01T00:00:00Z"));
      const clientController = new AbortController();
      const spendQuery = athenaSpendQueryRaw.getMockImplementation();
      if (!spendQuery) throw new Error("expected a spend query implementation");
      athenaSpendQueryRaw.mockImplementationOnce(async (sql: { values: unknown[] }) => spendQuery(sql));
      athenaSpendQueryRaw.mockImplementationOnce(async (sql: { values: unknown[] }) => {
        clientController.abort();
        return spendQuery(sql);
      });
      const provider = realProvider();
      const generateDraft = jest.spyOn(provider, "generateDraft").mockResolvedValue({
        text: "Draft", provider: "google", model: "gemini-3.5-flash-lite",
      });
      const service = new AthenaKernelService();
      const result = await service.handleRequest({
        request: { message: "What is the status of this project this week?", requestSource: "http" },
        actor: actor(),
        requestId: "req-month-pause-abort",
        env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_MONTHLY_SPEND_CAP_USD: "1" } as NodeJS.ProcessEnv,
        provider,
        clientSignal: clientController.signal,
      });

      expect(result.success).toBe(false);
      expect(result.state).toBe("cancelled");
      expect(result.error?.code).toBe("athena_client_closed");
      expect(generateDraft).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it("cancels instead of recording a succeeded pause when the client disconnects during the daily spend lookup", async () => {
    seedSpendUsd([0.6, 0.5]);
    const clientController = new AbortController();
    const spendQuery = athenaSpendQueryRaw.getMockImplementation();
    if (!spendQuery) throw new Error("expected a spend query implementation");
    athenaSpendQueryRaw.mockImplementationOnce(async (sql: { values: unknown[] }) => {
      clientController.abort();
      return spendQuery(sql);
    });
    const provider = realProvider();
    const generateDraft = jest.spyOn(provider, "generateDraft").mockResolvedValue({
      text: "Draft", provider: "google", model: "gemini-3.5-flash-lite",
    });
    const service = new AthenaKernelService();
    const result = await service.handleRequest({
      request: { message: "What is the status of this project this week?", requestSource: "http" },
      actor: actor(),
      requestId: "req-daily-pause-abort",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_MONTHLY_SPEND_CAP_USD: "99" } as NodeJS.ProcessEnv,
      provider,
      clientSignal: clientController.signal,
    });

    expect(result.success).toBe(false);
    expect(result.state).toBe("cancelled");
    expect(result.error?.code).toBe("athena_client_closed");
    expect(generateDraft).not.toHaveBeenCalled();
  });

  it.each(["0", "invalid"])("pauses real drafts for monthly configuration %s", async (monthlyCap) => {
    const provider = realProvider();
    const generateDraft = jest.spyOn(provider, "generateDraft").mockResolvedValue({
      text: "Draft", provider: "google", model: "gemini-3.5-flash-lite",
    });
    const result = await askDraft("req-month-config", {
      ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_MONTHLY_SPEND_CAP_USD: monthlyCap,
    } as NodeJS.ProcessEnv, provider);

    expect(result.message).toBeNull();
    expect(generateDraft).not.toHaveBeenCalled();
  });

  it("never caps the fake provider, even when spend is over the cap", async () => {
    seedSpendUsd([0.6, 0.5]);

    const result = await askDraft("req-cap-fake", {
      ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true", ATHENA_MONTHLY_SPEND_CAP_USD: "0",
    } as NodeJS.ProcessEnv);

    expect(result.success).toBe(true);
    expect(result.message).not.toBeNull();
    expect(hasCapTripSpan()).toBe(false);
    expect(athenaSpendQueryRaw).not.toHaveBeenCalled();
  });

  it("counts failed rows with chargeable usage toward the cap", async () => {
    seedSpendUsd([0.6], "failed");
    seedSpendUsd([0.5]);
    const provider = realProvider();
    const generateDraft = jest.spyOn(provider, "generateDraft");

    const result = await askDraft("req-cap-failed-rows", { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv, provider);

    expect(generateDraft).not.toHaveBeenCalled();
    expect(result.message).toBeNull();
    expect(result.warnings.some((w) => w.code === "athena_daily_spend_cap_reached")).toBe(true);
  });

  it("persists a failed generation row when a blocked response consumed tokens, and still reports the failure", async () => {
    const provider = realProvider();
    jest.spyOn(provider, "generateDraft").mockRejectedValue(
      new AthenaKernelError({
        code: "athena_provider_empty_response",
        category: "service",
        retryable: false,
        safeSummary: "Athena could not complete this request.",
        inputTokens: 1000,
        outputTokens: 0,
        estimatedUsd: 0.0003,
        model: "gemini-3.5-flash-lite",
      })
    );

    const result = await askDraft("req-cap-blocked", { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv, provider);

    expect(result.success).toBe(false);
    expect(result.state).toBe("failed");
    expect(result.error?.code).toBe("athena_provider_empty_response");
    const failedRow = generationRows.find((row) => row.status === "failed");
    expect(failedRow).toBeDefined();
    expect(failedRow?.estimatedUsd?.toNumber()).toBeCloseTo(0.0003);
    expect(failedRow?.failureCode).toBe("athena_provider_empty_response");
    expect(failedRow?.provider).toBe("google");
  });

  it("does not persist a failed row when the provider error carries no chargeable usage", async () => {
    const provider = realProvider();
    jest.spyOn(provider, "generateDraft").mockRejectedValue(new Error("raw upstream provider stack trace, do not leak"));

    const result = await askDraft("req-cap-no-usage", { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv, provider);

    expect(result.success).toBe(false);
    expect(result.state).toBe("failed");
    expect(generationRows.filter((row) => row.status === "failed")).toHaveLength(0);
  });
});

describe("AthenaKernelService error logging (audit Step 3)", () => {
  beforeEach(() => {
    executions.clear();
    transitions.length = 0;
    telemetryRows.length = 0;
    generationRows.length = 0;
    jest.clearAllMocks();
  });
  afterEach(() => jest.restoreAllMocks());

  it("logs the original cause for an unknown provider error, keeping the safe envelope", async () => {
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => undefined);
    const generateDraft = jest.fn(async () => { throw new Error("provider exploded: fixture cause"); });
    const result = await new AthenaKernelService().handleRequest({
      request: { message: "What is the status of this project this week?", requestSource: "http" },
      actor: actor(),
      requestId: "req-unknown-logged",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
      provider: { generateDraft },
    });
    expect(result.success).toBe(false);
    expect(result.state).toBe("failed");
    expect(result.error?.code).toBe("athena_unknown_error");
    expect(JSON.stringify(result)).not.toContain("provider exploded");
    const lines = errorSpy.mock.calls.map((c) => String(c[0]));
    const line = lines.find((l) => l.includes("athena_kernel.unexpected_error"));
    expect(line).toBeDefined();
    expect(line).toContain("provider exploded: fixture cause");
    expect(line).toContain('"orgId":"org-1"');
    expect(line).toContain('"requestId":"req-unknown-logged"');
  });

  it("warn-logs an audit flush failure and still returns the draft result", async () => {
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    const auditStore = {
      record: jest.fn(async () => undefined),
      recordMany: jest.fn(async () => { throw new Error("audit store unavailable: fixture"); }),
    };
    const result = await new AthenaKernelService().handleRequest({
      request: { message: "What is the status of this project this week?", requestSource: "http" },
      actor: actor(),
      requestId: "req-audit-flush",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
      auditStore,
    });
    expect(result.success).toBe(true);
    expect(auditStore.recordMany).toHaveBeenCalled();
    const lines = warnSpy.mock.calls.map((c) => String(c[0]));
    const line = lines.find((l) => l.includes("athena_kernel.audit_flush_failed"));
    expect(line).toBeDefined();
    expect(line).toContain("audit store unavailable: fixture");
  });

  it("warn-logs a telemetry flush failure and still returns the draft result", async () => {
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    athenaTelemetryRecordCreateMany.mockRejectedValueOnce(new Error("telemetry store unavailable: fixture"));
    const result = await new AthenaKernelService().handleRequest({
      request: { message: "What is the status of this project this week?", requestSource: "http" },
      actor: actor(),
      requestId: "req-telemetry-flush",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
    });
    expect(result.success).toBe(true);
    const lines = warnSpy.mock.calls.map((c) => String(c[0]));
    const line = lines.find((l) => l.includes("athena_kernel.telemetry_flush_failed"));
    expect(line).toBeDefined();
    expect(line).toContain("telemetry store unavailable: fixture");
  });

  it("warn-logs a terminal transition persist failure without masking the failure result", async () => {
    const warnSpy = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    // Always reject: runInDatabaseTransaction retries the callback once,
    // so a single rejection would be absorbed before safeApplyTerminal.
    athenaExecutionTransitionCreate.mockRejectedValue(new Error("transition persist failed: fixture"));
    const generateDraft = jest.fn(async () => { throw new Error("provider exploded again"); });
    const result = await new AthenaKernelService().handleRequest({
      request: { message: "What is the status of this project this week?", requestSource: "http" },
      actor: actor(),
      requestId: "req-terminal-transition",
      env: { ...baseEnv, ATHENA_DRAFT_RESPONSES_ENABLED: "true" } as NodeJS.ProcessEnv,
      provider: { generateDraft },
    });
    athenaExecutionTransitionCreate.mockImplementation(async ({ data }: { data: { executionId: string; fromState: string; toState: string; reasonCode: string } }) => {
      transitions.push(data);
    });
    expect(result.success).toBe(false);
    expect(result.error?.code).toBe("athena_unknown_error");
    const lines = warnSpy.mock.calls.map((c) => String(c[0]));
    const line = lines.find((l) => l.includes("athena_kernel.terminal_transition_failed"));
    expect(line).toBeDefined();
    expect(line).toContain("transition persist failed: fixture");
  });
});
