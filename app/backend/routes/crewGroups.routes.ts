import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { crewGroupsController as ctrl } from "../controllers/crewGroups.controller";
import { asyncHandler } from "../middleware/asyncHandler";

const uuidPathParam = (_req: Request, _res: Response, next: NextFunction, value: string) => {
  try {
    z.guid().parse(value);
    next();
  } catch (error) {
    next(error);
  }
};

export const crewGroupsRouter = Router();
crewGroupsRouter.param("crewGroupId", uuidPathParam);
crewGroupsRouter.param("userId", uuidPathParam);
crewGroupsRouter.param("jobId", uuidPathParam);
crewGroupsRouter.param("jobCrewAssignmentId", uuidPathParam);
crewGroupsRouter.param("siteVisitId", uuidPathParam);
crewGroupsRouter.param("siteVisitCrewAssignmentId", uuidPathParam);

// Crew groups: named groups of crew members, assignable as one unit.
crewGroupsRouter.get("/crew-groups", asyncHandler(ctrl.listCrewGroups));
crewGroupsRouter.post("/crew-groups", asyncHandler(ctrl.createCrewGroup));
crewGroupsRouter.get("/crew-groups/assignable-members", asyncHandler(ctrl.listAssignableMembers));
crewGroupsRouter.get("/crew-groups/:crewGroupId", asyncHandler(ctrl.getCrewGroup));
crewGroupsRouter.patch("/crew-groups/:crewGroupId", asyncHandler(ctrl.updateCrewGroup));
crewGroupsRouter.post("/crew-groups/:crewGroupId/members", asyncHandler(ctrl.addCrewMember));
crewGroupsRouter.delete("/crew-groups/:crewGroupId/members/:userId", asyncHandler(ctrl.removeCrewMember));

// Crew assignment to a job (named group or ad-hoc technician set).
crewGroupsRouter.post("/crew-assignments", asyncHandler(ctrl.assignCrewToJob));
crewGroupsRouter.get("/jobs/:jobId/crew-assignments", asyncHandler(ctrl.listJobCrewAssignments));
crewGroupsRouter.delete("/crew-assignments/:jobCrewAssignmentId", asyncHandler(ctrl.removeCrewFromJob));

// Crew assignment to a scheduled site visit (named crew group).
crewGroupsRouter.post("/site-visit-crew-assignments", asyncHandler(ctrl.assignCrewToSiteVisit));
crewGroupsRouter.get("/site-visits/:siteVisitId/crew-assignments", asyncHandler(ctrl.listSiteVisitCrewAssignments));
crewGroupsRouter.delete("/site-visit-crew-assignments/:siteVisitCrewAssignmentId", asyncHandler(ctrl.removeCrewFromSiteVisit));
