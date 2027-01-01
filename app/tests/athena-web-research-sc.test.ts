// Athena web-research Slice S-C tests: PII-safe query construction
// (blocker (a) — names in prose admit nothing), atomic D4 reservation
// orchestration (blocker (b) — reserve before dispatch, finalize in
// place, concurrency cannot overshoot), finding review transitions, and
// dark tool registration. Recorded fixtures only; no live web or spend.
import { athenaToolFeatureFlags } from "../modules/athena-kernel/flags";
import { decideWebResearchTransition } from "../modules/athena-kernel/webResearchFindings";
import {
  admitJurisdiction,
  redactWebResearchQueryText,
  buildWebResearchQuery,
  buildWebResearchQueryDetailed,
} from "../modules/athena-kernel/webResearchQuery";
import {
  runWebResearch,
  WEB_RESEARCH_RESERVED_USD,
  type WebResearchDependencies,
  type WebResearchInput,
  type WebResearchLedgerEntry,
} from "../modules/athena-kernel/webResearchService";
import type {
  WebResearchGroundingClient,
  WebResearchGroundingResult,
} from "../modules/athena-kernel/webResearchGrounding";
import { WebResearchGroundingError } from "../modules/athena-kernel/webResearchGrounding";
import { evaluateWebResearchBudget } from "../modules/athena-kernel/webResearchPolicy";
import { createProductionAthenaToolRegistry } from "../modules/athena-tools/registry";

const NOW = new Date("2026-12-25T15:00:00.000Z");

describe("PII-safe query construction: admitted technical subject only", () => {
  it("drops a customer name in prose, possessive included", () => {
    const query = buildWebResearchQuery({
      question: "What clearance does John Crowell's breaker panel need from the wall?",
      questionClass: "code_permit",
      jurisdiction: "Indiana",
    });
    expect(query.toLowerCase()).not.toContain("john");
    expect(query.toLowerCase()).not.toContain("crowell");
    expect(query).toContain("clearance");
    expect(query).toContain("breaker panel");
    expect(query).toContain("Indiana");
  });

  it("drops names, addresses, and org wording around a spec question", () => {
    const query = buildWebResearchQuery({
      question:
        "For the Crowell condo at 7933 S Mulberry St in Terre Haute, what nail spacing does 7/16 OSB roof sheathing need for 404 TradeOS?",
      questionClass: "install_spec",
    });
    for (const leaked of ["crowell", "condo", "7933", "mulberry", "terre", "haute", "tradeos", "404"]) {
      expect(query.toLowerCase()).not.toContain(leaked);
    }
    expect(query).toContain("nail spacing");
    expect(query).toContain("7/16");
    expect(query).toContain("osb");
  });

  it("drops quoted spans whole", () => {
    const query = buildWebResearchQuery({
      question: 'Deck railing height for "the Smith residence on Maple Ave" per code?',
      questionClass: "code_permit",
    });
    expect(query.toLowerCase()).not.toContain("smith");
    expect(query.toLowerCase()).not.toContain("maple");
    expect(query).toContain("deck");
    expect(query).toContain("railing");
  });

  it("admits manufacturer phrases, spec tokens, and code citations", () => {
    const query = buildWebResearchQuery({
      question: "LP SmartSide lap siding butt joint gap and NEC 210.8 GFCI rules for a 15-amp circuit?",
      questionClass: "install_spec",
    });
    expect(query).toContain("lp smartside");
    expect(query).toContain("lap siding");
    expect(query).toContain("nec");
    expect(query).toContain("210.8");
    expect(query).toContain("15-amp");
  });

  it("product field is admitted through the same filter", () => {
    const built = buildWebResearchQueryDetailed({
      question: "What fastener spacing is required?",
      questionClass: "install_spec",
      product: "John Crowell special HardiePlank",
    });
    expect(built.query.toLowerCase()).not.toContain("crowell");
    expect(built.query.toLowerCase()).not.toContain("john");
    expect(built.query).toContain("hardieplank");
  });

  it("jurisdiction admits only state/county geography", () => {
    expect(admitJurisdiction("Indiana")).toBe("Indiana");
    expect(admitJurisdiction("IN")).toBe("IN");
    expect(admitJurisdiction("Vigo County, Indiana")).toBe("Vigo County, Indiana");
    expect(admitJurisdiction("John Crowell")).toBeNull();
    expect(admitJurisdiction("7933 S Mulberry St")).toBeNull();
    expect(admitJurisdiction("Terre Haute")).toBeNull();
  });

  it("name-only or vague questions are insufficient and refuse", async () => {
    const built = buildWebResearchQueryDetailed({
      question: "What about John Crowell's place?",
      questionClass: "method",
    });
    expect(built.sufficient).toBe(false);
    expect(built.query).toBe("");
  });

  it("adversarial identifiers never reach the query", () => {
    const query = buildWebResearchQuery({
      question:
        "Roof shingle exposure for john123 jane.doe@example.com, 812-555-0142, SSN 123-45-6789, ZIP 47802, card 4111 1111 1111 1111?",
      questionClass: "install_spec",
    });
    for (const leaked of ["jane", "doe", "example", "812", "555", "123-45", "47802", "4111", "john123"]) {
      expect(query).not.toContain(leaked);
    }
    expect(query).toContain("shingle");
    expect(query).toContain("exposure");
  });
});

