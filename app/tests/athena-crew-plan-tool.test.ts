import {
  createCrewPlanAdjustTool,
  createCrewPlanReadTool,
  crewPlanAdjustInputSchema,
} from "../modules/athena-tools/estimator/crewPlan.tool";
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
        updateCrewPlan: async (
          _id: string,
          _org: string | undefined,
          plan: unknown,
          guard?: { expectedSaved: unknown }
        ) => {
          calls.push(plan);
          if (guard && JSON.stringify(guard.expectedSaved) !== JSON.stringify(saved)) {
            throw Object.assign(new Error("Crew plan changed concurrently; re-read it and retry the adjustment"), {
              statusCode: 409,
            });
          }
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

  test("schema rejects section over 120 chars and clear combined with edits", () => {
    const alloc = { description: "Wash", section: "x".repeat(121), leadHours: 1, helperHours: 1 };
    expect(crewPlanAdjustInputSchema.safeParse({ estimateId, allocations: [alloc] }).success).toBe(false);
    expect(
      crewPlanAdjustInputSchema.safeParse({ estimateId, allocations: [{ ...alloc, section: "x".repeat(120) }] })
        .success
    ).toBe(true);
    expect(crewPlanAdjustInputSchema.safeParse({ estimateId, clear: true, notes: "Use one helper" }).success).toBe(
      false
    );
    expect(crewPlanAdjustInputSchema.safeParse({ estimateId, clear: true, helperDays: 1 }).success).toBe(false);
    expect(crewPlanAdjustInputSchema.safeParse({ estimateId, clear: true }).success).toBe(true);
    expect(crewPlanAdjustInputSchema.safeParse({ estimateId, notes: "Use one helper" }).success).toBe(true);
  });

  test("concurrent adjustment is not silently overwritten (409, retry succeeds)", async () => {
    const { deps, calls } = fakeDeps();
    const tool = createCrewPlanAdjustTool(deps);
    await tool.execute({ estimateId, notes: "first" }, {} as never, execution);
    // Simulate a second adjuster whose read raced: stale expectedSaved
    // must lose instead of clobbering the first writer's notes.
    const engine = (deps as never as { estimateEngine: Record<string, (...a: unknown[]) => Promise<unknown>> })
      .estimateEngine;
    await expect(
      engine.updateCrewPlan(estimateId, "org-1", { helperDays: 3 }, { expectedSaved: null })
    ).rejects.toMatchObject({ statusCode: 409 });
    // A fresh read-merge-write through the tool still lands and keeps notes.
    const retry = await tool.execute({ estimateId, helperDays: 3 }, {} as never, execution);
    expect(retry.summary).toContain("Crew plan saved");
    const plan = calls[calls.length - 1] as { notes: string; helperDays: number };
    expect(plan.notes).toBe("first");
    expect(plan.helperDays).toBe(3);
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
