import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { contractsController as ctrl } from "../controllers/contracts.controller";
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

export const contractsRouter = Router();
contractsRouter.param("projectId", uuidPathParam);
contractsRouter.param("id", uuidPathParam);

contractsRouter.get("/by-project/:projectId", asyncHandler(ctrl.listByProject));
contractsRouter.post("/", asyncHandler(ctrl.create));
contractsRouter.get("/:id", asyncHandler(ctrl.getById));
contractsRouter.get("/:id/pdf", asyncHandler(ctrl.getPdf));
contractsRouter.post("/:id/sign", asyncHandler(ctrl.sign));
contractsRouter.post("/:id/void", asyncHandler(ctrl.void));
