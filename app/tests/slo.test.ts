import {
  PERFORMANCE_BUDGETS,
  SLO_JOURNEYS,
  buildDependencySignals,
  buildJourneySignal,
  classifyJourney,
  emitJourneySignal,
  evaluateJourney,
  evaluatePerformanceBudget,
  nearestRankPercentile,
  performanceBudgetSummary,
  resetSloAggregationForTests,
  sloAggregationSummary,
  sloRegistrySummary,
} from "../backend/slo";
import { requestLogger } from "../backend/middleware/productionHardening";
import type { Request, Response } from "express";

const SIGNAL_KEYS = [
  "durationMs",
  "journey",
  "latencyBreached",
  "latencyP95BudgetMs",
  "method",
  "outcome",
  "statusClass",
  "statusCode",
  "timestamp",
];

describe("S076 SLO journey registry", () => {
  it("names authenticated critical journeys with thresholds and owners", () => {
    expect(SLO_JOURNEYS.length).toBeGreaterThanOrEqual(5);
    const ids = SLO_JOURNEYS.map((journey) => journey.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const journey of SLO_JOURNEYS) {
      expect(journey.owner.length).toBeGreaterThan(0);
      expect(journey.availabilityTarget).toBeGreaterThan(0.9);
      expect(journey.availabilityTarget).toBeLessThan(1);
      expect(journey.errorBudgetRate).toBeCloseTo(1 - journey.availabilityTarget, 6);
      expect(journey.windowDays).toBe(30);
      expect(journey.latencyP95BudgetMs).toBeGreaterThan(0);
      expect(journey.dependencies).toEqual(expect.arrayContaining(["database", "schema"]));
      expect(journey.thresholdAction).toMatch(/no page or notification/i);
      for (const prefix of journey.routePrefixes) {
        expect(prefix.startsWith("/api/v1/")).toBe(true);
      }
    }
  });

  it("classifies journey paths on segment boundaries and ignores unmeasured surfaces", () => {
    expect(classifyJourney("/api/v1/projects")?.id).toBe("today-and-projects");
    expect(classifyJourney("/api/v1/projects/abc-123")?.id).toBe("today-and-projects");
    expect(classifyJourney("/api/v1/invoices/abc/payments")?.id).toBe("invoices-payments");
    expect(classifyJourney("/api/v1/estimates?org=secret-org")?.id).toBe("estimates");
    // Express routing is case-insensitive by default; classification is too.
    expect(classifyJourney("/API/V1/Projects/abc")?.id).toBe("today-and-projects");
    expect(classifyJourney("/Api/V1/CUSTOMERS")?.id).toBe("customers");
    // Segment boundary: a longer sibling segment is not the journey prefix.
    expect(classifyJourney("/api/v1/projects-archive")).toBeUndefined();
    // Unauthenticated / unmeasured surfaces are not journeys.
    expect(classifyJourney("/health")).toBeUndefined();
    expect(classifyJourney("/ready")).toBeUndefined();
    expect(classifyJourney("/api/v1/customer-portal/abc")).toBeUndefined();
    expect(classifyJourney("/api/v1/webhooks/stripe")).toBeUndefined();
    expect(classifyJourney("/api/cron/email-outbox")).toBeUndefined();
  });
});