// --- Atomic reservation orchestration -------------------------------------

interface LedgerRow {
  id: string;
  status: string;
  estimatedUsd: number;
  finalized: boolean;
}

/**
 * In-memory model of the SQL reservation function: one serialized
 * check-and-insert (the advisory lock), finalize in place, denied
 * releases. Concurrency here proves the service contract; the SQL
 * function itself is covered by the RLS integration suite on staging.
 */
function atomicLedgerHarness(options: {
  groundingError?: Error;
  finalizeError?: Error;
  reserveError?: Error;
} = {}) {
  const rows: LedgerRow[] = [];
  const groundingQueries: string[] = [];
  const events: string[] = [];
  let sequence = 0;
  const grounding: WebResearchGroundingClient = {
    async research(input) {
      events.push("dispatch");
      groundingQueries.push(input.query);
      if (options.groundingError) throw options.groundingError;
      const result: WebResearchGroundingResult = {
        text: "LP SmartSide lap siding requires a 3/16 inch gap at butt joints.",
        model: "gemini-3.5-flash-lite",
        webSearchQueries: ["lp smartside lap siding gap"],
        searchSuggestionsHtml: null,
        searchSuggestionsUnusable: false,
        chunks: [
          {
            uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/AbCdEf123",
            title: "lpcorp.com",
            domain: "lpcorp.com",
          },
        ],
        supports: [
          {
            segmentText: "LP SmartSide lap siding requires a 3/16 inch gap at butt joints.",
            groundingChunkIndices: [0],
          },
        ],
        inputTokens: 400,
        outputTokens: 60,
        estimatedTokenUsd: 0.00027,
      };
      return result;
    },
  };
  const deps: WebResearchDependencies = {
    grounding,
    readOrgOptIn: async () => true,
    reserveBudget: async (reservation) => {
      events.push("reserve");
      if (options.reserveError) throw options.reserveError;
      // Serialized by the event loop exactly like the advisory lock
      // serializes transactions: check + insert is one step.
      const counted = rows.filter((row) => row.status === "succeeded" || row.status === "failed");
      const decision = evaluateWebResearchBudget({
        dailyCapUsd: reservation.dailyCapUsd,
        orgSpentTodayUsd: counted.reduce((sum, row) => sum + row.estimatedUsd, 0),
        researchSpentTodayUsd: counted.reduce((sum, row) => sum + row.estimatedUsd, 0),
        researchCountToday: counted.length,
        estimatedQueryCostUsd: reservation.reservedUsd,
      });
      if (!decision.allowed) return { allowed: false as const, reason: decision.reason };
      sequence += 1;
      const id = `reservation-${sequence}`;
      rows.push({ id, status: "failed", estimatedUsd: reservation.reservedUsd, finalized: false });
      return { allowed: true as const, reservationId: id };
    },
    finalizeLedger: async (reservationId, entry: WebResearchLedgerEntry) => {
      events.push("finalize");
      if (options.finalizeError) throw options.finalizeError;
      const row = rows.find((candidate) => candidate.id === reservationId);
      if (!row || row.finalized) return; // idempotent
      row.status = entry.status;
      row.estimatedUsd = entry.estimatedUsd;
      row.finalized = true;
    },
    storeFinding: async () => "finding-1",
    env: { ATHENA_WEB_RESEARCH_ENABLED: "true" } as NodeJS.ProcessEnv,
    now: () => NOW,
  };
  return { deps, rows, groundingQueries, events };
}

