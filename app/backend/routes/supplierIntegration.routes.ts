import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { SharedSupplierCronRateLimitStore } from "./supplierCronRateLimitStore";
import { supplierIntegrationController as ctrl } from "../controllers/supplierIntegration.controller";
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

export const supplierIntegrationRouter = Router();
supplierIntegrationRouter.param("id", uuidPathParam);

// Requires the authenticated /api/v1 tenant database session and costbook.manage.
supplierIntegrationRouter.post("/abc/oauth/authorize", asyncHandler(ctrl.initiateAbcOAuth));
supplierIntegrationRouter.post("/abc/price-probe", asyncHandler(ctrl.probeAbcSandbox));
supplierIntegrationRouter.get("/abc/accounts", asyncHandler(ctrl.listAbcSandboxAccounts));
supplierIntegrationRouter.post(
  "/abc/selected-price-probe",
  rateLimit({
    store: new SharedSupplierCronRateLimitStore("abc-selected-quote"),
    windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false,
  }),
  asyncHandler(ctrl.probeSelectedAbcSandbox),
);
supplierIntegrationRouter.get("/queue", asyncHandler(ctrl.listQueue));
supplierIntegrationRouter.post("/queue", asyncHandler(ctrl.enqueue));
supplierIntegrationRouter.post("/queue/:id/approve", asyncHandler(ctrl.approve));
supplierIntegrationRouter.post("/queue/:id/reject", asyncHandler(ctrl.reject));

/**
 * Unauthenticated ABC OAuth callback. Mounted in server.ts BEFORE the
 * /api/v1 requireAuth/databaseSession middleware: ABC redirects the
 * founder's browser here without a JWT, so the single-use state token is
 * the credential. Rate-limited as defense in depth; state guessing is
 * infeasible (256-bit random, 10-minute TTL, consumed exactly once), and
 * the callback additionally requires the httpOnly browser-binding cookie
 * set at authorize time (RFC 6749 section 10.12), so a stolen authorize
 * URL cannot be completed from another browser.
 */
export const abcOAuthCallbackRouter = Router();

abcOAuthCallbackRouter.get(
  "/abc/oauth/callback",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ error: "too_many_abc_oauth_callback_attempts" });
    },
  }),
  asyncHandler(ctrl.handleAbcOAuthCallback),
);