describe("S076 SLO signal emission", () => {
  it("builds an allowlisted signal with outcome and latency breach flagging", () => {
    const journey = SLO_JOURNEYS.find((candidate) => candidate.id === "invoices-payments")!;
    const emittedAt = new Date("2026-12-23T00:00:00.000Z");
    const ok = buildJourneySignal({
      journey,
      method: "post",
      statusCode: 201,
      durationMs: 120.04,
      timestamp: emittedAt,
    });
    expect(Object.keys(ok).sort()).toEqual(SIGNAL_KEYS);
    expect(ok).toMatchObject({
      journey: "invoices-payments",
      timestamp: "2026-12-23T00:00:00.000Z",
      method: "POST",
      statusCode: 201,
      statusClass: "2xx",
      outcome: "success",
      durationMs: 120,
      latencyBreached: false,
    });

    const slow = buildJourneySignal({
      journey,
      method: "GET",
      statusCode: 503,
      durationMs: journey.latencyP95BudgetMs + 1,
    });
    expect(slow.outcome).toBe("server_error");
    expect(slow.statusClass).toBe("5xx");
    expect(slow.latencyBreached).toBe(true);

    const clientError = buildJourneySignal({ journey, method: "GET", statusCode: 404, durationMs: 5 });
    expect(clientError.outcome).toBe("client_error");
  });

  it("emits through structured logging and is a no-op for unmeasured paths", () => {
    const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const signal = emitJourneySignal({
        method: "GET",
        path: "/api/v1/customers/cust-123?token=should-not-appear",
        statusCode: 200,
        durationMs: 42,
      });
      expect(signal?.journey).toBe("customers");
      expect(logSpy).toHaveBeenCalledTimes(1);
      const line = String(logSpy.mock.calls[0]?.[0]);
      const parsed = JSON.parse(line) as Record<string, unknown>;
      expect(parsed.message).toBe("slo.journey_completed");
      expect(parsed.journey).toBe("customers");

      expect(
        emitJourneySignal({ method: "GET", path: "/health", statusCode: 200, durationMs: 1 }),
      ).toBeUndefined();
      expect(logSpy).toHaveBeenCalledTimes(1);
    } finally {
      logSpy.mockRestore();
    }
  });

  it("requestLogger emits journey signals only for authenticated requests", () => {
    const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const runRequest = (auth: unknown, statusCode: number) => {
        let finish: (() => void) | undefined;
        const req = {
          method: "GET",
          originalUrl: "/api/v1/projects/abc",
          ip: "127.0.0.1",
          ...(auth !== undefined ? { auth } : {}),
        } as unknown as Request;
        const res = {
          locals: { requestId: "req-1" },
          statusCode,
          on: (_event: string, handler: () => void) => {
            finish = handler;
          },
        } as unknown as Response;
        requestLogger(req, res, jest.fn());
        finish?.();
        return logSpy.mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>);
      };

      // Unauthenticated 401 (requireAuth never set req.auth): request log
      // only, no journey signal diluting availability.
      const unauthenticated = runRequest(undefined, 401);
      expect(unauthenticated.map((entry) => entry.message)).toEqual(["request.completed"]);

      // Authenticated 4xx and 5xx stay in the journey population.
      logSpy.mockClear();
      const clientError = runRequest({ userId: "u1" }, 422);
      expect(clientError.map((entry) => entry.message)).toEqual([
        "request.completed",
        "slo.journey_completed",
      ]);
      expect(clientError[1]).toMatchObject({ journey: "today-and-projects", outcome: "client_error" });

      logSpy.mockClear();
      const serverError = runRequest({ userId: "u1" }, 500);
      expect(serverError[1]).toMatchObject({ journey: "today-and-projects", outcome: "server_error" });

      // A 5xx before req.auth is set is a server-side failure during
      // authentication (e.g. auth-context DB outage): it must consume
      // the error budget, not vanish from the population.
      logSpy.mockClear();
      const authOutage = runRequest(undefined, 500);
      expect(authOutage.map((entry) => entry.message)).toEqual([
        "request.completed",
        "slo.journey_completed",
      ]);
      expect(authOutage[1]).toMatchObject({ journey: "today-and-projects", outcome: "server_error" });
    } finally {
      logSpy.mockRestore();
    }
  });
});

describe("S076 leakage-negative checks", () => {
  it("never carries customer data, ids, query strings, or secrets in a journey signal", () => {
    const logSpy = jest.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const signal = emitJourneySignal({
        method: "GET",
        path:
          "/api/v1/projects/proj-secret-id/customers/Jane%20Customer" +
          "?access_token=tok-live-123&email=jane@example.com&orgId=org-999",
        statusCode: 500,
        durationMs: 10,
      });
      const serialized = JSON.stringify(signal);
      const line = String(logSpy.mock.calls[0]?.[0]);
      for (const forbidden of [
        "proj-secret-id",
        "Jane",
        "tok-live-123",
        "jane@example.com",
        "org-999",
        "access_token",
        "/api/v1/projects",
      ]) {
        expect(serialized).not.toContain(forbidden);
        expect(line).not.toContain(forbidden);
      }
      expect(Object.keys(signal ?? {}).sort()).toEqual(SIGNAL_KEYS);
    } finally {
      logSpy.mockRestore();
    }
  });

  it("dependency signals and registry summary carry no project ref or secrets", () => {
    const dependencies = buildDependencySignals({
      database: { status: "ok", latencyMs: 12.34 },
      schema: { status: "error" },
    });
    expect(dependencies).toEqual([
      expect.objectContaining({ dependency: "database", status: "ok", latencyMs: 12.3 }),
      expect.objectContaining({ dependency: "schema", status: "error" }),
    ]);
    const serialized = JSON.stringify({ dependencies, journeys: sloRegistrySummary() });
    for (const forbidden of ["projectRef", "DATABASE_URL", "postgres://", "password", "token", "secret"]) {
      expect(serialized.toLowerCase()).not.toContain(forbidden.toLowerCase());
    }
    for (const entry of sloRegistrySummary()) {
      expect(entry.owner.length).toBeGreaterThan(0);
      expect(entry.errorBudgetRate).toBeGreaterThan(0);
    }
  });
});

