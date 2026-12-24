import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { portalPaymentsController as ctrl } from "../controllers/portalPayments.controller";
import { asyncHandler } from "../middleware/asyncHandler";

const uuidPathParam = (_req: Request, _res: Response, next: NextFunction, value: string) => {
  try {
    z.guid().parse(value);
    next();
  } catch (error) {
    next(error);
  }
};

/** Staff surfaces (mounted after requireAuth, BEFORE databaseSession:
 * provider calls run outside transactions; service opens short ones). */
export const portalPaymentsRouter = Router();
portalPaymentsRouter.param("paymentId", uuidPathParam);
portalPaymentsRouter.get("/account", asyncHandler(ctrl.account));
portalPaymentsRouter.post("/onboarding-link", asyncHandler(ctrl.onboardingLink));
portalPaymentsRouter.post("/payments/:paymentId/refund", asyncHandler(ctrl.refund));

/** Connect webhook (mounted raw, before JSON parsing; separate secret). */
export const stripeConnectWebhookRouter = Router();
stripeConnectWebhookRouter.post("/", asyncHandler(ctrl.connectWebhook));
