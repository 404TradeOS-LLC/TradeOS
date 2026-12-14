import { Request, Response } from "express";
import { z } from "zod";
import { CrewGroupsService } from "../../modules/crew-groups/service";
import { MAX_CREW_MEMBERS } from "../../modules/crew-groups/types";
import { requireOrgId, requirePermissions } from "../requestContext";

const service = new CrewGroupsService();

// Crew groups are dispatch data: every route requires dispatch.manage
// (owner, admin, dispatcher, legacy estimator), matching the assign-crew
// authorization in docs/athena/roadmap/athena-scheduling-design.md section
// 4. Technicians and viewers are refused at the boundary; the service
// re-checks the manager role as defense in depth. No new permission is
// introduced.
const createCrewGroupSchema = z.object({
  name: z.string().trim().min(1).max(120),
  leadUserId: z.guid().nullable().optional(),
  memberUserIds: z.array(z.guid()).max(MAX_CREW_MEMBERS).optional(),
});

const updateCrewGroupSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  leadUserId: z.guid().nullable().optional(),
  isActive: z.boolean().optional(),
});

const crewMemberSchema = z.object({
  userId: z.guid(),
});

const assignCrewToSiteVisitSchema = z.object({
  siteVisitId: z.guid(),
  crewGroupId: z.guid(),
});

const assignCrewSchema = z
  .object({
    jobId: z.guid(),
    crewGroupId: z.guid().optional(),
    technicianIds: z.array(z.guid()).min(1).max(MAX_CREW_MEMBERS).optional(),
    leadUserId: z.guid().optional(),
    overrideConflict: z.boolean().optional(),
    overrideReason: z.string().trim().min(1).max(500).optional(),
  })
  .refine((value) => (value.crewGroupId ? !value.technicianIds : Boolean(value.technicianIds)), {
    message: "Provide exactly one of crewGroupId or technicianIds",
  });

export const crewGroupsController = {
  async listCrewGroups(req: Request, res: Response) {
    const auth = requirePermissions(req, ["dispatch.manage"]);
    res.json(
      await service.listCrewGroups(requireOrgId(req), auth, {
        includeInactive: req.query.includeInactive === "true",
      })
    );
  },
  async listAssignableMembers(req: Request, res: Response) {
    const auth = requirePermissions(req, ["dispatch.manage"]);
    res.json(await service.listAssignableMembers(requireOrgId(req), auth));
  },
  async getCrewGroup(req: Request, res: Response) {
    const auth = requirePermissions(req, ["dispatch.manage"]);
    res.json(await service.getCrewGroup(req.params.crewGroupId, requireOrgId(req), auth));
  },
  async createCrewGroup(req: Request, res: Response) {
    const auth = requirePermissions(req, ["dispatch.manage"]);
    const body = createCrewGroupSchema.parse(req.body);
    res.status(201).json(await service.createCrewGroup({ ...body, orgId: requireOrgId(req), actor: auth }));
  },
  async updateCrewGroup(req: Request, res: Response) {
    const auth = requirePermissions(req, ["dispatch.manage"]);
    const body = updateCrewGroupSchema.parse(req.body);
    res.json(await service.updateCrewGroup(req.params.crewGroupId, { ...body, orgId: requireOrgId(req), actor: auth }));
  },
  async addCrewMember(req: Request, res: Response) {
    const auth = requirePermissions(req, ["dispatch.manage"]);
    const body = crewMemberSchema.parse(req.body);
    res.status(201).json(
      await service.addCrewMember(req.params.crewGroupId, { orgId: requireOrgId(req), actor: auth, userId: body.userId })
    );
  },
  async removeCrewMember(req: Request, res: Response) {
    const auth = requirePermissions(req, ["dispatch.manage"]);
    res.json(
      await service.removeCrewMember(req.params.crewGroupId, {
        orgId: requireOrgId(req),
        actor: auth,
        userId: req.params.userId,
      })
    );
  },
  async assignCrewToJob(req: Request, res: Response) {
    const auth = requirePermissions(req, ["dispatch.manage"]);
    const body = assignCrewSchema.parse(req.body);
    // athenaEvent is the service's canonical-event reference for Athena
    // tool results; the HTTP contract stays the assignment DTO alone.
    const { athenaEvent: _athenaEvent, ...assignment } = await service.assignCrewToJob({
      ...body,
      orgId: requireOrgId(req),
      actor: auth,
    });
    res.status(201).json(assignment);
  },
  async listJobCrewAssignments(req: Request, res: Response) {
    const auth = requirePermissions(req, ["dispatch.manage"]);
    res.json(await service.listJobCrewAssignments(req.params.jobId, requireOrgId(req), auth));
  },
  async assignCrewToSiteVisit(req: Request, res: Response) {
    const auth = requirePermissions(req, ["dispatch.manage"]);
    const body = assignCrewToSiteVisitSchema.parse(req.body);
    res.status(201).json(
      await service.assignCrewToSiteVisit({ ...body, orgId: requireOrgId(req), actor: auth })
    );
  },
  async listSiteVisitCrewAssignments(req: Request, res: Response) {
    const auth = requirePermissions(req, ["dispatch.manage"]);
    res.json(await service.listSiteVisitCrewAssignments(req.params.siteVisitId, requireOrgId(req), auth));
  },
  async removeCrewFromSiteVisit(req: Request, res: Response) {
    const auth = requirePermissions(req, ["dispatch.manage"]);
    res.json(
      await service.removeCrewFromSiteVisit(req.params.siteVisitCrewAssignmentId, {
        orgId: requireOrgId(req),
        actor: auth,
      })
    );
  },
  async removeCrewFromJob(req: Request, res: Response) {
    const auth = requirePermissions(req, ["dispatch.manage"]);
    res.json(
      await service.removeCrewFromJob(req.params.jobCrewAssignmentId, { orgId: requireOrgId(req), actor: auth })
    );
  },
};