describe("S076 error-budget evaluation", () => {
  const journey = SLO_JOURNEYS.find((candidate) => candidate.id === "customers")!;

  function signals(
    successes: number,
    serverErrors: number,
    clientErrors = 0,
    durationMs = 100,
    timestamp?: Date,
  ) {
    return [
      ...Array.from({ length: successes }, () =>
        buildJourneySignal({ journey, method: "GET", statusCode: 200, durationMs, timestamp }),
      ),
      ...Array.from({ length: serverErrors }, () =>
        buildJourneySignal({ journey, method: "GET", statusCode: 500, durationMs, timestamp }),
      ),
      ...Array.from({ length: clientErrors }, () =>
        buildJourneySignal({ journey, method: "GET", statusCode: 422, durationMs, timestamp }),
      ),
    ];
  }

  it("reports no_data with zero samples and ok inside budget", () => {
    expect(evaluateJourney(journey, []).status).toBe("no_data");
    const evaluation = evaluateJourney(journey, signals(999, 1));
    expect(evaluation.samples).toBe(1000);
    expect(evaluation.availability).toBeCloseTo(0.999, 6);
    expect(evaluation.errorBudgetConsumed).toBeCloseTo(0.2, 4);
    expect(evaluation.status).toBe("ok");
    expect(evaluation.owner).toBe(journey.owner);
  });

  it("warns at half budget and reports exhausted at full budget; 4xx does not burn budget", () => {
    // 99.5% target => 0.5% budget. 3/1000 server errors = 60% consumed.
    expect(evaluateJourney(journey, signals(997, 3)).status).toBe("warning");
    // 6/1000 server errors = 120% consumed.
    const exhausted = evaluateJourney(journey, signals(994, 6));
    expect(exhausted.status).toBe("exhausted");
    expect(exhausted.errorBudgetConsumed).toBeGreaterThan(1);
    // Client errors are visible but do not consume the availability budget.
    const clientOnly = evaluateJourney(journey, signals(900, 0, 100));
    expect(clientOnly.clientErrors).toBe(100);
    expect(clientOnly.errorBudgetConsumed).toBe(0);
    expect(clientOnly.status).toBe("ok");
  });

  it("flags a p95 latency breach as warning even with no errors", () => {
    const evaluation = evaluateJourney(
      journey,
      signals(100, 0, 0, journey.latencyP95BudgetMs + 500),
    );
    expect(evaluation.latencyP95Ms).toBe(journey.latencyP95BudgetMs + 500);
    expect(evaluation.latencyBreached).toBe(true);
    expect(evaluation.status).toBe("warning");
  });

  it("counts only signals inside the rolling window", () => {
    const now = new Date("2026-12-23T12:00:00.000Z");
    const dayMs = 24 * 60 * 60 * 1000;
    const inWindow = signals(10, 0, 0, 100, new Date(now.getTime() - 29 * dayMs));
    const justInside = signals(1, 0, 0, 100, new Date(now.getTime() - 30 * dayMs + 1));
    const atBoundary = signals(1, 0, 0, 100, new Date(now.getTime() - 30 * dayMs));
    const stale = signals(0, 50, 0, 100, new Date(now.getTime() - 31 * dayMs));
    const future = signals(0, 50, 0, 100, new Date(now.getTime() + dayMs));
    const evaluation = evaluateJourney(
      journey,
      [...inWindow, ...justInside, ...atBoundary, ...stale, ...future],
      now,
    );
    expect(evaluation.windowDays).toBe(30);
    expect(evaluation.samples).toBe(11);
    expect(evaluation.serverErrors).toBe(0);
    expect(evaluation.status).toBe("ok");
    // Everything stale => no_data, not an exhausted budget from old errors.
    expect(evaluateJourney(journey, stale, now).status).toBe("no_data");
  });

  it("compares budget thresholds unrounded; rounding is display-only", () => {
    // Customers: 99.5% target => 0.5% budget. 100/20,001 errors consumes
    // 0.99995 of the budget — displays as 1.0 but is not exhausted yet.
    const justUnder = evaluateJourney(journey, signals(19_901, 100));
    expect(justUnder.samples).toBe(20_001);
    expect(justUnder.errorBudgetConsumed).toBe(1);
    expect(justUnder.status).toBe("warning");
    // 100/20,000 is exactly the full budget.
    const exactlyFull = evaluateJourney(journey, signals(19_900, 100));
    expect(exactlyFull.samples).toBe(20_000);
    expect(exactlyFull.errorBudgetConsumed).toBe(1);
    expect(exactlyFull.status).toBe("exhausted");
  });

  it("ignores signals from other journeys", () => {
    const other = SLO_JOURNEYS.find((candidate) => candidate.id === "estimates")!;
    const foreign = buildJourneySignal({ journey: other, method: "GET", statusCode: 500, durationMs: 10 });
    const evaluation = evaluateJourney(journey, [foreign]);
    expect(evaluation.samples).toBe(0);
    expect(evaluation.status).toBe("no_data");
  });
});

