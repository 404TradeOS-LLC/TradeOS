import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { closeoutController as ctrl } from "../controllers/closeout.controller";
import { asyncHandler } from "../middleware/asyncHandler";

// Same UUID path-param gate as jobs/expenses/crew-groups/invoices/proposals
// routes (#1427): a malformed ID (e.g. /undefined) is a client error —
// reject with the central Zod 400 before it reaches Prisma's UUID column
// and falls through to a generic 500.
const uuidPathParam = (_req: Request, _res: Response, next: NextFunction, value: string) => {
  try {
    z.guid().parse(value);
    next();
  } catch (error) {
    next(error);
  }
};

export const closeoutRouter = Router();
closeoutRouter.param("projectId", uuidPathParam);
closeoutRouter.param("id", uuidPathParam);

// Project closeout (one row per project; created at field completion).
closeoutRouter.post("/projects/:projectId/closeout", asyncHandler(ctrl.createCloseout));
closeoutRouter.get("/projects/:projectId/closeout", asyncHandler(ctrl.getCloseout));
closeoutRouter.post("/projects/:projectId/closeout/ready", asyncHandler(ctrl.markReady));
closeoutRouter.post("/projects/:projectId/closeout/handoff", asyncHandler(ctrl.markHandedOff));
closeoutRouter.get("/projects/:projectId/closeout/document", asyncHandler(ctrl.getDocument));

// Punch items (the project's explicit unresolved-items list).
closeoutRouter.post("/projects/:projectId/punch-items", asyncHandler(ctrl.createPunchItem));
closeoutRouter.get("/projects/:projectId/punch-items", asyncHandler(ctrl.listPunchItems));
closeoutRouter.get("/punch-items/:id", asyncHandler(ctrl.getPunchItem));
closeoutRouter.patch("/punch-items/:id", asyncHandler(ctrl.updatePunchItem));
closeoutRouter.post("/punch-items/:id/resolve", asyncHandler(ctrl.resolvePunchItem));
closeoutRouter.post("/punch-items/:id/verify", asyncHandler(ctrl.verifyPunchItem));
closeoutRouter.post("/punch-items/:id/reopen", asyncHandler(ctrl.reopenPunchItem));

// Warranty records (only warranties the contractor actually gave).
closeoutRouter.post("/projects/:projectId/warranties", asyncHandler(ctrl.createWarranty));
closeoutRouter.get("/projects/:projectId/warranties", asyncHandler(ctrl.listWarranties));
closeoutRouter.get("/warranties/:id", asyncHandler(ctrl.getWarranty));
closeoutRouter.patch("/warranties/:id", asyncHandler(ctrl.updateWarranty));
closeoutRouter.delete("/warranties/:id", asyncHandler(ctrl.deleteWarranty));
