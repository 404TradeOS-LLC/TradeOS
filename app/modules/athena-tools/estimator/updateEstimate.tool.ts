import { z } from "zod";
import type { EstimateEngineService } from "../../estimate-engine/service";
import { defineTool } from "../../athena-tool-sdk/defineTool";
import { successResult } from "../../athena-tool-sdk/results";
import type { AthenaToolDefinition } from "../../athena-tool-sdk/types";

// A12 Estimator tool (docs/athena/roadmap/
// A12-business-tool-rollout-implementation-plan.md section 4 "Estimator").
// Wraps EstimateEngineService.addLineItemAndRecalculate() so the draft line
// item mutation and totals update commit atomically. No canonical lifecycle
// event is emitted because this is not a finalize/send transition.

export const estimateUpdateInputSchema = z.object({
  estimateId: z.guid(),
  lineItem: z.object({
    costItemId: z.string().optional(),
    assemblyId: z.string().optional(),
    quantity: z.number().finite().positive(),
    description: z.string().optional(),
    sourceKey: z.string().optional(),
    // Proposed unit for a custom line (no catalog target), e.g. "HR"
    // for an hour of labor. Before this field existed the engine
    // silently defaulted a caller-less unit to "EA", so a line Athena
    // proposed as 1 HR was saved as 1 EA with no notice (Dec 9 staging
    // walkthrough). For catalog lines the engine still uses the
    // target's priced unit; the saved unit is reported in the result
    // summary so that override is visible instead of silent.
    unitOfMeasure: z.string().trim().min(1).max(40).optional(),
    // Rate for a custom line. The engine requires a unit cost for
    // custom lines, so without this field Athena could not save one
    // at all through this tool.
    unitCost: z.number().finite().min(0).optional(),
  }),
});
export type EstimateUpdateInput = z.infer<typeof estimateUpdateInputSchema>;

export interface EstimateUpdateData {
  lineItem: {
    id: string;
    estimateId: string;
    costItemId: string | null;
    assemblyId: string | null;
    description: string;
    quantity: number;
    unitOfMeasure: string;
    unitCost: number;
    lineCost: number;
    sortOrder: number;
    sourceKey: string | null;
  };
  estimate: {
    id: string;
    orgId: string | null;
    projectId: string;
    version: number;
    status: string;
    overheadPct: number;
    profitPct: number;
    targetMarginPct: number | null;
    subtotalCost: number;
    totalPrice: number;
  };
}

export interface EstimateUpdateToolDeps {
  estimateEngine: Pick<EstimateEngineService, "addLineItemAndRecalculate">;
}

export function createEstimateUpdateTool(deps: EstimateUpdateToolDeps): AthenaToolDefinition<EstimateUpdateInput, EstimateUpdateData> {
  return defineTool({
    id: "tradeos.athena.tools.estimator.update-estimate",
    version: "1.1.0",
    owner: "athena-tools-estimator",
    description: "Adds a line item to a draft estimate and returns the recalculated totals atomically. For a custom line (no cost item or assembly), pass unitOfMeasure and unitCost so the line is saved in the proposed unit; catalog lines are priced in the target's unit.",
    permissions: ["billing.write"],
    risk: "low",
    confirmationPolicy: "contextual",
    timeoutMs: 5_000,
    idempotency: "not_supported",
    compensationPolicy: "draft_only",
    resourceScope: {
      entityType: "estimate",
      getEntityId(input) {
        return input.estimateId;
      },
    },
    inputSchema: estimateUpdateInputSchema,
    async execute(input, _aiContext, execution) {
      const telemetry = { traceId: execution.traceId, executionId: execution.executionId };

      const { lineItem, estimate } = await deps.estimateEngine.addLineItemAndRecalculate({
        estimateId: input.estimateId,
        orgId: execution.orgId,
        costItemId: input.lineItem.costItemId,
        assemblyId: input.lineItem.assemblyId,
        quantity: input.lineItem.quantity,
        description: input.lineItem.description,
        sourceKey: input.lineItem.sourceKey,
        unitOfMeasure: input.lineItem.unitOfMeasure,
        unitCost: input.lineItem.unitCost,
      });

      // Report the SAVED unit, not the requested one: catalog lines are
      // priced in the target's unit, so a requested unit that differs
      // from the saved unit is a change Athena must see — the Dec 9
      // walkthrough's 1 HR → 1 EA flip was invisible precisely because
      // the old summary never mentioned the unit.
      const requestedUnit = input.lineItem.unitOfMeasure?.trim();
      const unitNote =
        requestedUnit && requestedUnit !== lineItem.unitOfMeasure
          ? ` (requested ${requestedUnit}, saved as ${lineItem.unitOfMeasure} — the catalog target's unit)`
          : "";

      const estimateData: EstimateUpdateData["estimate"] = {
        id: estimate.id,
        orgId: estimate.orgId,
        projectId: estimate.projectId,
        version: estimate.version,
        status: estimate.status,
        overheadPct: estimate.overheadPct,
        profitPct: estimate.profitPct,
        targetMarginPct: estimate.targetMarginPct,
        subtotalCost: estimate.subtotalCost,
        totalPrice: estimate.totalPrice,
      };

      return successResult<EstimateUpdateData>({
        summary: `Added "${lineItem.description}" (${lineItem.quantity} ${lineItem.unitOfMeasure})${unitNote} to estimate v${estimate.version}; new total is ${estimate.totalPrice}.`,
        data: { lineItem, estimate: estimateData },
        telemetry,
        events: [],
      });
    },
  });
}