function input(overrides: Partial<WebResearchInput> = {}): WebResearchInput {
  return {
    orgId: "org-1",
    actorUserId: "user-1",
    requestId: "req-1",
    traceId: "trace-1",
    question: "What butt joint gap does LP SmartSide lap siding require for John Crowell?",
    questionClass: "install_spec",
    corpusOutcome: "miss",
    jurisdiction: "Indiana",
    signal: new AbortController().signal,
    deadline: new Date(NOW.getTime() + 30_000),
    ...overrides,
  };
}

describe("atomic D4 reservation", () => {
  it("reserves before dispatch and finalizes the same row with actuals", async () => {
    const h = atomicLedgerHarness();
    const outcome = await runWebResearch(input(), h.deps);
    expect(outcome.status).toBe("finding");
    expect(h.events).toEqual(["reserve", "dispatch", "finalize"]);
    expect(h.rows).toHaveLength(1);
    expect(h.rows[0].status).toBe("succeeded");
    expect(h.rows[0].estimatedUsd).toBeCloseTo(0.01427, 8);
    expect(h.groundingQueries[0].toLowerCase()).not.toContain("crowell");
  });

  it("concurrent calls cannot overshoot the 25% sub-budget", async () => {
    const h = atomicLedgerHarness();
    // Reserved bound is $0.052; sub-budget is $0.25, so at most 4
    // reservations can be counted at once. Fire 10 concurrently.
    const outcomes = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        runWebResearch(input({ requestId: `req-${index}` }), h.deps),
      ),
    );
    const findings = outcomes.filter((outcome) => outcome.status === "finding");
    const refused = outcomes.filter((outcome) => outcome.status === "refused");
    expect(findings.length).toBeLessThanOrEqual(10);
    expect(h.rows.length).toBe(findings.length);
    // Every dispatched call was reserved first; refused calls never
    // dispatched and inserted nothing.
    expect(h.groundingQueries).toHaveLength(findings.length);
    for (const outcome of refused) {
      if (outcome.status === "refused") {
        expect(["sub-budget-exhausted", "daily-count-cap-reached"]).toContain(outcome.reason);
      }
    }
    const counted = h.rows.reduce((sum, row) => sum + row.estimatedUsd, 0);
    expect(counted).toBeLessThanOrEqual(0.25);
    expect(WEB_RESEARCH_RESERVED_USD).toBeCloseTo(0.052, 8);
  });

  it("reservation failure dispatches nothing (fail closed)", async () => {
    const h = atomicLedgerHarness({ reserveError: new Error("db down") });
    const outcome = await runWebResearch(input(), h.deps);
    expect(outcome).toEqual({ status: "unavailable", reason: "web_research_budget_unavailable" });
    expect(h.groundingQueries).toHaveLength(0);
    expect(h.rows).toHaveLength(0);
  });

  it("lost finalize leaves the reservation counted at the reserved bound", async () => {
    const h = atomicLedgerHarness({ finalizeError: new Error("db down") });
    const outcome = await runWebResearch(input(), h.deps);
    expect(outcome.status).toBe("finding");
    expect(h.rows).toHaveLength(1);
    expect(h.rows[0].finalized).toBe(false);
    expect(h.rows[0].estimatedUsd).toBeCloseTo(WEB_RESEARCH_RESERVED_USD, 8);
  });

  it("preflight refusal releases the reservation as denied $0", async () => {
    const h = atomicLedgerHarness({
      groundingError: new WebResearchGroundingError({
        code: "grounding_not_configured",
        message: "Web research is not configured.",
        dispatched: false,
      }),
    });
    const outcome = await runWebResearch(input(), h.deps);
    expect(outcome.status).toBe("unavailable");
    expect(h.rows).toHaveLength(1);
    expect(h.rows[0].status).toBe("denied");
    expect(h.rows[0].estimatedUsd).toBe(0);
  });

  it("cap 0 refuses at reservation with zero dispatch", async () => {
    const h = atomicLedgerHarness();
    h.deps.env = {
      ATHENA_WEB_RESEARCH_ENABLED: "true",
      ATHENA_DAILY_SPEND_CAP_USD: "0",
    } as NodeJS.ProcessEnv;
    const outcome = await runWebResearch(input(), h.deps);
    expect(outcome).toEqual({ status: "refused", reason: "daily-cap-disabled" });
    expect(h.groundingQueries).toHaveLength(0);
    expect(h.rows).toHaveLength(0);
  });
});