describe("S094 critical workflow performance budgets", () => {
  it("defines a p50/p95 budget per journey anchored to the S076 p95, plus Costbook and rendered budgets", () => {
    const ids = PERFORMANCE_BUDGETS.map((budget) => budget.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const journey of SLO_JOURNEYS) {
      const budget = PERFORMANCE_BUDGETS.find((candidate) => candidate.id === `journey-${journey.id}`)!;
      expect(budget).toBeDefined();
      expect(budget.kind).toBe("journey");
      expect(budget.journeyId).toBe(journey.id);
      // S076 p95 is the starting budget by construction — never loosened.
      expect(budget.p95BudgetMs).toBe(journey.latencyP95BudgetMs);
      expect(budget.p50BudgetMs).toBe(journey.latencyP95BudgetMs / 2);
      expect(budget.sampleFloor).toBe(20);
    }
    const byId = new Map(PERFORMANCE_BUDGETS.map((budget) => [budget.id, budget]));
    expect(byId.get("costbook-search-cold")).toMatchObject({ p50BudgetMs: 2_000, p95BudgetMs: 4_000, sampleFloor: 10 });
    expect(byId.get("costbook-search-warm")).toMatchObject({ p50BudgetMs: 1_500, p95BudgetMs: 3_000, sampleFloor: 20 });
    expect(byId.get("costbook-search-concurrent")).toMatchObject({ p50BudgetMs: 1_500, p95BudgetMs: 3_000, sampleFloor: 30 });
    expect(byId.get("rendered-today-1440")).toMatchObject({ p50BudgetMs: 2_500, p95BudgetMs: 5_000, sampleFloor: 5 });
    expect(byId.get("rendered-today-390")).toMatchObject({ p50BudgetMs: 2_500, p95BudgetMs: 5_000, sampleFloor: 5 });
    for (const budget of PERFORMANCE_BUDGETS) {
      expect(budget.regressionOwner.length).toBeGreaterThan(0);
      expect(budget.failureThreshold).toMatch(/no_data, never a pass/);
      expect(budget.thresholdAction).toMatch(/no page or notification/i);
      expect(budget.p50BudgetMs).toBeLessThan(budget.p95BudgetMs);
      expect(budget.sampleFloor).toBeGreaterThan(0);
    }
  });

  it("computes nearest-rank percentiles exactly", () => {
    expect(nearestRankPercentile([], 95)).toBeNull();
    expect(nearestRankPercentile([42], 50)).toBe(42);
    const samples = Array.from({ length: 20 }, (_, index) => (index + 1) * 100);
    expect(nearestRankPercentile(samples, 50)).toBe(1_000);
    expect(nearestRankPercentile(samples, 95)).toBe(1_900);
    expect(nearestRankPercentile([...samples].reverse(), 95)).toBe(1_900);
  });

  it("reports no_data below the sample floor, never a pass", () => {
    const budget = PERFORMANCE_BUDGETS[0]!;
    const belowFloor = evaluatePerformanceBudget(
      budget,
      Array.from({ length: budget.sampleFloor - 1 }, () => 1),
    );
    expect(belowFloor.status).toBe("no_data");
    expect(belowFloor.samples).toBe(budget.sampleFloor - 1);
    expect(evaluatePerformanceBudget(budget, []).status).toBe("no_data");
  });

  it("fails closed on a forced breach and passes within budget", () => {
    const budget = PERFORMANCE_BUDGETS[0]!;
    const breached = evaluatePerformanceBudget(
      budget,
      Array.from({ length: budget.sampleFloor }, () => budget.p95BudgetMs + 1),
    );
    expect(breached.status).toBe("breach");
    expect(breached.p95Ms).toBe(budget.p95BudgetMs + 1);
    expect(breached.regressionOwner).toBe(budget.regressionOwner);
    const passing = evaluatePerformanceBudget(
      budget,
      Array.from({ length: budget.sampleFloor }, () => 100),
    );
    expect(passing.status).toBe("pass");
    expect(passing.samples).toBe(budget.sampleFloor);
  });

  it("publishes a leakage-free budget summary for the readiness surface", () => {
    const summary = performanceBudgetSummary();
    expect(summary).toHaveLength(PERFORMANCE_BUDGETS.length);
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toMatch(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i);
    expect(serialized).not.toMatch(/https?:\/\//i);
    expect(serialized).not.toContain("?");
    for (const entry of summary) {
      expect(Object.keys(entry).sort()).toEqual([
        "budget",
        "failureThreshold",
        "journeyId",
        "kind",
        "name",
        "p50BudgetMs",
        "p95BudgetMs",
        "regressionOwner",
        "sampleFloor",
        "thresholdAction",
      ]);
    }
  });
});

describe("in-process SLO aggregation (2026-12-27 observability audit)", () => {
  beforeEach(() => {
    resetSloAggregationForTests();
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it("reports no_data with instance scope before any signal", () => {
    const summary = sloAggregationSummary();
    expect(summary.scope).toBe("instance");
    expect(summary.status).toBe("no_data");
    expect(summary.bufferedSignals).toBe(0);
    expect(summary.journeys).toHaveLength(SLO_JOURNEYS.length);
    expect(summary.cpu.warningThreshold).toBe(0.8);
    expect(summary.cpu.cpuRatio).toBeGreaterThanOrEqual(0);
  });

  it("aggregates emitted signals into a per-journey verdict", () => {
    for (let i = 0; i < 10; i++) {
      emitJourneySignal({ method: "GET", path: "/api/v1/projects", statusCode: 200, durationMs: 50 });
    }
    emitJourneySignal({ method: "GET", path: "/api/v1/projects", statusCode: 500, durationMs: 50 });
    const summary = sloAggregationSummary();
    expect(summary.bufferedSignals).toBe(11);
    const journey = summary.journeys.find((entry) => entry.journey === "today-and-projects");
    expect(journey?.samples).toBe(11);
    expect(journey?.serverErrors).toBe(1);
    // 1/11 server errors against a 0.5% budget is exhausted, and the
    // summary status is the worst journey status.
    expect(journey?.status).toBe("exhausted");
    expect(summary.status).toBe("exhausted");
  });

  it("logs a throttled aggregation warning when a journey burns budget", () => {
    const warnSpy = console.warn as jest.Mock;
    emitJourneySignal({ method: "GET", path: "/api/v1/customers", statusCode: 500, durationMs: 10 });
    emitJourneySignal({ method: "GET", path: "/api/v1/customers", statusCode: 500, durationMs: 10 });
    const warnings = warnSpy.mock.calls
      .map((call) => JSON.parse(String(call[0])) as { message: string; journey?: string })
      .filter((entry) => entry.message === "slo.aggregation_warning");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.journey).toBe("customers");
  });

  it("bounds the buffer and leaks no raw path into the summary", () => {
    for (let i = 0; i < 1_050; i++) {
      emitJourneySignal({
        method: "GET",
        path: "/api/v1/projects/secret-project-id?token=secret",
        statusCode: 200,
        durationMs: 10,
      });
    }
    const summary = sloAggregationSummary();
    expect(summary.bufferedSignals).toBe(summary.bufferLimit);
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain("secret-project-id");
    expect(serialized).not.toContain("token");
  });
});
