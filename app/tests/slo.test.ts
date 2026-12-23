import {
  SLO_JOURNEYS,
  buildDependencySignals,
  buildJourneySignal,
  classifyJourney,
  emitJourneySignal,
  evaluateJourney,
  sloRegistrySummary,
} from "../backend/slo";

const SIGNAL_KEYS = [
  "durationMs",
  "journey",
  "latencyBreached",
  "latencyP95BudgetMs",
  "method",
  "outcome",
  "statusClass",
  "statusCode",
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
    const ok = buildJourneySignal({ journey, method: "post", statusCode: 201, durationMs: 120.04 });
    expect(Object.keys(ok).sort()).toEqual(SIGNAL_KEYS);
    expect(ok).toMatchObject({
      journey: "invoices-payments",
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

  function signals(successes: number, serverErrors: number, clientErrors = 0, durationMs = 100) {
    return [
      ...Array.from({ length: successes }, () =>
        buildJourneySignal({ journey, method: "GET", statusCode: 200, durationMs }),
      ),
      ...Array.from({ length: serverErrors }, () =>
        buildJourneySignal({ journey, method: "GET", statusCode: 500, durationMs }),
      ),
      ...Array.from({ length: clientErrors }, () =>
        buildJourneySignal({ journey, method: "GET", statusCode: 422, durationMs }),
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

  it("ignores signals from other journeys", () => {
    const other = SLO_JOURNEYS.find((candidate) => candidate.id === "estimates")!;
    const foreign = buildJourneySignal({ journey: other, method: "GET", statusCode: 500, durationMs: 10 });
    const evaluation = evaluateJourney(journey, [foreign]);
    expect(evaluation.samples).toBe(0);
    expect(evaluation.status).toBe("no_data");
  });
});
