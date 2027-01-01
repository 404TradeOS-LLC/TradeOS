import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { estimateEngineController as ctrl } from "../controllers/estimateEngine.controller";
import { pricingPolicyController } from "../controllers/pricingPolicy.controller";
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

export const estimateEngineRouter = Router();
estimateEngineRouter.param("projectId", uuidPathParam);
estimateEngineRouter.param("id", uuidPathParam);
estimateEngineRouter.param("lineItemId", uuidPathParam);

estimateEngineRouter.post("/", asyncHandler(ctrl.create));
estimateEngineRouter.get("/", asyncHandler(ctrl.listOrganizationQueue));
estimateEngineRouter.get("/by-project/:projectId", asyncHandler(ctrl.listByProject));
estimateEngineRouter.get("/:id/materials/pdf", asyncHandler(ctrl.getMaterialsPdf));
estimateEngineRouter.get("/:id/crew-plan", asyncHandler(ctrl.getCrewPlan));
estimateEngineRouter.put("/:id/crew-plan", asyncHandler(ctrl.updateCrewPlan));
estimateEngineRouter.get("/:id", asyncHandler(ctrl.getById));
estimateEngineRouter.patch("/:id", asyncHandler(ctrl.updateEstimate));
estimateEngineRouter.post("/:id/line-items", asyncHandler(ctrl.addLineItem));
estimateEngineRouter.patch("/:id/line-items/:lineItemId", asyncHandler(ctrl.updateLineItem));
estimateEngineRouter.delete("/:id/line-items/:lineItemId", asyncHandler(ctrl.removeLineItem));
estimateEngineRouter.post("/:id/pricing-mode", asyncHandler(ctrl.setPricingMode));
// S081: explicit author apply of the governing pricing policy to a draft.
estimateEngineRouter.post("/:id/pricing-policy/apply", asyncHandler(pricingPolicyController.applyToEstimate));
estimateEngineRouter.post("/:id/finalize", asyncHandler(ctrl.finalize));
estimateEngineRouter.post("/:id/duplicate", asyncHandler(ctrl.duplicate));
