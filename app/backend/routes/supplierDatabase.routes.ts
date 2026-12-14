import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { supplierDatabaseController as ctrl } from "../controllers/supplierDatabase.controller";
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

export const supplierDatabaseRouter = Router();
supplierDatabaseRouter.param("id", uuidPathParam);

supplierDatabaseRouter.get("/", asyncHandler(ctrl.list));
supplierDatabaseRouter.get("/:id", asyncHandler(ctrl.getById));
supplierDatabaseRouter.post("/", asyncHandler(ctrl.create));
supplierDatabaseRouter.patch("/:id", asyncHandler(ctrl.update));
supplierDatabaseRouter.delete("/:id", asyncHandler(ctrl.remove));
