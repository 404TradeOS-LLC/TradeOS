import { createCrewPlanAdjustTool, createCrewPlanReadTool } from "../modules/athena-tools/estimator/crewPlan.tool";
import { athenaToolFeatureFlags } from "../modules/athena-kernel/flags";
import { createAthenaToolRegistry } from "../modules/athena-tool-registry/registry";
import { buildCrewPlanRecommendation } from "../modules/estimate-engine/crewPlan";

const estimateId = "11111111-1111-4111-8111-111111111111";
const execution = { orgId: "org-1", traceId: "t", executionId: "e" } as never;
const recommendation = buildCrewPlanRecommendation([
  { description: "Pressure wash siding", section: "Exterior", costType: "labor", quantity: 8, unitOfMeasure: "HR" },
  { description: "Install tile", section: "Laundry", costType: "labor", quantity: 6, unitOfMeasure: "HR" },
]);

function fakeDeps() {
  let saved: unknown = null;
  const calls: unknown[] = [];
  return {
    calls,
    deps: {
      estimateEngine: {
        getCrewPlan: async () => ({ recommendation, saved }),
        updateCrewPlan: async (_id: string, _org: string | undefined, plan: unknown) => {
          calls.push(plan);
          saved = plan === null ? null : { version: 1, ...(plan as object), updatedAt: "2027-01-02T00:00:00.000Z" };
          return { saved };
        },
      },
    } as never,
  };
}

describe("Athena crew plan tools", () => {
  test("read returns recommendation and saved state", async () => {
    const { deps } = fakeDeps();
    const tool = createCrewPlanReadTool(deps);
    const result = await tool.execute({ estimateId }, {} as never, execution);
    expect(result.summary).toContain("No saved crew plan");
    expect((result.data as { recommendation: { totalLaborHours: number } }).recommendation.totalLaborHours).toBe(14);
  });

  test("adjust merges onto recommendation and saves; clear removes", async () => {
    const { deps, calls } = fakeDeps();
    const tool = createCrewPlanAdjustTool(deps);
    const result = await tool.execute({ estimateId, helperDays: 2, notes: "helper Thu/Fri" }, {} as never, execution);
    expect(result.summary).toContain("Crew plan saved");
    const plan = calls[0] as { helperDays: number; allocations: unknown[] };
    expect(plan.helperDays).toBe(2);
    expect(plan.allocations.length).toBeGreaterThan(0);
    const cleared = await tool.execute({ estimateId, clear: true }, {} as never, execution);
    expect(cleared.summary).toContain("cleared");
    expect(calls[1]).toBeNull();
  });

  test("dark by default: undiscoverable without ESTIMATE_CREW_PLAN_ENABLED", () => {
    const { deps } = fakeDeps();
    const registry = createAthenaToolRegistry();
    registry.register(createCrewPlanReadTool(deps));
    registry.register(createCrewPlanAdjustTool(deps));
    const dark = registry.discover({ role: "owner", featureFlags: athenaToolFeatureFlags({} as NodeJS.ProcessEnv) });
    expect(dark.map((t) => t.id)).not.toContain("tradeos.athena.tools.estimator.read-crew-plan");
    const lit = registry.discover({
      role: "owner",
      featureFlags: athenaToolFeatureFlags({ ESTIMATE_CREW_PLAN_ENABLED: "true" } as NodeJS.ProcessEnv),
    });
    expect(lit.map((t) => t.id)).toContain("tradeos.athena.tools.estimator.read-crew-plan");
    expect(lit.map((t) => t.id)).toContain("tradeos.athena.tools.estimator.adjust-crew-plan");
  });
});
