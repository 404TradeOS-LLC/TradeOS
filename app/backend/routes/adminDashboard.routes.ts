import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { adminDashboardController as ctrl } from "../controllers/adminDashboard.controller";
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

export const adminDashboardRouter = Router();
adminDashboardRouter.param("id", uuidPathParam);
adminDashboardRouter.param("membershipId", uuidPathParam);

adminDashboardRouter.get("/organizations/:id", asyncHandler(ctrl.getOrganization));
adminDashboardRouter.patch("/organizations/:id", asyncHandler(ctrl.updateOrganization));
adminDashboardRouter.get("/organizations/:id/pricing-update-summary", asyncHandler(ctrl.pricingUpdateSummary));
adminDashboardRouter.get("/organizations/:id/pricing-history", asyncHandler(ctrl.materialPriceHistory));
adminDashboardRouter.get("/organizations/:id/members", asyncHandler(ctrl.listMembers));
adminDashboardRouter.get("/organizations/:id/members/:membershipId/history", asyncHandler(ctrl.listMemberHistory));
adminDashboardRouter.post("/organizations/:id/members", asyncHandler(ctrl.upsertMember));
adminDashboardRouter.patch("/organizations/:id/members/:membershipId", asyncHandler(ctrl.updateMember));
adminDashboardRouter.delete("/organizations/:id/members/:membershipId", asyncHandler(ctrl.removeMember));
