import { describeAthenaToolContract } from "../modules/athena-tool-sdk";
import { createEstimateUpdateTool } from "../modules/athena-tools/estimator/updateEstimate.tool";
import type { EstimateUpdateToolDeps } from "../modules/athena-tools/estimator/updateEstimate.tool";

const VALID_ESTIMATE_ID = "22222222-2222-4222-8222-222222222222";

function createFakeEstimateEngine(): EstimateUpdateToolDeps["estimateEngine"] {
  return {
    addLineItemAndRecalculate: jest.fn(async (input) => ({
      lineItem: {
        id: "line-1",
        estimateId: input.estimateId,
        costItemId: input.costItemId ?? null,
        assemblyId: input.assemblyId ?? null,
        description: input.description ?? "Fake line item",
        quantity: input.quantity,
        // Echo the requested unit (or the engine's EA default) so the
        // tests can assert what the tool asked the engine to save.
        unitOfMeasure: input.unitOfMeasure ?? "ea",
        unitCost: input.unitCost ?? 10,
        lineCost: 10 * input.quantity,
        sortOrder: 1,
        sourceKey: input.sourceKey ?? null,
        section: "General",
        costType: "other" as const,
        taxable: false,
      },
      estimate: {
        id: input.estimateId,
        orgId: "org-1",
        projectId: "project-1",
        version: 1,
        status: "draft" as const,
        overheadPct: 0,
        profitPct: 0,
        targetMarginPct: null,
        subtotalCost: 10,
        taxPct: 0,
        taxAmount: 0,
        costAfterOverhead: 10,
        preTaxTotalPrice: 12,
        totalPrice: 12,
        exclusionsReviewedAt: null,
        priceSourcesReviewedAt: null,
        pricingBasis: "catalog" as const,
        statedTotal: null,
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
    })),
  };
}

describe("athena-tools estimator: update-estimate", () => {
  describeAthenaToolContract(createEstimateUpdateTool({ estimateEngine: createFakeEstimateEngine() }), {
    validInput: { estimateId: VALID_ESTIMATE_ID, lineItem: { costItemId: "cost-item-1", quantity: 3, description: "Drywall sheets" } },
    invalidInputs: [
      { estimateId: "not-a-uuid", lineItem: { quantity: 1 } },
      {},
      { estimateId: VALID_ESTIMATE_ID, lineItem: { quantity: "three" } },
      { estimateId: VALID_ESTIMATE_ID, lineItem: { quantity: 0 } },
      { estimateId: VALID_ESTIMATE_ID, lineItem: { quantity: -1 } },
      { estimateId: VALID_ESTIMATE_ID, lineItem: { quantity: Number.POSITIVE_INFINITY } },
    ],
  });

  it("uses the single atomic service operation and returns its line item and recalculated estimate", async () => {
    const estimateEngine = createFakeEstimateEngine();
    const tool = createEstimateUpdateTool({ estimateEngine });
    const result = await tool.execute(
      { estimateId: VALID_ESTIMATE_ID, lineItem: { assemblyId: "assembly-1", quantity: 2, sourceKey: "src-1" } },
      {} as never,
      { executionId: "exec-1", requestId: "req-1", traceId: "trace-1", orgId: "org-1", actor: { type: "user", id: "user-1" }, role: "owner", deadline: new Date(Date.now() + 1000), cancellationSignal: new AbortController().signal, featureFlags: [] }
    );

    expect(estimateEngine.addLineItemAndRecalculate).toHaveBeenCalledTimes(1);
    expect(estimateEngine.addLineItemAndRecalculate).toHaveBeenCalledWith({
      estimateId: VALID_ESTIMATE_ID,
      orgId: "org-1",
      costItemId: undefined,
      assemblyId: "assembly-1",
      quantity: 2,
      description: undefined,
      sourceKey: "src-1",
      unitOfMeasure: undefined,
      unitCost: undefined,
    });
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ lineItem: { id: "line-1" }, estimate: { totalPrice: 12 } });
    expect(result.events).toEqual([]);
  });

  it("preserves a proposed custom-line unit (HR) instead of defaulting to EA", async () => {
    const estimateEngine = createFakeEstimateEngine();
    const tool = createEstimateUpdateTool({ estimateEngine });
    const result = await tool.execute(
      {
        estimateId: VALID_ESTIMATE_ID,
        lineItem: { quantity: 1, description: "Paint touch-up", unitOfMeasure: "HR", unitCost: 40 },
      },
      {} as never,
      { executionId: "exec-3", requestId: "req-3", traceId: "trace-3", orgId: "org-1", actor: { type: "user", id: "user-1" }, role: "owner", deadline: new Date(Date.now() + 1000), cancellationSignal: new AbortController().signal, featureFlags: [] }
    );

    expect(estimateEngine.addLineItemAndRecalculate).toHaveBeenCalledWith({
      estimateId: VALID_ESTIMATE_ID,
      orgId: "org-1",
      costItemId: undefined,
      assemblyId: undefined,
      quantity: 1,
      description: "Paint touch-up",
      sourceKey: undefined,
      unitOfMeasure: "HR",
      unitCost: 40,
    });
    expect(result.success).toBe(true);
    expect(result.summary).toContain('(1 HR)');
    expect(result.summary).not.toContain("EA");
  });

  it("surfaces a catalog-target unit override in the summary instead of hiding it", async () => {
    const estimateEngine = createFakeEstimateEngine();
    // The engine prices catalog lines in the target's unit: a requested
    // HR is saved as EA. The tool must say so in the summary.
    (estimateEngine.addLineItemAndRecalculate as jest.Mock).mockImplementationOnce(async (input) => ({
      lineItem: {
        id: "line-1",
        estimateId: input.estimateId,
        costItemId: input.costItemId ?? null,
        assemblyId: input.assemblyId ?? null,
        description: input.description ?? "Fake line item",
        quantity: input.quantity,
        unitOfMeasure: "EA",
        unitCost: 10,
        lineCost: 10 * input.quantity,
        sortOrder: 1,
        sourceKey: input.sourceKey ?? null,
        section: "General",
        costType: "other" as const,
        taxable: false,
      },
      estimate: {
        id: input.estimateId,
        orgId: "org-1",
        projectId: "project-1",
        version: 1,
        status: "draft" as const,
        overheadPct: 0,
        profitPct: 0,
        targetMarginPct: null,
        subtotalCost: 10,
        taxPct: 0,
        taxAmount: 0,
        costAfterOverhead: 10,
        preTaxTotalPrice: 12,
        totalPrice: 12,
        exclusionsReviewedAt: null,
        priceSourcesReviewedAt: null,
        pricingBasis: "catalog" as const,
        statedTotal: null,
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
    }));
    const tool = createEstimateUpdateTool({ estimateEngine });
    const result = await tool.execute(
      {
        estimateId: VALID_ESTIMATE_ID,
        lineItem: { costItemId: "cost-item-1", quantity: 1, description: "Paint touch-up", unitOfMeasure: "HR" },
      },
      {} as never,
      { executionId: "exec-4", requestId: "req-4", traceId: "trace-4", orgId: "org-1", actor: { type: "user", id: "user-1" }, role: "owner", deadline: new Date(Date.now() + 1000), cancellationSignal: new AbortController().signal, featureFlags: [] }
    );

    expect(result.success).toBe(true);
    expect(result.summary).toContain("requested HR, saved as EA");
  });

  it("propagates atomic service failures without returning partial success", async () => {
    const estimateEngine = createFakeEstimateEngine();
    (estimateEngine.addLineItemAndRecalculate as jest.Mock).mockRejectedValueOnce(new Error("recalculation failed"));
    const tool = createEstimateUpdateTool({ estimateEngine });

    await expect(
      tool.execute(
        { estimateId: VALID_ESTIMATE_ID, lineItem: { costItemId: "cost-item-1", quantity: 1 } },
        {} as never,
        { executionId: "exec-2", requestId: "req-2", traceId: "trace-2", orgId: "org-1", actor: { type: "user", id: "user-1" }, role: "owner", deadline: new Date(Date.now() + 1000), cancellationSignal: new AbortController().signal, featureFlags: [] }
      )
    ).rejects.toThrow("recalculation failed");
  });
});
