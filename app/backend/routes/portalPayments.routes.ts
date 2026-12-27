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
portalPaymentsRouter.param("invoiceId", uuidPathParam);
portalPaymentsRouter.param("disputeId", uuidPathParam);
portalPaymentsRouter.get("/account", asyncHandler(ctrl.account));
portalPaymentsRouter.post("/onboarding-link", asyncHandler(ctrl.onboardingLink));
portalPaymentsRouter.post("/payments/:paymentId/refund", asyncHandler(ctrl.refund));
// S103 disputes: owner/admin card+banner read, Stripe evidence link-out,
// gated re-request (never auto-sends). All sandbox-fail-closed.
portalPaymentsRouter.get("/invoices/:invoiceId/disputes", asyncHandler(ctrl.invoiceDisputes));
portalPaymentsRouter.post("/disputes/:disputeId/stripe-link", asyncHandler(ctrl.disputeStripeLink));
portalPaymentsRouter.post("/disputes/:disputeId/re-request", asyncHandler(ctrl.disputeReRequest));

/** Connect webhook (mounted raw, before JSON parsing; separate secret). */
export const stripeConnectWebhookRouter = Router();
stripeConnectWebhookRouter.post("/", asyncHandler(ctrl.connectWebhook));
