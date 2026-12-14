import { NextFunction, Request, Response, Router } from "express";
import { z } from "zod";
import { laborDatabaseController as ctrl } from "../controllers/laborDatabase.controller";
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

export const laborDatabaseRouter = Router();
laborDatabaseRouter.param("id", uuidPathParam);

laborDatabaseRouter.get("/", asyncHandler(ctrl.list));
laborDatabaseRouter.get("/:id", asyncHandler(ctrl.getById));
laborDatabaseRouter.post("/", asyncHandler(ctrl.create));
laborDatabaseRouter.patch("/:id", asyncHandler(ctrl.update));
laborDatabaseRouter.delete("/:id", asyncHandler(ctrl.remove));
laborDatabaseRouter.post("/calculate", asyncHandler(ctrl.calculate));
