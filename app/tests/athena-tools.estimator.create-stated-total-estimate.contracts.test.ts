import { describeAthenaToolContract } from "../modules/athena-tool-sdk";
import { createStatedTotalEstimateTool } from "../modules/athena-tools/estimator/createStatedTotalEstimate.tool";
import type { EstimateStatedTotalToolDeps } from "../modules/athena-tools/estimator/createStatedTotalEstimate.tool";
import type { StatedTotalEstimateResult } from "../modules/estimate-engine/types";

// Stated-total estimate tool contract tests (fix-list item 17, part 2;
// design docs/athena/roadmap/stated-total-estimate-design.md §8).
// Mirrors athena-tools.estimator.create-estimate.contracts.test.ts.

const VALID_PROJECT_ID = "11111111-1111-4111-8111-111111111111";

const CROWELL_LINES = [
  { clauseIndex: 1, quantity: 3, unitOfMeasure: "HR", unitCost: 40 },
  { clauseIndex: 2, quantity: 2, unitOfMeasure: "HR", unitCost: 40 },
  { clauseIndex: 3, quantity: 1.5, unitOfMeasure: "HR", unitCost: 40 },
  { clauseIndex: 4, quantity: 11, unitOfMeasure: "EA", unitCost: 15 },
  { clauseIndex: 5, quantity: 3.875, unitOfMeasure: "HR", unitCost: 40 },
  { clauseIndex: 6, quantity: 2, unitOfMeasure: "HR", unitCost: 40 },
  { clauseIndex: 7, quantity: 1, unitOfMeasure: "HR", unitCost: 40 },
];

function createFakeEstimateEngine(): EstimateStatedTotalToolDeps["estimateEngine"] {
  return {
    createStatedTotal: jest.fn(async (input) => {
      const lines: StatedTotalEstimateResult["lines"] = (input.lines ?? []).map((line) => ({
        clauseIndex: line.clauseIndex,
        description: line.description ?? `clause ${line.clauseIndex}`,
        quantity: line.quantity,
        unitOfMeasure: line.unitOfMeasure,
        unitCost: line.unitCost,
        lineCost: line.quantity * line.unitCost,
        costType: "labor" as const,
        sourceKey: `athena:stated-total:v1:estimate-1:${line.clauseIndex}`,
      }));
      const sum = lines.reduce((total, line) => total + line.lineCost, 0);
      return {
        estimate: {
          id: "estimate-1",
          orgId: input.orgId ?? null,
          projectId: input.projectId,
          version: 1,
          status: "draft" as const,
          overheadPct: 0,
          profitPct: 0,
          targetMarginPct: null,
          subtotalCost: sum,
          totalPrice: sum,
          taxPct: 0,
          taxAmount: 0,
          costAfterOverhead: sum,
          preTaxTotalPrice: sum,
          exclusionsReviewedAt: null,
          priceSourcesReviewedAt: null,
          pricingBasis: "stated-total" as const,
          statedTotal: input.statedTotal.amount,
          appliedPricingPolicyId: null,
          appliedPricingPolicyVersion: null,
          appliedPricingMode: null,
          appliedMarkupPct: null,
          appliedTargetMarginPct: null,
          appliedOverheadPct: null,
          appliedPricingPolicyAt: null,
          discountAmount: 0,
          manualStatedTotal: null,
          manualStatedTotalVariance: null,
          manualDiscountEnabled: false,
        },
        lines,
        statedTotal: {
          amount: input.statedTotal.amount,
          currency: input.statedTotal.currency,
          statedBy: input.statedBy ?? null,
          statedAt: input.statedAt ?? "2026-12-03T00:00:00.000Z",
        },
        variance: { stated: input.statedTotal.amount, sum, difference: 0 },
        athenaEvent: { type: "EstimateStarted", id: "event-1" },
      };
    }),
  };
}

function executionContext() {
  return {
    executionId: "exec-1",
    requestId: "req-1",
    traceId: "trace-1",
    orgId: "org-1",
    actor: { type: "user", id: "user-1" },
    role: "owner",
    deadline: new Date(Date.now() + 1000),
    cancellationSignal: new AbortController().signal,
    featureFlags: [],
  } as never;
}

