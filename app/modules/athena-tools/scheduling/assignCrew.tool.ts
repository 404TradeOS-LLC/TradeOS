import { getRolePermissions } from "../../../domain";
import { z } from "zod";
import { defineTool, eventRef, successResult } from "../../athena-tool-sdk";
import type { AthenaToolDefinition } from "../../athena-tool-sdk";
import { MAX_CREW_MEMBERS } from "../../crew-groups/types";
import type { AssignCrewResultDTO } from "../../crew-groups/types";
import type { CrewGroupsService } from "../../crew-groups/service";

// Athena scheduling tools (docs/athena/roadmap/athena-scheduling-design.md
// section 3.2), follow-up to the crew-groups service/API/panel (#1423).
// Assigns a crew - a named crew group or an ad-hoc technician set - to a
// job as one unit by delegating entirely to
// CrewGroupsService.assignCrewToJob(): atomicity, conflict detection,
// lead rules, tenant scoping, and canonical event publishing
// (`CrewAssigned`, plus per-member `TechnicianAssigned`) all live there.
// This tool only wraps the service's own event reference via eventRef(),
// never fabricating one. Creating crew groups stays a Dispatch UI action
// in v1 (design section 12); this tool assigns existing groups or ad-hoc
// sets only.

export const assignCrewInputSchema = z
  .object({
    jobId: z.guid(),
    crewGroupId: z.guid().optional(),
    technicianIds: z.array(z.guid()).min(1).max(MAX_CREW_MEMBERS).optional(),
    leadUserId: z.guid().optional(),
    overrideConflict: z.boolean().optional(),
    overrideReason: z.string().min(1).max(500).optional(),
  })
  .refine((value) => (value.crewGroupId ? !value.technicianIds : Boolean(value.technicianIds)), {
    message: "Provide exactly one of crewGroupId or technicianIds",
  });
export type AssignCrewInput = z.infer<typeof assignCrewInputSchema>;

export interface AssignCrewToolDeps {
  crewGroups: Pick<CrewGroupsService, "assignCrewToJob">;
}

export function createAssignCrewTool(deps: AssignCrewToolDeps): AthenaToolDefinition<AssignCrewInput, AssignCrewResultDTO> {
  return defineTool({
    id: "tradeos.athena.tools.scheduling.assign-crew",
    version: "1.0.0",
    owner: "athena-tools-scheduling",
    description:
      "Assigns a crew group (or an ad-hoc set of technicians) to a job as one unit, surfacing any schedule conflicts the crew service detects. Provide exactly one of crewGroupId or technicianIds.",
    // Crew assignment is dispatch work: dispatch.manage holders only
    // (owner, admin, dispatcher; legacy estimator normalizes to
    // dispatcher), matching assign-technician and the crew-groups API.
    // Technicians and viewers are refused at the tool boundary; the
    // service's manager check remains defense in depth.
    permissions: ["dispatch.manage"],
    // "scheduling" is not a registered tool category; crew assignment is
    // dispatch work, so it catalogues with the dispatcher tools instead
    // of falling back to "system".
    category: "dispatcher",
    risk: "low",
    confirmationPolicy: "contextual",
    timeoutMs: 10_000,
    idempotency: "optional",
    // Removing the crew assignment (CrewGroupsService.removeCrewFromJob)
    // is the real compensating action for an incorrect crew assignment.
    compensationPolicy: "compensating_action",
    resourceScope: {
      entityType: "job",
      getEntityId(input) {
        return input.jobId;
      },
    },
    inputSchema: assignCrewInputSchema,
    async execute(input, _aiContext, execution) {
      const telemetry = { traceId: execution.traceId, executionId: execution.executionId };
      const result = await deps.crewGroups.assignCrewToJob({
        orgId: execution.orgId,
        actor: {
          userId: execution.actor.id,
          orgId: execution.orgId,
          role: execution.role,
          permissions: getRolePermissions(execution.role),
        },
        jobId: input.jobId,
        crewGroupId: input.crewGroupId,
        technicianIds: input.technicianIds,
        leadUserId: input.leadUserId,
        overrideConflict: input.overrideConflict,
        overrideReason: input.overrideReason,
      });
      const { athenaEvent, ...assignment } = result;
      const assignedCount = assignment.members.filter((member) => member.outcome === "assigned").length;
      const alreadyAssignedCount = assignment.members.length - assignedCount;

      return successResult<AssignCrewResultDTO>({
        summary:
          `Assigned crew of ${assignment.members.length} to job` +
          (alreadyAssignedCount > 0 ? ` (${alreadyAssignedCount} already assigned)` : "") +
          ".",
        data: assignment,
        telemetry,
        events: athenaEvent ? [eventRef(athenaEvent.type, athenaEvent.id)] : [],
      });
    },
  });
}
