import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { invoicesController as ctrl } from "../controllers/invoices.controller";
import { asyncHandler } from "../middleware/asyncHandler";

// Same UUID path-param gate as jobs/expenses/crew-groups routes: a malformed
// ID (e.g. GET /invoices/undefined, Dec 14 lifecycle) is a client error —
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

export const invoicesRouter = Router();
invoicesRouter.param("id", uuidPathParam);
invoicesRouter.param("projectId", uuidPathParam);
export const recoverableInvoiceCreateRouter = Router();

// This router runs after requireAuth and before the generic response-bound DB session.
recoverableInvoiceCreateRouter.post("/drafts", asyncHandler(ctrl.createRecoverable));
recoverableInvoiceCreateRouter.post("/", (req, res, next) => {
  if (req.headers["idempotency-key"] === undefined) return next();
  return asyncHandler(ctrl.createRecoverable)(req, res, next);
});

invoicesRouter.get("/", asyncHandler(ctrl.listOrganizationQueue));
invoicesRouter.get("/by-project/:projectId", asyncHandler(ctrl.listByProject));
invoicesRouter.post("/", asyncHandler(ctrl.create));
invoicesRouter.get("/:id", asyncHandler(ctrl.getById));
invoicesRouter.patch("/:id", asyncHandler(ctrl.update));
invoicesRouter.get("/:id/pdf", asyncHandler(ctrl.getPdf));
invoicesRouter.post("/:id/send", asyncHandler(ctrl.send));
invoicesRouter.post("/:id/mark-paid", asyncHandler(ctrl.markPaid));
invoicesRouter.post("/:id/payment-failures", asyncHandler(ctrl.recordPaymentFailure));
invoicesRouter.post("/:id/void", asyncHandler(ctrl.void));