describe("athena-tools estimator: create-stated-total-estimate", () => {
  describeAthenaToolContract(createStatedTotalEstimateTool({ estimateEngine: createFakeEstimateEngine() }), {
    validInput: {
      projectId: VALID_PROJECT_ID,
      statedTotal: { amount: 700, currency: "USD" },
      scopeText: "1. Tub deep clean\n2. Final detail cleaning",
      lines: CROWELL_LINES.slice(0, 2),
    },
    invalidInputs: [
      { projectId: "not-a-uuid", statedTotal: { amount: 700 } },
      { projectId: VALID_PROJECT_ID },
      { projectId: VALID_PROJECT_ID, statedTotal: { amount: 0 } },
      { projectId: VALID_PROJECT_ID, statedTotal: { amount: -700 } },
      { projectId: VALID_PROJECT_ID, statedTotal: { amount: 700 }, lines: [] },
      {
        projectId: VALID_PROJECT_ID,
        statedTotal: { amount: 700 },
        lines: [{ clauseIndex: 1, quantity: 0, unitOfMeasure: "HR", unitCost: 40 }],
      },
      {
        projectId: VALID_PROJECT_ID,
        statedTotal: { amount: 700 },
        lines: [{ clauseIndex: 1, quantity: 3, unitOfMeasure: "HR", unitCost: -40 }],
      },
      {
        projectId: VALID_PROJECT_ID,
        statedTotal: { amount: 700 },
        plugLine: { clauseIndex: 5, amount: 0, reason: "Plug." },
      },
    ],
  });

  it("passes the stated total, scope, lines, and plug through and wraps the creation event", async () => {
    const estimateEngine = createFakeEstimateEngine();
    const tool = createStatedTotalEstimateTool({ estimateEngine });
    const result = await tool.execute(
      {
        projectId: VALID_PROJECT_ID,
        statedTotal: { amount: 700, currency: "USD" },
        scopeText: "Crowell scope",
        lines: CROWELL_LINES,
        plugLine: { clauseIndex: 5, amount: 75, reason: "Contractor-named plug." },
        statedAt: "2026-12-03T00:00:00.000Z",
      },
      {} as never,
      executionContext(),
    );

    expect(estimateEngine.createStatedTotal).toHaveBeenCalledWith({
      orgId: "org-1",
      projectId: VALID_PROJECT_ID,
      statedTotal: { amount: 700, currency: "USD" },
      scopeText: "Crowell scope",
      lines: CROWELL_LINES,
      plugLine: { clauseIndex: 5, amount: 75, reason: "Contractor-named plug." },
      includesMaterials: undefined,
      statedBy: "user-1",
      statedAt: "2026-12-03T00:00:00.000Z",
    });
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      id: "estimate-1",
      projectId: VALID_PROJECT_ID,
      status: "draft",
      pricingBasis: "stated-total",
      totalPrice: 700,
      variance: { stated: 700, sum: 700, difference: 0 },
    });
    expect(result.data?.lines).toHaveLength(7);
    expect(result.data?.lines[4]).toMatchObject({ clauseIndex: 5, quantity: 3.875, lineCost: 155 });
    expect(result.events).toEqual([{ type: "EstimateStarted", id: "event-1" }]);
    expect(result.summary).toContain("variance $0.00");
    expect(result.summary).toContain("Contractor-stated — confirm before quoting");
  });

  it("returns no events when the service's athenaEvent is undefined, rather than fabricating one", async () => {
    const estimateEngine: EstimateStatedTotalToolDeps["estimateEngine"] = {
      createStatedTotal: jest.fn(async (input) => ({
        ...(await createFakeEstimateEngine().createStatedTotal(input)),
        athenaEvent: undefined,
      })),
    };
    const tool = createStatedTotalEstimateTool({ estimateEngine });
    const result = await tool.execute(
      { projectId: VALID_PROJECT_ID, statedTotal: { amount: 700, currency: "USD" }, lines: CROWELL_LINES.slice(0, 1) },
      {} as never,
      executionContext(),
    );

    expect(result.success).toBe(true);
    expect(result.events).toEqual([]);
  });

  it("is draft-only: the tool definition carries draft_only compensation", () => {
    const tool = createStatedTotalEstimateTool({ estimateEngine: createFakeEstimateEngine() });
    expect(tool.compensationPolicy).toBe("draft_only");
    expect(tool.id).toBe("tradeos.athena.tools.estimator.create-stated-total-estimate");
  });
});
