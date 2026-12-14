import { describeAthenaToolContract } from "../modules/athena-tool-sdk";
import { createAssignCrewTool } from "../modules/athena-tools/scheduling/assignCrew.tool";
import type { AssignCrewToolDeps } from "../modules/athena-tools/scheduling/assignCrew.tool";
import { createProductionAthenaToolRegistry } from "../modules/athena-tools/registry";
import type { AssignCrewResultDTO, AthenaCrewEventRef } from "../modules/crew-groups/types";
import { getRolePermissions } from "../domain";

// Athena scheduling assign-crew contract test (docs/athena/roadmap/
// athena-scheduling-design.md section 3.2). Fake CrewGroupsService dep is
// a plain jest.fn(), matching the assign-technician contract test.

const JOB_ID = "11111111-1111-1111-1111-111111111111";
const CREW_ID = "22222222-2222-2222-2222-222222222222";
const TECH_ID = "33333333-3333-3333-3333-333333333333";

function buildFakeResult(overrides: Partial<AssignCrewResultDTO> = {}): AssignCrewResultDTO {
  return {
    jobId: JOB_ID,
    crewGroupId: CREW_ID,
    crewAssignmentId: "crew-assignment-1",
    leadUserId: TECH_ID,
    members: [{ userId: TECH_ID, assignmentId: "assignment-1", isLead: true, outcome: "assigned" }],
    ...overrides,
  };
}

function createFakeCrewGroupsService(athenaEvent?: AthenaCrewEventRef): AssignCrewToolDeps["crewGroups"] {
  return {
    assignCrewToJob: jest.fn(async (input: { jobId: string; crewGroupId?: string; technicianIds?: string[] }) =>
      Promise.resolve({
        ...buildFakeResult({
          jobId: input.jobId,
          crewGroupId: input.crewGroupId ?? null,
          crewAssignmentId: input.crewGroupId ? "crew-assignment-1" : null,
        }),
        athenaEvent,
      })
    ),
  } as AssignCrewToolDeps["crewGroups"];
}

const validInput = { jobId: JOB_ID, crewGroupId: CREW_ID };

function executionFor(role: string) {
  return {
    executionId: "exec-1",
    requestId: "req-1",
    traceId: "trace-1",
    orgId: "org-1",
    actor: { type: "user", id: "user-1" },
    role,
    deadline: new Date(Date.now() + 1000),
    cancellationSignal: new AbortController().signal,
    featureFlags: [],
    permissionContext: {
      organizationScope: "org-1",
      userScope: "user-1",
      roleScope: role,
    },
  } as never;
}

describe("athena-tools scheduling: assign-crew", () => {
  describeAthenaToolContract(createAssignCrewTool({ crewGroups: createFakeCrewGroupsService({ type: "CrewAssigned", id: "event-1" }) }), {
    validInput,
    invalidInputs: [
      { jobId: JOB_ID },
      { jobId: JOB_ID, crewGroupId: CREW_ID, technicianIds: [TECH_ID] },
      { jobId: JOB_ID, technicianIds: [] },
      { jobId: JOB_ID, technicianIds: Array.from({ length: 13 }, () => TECH_ID) },
      { jobId: "not-a-uuid", crewGroupId: CREW_ID },
      {},
    ],
  });

  it("wraps the service's CrewAssigned athenaEvent with eventRef and forwards the execution actor/org", async () => {
    const crewGroups = createFakeCrewGroupsService({ type: "CrewAssigned", id: "event-77" });
    const tool = createAssignCrewTool({ crewGroups });
    const result = await tool.execute(validInput, {} as never, executionFor("dispatcher"));
    expect(result.success).toBe(true);
    expect(result.events).toEqual([{ type: "CrewAssigned", id: "event-77" }]);
    expect(result.data).toEqual(buildFakeResult());
    expect(crewGroups.assignCrewToJob).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org-1",
        actor: { userId: "user-1", orgId: "org-1", role: "dispatcher", permissions: getRolePermissions("dispatcher") },
        jobId: JOB_ID,
        crewGroupId: CREW_ID,
      })
    );
  });

  it("never fabricates an event reference when the service's athenaEvent is undefined", async () => {
    const tool = createAssignCrewTool({ crewGroups: createFakeCrewGroupsService(undefined) });
    const result = await tool.execute({ jobId: JOB_ID, technicianIds: [TECH_ID] }, {} as never, executionFor("owner"));
    expect(result.success).toBe(true);
    expect(result.events).toEqual([]);
    expect(result.data).toMatchObject({ crewGroupId: null, crewAssignmentId: null });
  });

  it("is registered in the production registry for dispatch.manage roles only", () => {
    const registry = createProductionAthenaToolRegistry();
    const resolution = registry.resolve("tradeos.athena.tools.scheduling.assign-crew", "1.0.0");
    expect(resolution.outcome).toBe("found");
    if (resolution.outcome === "found") {
      expect(resolution.definition.permissions).toEqual(["dispatch.manage"]);
      expect(resolution.definition.risk).toBe("low");
      expect(resolution.definition.category).toBe("dispatcher");
    }
    for (const role of ["owner", "admin", "dispatcher"] as const) {
      expect(registry.discover({ role, featureFlags: [] }).map((tool) => tool.id)).toContain(
        "tradeos.athena.tools.scheduling.assign-crew"
      );
    }
    // Technician is the canonical role without dispatch.manage (viewer is
    // a legacy alias that normalizes before discovery).
    expect(registry.discover({ role: "technician", featureFlags: [] }).map((tool) => tool.id)).not.toContain(
      "tradeos.athena.tools.scheduling.assign-crew"
    );
  });
});
