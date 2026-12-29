import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { customerPortalController as ctrl } from "../controllers/customerPortal.controller";
import { portalPaymentsController } from "../controllers/portalPayments.controller";
import { portalProjectMessagesController } from "../controllers/projectMessages.controller";
import { customerPortalDatabaseSession, requireCustomerPortalSession } from "../middleware/customerPortal";
import { requireAuth } from "../middleware/auth";
import { databaseSession } from "../middleware/databaseSession";
import { asyncHandler } from "../middleware/asyncHandler";
import { customerPortalIpRateLimit, customerPortalRateLimit } from "../middleware/customerPortalRateLimit";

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

export const customerPortalRouter = Router();
customerPortalRouter.param("id", uuidPathParam);

// Redeem is the only endpoint that accepts the one-time raw magic-link value.
// The browser-facing Next route immediately exchanges it for an HttpOnly
// portal-session cookie.
customerPortalRouter.post("/redeem", customerPortalIpRateLimit, customerPortalRateLimit, asyncHandler(ctrl.redeem));

// Staff may issue a customer-scoped link. Delivery remains a separate email
// concern; this endpoint is also useful for controlled staging verification.
customerPortalRouter.post("/access-tokens", customerPortalIpRateLimit, customerPortalRateLimit, requireAuth, databaseSession, asyncHandler(ctrl.issue));
customerPortalRouter.post("/access-tokens/:id/revoke", customerPortalIpRateLimit, customerPortalRateLimit, requireAuth, databaseSession, asyncHandler(ctrl.revoke));

// S103 pay runs OUTSIDE the request transaction: the attempt
// reservation must commit before the Stripe call so a provider
// timeout cannot orphan a payable session. The service opens its
// own short portal transactions around the provider wait.
customerPortalRouter.post(
  "/invoices/:id/pay",
  customerPortalIpRateLimit,
  customerPortalRateLimit,
  requireCustomerPortalSession,
  asyncHandler(portalPaymentsController.pay),
);

customerPortalRouter.use(requireCustomerPortalSession, customerPortalDatabaseSession);
customerPortalRouter.get("/session", asyncHandler(ctrl.session));
customerPortalRouter.get("/projects", asyncHandler(ctrl.listProjects));
customerPortalRouter.get("/projects/:id", asyncHandler(ctrl.getProject));
customerPortalRouter.get("/projects/:id/closeout/document", asyncHandler(ctrl.getCloseoutDocument));
// In-app project messaging (dark behind PROJECT_MESSAGING_ENABLED; 404 off).
customerPortalRouter.get("/projects/:id/messages", asyncHandler(portalProjectMessagesController.list));
customerPortalRouter.post("/projects/:id/messages", asyncHandler(portalProjectMessagesController.send));
customerPortalRouter.get("/proposals/:id", asyncHandler(ctrl.getProposal));
customerPortalRouter.get("/proposals/:id/pdf", asyncHandler(ctrl.getProposalPdf));
customerPortalRouter.post("/proposals/:id/accept", asyncHandler(ctrl.acceptProposal));
customerPortalRouter.post("/proposals/:id/decline", asyncHandler(ctrl.declineProposal));
// Dark prep: service returns 503 unless PORTAL_PROPOSAL_REQUEST_CHANGES_ENABLED=true.
customerPortalRouter.post("/proposals/:id/request-changes", asyncHandler(ctrl.requestChangesProposal));
customerPortalRouter.get("/invoices/:id", asyncHandler(ctrl.getInvoice));
customerPortalRouter.get("/invoices/:id/pdf", asyncHandler(ctrl.getInvoicePdf));
// S103 portal self-pay (sandbox fence inside the service; 503 when off).
customerPortalRouter.get("/invoices/:id/pay/eligibility", asyncHandler(portalPaymentsController.eligibility));
customerPortalRouter.get("/contracts/:id", asyncHandler(ctrl.getContract));
customerPortalRouter.get("/contracts/:id/pdf", asyncHandler(ctrl.getContractPdf));
customerPortalRouter.post("/contracts/:id/sign", asyncHandler(ctrl.signContract));
