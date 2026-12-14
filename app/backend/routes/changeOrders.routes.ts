import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { changeOrdersController as ctrl } from "../controllers/changeOrders.controller";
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

export const changeOrdersRouter = Router();
changeOrdersRouter.param("id", uuidPathParam);
changeOrdersRouter.param("projectId", uuidPathParam);
changeOrdersRouter.param("lineItemId", uuidPathParam);

changeOrdersRouter.get("/by-project/:projectId", asyncHandler(ctrl.listByProject));
changeOrdersRouter.get("/:id", asyncHandler(ctrl.getById));
changeOrdersRouter.post("/", asyncHandler(ctrl.create));
changeOrdersRouter.patch("/:id", asyncHandler(ctrl.update));
changeOrdersRouter.post("/:id/line-items", asyncHandler(ctrl.addLineItem));
changeOrdersRouter.delete("/:id/line-items/:lineItemId", asyncHandler(ctrl.removeLineItem));
changeOrdersRouter.delete("/:id", asyncHandler(ctrl.remove));
changeOrdersRouter.post("/:id/approve", asyncHandler(ctrl.approve));
changeOrdersRouter.post("/:id/reject", asyncHandler(ctrl.reject));
