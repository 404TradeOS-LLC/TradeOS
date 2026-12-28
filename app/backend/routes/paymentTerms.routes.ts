import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { paymentTermsController as ctrl } from "../controllers/paymentTerms.controller";
import { asyncHandler } from "../middleware/asyncHandler";

const uuidPathParam = (_req: Request, _res: Response, next: NextFunction, value: string) => {
  try {
    z.guid().parse(value);
    next();
  } catch (error) {
    next(error);
  }
};

/** S102: proposal payment terms + billing milestones (spec §9). */
export const paymentTermsRouter = Router();
paymentTermsRouter.param("id", uuidPathParam);
paymentTermsRouter.param("milestoneId", uuidPathParam);

paymentTermsRouter.get("/proposals/:id/payment-terms", asyncHandler(ctrl.getTerms));
paymentTermsRouter.put("/proposals/:id/payment-terms", asyncHandler(ctrl.putTerms));
paymentTermsRouter.delete("/proposals/:id/payment-terms", asyncHandler(ctrl.deleteTerms));
paymentTermsRouter.get("/projects/:id/billing-plan", asyncHandler(ctrl.getProjectBillingPlan));
paymentTermsRouter.get("/projects/:id/billing-plans", asyncHandler(ctrl.getProjectBillingPlans));
paymentTermsRouter.get("/billing-milestones/due", asyncHandler(ctrl.listDueMilestones));
paymentTermsRouter.post("/billing-milestones/:milestoneId/bill", asyncHandler(ctrl.billMilestone));
paymentTermsRouter.post("/billing-milestones/:milestoneId/mark-due", asyncHandler(ctrl.markMilestoneDue));
paymentTermsRouter.post("/billing-milestones/:milestoneId/waive", asyncHandler(ctrl.waiveMilestone));
paymentTermsRouter.post("/billing-milestones/:milestoneId/split", asyncHandler(ctrl.splitMilestone));
paymentTermsRouter.get("/settings/payment-terms-defaults", asyncHandler(ctrl.getOrgDefaults));
paymentTermsRouter.put("/settings/payment-terms-defaults", asyncHandler(ctrl.putOrgDefaults));
paymentTermsRouter.delete("/settings/payment-terms-defaults", asyncHandler(ctrl.deleteOrgDefaults));