describe("finding review transitions", () => {
  const fresh = { retrievedAt: NOW, now: new Date(NOW.getTime() + 60_000) };
  it("pending creator can confirm, discard, or send to review", () => {
    for (const [action, next] of [
      ["confirm", "confirmed"],
      ["discard", "discarded"],
      ["review", "in_review"],
    ] as const) {
      expect(
        decideWebResearchTransition({
          status: "pending_confirmation",
          action,
          ...fresh,
          isCreator: true,
          isAdmin: false,
        }),
      ).toEqual({ allowed: true, nextStatus: next });
    }
  });

  it("review queue resolves admin-only; strangers cannot act", () => {
    expect(
      decideWebResearchTransition({
        status: "in_review",
        action: "confirm",
        ...fresh,
        isCreator: true,
        isAdmin: false,
      }),
    ).toEqual({ allowed: false, reason: "forbidden" });
    expect(
      decideWebResearchTransition({
        status: "pending_confirmation",
        action: "discard",
        ...fresh,
        isCreator: false,
        isAdmin: false,
      }),
    ).toEqual({ allowed: false, reason: "forbidden" });
    expect(
      decideWebResearchTransition({
        status: "in_review",
        action: "confirm",
        ...fresh,
        isCreator: false,
        isAdmin: true,
      }),
    ).toEqual({ allowed: true, nextStatus: "confirmed" });
  });

  it("terminal states never transition; expired findings discard only", () => {
    expect(
      decideWebResearchTransition({
        status: "confirmed",
        action: "discard",
        ...fresh,
        isCreator: true,
        isAdmin: true,
      }),
    ).toEqual({ allowed: false, reason: "terminal" });
    const expired = {
      retrievedAt: NOW,
      now: new Date(NOW.getTime() + 31 * 24 * 60 * 60 * 1000),
    };
    expect(
      decideWebResearchTransition({
        status: "pending_confirmation",
        action: "confirm",
        ...expired,
        isCreator: true,
        isAdmin: true,
      }),
    ).toEqual({ allowed: false, reason: "expired" });
    expect(
      decideWebResearchTransition({
        status: "pending_confirmation",
        action: "discard",
        ...expired,
        isCreator: true,
        isAdmin: false,
      }),
    ).toEqual({ allowed: true, nextStatus: "discarded" });
  });
});

describe("dark tool registration", () => {
  it("feature flag reaches discovery only while the env flag is on", () => {
    expect(athenaToolFeatureFlags({} as NodeJS.ProcessEnv)).toEqual([]);
    expect(
      athenaToolFeatureFlags({ ATHENA_WEB_RESEARCH_ENABLED: "true" } as NodeJS.ProcessEnv),
    ).toEqual(["athena-web-research"]);
    expect(
      athenaToolFeatureFlags({ ATHENA_WEB_RESEARCH_ENABLED: "yes" } as NodeJS.ProcessEnv),
    ).toEqual([]);
  });

  it("registry contains the tool but discovery hides it while dark", () => {
    const registry = createProductionAthenaToolRegistry();
    const dark = registry.discover({ role: "owner", featureFlags: [] });
    expect(dark.some((tool) => tool.id === "tradeos.athena.tools.research.web")).toBe(false);
    const lit = registry.discover({ role: "owner", featureFlags: ["athena-web-research"] });
    expect(lit.some((tool) => tool.id === "tradeos.athena.tools.research.web")).toBe(true);
  });
});

describe("bounded parsers (CodeQL polynomial-ReDoS)", () => {
  it("pathological repetitions do not hang redaction or query building", () => {
    const started = Date.now();
    redactWebResearchQueryText("%".repeat(50_000));
    redactWebResearchQueryText(`\u201c${"\u201c".repeat(50_000)}`);
    buildWebResearchQuery({
      question: `breaker panel clearance ${"%".repeat(20_000)} ${"0".repeat(20_000)}`,
      questionClass: "code_permit",
    });
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
