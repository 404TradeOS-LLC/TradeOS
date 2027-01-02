import { z } from "zod";
import type { EstimateEngineService } from "../../estimate-engine/service";
import { defineTool } from "../../athena-tool-sdk/defineTool";
import { successResult } from "../../athena-tool-sdk/results";
import type { AthenaToolDefinition } from "../../athena-tool-sdk/types";

// Athena Crew Plan tools (deferred from #1841): read the internal
// helper-allocation recommendation/saved plan for an estimate, and
// adjust the saved plan (helper count/days/notes/per-line hours).
// INTERNAL ONLY — the plan never reaches proposal/portal/PDF/invoice.
// Dark behind ESTIMATE_CREW_PLAN_ENABLED: requiredFeatureFlags keeps
// both tools undiscoverable/dispatch-blocked while dark, and the
// service additionally refuses read/write with 403. No wage is ever
// read, set, or invented — hours and helper share only.

export const CREW_PLAN_TOOL_FLAG = "estimate-crew-plan";

const allocationSchema = z.object({
  description: z.string().trim().min(1).max(500),
  section: z.string().trim().max(120).default(""),
  leadHours: z.number().finite().min(0).max(10_000),
  helperHours: z.number().finite().min(0).max(10_000),
});

export const crewPlanReadInputSchema = z.object({ estimateId: z.guid() });
export type CrewPlanReadInput = z.infer<typeof crewPlanReadInputSchema>;

export const crewPlanAdjustInputSchema = z.object({
  estimateId: z.guid(),
  helperCount: z.number().int().min(0).max(10).optional(),
  helperDays: z.number().finite().min(0).max(365).optional(),
  notes: z.string().max(2000).optional(),
  allocations: z.array(allocationSchema).max(1000).optional(),
  clear: z.boolean().optional(),
}).refine(
  (input) =>
    !input.clear ||
    (input.helperCount === undefined &&
      input.helperDays === undefined &&
      input.notes === undefined &&
      input.allocations === undefined),
  { message: "clear cannot be combined with helperCount, helperDays, notes, or allocations" }
);
export type CrewPlanAdjustInput = z.infer<typeof crewPlanAdjustInputSchema>;

export interface CrewPlanToolDeps {
  estimateEngine: Pick<EstimateEngineService, "getCrewPlan" | "updateCrewPlan">;
}

export function createCrewPlanReadTool(deps: CrewPlanToolDeps): AthenaToolDefinition<CrewPlanReadInput, unknown> {
  return defineTool({
    id: "tradeos.athena.tools.estimator.read-crew-plan",
    version: "1.0.0",
    owner: "athena-tools-estimator",
    description:
      "Reads the internal Crew Plan for an estimate: deterministic lead/helper allocation recommendation, helper count/days, guardrail, and any saved plan. Internal only, never customer-facing.",
    permissions: ["crm.read"],
    risk: "low",
    confirmationPolicy: "never",
    timeoutMs: 5_000,
    idempotency: "not_supported",
    compensationPolicy: "none",
    requiredFeatureFlags: [CREW_PLAN_TOOL_FLAG],
    inputSchema: crewPlanReadInputSchema,
    async execute(input, _aiContext, execution) {
      const { recommendation, saved } = await deps.estimateEngine.getCrewPlan(input.estimateId, execution.orgId);
      return successResult({
        summary: saved
          ? `Saved crew plan: ${saved.helperCount} helper(s), ${saved.helperDays} helper-day(s). Recommendation: ${recommendation.summary}`
          : `No saved crew plan. Recommendation: ${recommendation.summary}`,
        data: { estimateId: input.estimateId, recommendation, saved },
        telemetry: { traceId: execution.traceId, executionId: execution.executionId },
        warnings: [],
        events: [],
      });
    },
  });
}

export function createCrewPlanAdjustTool(deps: CrewPlanToolDeps): AthenaToolDefinition<CrewPlanAdjustInput, unknown> {
  return defineTool({
    id: "tradeos.athena.tools.estimator.adjust-crew-plan",
    version: "1.0.0",
    owner: "athena-tools-estimator",
    description:
      "Adjusts the saved internal Crew Plan for an estimate (helper count, helper days, notes, per-line lead/helper hours), merging onto the saved plan or recommendation. Set clear to remove the saved plan. Internal only, never customer-facing; never sets a wage.",
    permissions: ["crm.write"],
    risk: "low",
    confirmationPolicy: "contextual",
    timeoutMs: 5_000,
    idempotency: "not_supported",
    compensationPolicy: "none",
    requiredFeatureFlags: [CREW_PLAN_TOOL_FLAG],
    inputSchema: crewPlanAdjustInputSchema,
    async execute(input, _aiContext, execution) {
      const telemetry = { traceId: execution.traceId, executionId: execution.executionId };
      if (input.clear) {
        const { saved } = await deps.estimateEngine.updateCrewPlan(input.estimateId, execution.orgId, null);
        return successResult({
          summary: "Saved crew plan cleared; the recommendation stands.",
          data: { estimateId: input.estimateId, saved },
          telemetry,
          warnings: [],
          events: [],
        });
      }
      const { recommendation, saved: existing } = await deps.estimateEngine.getCrewPlan(input.estimateId, execution.orgId);
      const base = existing ?? {
        helperCount: recommendation.recommendedHelpers,
        helperDays: recommendation.helperDays,
        notes: "",
        allocations: recommendation.allocations.map((a) => ({
          description: a.description,
          section: a.section,
          leadHours: a.leadHours,
          helperHours: a.helperHours,
        })),
      };
      const plan = {
        helperCount: input.helperCount ?? base.helperCount,
        helperDays: input.helperDays ?? base.helperDays,
        notes: input.notes ?? base.notes,
        allocations: input.allocations ?? base.allocations,
      };
      const { saved } = await deps.estimateEngine.updateCrewPlan(input.estimateId, execution.orgId, plan, {
        expectedSaved: existing,
      });
      return successResult({
        summary: `Crew plan saved: ${saved?.helperCount} helper(s), ${saved?.helperDays} helper-day(s), ${saved?.allocations.length} allocation line(s). Internal only.`,
        data: { estimateId: input.estimateId, saved },
        telemetry,
        warnings: [],
        events: [],
      });
    },
  });
}
