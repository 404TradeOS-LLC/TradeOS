import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { projectTakeoffController as ctrl } from "../controllers/projectTakeoff.controller";
import { asyncHandler } from "../middleware/asyncHandler";

// S065 project quantity takeoff, mounted at /api/v1/projects. Same UUID
// path-param gate as the other project-scoped routes (#1427).
const uuidPathParam = (_req: Request, _res: Response, next: NextFunction, value: string) => {
  try {
    z.guid().parse(value);
    next();
  } catch (error) {
    next(error);
  }
};

export const projectTakeoffRouter = Router();
projectTakeoffRouter.param("projectId", uuidPathParam);
projectTakeoffRouter.param("takeoffId", uuidPathParam);

projectTakeoffRouter.get("/:projectId/takeoffs", asyncHandler(ctrl.list));
projectTakeoffRouter.post("/:projectId/takeoffs", asyncHandler(ctrl.create));
projectTakeoffRouter.get("/:projectId/takeoffs/:takeoffId", asyncHandler(ctrl.getById));
projectTakeoffRouter.post("/:projectId/takeoffs/:takeoffId/revisions", asyncHandler(ctrl.addRevision));
projectTakeoffRouter.post("/:projectId/takeoffs/:takeoffId/status", asyncHandler(ctrl.setStatus));
projectTakeoffRouter.post("/:projectId/takeoffs/:takeoffId/apply", asyncHandler(ctrl.applyToEstimate));
