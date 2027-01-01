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

// These routers run after requireAuth and before the generic
// response-bound DB session. FLOW-1 (Jan 1 audit): every invoice
// write commits before its HTTP response (controller
// commitBeforeResponse), so a send/mark-paid/void/edit can never ack
// success and then roll back when the response-bound transaction
// fails to commit. Reads stay on the generic session below.
recoverableInvoiceCreateRouter.param("id", uuidPathParam);
recoverableInvoiceCreateRouter.post("/drafts", asyncHandler(ctrl.createRecoverable));
recoverableInvoiceCreateRouter.post("/", (req, res, next) => {
  if (req.headers["idempotency-key"] !== undefined) {
    return asyncHandler(ctrl.createRecoverable)(req, res, next);
  }
  return asyncHandler(ctrl.create)(req, res, next);
});
recoverableInvoiceCreateRouter.patch("/:id", asyncHandler(ctrl.update));
recoverableInvoiceCreateRouter.post("/:id/send", asyncHandler(ctrl.send));
recoverableInvoiceCreateRouter.post("/:id/mark-paid", asyncHandler(ctrl.markPaid));
recoverableInvoiceCreateRouter.post("/:id/payment-failures", asyncHandler(ctrl.recordPaymentFailure));
recoverableInvoiceCreateRouter.post("/:id/void", asyncHandler(ctrl.void));

invoicesRouter.get("/", asyncHandler(ctrl.listOrganizationQueue));
invoicesRouter.get("/by-project/:projectId", asyncHandler(ctrl.listByProject));
invoicesRouter.get("/:id", asyncHandler(ctrl.getById));
invoicesRouter.get("/:id/pdf", asyncHandler(ctrl.getPdf));
