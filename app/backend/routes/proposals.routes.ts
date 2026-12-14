import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { proposalsController as ctrl } from "../controllers/proposals.controller";
import { asyncHandler } from "../middleware/asyncHandler";

// Same UUID path-param gate as jobs/expenses/crew-groups routes: a malformed
// ID (e.g. GET /proposals/undefined, Dec 14 lifecycle) is a client error —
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

export const proposalsRouter = Router();
proposalsRouter.param("id", uuidPathParam);
proposalsRouter.param("projectId", uuidPathParam);
proposalsRouter.param("selectionId", uuidPathParam);
proposalsRouter.param("allowanceId", uuidPathParam);

proposalsRouter.get("/", asyncHandler(ctrl.listOrganizationQueue));
proposalsRouter.get("/by-project/:projectId", asyncHandler(ctrl.listByProject));
proposalsRouter.get("/project-draft/:projectId", asyncHandler(ctrl.previewProjectDraft));
proposalsRouter.post("/", asyncHandler(ctrl.create));
proposalsRouter.get("/:id", asyncHandler(ctrl.getById));
proposalsRouter.patch("/:id", asyncHandler(ctrl.update));
proposalsRouter.get("/:id/pdf", asyncHandler(ctrl.getPdf));
proposalsRouter.get("/:id/selections", asyncHandler(ctrl.listSelections));
proposalsRouter.post("/:id/selections", asyncHandler(ctrl.createSelection));
proposalsRouter.patch("/:id/selections/:selectionId", asyncHandler(ctrl.updateSelection));
proposalsRouter.delete("/:id/selections/:selectionId", asyncHandler(ctrl.deleteSelection));
proposalsRouter.get("/:id/allowances", asyncHandler(ctrl.listAllowances));
proposalsRouter.post("/:id/allowances", asyncHandler(ctrl.createAllowance));
proposalsRouter.patch("/:id/allowances/:allowanceId", asyncHandler(ctrl.updateAllowance));
proposalsRouter.delete("/:id/allowances/:allowanceId", asyncHandler(ctrl.deleteAllowance));
proposalsRouter.post("/:id/send", asyncHandler(ctrl.send));
proposalsRouter.post("/:id/resend", asyncHandler(ctrl.resend));
proposalsRouter.post("/:id/mark-viewed", asyncHandler(ctrl.markViewed));
proposalsRouter.post("/:id/accept", asyncHandler(ctrl.accept));
proposalsRouter.post("/:id/accept-offline", asyncHandler(ctrl.acceptOffline));
proposalsRouter.post("/:id/reject", asyncHandler(ctrl.reject));
proposalsRouter.post("/:id/duplicate", asyncHandler(ctrl.duplicate));
