import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { materialDatabaseController as ctrl } from "../controllers/materialDatabase.controller";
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

export const materialDatabaseRouter = Router();
materialDatabaseRouter.param("id", uuidPathParam);

materialDatabaseRouter.get("/stale", asyncHandler(ctrl.stale));
materialDatabaseRouter.get("/", asyncHandler(ctrl.list));
materialDatabaseRouter.get("/:id", asyncHandler(ctrl.getById));
materialDatabaseRouter.post("/", asyncHandler(ctrl.create));
materialDatabaseRouter.patch("/:id", asyncHandler(ctrl.update));
materialDatabaseRouter.delete("/:id", asyncHandler(ctrl.remove));
materialDatabaseRouter.post("/calculate", asyncHandler(ctrl.calculate));
materialDatabaseRouter.post("/bulk-import", asyncHandler(ctrl.bulkImport));
